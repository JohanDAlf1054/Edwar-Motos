import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { clienteEntradaSchema, type ClienteResumen } from '@edwar-motos/shared'
import { collectApiErrors, validateForm, type ErroresFormulario } from '@/lib/errores-formulario.ts'
import { useToast } from '@/lib/toast-context.ts'
import { Field, Modal, Note } from '@/components/app/ui.tsx'
import { saveClient } from './cliente.api.ts'

/**
 * Diálogo para registrar o editar un cliente.
 *
 * @param props - Cliente a editar (sin él se registra), función de cierre y de éxito.
 * @returns El diálogo.
 */
export function ClientFormDialog({
  cliente,
  onClose,
  onSaved,
}: {
  cliente?: ClienteResumen
  onClose: () => void
  onSaved?: (cliente: ClienteResumen) => void
}) {
  const queryClient = useQueryClient()
  const showToast = useToast()
  const [valores, setValores] = useState({
    nombre: cliente?.nombre ?? '',
    identificacion: cliente?.identificacion ?? '',
    telefonoPrincipal: cliente?.telefonoPrincipal ?? '',
    telefonoSecundario: cliente?.telefonoSecundario ?? '',
  })
  const [errores, setErrores] = useState<ErroresFormulario>({})
  const guardar = useMutation({
    mutationFn: (datos: Parameters<typeof saveClient>[0]) => saveClient(datos, cliente?.id),
    onSuccess: (guardado) => {
      void queryClient.invalidateQueries({ queryKey: ['clientes'] })
      queryClient.setQueryData(['cliente', guardado.id], guardado)
      showToast(cliente ? `Se actualizó el cliente ${guardado.nombre}.` : `Se registró el cliente ${guardado.nombre}.`)
      onSaved?.(guardado)
      onClose()
    },
    onError: (error) => setErrores(collectApiErrors(error)),
  })

  /**
   * Valida y envía el formulario.
   *
   * @param evento - Envío del formulario.
   */
  function submitClient(evento: FormEvent) {
    evento.preventDefault()
    const resultado = validateForm(clienteEntradaSchema, valores, { nombre: 'Escribe el nombre.', identificacion: 'Escribe el número de identificación.', telefonoPrincipal: 'Escribe el teléfono principal.' })
    if (resultado.errores) return setErrores(resultado.errores)
    setErrores({})
    guardar.mutate(resultado.datos)
  }

  const campo = (clave: keyof typeof valores, label: string, opciones: { opcional?: boolean; tel?: boolean; help?: string } = {}) => (
    <Field id={`cli-${clave}`} label={label} error={errores[clave]} opcional={opciones.opcional} help={opciones.help}>
      <input
        id={`cli-${clave}`}
        className={`inp ${opciones.tel ? 'num' : ''} ${errores[clave] ? 'inp-err' : ''}`}
        inputMode={opciones.tel || clave === 'identificacion' ? 'numeric' : undefined}
        value={valores[clave]}
        aria-invalid={Boolean(errores[clave]) || undefined}
        readOnly={guardar.isPending}
        onChange={(e) => setValores({ ...valores, [clave]: e.target.value })}
      />
    </Field>
  )

  return (
    <Modal titulo={cliente ? 'Editar cliente' : 'Registrar cliente'} onClose={onClose}>
      <form id="form-cliente" className="col" style={{ gap: 16 }} onSubmit={submitClient} noValidate>
        {campo('nombre', 'Nombre completo')}
        {campo('identificacion', 'Número de identificación (CC)', { help: 'Solo números, sin puntos.' })}
        <div className="fgrid">
          {campo('telefonoPrincipal', 'Teléfono principal', { tel: true, help: '10 dígitos, empieza por 3.' })}
          {campo('telefonoSecundario', 'Teléfono secundario', { tel: true, opcional: true })}
        </div>
        {errores._ && <Note tono="e">{errores._}</Note>}
        <div className="dlg-f">
          <button type="button" className="btn btn-s" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-p" disabled={guardar.isPending}>
            {guardar.isPending ? 'Guardando…' : cliente ? 'Guardar cambios' : 'Registrar cliente'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
