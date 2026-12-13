import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Ban, RefreshCw } from 'lucide-react'
import {
  ESTADOS_ORDEN,
  cancelacionOrdenSchema,
  cobroEntradaSchema,
  ordenEdicionSchema,
  repuestoEntradaSchema,
  type EstadoOrden,
  type OrdenDetalle,
} from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { collectApiErrors, validateForm, type ErroresFormulario } from '@/lib/errores-formulario.ts'
import { ESTADO_ORDEN_UI, formatMoney } from '@/lib/formato.ts'
import { useToast } from '@/lib/toast-context.ts'
import { Field, Modal, Note } from '@/components/app/ui.tsx'
import { cancelOrder, saveOrderValue, updateOrder } from './orden.api.ts'
import { ProcedurePicker, TechnicianSelect } from './campos-orden.tsx'
import { FinalizeOrderDialog } from './confirmar-estado.tsx'
import { countPendingProcedures, useChangeOrderStatus } from './orden-acciones.ts'

/**
 * Hook que guarda el detalle devuelto por una mutación en la caché y refresca el listado.
 *
 * @returns La función que recibe el detalle actualizado.
 */
function useStoreOrder() {
  const queryClient = useQueryClient()
  return (orden: OrdenDetalle) => {
    queryClient.setQueryData(['orden', orden.numeroOrden], orden)
    void queryClient.invalidateQueries({ queryKey: ['ordenes'] })
  }
}

/**
 * Diálogo para elegir el estado nuevo de una orden abierta.
 *
 * @param props - Orden y función de cierre.
 * @returns El diálogo.
 */
export function ChangeStatusDialog({ orden, onClose, onCancel }: { orden: OrdenDetalle; onClose: () => void; onCancel: () => void }) {
  const [estado, setEstado] = useState<EstadoOrden>(orden.estado)
  const [confirmar, setConfirmar] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cambiar = useChangeOrderStatus()
  const pendientes = countPendingProcedures(orden)

  if (confirmar) {
    return <FinalizeOrderDialog orden={{ ...orden, procedimientosPendientes: pendientes }} onClose={onClose} />
  }

  /** Aplica el estado elegido; finalizar y cancelar piden su propia confirmación. */
  function applyStatus() {
    if (estado === orden.estado) return onClose()
    if (estado === 'CANCELADA') return onCancel()
    if (estado === 'FINALIZADA') return setConfirmar(true)
    cambiar.mutate({ numero: orden.numeroOrden, estado }, { onSuccess: onClose, onError: (e) => setError(getErrorMessage(e)) })
  }

  return (
    <Modal
      titulo="Cambiar estado"
      icono={<RefreshCw className="i" />}
      descripcion={`Orden ${orden.numeroOrden}. Los estados abiertos se pueden cambiar en cualquier dirección.`}
      onClose={onClose}
      pie={
        <>
          <button type="button" className="btn btn-s" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-p" disabled={cambiar.isPending} onClick={applyStatus}>Cambiar estado</button>
        </>
      }
    >
      <div className="col" style={{ gap: 8 }} role="radiogroup" aria-label="Estado nuevo">
        {ESTADOS_ORDEN.map((opcion) => (
          <label key={opcion} className={`rc ${estado === opcion ? 'rc-on' : ''}`}>
            <input type="radio" name="estado" checked={estado === opcion} onChange={() => setEstado(opcion)} />
            <span className={`st ${ESTADO_ORDEN_UI[opcion].cls}`}>{ESTADO_ORDEN_UI[opcion].texto}</span>
            {opcion === orden.estado && <span className="t2 small">Estado actual</span>}
            {opcion === 'FINALIZADA' && pendientes > 0 && <span className="t2 small">{pendientes} sin finalizar</span>}
          </label>
        ))}
      </div>
      {estado === 'FINALIZADA' && pendientes > 0 && <Note tono="e">Para finalizar, todos los procedimientos deben estar en Finalizado.</Note>}
      {error && <Note tono="e">{error}</Note>}
    </Modal>
  )
}

/**
 * Diálogo para cancelar una orden con su motivo obligatorio.
 *
 * @param props - Orden y función de cierre.
 * @returns El diálogo.
 */
