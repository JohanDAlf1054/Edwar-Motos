import { useEffect, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronRight, Plus, Search } from 'lucide-react'
import type { PerfilPropio } from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { formatNumber } from '@/lib/formato.ts'
import { BrandMark, EmptyState, Pager, SelectInput } from '@/components/app/ui.tsx'
import { hasPermission } from '@/features/autenticacion/auth.api.ts'
import { fetchBrands, fetchVehicles } from './vehiculo.api.ts'
import { VehicleFormDialog } from './vehiculo-form-dialog.tsx'

/**
 * Pantalla del listado de vehículos con búsqueda y filtro de marca.
 *
 * @returns La pantalla.
 */
export function VehiculosPage() {
  const perfil = useOutletContext<PerfilPropio>()
  const [params, setParams] = useSearchParams()
  const [busqueda, setBusqueda] = useState(params.get('q') ?? '')
  const [crear, setCrear] = useState(false)
  const marcas = useQuery({ queryKey: ['marcas'], queryFn: fetchBrands, staleTime: 300_000 })
  const consultaParams = {
    pagina: Number(params.get('pagina') ?? 1),
    tamano: Number(params.get('tamano') ?? 10),
    busqueda: params.get('q') ?? undefined,
    marcaId: params.get('marcaId') ? Number(params.get('marcaId')) : undefined,
  }
  const consulta = useQuery({ queryKey: ['vehiculos', consultaParams], queryFn: () => fetchVehicles(consultaParams), placeholderData: keepPreviousData })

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
          <h2>Vehículos</h2>
          <p className="sub num">{datos ? `${formatNumber(datos.total)} ${datos.total === 1 ? 'vehículo' : 'vehículos'}` : ' '}</p>
        </div>
        {hasPermission(perfil, 'VEHICULOS:CREAR') && <button type="button" className="btn btn-p" onClick={() => setCrear(true)}><Plus className="i i18" />Registrar vehículo</button>}
      </div>

      <section className="card row wrap" style={{ padding: 16, gap: 10 }} aria-label="Buscar vehículos">
        <div style={{ position: 'relative', flex: '1 1 320px', minWidth: 0 }}>
          <label htmlFor="buscar-veh" className="sr">Buscar vehículos</label>
          <span className="ico-in"><Search className="i i18" /></span>
          <input id="buscar-veh" type="search" className="inp pl" placeholder="Buscar por placa, línea o cliente" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
        <div style={{ flex: '0 1 220px', minWidth: 160 }}>
          <label htmlFor="marca-veh" className="sr">Marca</label>
          <SelectInput id="marca-veh" value={params.get('marcaId') ?? ''} onChange={(e) => updateParams({ marcaId: e.target.value || undefined })}>
            <option value="">Todas las marcas</option>
            {marcas.data?.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
          </SelectInput>
        </div>
      </section>

      <section className="card" aria-label="Vehículos">
        {consulta.isPending ? (
          <p className="spin">Cargando vehículos…</p>
        ) : consulta.error ? (
          <EmptyState titulo="No se pudieron cargar los vehículos" texto={getErrorMessage(consulta.error)} />
        ) : datos && datos.registros.length === 0 ? (
          <EmptyState titulo="No hay vehículos que coincidan" texto="Prueba con otra búsqueda o cambia el filtro." />
        ) : (
          datos && (
            <>
              <div className="tw dsk">
                <div className="trow lgrid thead"><div>Placa</div><div>Marca</div><div>Línea</div><div>Modelo</div><div>Cliente</div><div /></div>
                {datos.registros.map((v) => (
                  <div key={v.id} className="trow lgrid tbody-row">
                    <div><Link to={`/vehiculos/${v.id}`} className="row-a placa" style={{ textDecoration: 'none' }}>{v.placa}</Link></div>
                    <div className="veh"><BrandMark nombre={v.marca.nombre} />{v.marca.nombre}</div>
                    <div className="brk">{v.linea}</div>
                    <div className="num">{v.modelo}</div>
                    <div className="brk">{v.cliente.nombre}</div>
                    <div><ChevronRight className="i t3" /></div>
                  </div>
                ))}
              </div>
              <div className="mob cards" style={{ padding: 12 }}>
                {datos.registros.map((v) => (
                  <article key={v.id} className="card mcard">
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <Link to={`/vehiculos/${v.id}`} className="row-a placa" style={{ textDecoration: 'none' }}>{v.placa}</Link>
                      {v.ordenAbierta && <span className="st st-pro">Orden abierta</span>}
                    </div>
                    <span className="veh brk"><BrandMark nombre={v.marca.nombre} />{v.marca.nombre} {v.linea} · {v.modelo}</span>
                    <span className="t2 small brk">{v.cliente.nombre}</span>
                  </article>
                ))}
              </div>
              <Pager pagina={datos.pagina} tamano={datos.tamano} total={datos.total} onPage={(p) => updateParams({ pagina: String(p) }, true)} onSize={(t) => updateParams({ tamano: String(t) })} />
            </>
          )
        )}
      </section>
      {crear && <VehicleFormDialog onClose={() => setCrear(false)} />}
    </main>
  )
}
