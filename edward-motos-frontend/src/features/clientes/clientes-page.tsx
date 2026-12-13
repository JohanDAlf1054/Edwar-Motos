import { useEffect, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronRight, Search, UserPlus } from 'lucide-react'
import type { PerfilPropio } from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { formatNumber } from '@/lib/formato.ts'
import { EmptyState, Pager, RecordStatusBadge, SelectInput } from '@/components/app/ui.tsx'
import { hasPermission } from '@/features/autenticacion/auth.api.ts'
import { fetchClients } from './cliente.api.ts'
import { ClientFormDialog } from './cliente-form-dialog.tsx'

/**
 * Pantalla del listado de clientes con búsqueda y filtro de estado.
 *
 * @returns La pantalla.
 */
export function ClientesPage() {
  const perfil = useOutletContext<PerfilPropio>()
  const [params, setParams] = useSearchParams()
  const [busqueda, setBusqueda] = useState(params.get('q') ?? '')
  const [crear, setCrear] = useState(false)
  const estadoParam = params.get('estado')
  const estado: 'ACTIVO' | 'INACTIVO' | undefined = estadoParam === 'ACTIVO' || estadoParam === 'INACTIVO' ? estadoParam : undefined
  const consultaParams = {
    pagina: Number(params.get('pagina') ?? 1),
    tamano: Number(params.get('tamano') ?? 10),
    busqueda: params.get('q') ?? undefined,
    estado,
  }
  const consulta = useQuery({ queryKey: ['clientes', consultaParams], queryFn: () => fetchClients(consultaParams), placeholderData: keepPreviousData })

  /**
   * Cambia parámetros de la URL; sin `conservarPagina` vuelve a la primera.
   *
   * @param cambios - Parámetros nuevos.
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

  const datos = consulta.data
  return (
    <main className="pg">
      <div className="pg-h">
        <div>
          <h2>Clientes</h2>
          <p className="sub num">{datos ? `${formatNumber(datos.total)} ${datos.total === 1 ? 'cliente' : 'clientes'}` : ' '}</p>
        </div>
        {hasPermission(perfil, 'CLIENTES:CREAR') && (
          <button type="button" className="btn btn-p" onClick={() => setCrear(true)}><UserPlus className="i i18" />Registrar cliente</button>
        )}
      </div>

      <section className="card row wrap" style={{ padding: 16, gap: 10 }} aria-label="Buscar clientes">
        <div style={{ position: 'relative', flex: '1 1 320px', minWidth: 0 }}>
          <label htmlFor="buscar-cli" className="sr">Buscar clientes</label>
          <span className="ico-in"><Search className="i i18" /></span>
          <input id="buscar-cli" type="search" className="inp pl" placeholder="Buscar por nombre, identificación o teléfono" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
        <div style={{ flex: '0 1 220px', minWidth: 160 }}>
          <label htmlFor="estado-cli" className="sr">Estado</label>
          <SelectInput id="estado-cli" value={estado ?? ''} onChange={(e) => updateParams({ estado: e.target.value || undefined })}>
            <option value="">Todos los estados</option>
            <option value="ACTIVO">Activos</option>
            <option value="INACTIVO">Inactivos</option>
          </SelectInput>
        </div>
      </section>

      <section className="card" aria-label="Clientes">
        {consulta.isPending ? (
          <p className="spin">Cargando clientes…</p>
        ) : consulta.error ? (
          <EmptyState titulo="No se pudieron cargar los clientes" texto={getErrorMessage(consulta.error)} />
        ) : datos && datos.registros.length === 0 ? (
          <EmptyState titulo="No hay clientes que coincidan" texto="Prueba con otra búsqueda o cambia el filtro." />
        ) : (
          datos && (
            <>
              <div className="tw dsk">
                <div className="trow cgrid thead"><div>Nombre</div><div>Identificación</div><div>Teléfono principal</div><div>Estado</div><div /></div>
                {datos.registros.map((c) => (
                  <div key={c.id} className="trow cgrid tbody-row">
                    <div><Link to={`/clientes/${c.id}`} className="row-a b brk" style={{ textDecoration: 'none' }}>{c.nombre}</Link></div>
                    <div className="num">CC {c.identificacion}</div>
                    <div className="num">{c.telefonoPrincipal}</div>
                    <div><RecordStatusBadge estado={c.estado} /></div>
                    <div><ChevronRight className="i t3" /></div>
                  </div>
                ))}
              </div>
              <div className="mob cards" style={{ padding: 12 }}>
                {datos.registros.map((c) => (
                  <article key={c.id} className="card mcard">
                    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Link to={`/clientes/${c.id}`} className="row-a b brk" style={{ textDecoration: 'none', fontSize: 16 }}>{c.nombre}</Link>
                      <RecordStatusBadge estado={c.estado} />
                    </div>
                    <span className="t2 small num">CC {c.identificacion} · {c.telefonoPrincipal}</span>
                  </article>
                ))}
              </div>
              <Pager pagina={datos.pagina} tamano={datos.tamano} total={datos.total} onPage={(p) => updateParams({ pagina: String(p) }, true)} onSize={(t) => updateParams({ tamano: String(t) })} />
            </>
          )
        )}
      </section>
      {crear && <ClientFormDialog onClose={() => setCrear(false)} />}
    </main>
  )
}
