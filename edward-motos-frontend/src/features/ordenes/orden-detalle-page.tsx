import { useState } from 'react'
import { Link, useOutletContext, useParams, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Ban,
  Bike,
  Camera,
  ChevronDown,
  Copy,
  History,
  Lock,
  Package,
  Pencil,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Trash2,
  User,
  Wrench,
} from 'lucide-react'
import {
  ESTADOS_ABIERTOS,
  ESTADOS_PROCEDIMIENTO,
  type EstadoProcedimiento,
  type OrdenDetalle,
  type PerfilPropio,
} from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { ESTADO_PROCEDIMIENTO_UI, formatDateTime, formatMoney, formatNumber, formatStatus } from '@/lib/formato.ts'
import { useToast } from '@/lib/toast-context.ts'
import { BrandMark, EmptyState, Note, OrderStatusBadge } from '@/components/app/ui.tsx'
import { hasPermission } from '@/features/autenticacion/auth.api.ts'
import { changeProcedureStatus, fetchOrder, setLaborCost } from './orden.api.ts'
import {
  CancelOrderDialog,
  ChangeStatusDialog,
  DeleteValueDialog,
  EditOrderDialog,
  OrderValueDialog,
  type ElementoValor,
} from './dialogos-orden.tsx'

const PASOS = ['RECIBIDA', 'EN_PROCESO', 'LISTA_PARA_ENTREGA', 'FINALIZADA'] as const

/**
 * Línea de tiempo de los cuatro estados del flujo normal.
 *
 * @param props - Orden.
 * @returns La línea de tiempo.
 */
function StatusTimeline({ orden }: { orden: OrdenDetalle }) {
  const actual = orden.estado === 'CANCELADA' ? -1 : PASOS.indexOf(orden.estado)
  const fechaDe = (estado: string) => {
    if (estado === 'RECIBIDA') return orden.fechaRecepcion
    return orden.historial.find((c) => c.tipo === 'ORDEN' && c.estadoNuevo === estado)?.fecha
  }
  return (
    <section className="card sec" aria-label="Avance de la orden">
      <div className="tl">
        {PASOS.map((paso, indice) => {
          const fecha = indice <= actual ? fechaDe(paso) : undefined
          return (
            <div key={paso} className="tl-step">
              <div className={`tl-bar ${indice <= actual ? 'tl-bar-on' : ''}`} />
              <span className={`small ${indice === actual ? 'b' : 't2'}`}>{formatStatus(paso)}</span>
              <span className="t3 small num">{fecha ? formatDateTime(fecha) : '—'}</span>
            </div>
          )
        })}
      </div>
      {orden.estado === 'CANCELADA' && <Note tono="i">La orden se canceló{orden.motivoCancelacion ? `: ${orden.motivoCancelacion}` : '.'}</Note>}
    </section>
  )
}

/**
 * Historial de cambios de estado de la orden y de sus procedimientos, paginado de a 10.
 *
 * @param props - Orden.
 * @returns La tarjeta del historial.
 */
