import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MODELO_MINIMO, vehiculoEntradaSchema, type VehiculoResumen } from '@edwar-motos/shared'
import { collectApiErrors, validateForm, type ErroresFormulario } from '@/lib/errores-formulario.ts'
import { useToast } from '@/lib/toast-context.ts'
import { Field, Modal, Note, SelectInput } from '@/components/app/ui.tsx'
import { ClientPicker } from '@/features/clientes/client-picker.tsx'
import { fetchBrands, saveVehicle } from './vehiculo.api.ts'

const ANIO_MAXIMO = new Date().getFullYear() + 1
const MODELOS = Array.from({ length: ANIO_MAXIMO - MODELO_MINIMO + 1 }, (_, i) => ANIO_MAXIMO - i)

/**
 * Diálogo para registrar o editar un vehículo. Con `clienteFijo` el cliente no se puede cambiar.
 *
 * @param props - Vehículo a editar, cliente fijo, función de cierre y de éxito.
 * @returns El diálogo.
 */
export function VehicleFormDialog({
  vehiculo,
  clienteFijo,
  onClose,
  onSaved,
}: {
  vehiculo?: VehiculoResumen
  clienteFijo?: { id: number; nombre: string }
  onClose: () => void
  onSaved?: (vehiculo: VehiculoResumen) => void
}) {
  const queryClient = useQueryClient()
  const showToast = useToast()
  const marcas = useQuery({ queryKey: ['marcas'], queryFn: fetchBrands, staleTime: 300_000 })
  const [cliente, setCliente] = useState(clienteFijo ?? (vehiculo ? { id: vehiculo.cliente.id, nombre: vehiculo.cliente.nombre } : undefined))
  const [valores, setValores] = useState({
    marcaId: vehiculo ? String(vehiculo.marca.id) : '',
    linea: vehiculo?.linea ?? '',
    modelo: vehiculo ? String(vehiculo.modelo) : '',
    cilindraje: vehiculo ? String(vehiculo.cilindraje) : '',
    placa: vehiculo?.placa ?? '',
  })
  const [errores, setErrores] = useState<ErroresFormulario>({})
  const guardar = useMutation({
    mutationFn: (datos: Parameters<typeof saveVehicle>[0]) => saveVehicle(datos, vehiculo?.id),
    onSuccess: (guardado) => {
      void queryClient.invalidateQueries({ queryKey: ['vehiculos'] })
      void queryClient.invalidateQueries({ queryKey: ['ordenes'] })
      queryClient.setQueryData(['vehiculo', guardado.id], guardado)
      showToast(vehiculo ? `Se actualizó el vehículo ${guardado.placa}.` : `Se registró el vehículo ${guardado.placa}.`)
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
  function submitVehicle(evento: FormEvent) {
    evento.preventDefault()
    const resultado = validateForm(vehiculoEntradaSchema, {
      ...valores,
      clienteId: cliente?.id,
      marcaId: valores.marcaId ? Number(valores.marcaId) : undefined,
      modelo: valores.modelo || undefined,
      cilindraje: valores.cilindraje || undefined,
    }, { clienteId: 'Selecciona el cliente.', marcaId: 'Selecciona la marca.', linea: 'Escribe la línea.', modelo: 'Selecciona el modelo.', cilindraje: 'Escribe el cilindraje.', placa: 'Escribe la placa.' })
    if (resultado.errores) return setErrores(resultado.errores)
    setErrores({})
    guardar.mutate(resultado.datos)
  }

  const cambio = (clave: keyof typeof valores) => (e: { target: { value: string } }) => setValores({ ...valores, [clave]: e.target.value })
  const cambioPlaca = vehiculo && valores.placa.toUpperCase().replace(/[\s-]/g, '') !== vehiculo.placa

  return (
    <Modal titulo={vehiculo ? 'Editar vehículo' : 'Registrar vehículo'} onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={submitVehicle} noValidate>
        {clienteFijo || vehiculo ? (
          <div className="lock">Cliente: <b className="brk">{cliente?.nombre}</b></div>
        ) : (
          <Field id="veh-cliente" label="Cliente" error={errores.clienteId}>
            <ClientPicker id="veh-cliente" valor={cliente} onChange={setCliente} invalido={Boolean(errores.clienteId)} />
          </Field>
        )}
        <Field id="veh-marca" label="Marca" error={errores.marcaId}>
          <SelectInput id="veh-marca" value={valores.marcaId} onChange={cambio('marcaId')} invalido={Boolean(errores.marcaId)}>
            <option value="">Selecciona la marca</option>
            {marcas.data?.map((marca) => <option key={marca.id} value={marca.id}>{marca.nombre}</option>)}
          </SelectInput>
        </Field>
        <div className="fgrid">
          <Field id="veh-linea" label="Línea" error={errores.linea} help="Por ejemplo, NKD 125.">
            <input id="veh-linea" className={`inp ${errores.linea ? 'inp-err' : ''}`} value={valores.linea} onChange={cambio('linea')} />
          </Field>
          <Field id="veh-modelo" label="Modelo (año)" error={errores.modelo}>
            <SelectInput id="veh-modelo" value={valores.modelo} onChange={cambio('modelo')} invalido={Boolean(errores.modelo)}>
              <option value="">Selecciona el año</option>
              {MODELOS.map((anio) => <option key={anio} value={anio}>{anio}</option>)}
            </SelectInput>
          </Field>
          <Field id="veh-cil" label="Cilindraje (cc)" error={errores.cilindraje} help="Entre 50 y 2.500.">
            <input id="veh-cil" className={`inp num ${errores.cilindraje ? 'inp-err' : ''}`} inputMode="numeric" value={valores.cilindraje} onChange={cambio('cilindraje')} />
          </Field>
          <Field id="veh-placa" label="Placa" error={errores.placa} help="Tres letras y dos números, con una letra final opcional.">
            <input id="veh-placa" className={`inp num ${errores.placa ? 'inp-err' : ''}`} style={{ textTransform: 'uppercase' }} maxLength={8} value={valores.placa} onChange={cambio('placa')} />
          </Field>
        </div>
        {cambioPlaca && <Note tono="w">Al cambiar la placa se actualiza en todas las órdenes de este vehículo.</Note>}
        {errores._ && <Note tono="e">{errores._}</Note>}
        <div className="dlg-f">
          <button type="button" className="btn btn-s" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-p" disabled={guardar.isPending}>
            {guardar.isPending ? 'Guardando…' : vehiculo ? 'Guardar cambios' : 'Registrar vehículo'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
