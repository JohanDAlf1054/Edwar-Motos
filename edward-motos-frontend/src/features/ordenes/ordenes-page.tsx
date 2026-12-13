import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Filter, Plus, Search, X } from 'lucide-react'
import { ESTADOS_ABIERTOS, ESTADOS_ORDEN, type EstadoOrden, type OrdenResumen, type PerfilPropio } from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { ESTADO_ORDEN_UI, formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/formato.ts'
import { BrandMark, EmptyState, Note, OrderStatusBadge, Pager } from '@/components/app/ui.tsx'
import { hasPermission } from '@/features/autenticacion/auth.api.ts'
import { fetchOrders } from './orden.api.ts'
import { DateFilter, FilterChip, SearchableFilter, StatusFilter, type OpcionFiltro } from './filtros-ordenes.tsx'
import { FinalizeOrderDialog } from './confirmar-estado.tsx'
import { useChangeOrderStatus } from './orden-acciones.ts'

const ABIERTOS: EstadoOrden[] = [...ESTADOS_ABIERTOS]

/**
 * Lee los estados del filtro: sin parámetro son los abiertos; `todos` quita el filtro.
 *
 * @param valor - Parámetro `estados` de la URL.
 * @returns Los estados elegidos.
 */
function parseStatuses(valor: string | null): EstadoOrden[] {
  if (valor === null) return ABIERTOS
  if (valor === 'todos') return []
  return valor.split(',').filter((e): e is EstadoOrden => (ESTADOS_ORDEN as readonly string[]).includes(e))
}

/**
 * Pantalla del listado de órdenes: búsqueda, filtros, tabla en escritorio y tarjetas en celular, con el cambio de
 * estado en la fila.
 *
 * @returns La pantalla.
 */
export function OrdenesPage() {
  const perfil = useOutletContext<PerfilPropio>()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [busqueda, setBusqueda] = useState(params.get('q') ?? '')
  const [hojaFiltros, setHojaFiltros] = useState(false)
  const [finalizar, setFinalizar] = useState<OrdenResumen | null>(null)
  const cambiarEstado = useChangeOrderStatus()
  const [errorEstado, setErrorEstado] = useState<string | null>(null)

  const pagina = Number(params.get('pagina') ?? 1)
  const tamano = Number(params.get('tamano') ?? 10)
  const estados = parseStatuses(params.get('estados'))
  const porDefecto = params.get('estados') === null
  const numero = (clave: string) => (params.get(clave) ? Number(params.get(clave)) : undefined)
  const filtros = {
    pagina,
    tamano,
    busqueda: params.get('q') ?? undefined,
    estados: estados.length ? estados : undefined,
    clienteId: numero('clienteId'),
    vehiculoId: numero('vehiculoId'),
    marcaId: numero('marcaId'),
    desde: params.get('desde') ?? undefined,
    hasta: params.get('hasta') ?? undefined,
    mias: params.get('mias') === '1',
  }
  const consulta = useQuery({ queryKey: ['ordenes', filtros], queryFn: () => fetchOrders(filtros), placeholderData: keepPreviousData })
  const esTecnico = perfil.rol.nombre !== 'Administrador'
  const puedeCambiar = hasPermission(perfil, 'ORDENES_SERVICIO:CAMBIAR_ESTADO')

  /**
   * Cambia parámetros de la URL y vuelve a la primera página.
   *
   * @param cambios - Parámetros nuevos; `undefined` los quita.
   * @param conservarPagina - Si no se reinicia la página.
   */
  function updateParams(cambios: Record<string, string | undefined>, conservarPagina = false) {
    const siguiente = new URLSearchParams(params)
    for (const [clave, valor] of Object.entries(cambios)) {
      if (valor === undefined) siguiente.delete(clave)
      else siguiente.set(clave, valor)
    }
    if (!conservarPagina) siguiente.delete('pagina')
    setParams(siguiente, { replace: true })
  }

  useEffect(() => {
    const id = setTimeout(() => {
      if ((params.get('q') ?? '') !== busqueda.trim()) updateParams({ q: busqueda.trim() || undefined })
    }, 350)
    return () => clearTimeout(id)
  })

  /**
   * Aplica el filtro de estados.
   *
   * @param valor - Estados elegidos.
   */
  function setStatuses(valor: EstadoOrden[]) {
    const iguales = valor.length === ABIERTOS.length && ABIERTOS.every((e) => valor.includes(e))
    updateParams({ estados: iguales ? undefined : valor.length ? valor.join(',') : 'todos' })
  }

  /**
   * Aplica un filtro con búsqueda (cliente, vehículo o marca).
   *
   * @param clave - Parámetro del id.
   * @param opcion - Opción elegida o `undefined`.
   */
  function setSearchable(clave: 'clienteId' | 'vehiculoId' | 'marcaId', opcion: OpcionFiltro | undefined) {
    updateParams({ [clave]: opcion ? String(opcion.id) : undefined, [`${clave}T`]: opcion?.texto })
  }

  /**
   * Cambia el estado desde la fila; finalizar pide confirmación.
   *
   * @param orden - Orden de la fila.
   * @param estado - Estado elegido.
   */
  function changeRowStatus(orden: OrdenResumen, estado: EstadoOrden) {
    setErrorEstado(null)
    if (estado === 'FINALIZADA') return setFinalizar(orden)
    if (estado === 'CANCELADA') return navigate(`/ordenes/${orden.numeroOrden}?accion=cancelar`)
    cambiarEstado.mutate({ numero: orden.numeroOrden, estado }, { onError: (e) => setErrorEstado(getErrorMessage(e)) })
  }

  const etiquetaEstado = porDefecto ? 'Abiertas' : estados.length === 0 ? 'Todos los estados' : estados.length === 1 ? ESTADO_ORDEN_UI[estados[0] as EstadoOrden].texto : `${estados.length} estados`
  const tags: { texto: string; quitar: () => void }[] = []
  if (!porDefecto) tags.push({ texto: `Estado: ${etiquetaEstado}`, quitar: () => updateParams({ estados: undefined }) })
  for (const [clave, nombre] of [['clienteId', 'Cliente'], ['vehiculoId', 'Vehículo'], ['marcaId', 'Marca']] as const) {
    if (params.get(clave)) tags.push({ texto: `${nombre}: ${params.get(`${clave}T`) ?? params.get(clave)}`, quitar: () => setSearchable(clave, undefined) })
  }
  if (filtros.desde || filtros.hasta) {
    tags.push({ texto: `Recepción: ${filtros.desde ? formatDate(`${filtros.desde}T12:00:00Z`) : '…'} – ${filtros.hasta ? formatDate(`${filtros.hasta}T12:00:00Z`) : '…'}`, quitar: () => updateParams({ desde: undefined, hasta: undefined }) })
  }
  if (filtros.mias) tags.push({ texto: 'Mis órdenes', quitar: () => updateParams({ mias: undefined }) })

  const panelFiltros = (enHoja: boolean) => {
    const envolver = (titulo: string, texto: string, activo: boolean, contenido: (cerrar: () => void) => React.ReactNode) =>
      enHoja ? (
        <details className="card" style={{ padding: '4px 0' }}>
          <summary className="row b" style={{ padding: '12px 16px', cursor: 'pointer', justifyContent: 'space-between' }}>
            {titulo}
            <span className="t2 small">{activo ? texto : ''}</span>
          </summary>
          {contenido(() => undefined)}
        </details>
      ) : (
        <FilterChip titulo={titulo} texto={activo ? texto : titulo} activo={activo}>
          {contenido}
        </FilterChip>
      )
    return (
      <>
        {envolver('Estado', etiquetaEstado, true, () => <StatusFilter valor={estados} onChange={setStatuses} />)}
        {envolver('Cliente', params.get('clienteIdT') ?? '', Boolean(params.get('clienteId')), (cerrar) => (
          <SearchableFilter tipo="cliente" valor={filtros.clienteId} onChange={(o) => { setSearchable('clienteId', o); cerrar() }} />
        ))}
        {envolver('Vehículo', params.get('vehiculoIdT') ?? '', Boolean(params.get('vehiculoId')), (cerrar) => (
          <SearchableFilter tipo="vehiculo" valor={filtros.vehiculoId} onChange={(o) => { setSearchable('vehiculoId', o); cerrar() }} />
        ))}
        {envolver('Marca', params.get('marcaIdT') ?? '', Boolean(params.get('marcaId')), (cerrar) => (
          <SearchableFilter tipo="marca" valor={filtros.marcaId} onChange={(o) => { setSearchable('marcaId', o); cerrar() }} />
        ))}
        {envolver('Fecha de recepción', 'Con rango', Boolean(filtros.desde || filtros.hasta), (cerrar) => (
          <DateFilter desde={filtros.desde} hasta={filtros.hasta} onChange={(desde, hasta) => { updateParams({ desde, hasta }); cerrar() }} />
        ))}
      </>
    )
  }

  const datos = consulta.data
  const titulo = porDefecto && tags.length === 0 && !filtros.busqueda ? 'Órdenes abiertas' : 'Órdenes de servicio'

  const selectorEstado = (orden: OrdenResumen) => {
    const abierta = (ESTADOS_ABIERTOS as readonly string[]).includes(orden.estado)
    if (!abierta || !puedeCambiar) return <OrderStatusBadge estado={orden.estado} />
    const ui = ESTADO_ORDEN_UI[orden.estado]
    return (
      <span className={`stsel ${ui.cls} lift`}>
        <select aria-label={`Estado de la orden ${orden.numeroOrden}`} value={orden.estado} onChange={(e) => changeRowStatus(orden, e.target.value as EstadoOrden)} disabled={cambiarEstado.isPending}>
          {ESTADOS_ORDEN.map((estado) => (
            <option key={estado} value={estado}>{ESTADO_ORDEN_UI[estado].texto}</option>
          ))}
        </select>
        <span className="stsel-chev"><ChevronDown className="i i16" /></span>
      </span>
    )
  }

  return (
    <main className="pg">
      <div className="pg-h">
        <div>
          <h2>{titulo}</h2>
          <p className="sub num">{datos ? `${formatNumber(datos.total)} ${datos.total === 1 ? 'orden' : 'órdenes'}` : ' '}</p>
        </div>
        {hasPermission(perfil, 'ORDENES_SERVICIO:CREAR') && (
          <Link to="/ordenes/registrar" className="btn btn-p dsk">
            <Plus className="i i18" />
            Registrar orden
          </Link>
        )}
      </div>

      <section className="card" aria-label="Buscar y filtrar órdenes" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row wrap" style={{ gap: 10 }}>
          <div style={{ position: 'relative', flex: '1 1 100%', minWidth: 0 }}>
            <label htmlFor="buscar" className="sr">Buscar órdenes</label>
            <span className="ico-in"><Search className="i i18" /></span>
            <input id="buscar" type="search" className="inp pl" placeholder="Buscar por número de orden, cliente o placa" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          </div>
          <div className="dsk row wrap" style={{ gap: 10 }}>{panelFiltros(false)}</div>
          {esTecnico && (
            <button type="button" className="chip" role="switch" aria-checked={filtros.mias} onClick={() => updateParams({ mias: filtros.mias ? undefined : '1' })}>
              <span className={`sw ${filtros.mias ? 'sw-on' : ''}`} aria-hidden="true" />
              Mis órdenes
            </button>
          )}
          <button type="button" className="chip mob" onClick={() => setHojaFiltros(true)}>
            <Filter className="i i18" />
            Filtros{tags.length ? ` (${tags.length})` : ''}
          </button>
        </div>
        {tags.length > 0 && (
          <div className="row wrap" style={{ gap: 8 }}>
            {tags.map((tag) => (
              <span key={tag.texto} className="tag" style={{ height: 'auto', minHeight: 32, padding: '0 4px 0 12px' }}>
                <span className="brk">{tag.texto}</span>
                <button type="button" className="ibtn" style={{ width: 28, height: 28 }} aria-label={`Quitar ${tag.texto}`} onClick={tag.quitar}>
                  <X className="i i16" />
                </button>
              </span>
            ))}
            <button type="button" className="lnk" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Limpiar todo</button>
          </div>
        )}
      </section>

      {errorEstado && <Note tono="e">{errorEstado}</Note>}

      <section className="card" aria-label="Órdenes">
        {consulta.isPending ? (
          <p className="spin">Cargando órdenes…</p>
        ) : consulta.error ? (
          <EmptyState titulo="No se pudieron cargar las órdenes" texto={getErrorMessage(consulta.error)} />
        ) : datos && datos.registros.length === 0 ? (
          <EmptyState
            titulo="No hay órdenes que coincidan"
            texto="Prueba con otra búsqueda o quita algunos filtros."
            accion={tags.length > 0 || filtros.busqueda ? <button type="button" className="btn btn-s" onClick={() => { setBusqueda(''); setParams(new URLSearchParams(), { replace: true }) }}>Limpiar filtros</button> : undefined}
          />
        ) : (
          datos && (
            <>
              <div className="tw dsk">
                <div className="trow thead" role="row">
                  <div>N.º de orden</div><div>Recepción</div><div>Cliente</div><div>Placa</div><div>Técnico asignado</div><div>Estado</div><div className="r">Total</div><div className="r">Saldo</div><div><span className="sr">Ver detalle</span></div>
                </div>
                {datos.registros.map((orden) => (
                  <div key={orden.id} className="trow tbody-row" role="row">
                    <div><Link to={`/ordenes/${orden.numeroOrden}`} className="row-a b num nw" style={{ textDecoration: 'none' }}>{orden.numeroOrden}</Link></div>
                    <div className="num small">{formatDateTime(orden.fechaRecepcion)}</div>
                    <div className="col"><span className="b brk">{orden.cliente.nombre}</span><span className="t2 small num">CC {orden.cliente.identificacion}</span></div>
                    <div className="col" style={{ gap: 4 }}><span className="placa">{orden.vehiculo.placa}</span><span className="veh small t2"><BrandMark nombre={orden.vehiculo.marca.nombre} /><span className="brk">{orden.vehiculo.linea}</span></span></div>
                    <div className="brk">{orden.tecnicoAsignado.nombre}</div>
                    <div>{selectorEstado(orden)}</div>
                    <div className="r num b">{formatMoney(orden.total)}</div>
                    <div className="r num" style={{ color: orden.saldo > 0 ? 'var(--error)' : undefined, fontWeight: 600 }}>{formatMoney(orden.saldo)}</div>
                    <div><ChevronRight className="i t3" /></div>
                  </div>
                ))}
              </div>
              <div className="mob cards" style={{ padding: 12 }}>
                {datos.registros.map((orden) => (
                  <article key={orden.id} className="card mcard">
                    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div className="col">
                        <Link to={`/ordenes/${orden.numeroOrden}`} className="row-a b num" style={{ fontSize: 17, textDecoration: 'none' }}>{orden.numeroOrden}</Link>
                        <span className="t2 small num">{formatDateTime(orden.fechaRecepcion)}</span>
                      </div>
                      <span className="placa">{orden.vehiculo.placa}</span>
                    </div>
                    <div className="col">
                      <span className="b brk">{orden.cliente.nombre}</span>
                      <span className="t2 small brk">{orden.vehiculo.marca.nombre} {orden.vehiculo.linea} · {orden.tecnicoAsignado.nombre}</span>
                    </div>
                    <div>{selectorEstado(orden)}</div>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="small t2">Total <b className="num" style={{ color: 'var(--text)' }}>{formatMoney(orden.total)}</b></span>
                      <span className="small t2">Saldo <b className="num" style={{ color: orden.saldo > 0 ? 'var(--error)' : 'var(--text)' }}>{formatMoney(orden.saldo)}</b></span>
                    </div>
                  </article>
                ))}
              </div>
              <Pager pagina={datos.pagina} tamano={datos.tamano} total={datos.total} onPage={(p) => updateParams({ pagina: String(p) }, true)} onSize={(t) => updateParams({ tamano: String(t) })} />
            </>
          )
        )}
      </section>

      {hojaFiltros && (
        <>
          <div className="ov" onClick={() => setHojaFiltros(false)} />
          <div className="sheet" role="dialog" aria-label="Filtros">
            <div className="row" style={{ justifyContent: 'space-between', padding: '4px 0 8px' }}>
              <p className="m0 b" style={{ fontSize: 17 }}>Filtros</p>
              <button type="button" className="ibtn" aria-label="Cerrar" onClick={() => setHojaFiltros(false)}><X className="i" /></button>
            </div>
            <div className="col" style={{ gap: 10 }}>{panelFiltros(true)}</div>
            <button type="button" className="btn btn-k" style={{ width: '100%', marginTop: 16 }} onClick={() => setHojaFiltros(false)}>Ver resultados</button>
          </div>
        </>
      )}

      {finalizar && <FinalizeOrderDialog orden={finalizar} onClose={() => setFinalizar(null)} />}
    </main>
  )
}
