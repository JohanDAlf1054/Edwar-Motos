import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Search, X } from 'lucide-react'
import { ESTADOS_ORDEN, type EstadoOrden } from '@edwar-motos/shared'
import { ESTADO_ORDEN_UI, getBogotaDate } from '@/lib/formato.ts'
import { fetchClients } from '@/features/clientes/cliente.api.ts'
import { fetchBrands, fetchVehicles } from '@/features/vehiculos/vehiculo.api.ts'

/**
 * Chip de filtro que abre un panel flotante.
 *
 * @param props - Texto, si está activo y el contenido del panel (recibe la función de cerrar).
 * @returns El chip con su panel.
 */
export function FilterChip({ texto, activo, titulo, children }: { texto: string; activo: boolean; titulo: string; children: (cerrar: () => void) => ReactNode }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className={`chip ${activo ? 'chip-on' : ''}`} aria-haspopup="dialog" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
        {texto}
        <ChevronDown className="i i16" />
      </button>
      {abierto && (
        <>
          <div className="pop-bg" onClick={() => setAbierto(false)} />
          <div className="pop" role="dialog" aria-label={`Filtrar por ${titulo}`}>
            <div className="pop-h">
              <p className="m0 b" style={{ fontSize: 14 }}>{titulo}</p>
              <button type="button" className="ibtn" aria-label="Cerrar filtro" onClick={() => setAbierto(false)} style={{ width: 36, height: 36 }}>
                <X className="i i18" />
              </button>
            </div>
            {children(() => setAbierto(false))}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Lista de casillas de los estados de la orden.
 *
 * @param props - Estados elegidos y función de cambio.
 * @returns La lista.
 */
export function StatusFilter({ valor, onChange }: { valor: EstadoOrden[]; onChange: (estados: EstadoOrden[]) => void }) {
  return (
    <div className="pop-l">
      {ESTADOS_ORDEN.map((estado) => (
        <label key={estado} className="pop-o">
          <input
            type="checkbox"
            checked={valor.includes(estado)}
            onChange={(e) => onChange(e.target.checked ? [...valor, estado] : valor.filter((item) => item !== estado))}
          />
          <span className={`st ${ESTADO_ORDEN_UI[estado].cls}`}>{ESTADO_ORDEN_UI[estado].texto}</span>
        </label>
      ))}
    </div>
  )
}

/** Opción elegida en un filtro con búsqueda. */
export interface OpcionFiltro {
  id: number
  texto: string
}

/**
 * Lista con buscador para elegir un cliente, un vehículo o una marca.
 *
 * @param props - Tipo de lista, opción elegida y función de cambio.
 * @returns La lista.
 */
export function SearchableFilter({
  tipo,
  valor,
  onChange,
}: {
  tipo: 'cliente' | 'vehiculo' | 'marca'
  valor?: number
  onChange: (opcion: OpcionFiltro | undefined) => void
}) {
  const [busqueda, setBusqueda] = useState('')
  const consulta = useQuery({
    queryKey: ['filtro', tipo, busqueda],
    queryFn: async (): Promise<OpcionFiltro[]> => {
      if (tipo === 'cliente') {
        const pagina = await fetchClients({ pagina: 1, tamano: 10, busqueda: busqueda || undefined })
        return pagina.registros.map((c) => ({ id: c.id, texto: `${c.nombre} · ${c.identificacion}` }))
      }
      if (tipo === 'vehiculo') {
        const pagina = await fetchVehicles({ pagina: 1, tamano: 10, busqueda: busqueda || undefined })
        return pagina.registros.map((v) => ({ id: v.id, texto: `${v.placa} · ${v.marca.nombre} ${v.linea}` }))
      }
      const marcas = await fetchBrands()
      const texto = busqueda.toLowerCase()
      return marcas.filter((m) => m.nombre.toLowerCase().includes(texto)).map((m) => ({ id: m.id, texto: m.nombre }))
    },
  })
  return (
    <>
      <div style={{ position: 'relative', padding: '8px 12px 0' }}>
        <span className="ico-in" style={{ left: 24, top: 22 }}>
          <Search className="i i16" />
        </span>
        <input
          type="search"
          className="inp pl"
          style={{ height: 44 }}
          placeholder={tipo === 'cliente' ? 'Buscar cliente' : tipo === 'vehiculo' ? 'Buscar placa' : 'Buscar marca'}
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          aria-label="Buscar"
        />
      </div>
      <div className="pop-l">
        {consulta.isPending && <p className="t2 small" style={{ padding: 10 }}>Buscando…</p>}
        {consulta.data?.length === 0 && <p className="t2 small" style={{ padding: 10 }}>Sin resultados.</p>}
        {consulta.data?.map((opcion) => (
          <label key={opcion.id} className="pop-o">
            <input type="radio" name={`filtro-${tipo}`} checked={valor === opcion.id} onChange={() => onChange(opcion)} />
            <span className="brk">{opcion.texto}</span>
          </label>
        ))}
      </div>
      {valor !== undefined && (
        <div className="pop-f">
          <button type="button" className="btn btn-g" onClick={() => onChange(undefined)}>Quitar filtro</button>
        </div>
      )}
    </>
  )
}

/**
 * Rango de fechas de recepción con atajos.
 *
 * @param props - Desde, hasta y función de cambio.
 * @returns El panel.
 */
export function DateFilter({ desde, hasta, onChange }: { desde?: string; hasta?: string; onChange: (desde?: string, hasta?: string) => void }) {
  const [d, setD] = useState(desde ?? '')
  const [h, setH] = useState(hasta ?? '')
  const invalido = Boolean(d && h && d > h)
  const hoy = getBogotaDate()
  const presets: [string, string, string][] = [
    ['Hoy', hoy, hoy],
    ['Últimos 7 días', getBogotaDate(-6), hoy],
    ['Este mes', `${hoy.slice(0, 8)}01`, hoy],
  ]
  return (
    <div className="col" style={{ gap: 12, padding: '8px 16px 12px' }}>
      <div className="row wrap">
        {presets.map(([texto, inicio, fin]) => (
          <button key={texto} type="button" className={`preset ${d === inicio && h === fin ? 'preset-on' : ''}`} onClick={() => { setD(inicio); setH(fin); onChange(inicio, fin) }}>
            {texto}
          </button>
        ))}
      </div>
      <label className="fld">
        <span className="lbl">Desde</span>
        <input type="date" className={`inp ${invalido ? 'inp-err' : ''}`} value={d} max={hoy} onChange={(e) => setD(e.target.value)} />
      </label>
      <label className="fld">
        <span className="lbl">Hasta</span>
        <input type="date" className={`inp ${invalido ? 'inp-err' : ''}`} value={h} max={hoy} onChange={(e) => setH(e.target.value)} />
      </label>
      {invalido && <p className="err">La fecha inicial debe ser anterior a la final.</p>}
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="btn btn-g" onClick={() => { setD(''); setH(''); onChange(undefined, undefined) }}>Limpiar</button>
        <button type="button" className="btn btn-k" disabled={invalido} onClick={() => onChange(d || undefined, h || undefined)}>Aplicar</button>
      </div>
    </div>
  )
}