export function CancelOrderDialog({ orden, onClose }: { orden: OrdenDetalle; onClose: () => void }) {
  const guardarOrden = useStoreOrder()
  const showToast = useToast()
  const [motivo, setMotivo] = useState('')
  const [errores, setErrores] = useState<ErroresFormulario>({})
  const cancelar = useMutation({
    mutationFn: (texto: string) => cancelOrder(orden.numeroOrden, texto),
    onSuccess: (actualizada) => {
      guardarOrden(actualizada)
      showToast(`Se canceló la orden ${actualizada.numeroOrden}.`)
      onClose()
    },
    onError: (e) => setErrores(collectApiErrors(e)),
  })

  /**
   * Valida el motivo y cancela.
   *
   * @param evento - Envío del formulario.
   */
  function submitCancel(evento: FormEvent) {
    evento.preventDefault()
    const resultado = validateForm(cancelacionOrdenSchema, { motivo })
    if (resultado.errores) return setErrores({ motivo: 'Escribe el motivo de la cancelación.' })
    cancelar.mutate(resultado.datos.motivo)
  }

  return (
    <Modal titulo={`¿Cancelar la orden ${orden.numeroOrden}?`} icono={<Ban className="i" />} tono="e" descripcion="Una orden cancelada no se puede reabrir." onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={submitCancel} noValidate>
        <Field id="motivo" label="Motivo de la cancelación" error={errores.motivo}>
          <textarea id="motivo" className={`inp ${errores.motivo ? 'inp-err' : ''}`} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        </Field>
        {errores._ && <Note tono="e">{errores._}</Note>}
        <div className="dlg-f">
          <button type="button" className="btn btn-s" onClick={onClose}>Volver</button>
          <button type="submit" className="btn btn-d" disabled={cancelar.isPending}>Cancelar orden</button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Diálogo para editar el kilometraje, el técnico, el abono y los procedimientos de una orden abierta.
 *
 * @param props - Orden y función de cierre.
 * @returns El diálogo.
 */
export function EditOrderDialog({ orden, onClose }: { orden: OrdenDetalle; onClose: () => void }) {
  const guardarOrden = useStoreOrder()
  const showToast = useToast()
  const [kilometraje, setKilometraje] = useState(String(orden.kilometraje))
  const [tecnicoId, setTecnicoId] = useState(String(orden.tecnicoAsignado.id))
  const [abono, setAbono] = useState(orden.abonoInicial ? String(orden.abonoInicial) : '')
  const [ids, setIds] = useState(orden.procedimientos.filter((p) => p.procedimientoId !== null).map((p) => p.procedimientoId as number))
  const [otros, setOtros] = useState(orden.procedimientos.filter((p) => p.tipo === 'OTRO').map((p) => p.nombre))
  const [errores, setErrores] = useState<ErroresFormulario>({})
  const editar = useMutation({
    mutationFn: (datos: Parameters<typeof updateOrder>[1]) => updateOrder(orden.numeroOrden, datos),
    onSuccess: (actualizada) => {
      guardarOrden(actualizada)
      showToast(`Se actualizó la orden ${actualizada.numeroOrden}.`)
      onClose()
    },
    onError: (e) => setErrores(collectApiErrors(e)),
  })

  /**
   * Valida y guarda la edición.
   *
   * @param evento - Envío del formulario.
   */
  function submitEdit(evento: FormEvent) {
    evento.preventDefault()
    const resultado = validateForm(ordenEdicionSchema, {
      kilometraje,
      tecnicoId: tecnicoId ? Number(tecnicoId) : undefined,
      abonoInicial: abono === '' ? null : abono,
      procedimientoIds: ids,
      otros,
    })
    if (resultado.errores) return setErrores(resultado.errores)
    setErrores({})
    editar.mutate(resultado.datos)
  }

  return (
    <Modal titulo={`Editar la orden ${orden.numeroOrden}`} ancho={720} onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={submitEdit} noValidate>
        <div className="fgrid">
          <Field id="ed-km" label="Kilometraje" error={errores.kilometraje}>
            <input id="ed-km" className={`inp num ${errores.kilometraje ? 'inp-err' : ''}`} inputMode="numeric" value={kilometraje} onChange={(e) => setKilometraje(e.target.value)} />
          </Field>
          <Field id="ed-abono" label="Abono inicial" opcional error={errores.abonoInicial}>
            <input id="ed-abono" className={`inp num ${errores.abonoInicial ? 'inp-err' : ''}`} inputMode="numeric" value={abono} onChange={(e) => setAbono(e.target.value)} />
          </Field>
        </div>
        <Field id="ed-tecnico" label="Técnico asignado" error={errores.tecnicoId}>
          <TechnicianSelect id="ed-tecnico" valor={tecnicoId} onChange={setTecnicoId} invalido={Boolean(errores.tecnicoId)} />
        </Field>
        <div className="fld">
          <span className="lbl">Procedimientos</span>
          <ProcedurePicker ids={ids} otros={otros} onIds={setIds} onOtros={setOtros} error={errores.procedimientoIds ?? errores.otros} />
          <p className="help">Los procedimientos que ya estaban conservan su estado.</p>
        </div>
        {errores._ && <Note tono="e">{errores._}</Note>}
        <div className="dlg-f">
          <button type="button" className="btn btn-s" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-p" disabled={editar.isPending}>Guardar cambios</button>
        </div>
      </form>
    </Modal>
  )
}

/** Repuesto o cobro que se edita. */
export interface ElementoValor {
  lista: 'repuestos' | 'cobros'
  id?: string
  nombre: string
  cantidad?: number
  valor: number | string
}

/**
 * Diálogo para agregar o editar un repuesto o un cobro de servicio técnico.
 *
 * @param props - Orden, elemento (sin `id` se agrega) y función de cierre.
 * @returns El diálogo.
 */
export function OrderValueDialog({ orden, elemento, onClose }: { orden: OrdenDetalle; elemento: ElementoValor; onClose: () => void }) {
  const guardarOrden = useStoreOrder()
  const esRepuesto = elemento.lista === 'repuestos'
  const [nombre, setNombre] = useState(elemento.nombre)
  const [cantidad, setCantidad] = useState(elemento.cantidad ? String(elemento.cantidad) : '1')
  const [valor, setValor] = useState(elemento.valor ? String(elemento.valor) : '')
  const [errores, setErrores] = useState<ErroresFormulario>({})
  const guardar = useMutation({
    mutationFn: (datos: Record<string, unknown>) => saveOrderValue(orden.numeroOrden, elemento.lista, elemento.id, datos),
    onSuccess: (actualizada) => {
      guardarOrden(actualizada)
      onClose()
    },
    onError: (e) => setErrores(collectApiErrors(e)),
  })

  /**
   * Valida y guarda el elemento.
   *
   * @param evento - Envío del formulario.
   */
  function submitValue(evento: FormEvent) {
    evento.preventDefault()
    const resultado = esRepuesto
      ? validateForm(repuestoEntradaSchema, { nombre, cantidad, valorUnitario: valor }, { nombre: 'Escribe el nombre del repuesto.', cantidad: 'Escribe la cantidad.', valorUnitario: 'Escribe el valor unitario.' })
      : validateForm(cobroEntradaSchema, { nombre, valor }, { nombre: 'Escribe el concepto.', valor: 'Escribe el valor.' })
    if (resultado.errores) return setErrores({ ...resultado.errores, valor: resultado.errores.valorUnitario ?? resultado.errores.valor ?? '' })
    setErrores({})
    guardar.mutate(resultado.datos)
  }

  const cantidadNumero = Number(cantidad) || 0
  const valorNumero = Number(valor.replace(/[.\s$]/g, '')) || 0
  return (
    <Modal titulo={`${elemento.id ? 'Editar' : 'Agregar'} ${esRepuesto ? 'repuesto' : 'cobro de servicio técnico'}`} onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={submitValue} noValidate>
        <Field id="val-nombre" label={esRepuesto ? 'Nombre del repuesto' : 'Concepto'} error={errores.nombre}>
          <input id="val-nombre" className={`inp ${errores.nombre ? 'inp-err' : ''}`} maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </Field>
        <div className="fgrid">
          {esRepuesto && (
            <Field id="val-cant" label="Cantidad" error={errores.cantidad}>
              <input id="val-cant" className={`inp num ${errores.cantidad ? 'inp-err' : ''}`} inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
            </Field>
          )}
          <Field id="val-valor" label={esRepuesto ? 'Valor unitario' : 'Valor'} error={errores.valor || undefined}>
            <input id="val-valor" className={`inp num ${errores.valor ? 'inp-err' : ''}`} inputMode="numeric" value={valor} onChange={(e) => setValor(e.target.value)} />
          </Field>
        </div>
        {esRepuesto && <p className="help num">Valor: {formatMoney(cantidadNumero * valorNumero)}</p>}
        {errores._ && <Note tono="e">{errores._}</Note>}
        <div className="dlg-f">
          <button type="button" className="btn btn-s" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-p" disabled={guardar.isPending}>Guardar</button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Confirmación para eliminar un repuesto o un cobro.
 *
 * @param props - Orden, elemento y función de cierre.
 * @returns El diálogo.
 */
export function DeleteValueDialog({ orden, elemento, onClose }: { orden: OrdenDetalle; elemento: ElementoValor; onClose: () => void }) {
  const guardarOrden = useStoreOrder()
  const [error, setError] = useState<string | null>(null)
  const eliminar = useMutation({
    mutationFn: () => saveOrderValue(orden.numeroOrden, elemento.lista, elemento.id, null),
    onSuccess: (actualizada) => {
      guardarOrden(actualizada)
      onClose()
    },
    onError: (e) => setError(getErrorMessage(e)),
  })
  return (
    <Modal
      titulo={`¿Eliminar «${elemento.nombre}»?`}
      icono={<AlertTriangle className="i" />}
      tono="e"
      descripcion="Se recalculan el total y el saldo de la orden."
      onClose={onClose}
      pie={
        <>
          <button type="button" className="btn btn-s" onClick={onClose}>Volver</button>
          <button type="button" className="btn btn-d" disabled={eliminar.isPending} onClick={() => eliminar.mutate()}>Eliminar</button>
        </>
      }
    >
      {error && <Note tono="e">{error}</Note>}
    </Modal>
  )
}