function OrderHistory({ orden }: { orden: OrdenDetalle }) {
  const [pagina, setPagina] = useState(1)
  const total = orden.historial.length
  const paginas = Math.max(1, Math.ceil(total / 10))
  const visibles = orden.historial.slice((pagina - 1) * 10, pagina * 10)
  return (
    <section className="card" aria-label="Historial de cambios">
      <div className="sec" style={{ paddingBottom: 12 }}>
        <h3 className="sec-t"><History className="i" />Historial de cambios</h3>
      </div>
      {total === 0 ? (
        <EmptyState titulo="Sin cambios todavía" texto="Aquí aparecen los cambios de estado de la orden y de sus procedimientos." />
      ) : (
        <>
          <div className="tw dsk">
            <div className="hgrid thead"><div>Fecha</div><div>Cambio</div><div>Estado anterior</div><div>Estado nuevo</div><div>Usuario</div><div>Motivo</div></div>
            {visibles.map((cambio, i) => (
              <div key={`${cambio.fecha}-${i}`} className="hgrid tbody-row">
                <div className="num small">{formatDateTime(cambio.fecha)}</div>
                <div className="brk">{cambio.tipo === 'ORDEN' ? 'Estado de la orden' : `Procedimiento: ${cambio.procedimiento}`}</div>
                <div>{formatStatus(cambio.estadoAnterior)}</div>
                <div className="b">{formatStatus(cambio.estadoNuevo)}</div>
                <div className="brk">{cambio.usuario}</div>
                <div className="brk t2">{cambio.motivo ?? '—'}</div>
              </div>
            ))}
          </div>
          <div className="mob cards" style={{ padding: '0 16px 16px' }}>
            {visibles.map((cambio, i) => (
              <div key={`${cambio.fecha}-${i}`} className="col" style={{ borderTop: '1px solid var(--border)', paddingTop: 10, gap: 2 }}>
                <span className="b brk">{cambio.tipo === 'ORDEN' ? 'Estado de la orden' : cambio.procedimiento}</span>
                <span className="small">{formatStatus(cambio.estadoAnterior)} → <b>{formatStatus(cambio.estadoNuevo)}</b></span>
                <span className="t2 small brk">{formatDateTime(cambio.fecha)} · {cambio.usuario}</span>
                {cambio.motivo && <span className="t2 small brk">Motivo: {cambio.motivo}</span>}
              </div>
            ))}
          </div>
          {paginas > 1 && (
            <div className="pgr">
              <span className="t2 small num">Página {pagina} de {paginas}</span>
              <div className="row">
                <button type="button" className="btn btn-s" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</button>
                <button type="button" className="btn btn-s" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/**
 * Pantalla del detalle de una orden: estado, procedimientos, repuestos, cobros, resumen de cobro, datos del
 * cliente y del vehículo, e historial.
 *
 * @returns La pantalla.
 */
export function OrdenDetallePage() {
  const { numero = '' } = useParams()
  const perfil = useOutletContext<PerfilPropio>()
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const showToast = useToast()
  const consulta = useQuery({ queryKey: ['orden', numero], queryFn: () => fetchOrder(numero) })
  const [dialogo, setDialogo] = useState<'editar' | 'estado' | null>(null)
  const [elemento, setElemento] = useState<ElementoValor | null>(null)
  const [eliminar, setEliminar] = useState<ElementoValor | null>(null)
  const [manoDeObra, setManoDeObra] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cancelando = params.get('accion') === 'cancelar'

  /**
   * Guarda el detalle actualizado en la caché.
   *
   * @param orden - Detalle.
   */
  function storeOrder(orden: OrdenDetalle) {
    queryClient.setQueryData(['orden', orden.numeroOrden], orden)
    void queryClient.invalidateQueries({ queryKey: ['ordenes'] })
  }
  const cambiarProcedimiento = useMutation({
    mutationFn: ({ itemId, estado }: { itemId: string; estado: EstadoProcedimiento }) => changeProcedureStatus(numero, itemId, estado),
    onSuccess: storeOrder,
    onError: (e) => setError(getErrorMessage(e)),
  })
  const guardarManoDeObra = useMutation({
    mutationFn: (valor: number | null) => setLaborCost(numero, valor),
    onSuccess: (orden) => {
      storeOrder(orden)
      setManoDeObra(null)
      showToast('Se guardó la mano de obra.')
    },
    onError: (e) => setError(getErrorMessage(e)),
  })

  if (consulta.isPending) return <main className="pg"><p className="spin">Cargando la orden…</p></main>
  if (consulta.error) {
    return (
      <main className="pg">
        <Link to="/ordenes" className="btn btn-g migas"><ArrowLeft className="i i18" />Órdenes</Link>
        <section className="card"><EmptyState titulo="No se pudo abrir la orden" texto={getErrorMessage(consulta.error)} /></section>
      </main>
    )
  }
  const orden = consulta.data
  const abierta = (ESTADOS_ABIERTOS as readonly string[]).includes(orden.estado)
  const conValores = orden.estado === 'EN_PROCESO' || orden.estado === 'LISTA_PARA_ENTREGA'
  const puede = {
    editar: abierta && hasPermission(perfil, 'ORDENES_SERVICIO:EDITAR'),
    estado: abierta && hasPermission(perfil, 'ORDENES_SERVICIO:CAMBIAR_ESTADO'),
    cancelar: abierta && hasPermission(perfil, 'ORDENES_SERVICIO:CANCELAR'),
    repuestos: conValores && hasPermission(perfil, 'ORDENES_SERVICIO:GESTIONAR_REPUESTOS'),
    cobros: conValores && hasPermission(perfil, 'ORDENES_SERVICIO:EDITAR'),
  }
  const totalRepuestos = orden.repuestosUtilizados.reduce((suma, r) => suma + r.cantidad * r.valorUnitario, 0)
  const totalCobros = orden.cobrosServicioTecnico.reduce((suma, c) => suma + c.valor, 0)
  const cerrarCancelar = () => {
    const siguiente = new URLSearchParams(params)
    siguiente.delete('accion')
    setParams(siguiente, { replace: true })
  }
  const notaValores = !conValores && abierta ? <Note tono="i">Los valores se registran cuando la orden está En proceso o Lista para entrega.</Note> : null

  /**
   * Copia un teléfono al portapapeles.
   *
   * @param telefono - Número.
   */
  function copyPhone(telefono: string) {
    void navigator.clipboard?.writeText(telefono).then(() => showToast('Se copió el teléfono.'))
  }

  const telefono = (numeroTel: string) => (
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <span className="num b">{numeroTel}</span>
      <span className="row" style={{ gap: 0 }}>
        <button type="button" className="ibtn tip" data-tip="Copiar" aria-label={`Copiar ${numeroTel}`} onClick={() => copyPhone(numeroTel)}><Copy className="i i18" /></button>
        <a href={`tel:+57${numeroTel}`} className="ibtn tip tip-r" data-tip="Llamar" aria-label={`Llamar a ${numeroTel}`}><Phone className="i i18" /></a>
      </span>
    </div>
  )

  return (
    <main className="pg">
      <div className="col" style={{ gap: 6 }}>
        <Link to="/ordenes" className="btn btn-g migas"><ArrowLeft className="i i18" />Órdenes</Link>
        <div className="pg-h">
          <div className="col" style={{ gap: 6 }}>
            <div className="row wrap" style={{ gap: 12 }}>
              <h2 className="num">{orden.numeroOrden}</h2>
              <OrderStatusBadge estado={orden.estado} grande />
            </div>
            <p className="sub m0 brk">Recibida el {formatDateTime(orden.fechaRecepcion)} · Registrada por {orden.creadoPor.nombre}</p>
          </div>
          {abierta && (puede.editar || puede.estado || puede.cancelar) && (
            <div className="acts">
              {puede.cancelar && <button type="button" className="btn btn-d" onClick={() => setParams({ accion: 'cancelar' }, { replace: true })}><Ban className="i i18" />Cancelar orden</button>}
              {puede.editar && <button type="button" className="btn btn-s" onClick={() => setDialogo('editar')}><Pencil className="i i18" />Editar</button>}
              {puede.estado && <button type="button" className="btn btn-p full" onClick={() => setDialogo('estado')}><RefreshCw className="i i18" />Cambiar estado</button>}
            </div>
          )}
        </div>
      </div>

      {!abierta && (
        <div className="lock"><Lock className="i i18" />Esta orden está cerrada: solo se puede consultar.</div>
      )}
      {error && <Note tono="e">{error}</Note>}

      <div className="det">
        <div className="col" style={{ gap: 20 }}>
          <StatusTimeline orden={orden} />

          <section className="card sec" aria-label="Procedimientos">
            <div className="sec-h"><h3 className="sec-t"><Wrench className="i" />Procedimientos</h3><span className="t2 small">{orden.procedimientos.length - orden.procedimientos.filter((p) => p.estado !== 'FINALIZADO').length} de {orden.procedimientos.length} finalizados</span></div>
            <div className="col" style={{ gap: 8 }}>
              {orden.procedimientos.map((p) => {
                const ui = ESTADO_PROCEDIMIENTO_UI[p.estado]
                return (
                  <div key={p.id} className="row wrap" style={{ justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid var(--border)' }}>
                    <span className="col grow"><span className="b brk">{p.nombre}</span>{p.tipo === 'OTRO' && <span className="t2 small">Otro</span>}</span>
                    {puede.estado ? (
                      <span className={`stsel ${ui.cls}`}>
                        <select aria-label={`Estado de ${p.nombre}`} value={p.estado} disabled={cambiarProcedimiento.isPending} onChange={(e) => { setError(null); cambiarProcedimiento.mutate({ itemId: p.id, estado: e.target.value as EstadoProcedimiento }) }}>
                          {ESTADOS_PROCEDIMIENTO.map((estado) => <option key={estado} value={estado}>{ESTADO_PROCEDIMIENTO_UI[estado].texto}</option>)}
                        </select>
                        <span className="stsel-chev"><ChevronDown className="i i16" /></span>
                      </span>
                    ) : (
                      <span className={`st ${ui.cls}`}>{ui.texto}</span>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          <section className="card sec" aria-label="Repuestos utilizados">
            <div className="sec-h">
              <h3 className="sec-t"><Package className="i" />Repuestos utilizados</h3>
              {puede.repuestos && <button type="button" className="btn btn-s" onClick={() => setElemento({ lista: 'repuestos', nombre: '', valor: '' })}><Plus className="i i18" />Agregar repuesto</button>}
            </div>
            {!hasPermission(perfil, 'ORDENES_SERVICIO:GESTIONAR_REPUESTOS') && <Note tono="i">Puedes consultar los repuestos. Solo el administrador los agrega o modifica.</Note>}
            {hasPermission(perfil, 'ORDENES_SERVICIO:GESTIONAR_REPUESTOS') && notaValores}
            {orden.repuestosUtilizados.length === 0 ? (
              <p className="t2 m0">No hay repuestos registrados.</p>
            ) : (
              <div className="tw">
                <div className="rgrid rhead" style={{ minWidth: 560 }}><div>Repuesto</div><div className="r">Cantidad</div><div className="r">Valor unitario</div><div className="r">Valor</div><div /></div>
                {orden.repuestosUtilizados.map((r) => (
                  <div key={r.id} className="rgrid rrow" style={{ minWidth: 560 }}>
                    <div className="brk">{r.nombre}</div>
                    <div className="r num">{formatNumber(r.cantidad)}</div>
                    <div className="r num">{formatMoney(r.valorUnitario)}</div>
                    <div className="r num b">{formatMoney(r.cantidad * r.valorUnitario)}</div>
                    <div className="row" style={{ gap: 0, justifyContent: 'flex-end' }}>
                      {puede.repuestos && (
                        <>
                          <button type="button" className="ibtn" aria-label={`Editar ${r.nombre}`} onClick={() => setElemento({ lista: 'repuestos', id: r.id, nombre: r.nombre, cantidad: r.cantidad, valor: r.valorUnitario })}><Pencil className="i i18" /></button>
                          <button type="button" className="ibtn ibtn-del" aria-label={`Eliminar ${r.nombre}`} onClick={() => setEliminar({ lista: 'repuestos', id: r.id, nombre: r.nombre, valor: 0 })}><Trash2 className="i i18" /></button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card sec" aria-label="Mano de obra y cobros">
            <div className="sec-h">
              <h3 className="sec-t"><Receipt className="i" />Mano de obra y cobros</h3>
              {puede.cobros && <button type="button" className="btn btn-s" onClick={() => setElemento({ lista: 'cobros', nombre: '', valor: '' })}><Plus className="i i18" />Agregar cobro</button>}
            </div>
            {hasPermission(perfil, 'ORDENES_SERVICIO:EDITAR') && notaValores}
            <div className="frm">
              <div className="fld grow">
                <label htmlFor="mano" className="lbl">Mano de obra</label>
                <input
                  id="mano"
                  className="inp num"
                  inputMode="numeric"
                  disabled={!puede.cobros}
                  value={manoDeObra ?? (orden.manoDeObra ? String(orden.manoDeObra) : '')}
                  placeholder="Sin valor"
                  onChange={(e) => setManoDeObra(e.target.value)}
                />
              </div>
              {puede.cobros && manoDeObra !== null && (
                <button
                  type="button"
                  className="btn btn-k"
                  style={{ alignSelf: 'flex-end' }}
                  disabled={guardarManoDeObra.isPending}
                  onClick={() => {
                    const limpio = manoDeObra.replace(/[.\s$]/g, '')
                    const valor = limpio === '' ? null : Number(limpio)
                    if (valor !== null && (!Number.isInteger(valor) || valor <= 0)) return setError('La mano de obra debe ser un número entero mayor que 0.')
                    setError(null)
                    guardarManoDeObra.mutate(valor)
                  }}
                >
                  Guardar
                </button>
              )}
            </div>
            <p className="k">Cobros de servicio técnico</p>
            {orden.cobrosServicioTecnico.length === 0 ? (
              <p className="t2 m0">No hay cobros registrados.</p>
            ) : (
              orden.cobrosServicioTecnico.map((c) => (
                <div key={c.id} className="row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  <span className="brk grow">{c.nombre}</span>
                  <span className="num b">{formatMoney(c.valor)}</span>
                  {puede.cobros && (
                    <span className="row" style={{ gap: 0 }}>
                      <button type="button" className="ibtn" aria-label={`Editar ${c.nombre}`} onClick={() => setElemento({ lista: 'cobros', id: c.id, nombre: c.nombre, valor: c.valor })}><Pencil className="i i18" /></button>
                      <button type="button" className="ibtn ibtn-del" aria-label={`Eliminar ${c.nombre}`} onClick={() => setEliminar({ lista: 'cobros', id: c.id, nombre: c.nombre, valor: 0 })}><Trash2 className="i i18" /></button>
                    </span>
                  )}
                </div>
              ))
            )}
          </section>

          <section className="card sec" aria-label="Evidencias">
            <h3 className="sec-t"><Camera className="i" />Evidencias</h3>
            <div className="lock"><Camera className="i i18" />Las fotos y archivos de evidencia no están disponibles en esta versión.</div>
          </section>
        </div>

        <aside className="col side" style={{ gap: 20 }}>
          <section className="card sec" aria-label="Resumen de cobro">
            <h3 className="sec-t"><Receipt className="i" />Resumen de cobro</h3>
            <dl className="dl">
              <div><dt>Repuestos</dt><dd className="num">{formatMoney(totalRepuestos)}</dd></div>
              <div><dt>Mano de obra</dt><dd className="num">{formatMoney(orden.manoDeObra)}</dd></div>
              <div><dt>Cobros de servicio técnico</dt><dd className="num">{formatMoney(totalCobros)}</dd></div>
              <div className="total-row"><dt className="b" style={{ color: 'var(--text)' }}>Total</dt><dd className="num">{formatMoney(orden.total)}</dd></div>
              <div><dt>Abono inicial</dt><dd className="num">− {formatMoney(orden.abonoInicial)}</dd></div>
            </dl>
            <div className="total-row">
              <p className="k">Saldo</p>
              <p className="m0 num big" style={{ color: orden.saldo > 0 ? 'var(--error)' : undefined }}>{formatMoney(orden.saldo)}</p>
              {orden.saldo < 0 && <p className="help">El abono supera el total: hay que devolver {formatMoney(-orden.saldo)}.</p>}
            </div>
          </section>

          <section className="card sec" aria-label="Datos de la orden">
            <h3 className="sec-t">Datos de la orden</h3>
            <dl className="dl">
              <div><dt>Kilometraje</dt><dd className="num">{formatNumber(orden.kilometraje)} km</dd></div>
              <div><dt>Técnico asignado</dt><dd className="brk">{orden.tecnicoAsignado.nombre}</dd></div>
              <div><dt>Registrada por</dt><dd className="brk">{orden.creadoPor.nombre}</dd></div>
              {orden.fechaFinalizacion && <div><dt>Finalizada</dt><dd className="num">{formatDateTime(orden.fechaFinalizacion)}</dd></div>}
            </dl>
          </section>

          <section className="card sec" aria-label="Cliente">
            <div className="sec-h">
              <h3 className="sec-t"><User className="i" />Cliente</h3>
              {hasPermission(perfil, 'CLIENTES:VER') && <Link to={`/clientes/${orden.cliente.id}`} className="lnk">Ver cliente</Link>}
            </div>
            <div className="col"><span className="b brk">{orden.cliente.nombre}</span><span className="t2 small num">CC {orden.cliente.identificacion}</span></div>
            {telefono(orden.cliente.telefonoPrincipal)}
            {orden.cliente.telefonoSecundario && telefono(orden.cliente.telefonoSecundario)}
            <p className="help">Datos tal como estaban el día de la recepción.</p>
          </section>

          <section className="card sec" aria-label="Vehículo">
            <div className="sec-h">
              <h3 className="sec-t"><Bike className="i" />Vehículo</h3>
              {hasPermission(perfil, 'VEHICULOS:VER') && <Link to={`/vehiculos/${orden.vehiculo.id}`} className="lnk">Ver vehículo</Link>}
            </div>
            <div className="row" style={{ gap: 12 }}>
              <BrandMark nombre={orden.vehiculo.marca.nombre} grande />
              <div className="col"><span className="placa" style={{ alignSelf: 'flex-start' }}>{orden.vehiculo.placa}</span><span className="t2 small brk">{orden.vehiculo.marca.nombre} {orden.vehiculo.linea}</span></div>
            </div>
            <dl className="dl">
              <div><dt>Modelo</dt><dd className="num">{orden.vehiculo.modelo}</dd></div>
              <div><dt>Cilindraje</dt><dd className="num">{formatNumber(orden.vehiculo.cilindraje)} cc</dd></div>
            </dl>
          </section>
        </aside>
      </div>

      <OrderHistory orden={orden} />

      {dialogo === 'editar' && <EditOrderDialog orden={orden} onClose={() => setDialogo(null)} />}
      {dialogo === 'estado' && <ChangeStatusDialog orden={orden} onClose={() => setDialogo(null)} onCancel={() => { setDialogo(null); setParams({ accion: 'cancelar' }, { replace: true }) }} />}
      {cancelando && puede.cancelar && <CancelOrderDialog orden={orden} onClose={cerrarCancelar} />}
      {elemento && <OrderValueDialog orden={orden} elemento={elemento} onClose={() => setElemento(null)} />}
      {eliminar && <DeleteValueDialog orden={orden} elemento={eliminar} onClose={() => setEliminar(null)} />}
    </main>
  )
}
