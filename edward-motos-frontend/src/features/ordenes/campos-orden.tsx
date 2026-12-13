import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, Plus, X } from 'lucide-react'
import { fetchProcedures, fetchTechnicians } from './orden.api.ts'
import { SelectInput } from '@/components/app/ui.tsx'

/**
 * Casillas de los procedimientos del catálogo y la lista de «Otro» con texto libre.
 *
 * @param props - Ids elegidos, textos de «Otro», funciones de cambio y error.
 * @returns El selector.
 */
export function ProcedurePicker({
  ids,
  otros,
  onIds,
  onOtros,
  error,
}: {
  ids: number[]
  otros: string[]
  onIds: (ids: number[]) => void
  onOtros: (otros: string[]) => void
  error?: string
}) {
  const catalogo = useQuery({ queryKey: ['procedimientos'], queryFn: fetchProcedures, staleTime: 300_000 })
  const [otro, setOtro] = useState('')
  const [errorOtro, setErrorOtro] = useState<string | null>(null)

  /** Agrega el texto de «Otro» si tiene al menos 3 caracteres. */
  function addOther() {
    const texto = otro.trim()
    if (texto.length < 3) return setErrorOtro('Describe el procedimiento con al menos 3 caracteres.')
    setErrorOtro(null)
    onOtros([...otros, texto])
    setOtro('')
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      {catalogo.isPending && <p className="t2 small">Cargando procedimientos…</p>}
      <div className="cat">
        {catalogo.data?.map((procedimiento) => {
          const marcado = ids.includes(procedimiento.id)
          return (
            <label key={procedimiento.id} className={`chk ${marcado ? 'chk-on' : ''} ${error ? 'chk-err' : ''}`}>
              <input type="checkbox" checked={marcado} onChange={(e) => onIds(e.target.checked ? [...ids, procedimiento.id] : ids.filter((id) => id !== procedimiento.id))} />
              <span className="brk">{procedimiento.nombre}</span>
            </label>
          )
        })}
      </div>
      {otros.length > 0 && (
        <div className="row wrap">
          {otros.map((texto, indice) => (
            <span key={`${texto}-${indice}`} className="tag" style={{ height: 'auto', minHeight: 32, padding: '0 4px 0 10px' }}>
              <span className="brk">Otro: {texto}</span>
              <button type="button" className="ibtn" style={{ width: 28, height: 28 }} aria-label={`Quitar ${texto}`} onClick={() => onOtros(otros.filter((_, i) => i !== indice))}>
                <X className="i i16" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="fld">
        <label htmlFor="proc-otro" className="lbl">Otro procedimiento <span className="opc">(opcional)</span></label>
        <div className="row">
          <input
            id="proc-otro"
            className={`inp ${errorOtro ? 'inp-err' : ''}`}
            placeholder="Describe el procedimiento"
            value={otro}
            maxLength={120}
            onChange={(e) => setOtro(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOther() } }}
          />
          <button type="button" className="btn btn-s" onClick={addOther}>
            <Plus className="i i18" />
            Agregar
          </button>
        </div>
        {errorOtro && <p className="err"><AlertCircle className="i i16" />{errorOtro}</p>}
      </div>
      {error && <p className="err"><AlertCircle className="i i16" />{error}</p>}
    </div>
  )
}

/**
 * Lista desplegable de técnicos activos.
 *
 * @param props - Id del campo, valor, función de cambio y si está en error.
 * @returns El selector.
 */
export function TechnicianSelect({ id, valor, onChange, invalido }: { id: string; valor: string; onChange: (valor: string) => void; invalido?: boolean }) {
  const tecnicos = useQuery({ queryKey: ['tecnicos'], queryFn: fetchTechnicians, staleTime: 300_000 })
  return (
    <SelectInput id={id} value={valor} onChange={(e) => onChange(e.target.value)} invalido={invalido}>
      <option value="">Selecciona el técnico</option>
      {tecnicos.data?.map((tecnico) => <option key={tecnico.id} value={tecnico.id}>{tecnico.nombre}</option>)}
    </SelectInput>
  )
}
