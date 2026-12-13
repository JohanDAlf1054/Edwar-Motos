import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, UserPlus, X } from 'lucide-react'
import type { ClienteResumen } from '@edwar-motos/shared'
import { fetchClients } from './cliente.api.ts'

/**
 * Buscador de clientes activos por nombre, identificación o teléfono, con la opción de crear uno nuevo.
 *
 * @param props - Id del campo, cliente elegido, función de cambio, si está en error, si excluye un cliente y
 *   la acción de crear uno.
 * @returns El buscador.
 */
export function ClientPicker({
  id,
  valor,
  onChange,
  invalido,
  excluirId,
  onCreate,
}: {
  id: string
  valor?: { id: number; nombre: string }
  onChange: (cliente: ClienteResumen | undefined) => void
  invalido?: boolean
  excluirId?: number
  onCreate?: () => void
}) {
  const [busqueda, setBusqueda] = useState('')
  const [abierto, setAbierto] = useState(false)
  const consulta = useQuery({
    queryKey: ['clientes', 'buscar', busqueda],
    queryFn: () => fetchClients({ pagina: 1, tamano: 10, estado: 'ACTIVO', busqueda: busqueda.trim() || undefined }),
    enabled: abierto,
  })

  if (valor) {
    return (
      <div className={`pick ${invalido ? 'pick-err' : ''}`}>
        <span className="av">{valor.nombre.charAt(0)}</span>
        <span className="grow b brk">{valor.nombre}</span>
        <button type="button" className="btn btn-g" onClick={() => onChange(undefined)}>
          <X className="i i16" />
          Cambiar
        </button>
      </div>
    )
  }
  const opciones = consulta.data?.registros.filter((c) => c.id !== excluirId) ?? []
  return (
    <div style={{ position: 'relative' }}>
      <span className="ico-in"><Search className="i i18" /></span>
      <input
        id={id}
        type="search"
        className={`inp pl ${invalido ? 'inp-err' : ''}`}
        placeholder="Buscar por nombre, identificación o teléfono"
        value={busqueda}
        autoComplete="off"
        aria-expanded={abierto}
        aria-invalid={invalido || undefined}
        onFocus={() => setAbierto(true)}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
        onChange={(e) => { setBusqueda(e.target.value); setAbierto(true) }}
      />
      {abierto && (
        <div className="menu" role="listbox">
          {consulta.isPending && <p className="t2 small" style={{ padding: 10 }}>Buscando…</p>}
          {!consulta.isPending && opciones.length === 0 && <p className="t2 small" style={{ padding: 10 }}>No hay clientes activos que coincidan.</p>}
          {opciones.map((cliente) => (
            <button key={cliente.id} type="button" role="option" aria-selected={false} className="opt" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(cliente); setBusqueda(''); setAbierto(false) }}>
              <span className="av">{cliente.nombre.charAt(0)}</span>
              <span className="col">
                <span className="b brk">{cliente.nombre}</span>
                <span className="t2 small num">CC {cliente.identificacion} · {cliente.telefonoPrincipal}</span>
              </span>
            </button>
          ))}
          {onCreate && (
            <button type="button" className="opt opt-crear" onMouseDown={(e) => e.preventDefault()} onClick={() => { setAbierto(false); onCreate() }}>
              <UserPlus className="i" />
              Crear cliente nuevo
            </button>
          )}
        </div>
      )}
    </div>
  )
}
