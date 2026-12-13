import { useState } from 'react'
import { CheckCircle2, AlertTriangle } from 'lucide-react'
import { getErrorMessage } from '@/lib/api.ts'
import { formatMoney } from '@/lib/formato.ts'
import { Modal, Note } from '@/components/app/ui.tsx'
import { useChangeOrderStatus } from './orden-acciones.ts'

/** Datos de la orden que necesita la confirmación. */
export interface OrdenParaEstado {
  numeroOrden: string
  procedimientosPendientes: number
  total: number
  saldo: number
}

/**
 * Confirmación de finalizar una orden: la bloquea si hay procedimientos pendientes y advierte del saldo o
 * de la devolución del abono.
 *
 * @param props - Orden y función de cierre.
 * @returns El diálogo.
 */
export function FinalizeOrderDialog({ orden, onClose }: { orden: OrdenParaEstado; onClose: () => void }) {
  const cambiar = useChangeOrderStatus()
  const [error, setError] = useState<string | null>(null)
  const bloqueada = orden.procedimientosPendientes > 0

  if (bloqueada) {
    return (
      <Modal
        titulo="No puedes finalizar esta orden"
        icono={<AlertTriangle className="i" />}
        tono="e"
        descripcion={`La orden ${orden.numeroOrden} tiene ${orden.procedimientosPendientes} ${orden.procedimientosPendientes === 1 ? 'procedimiento' : 'procedimientos'} sin finalizar. Todos los procedimientos deben estar en Finalizado.`}
        onClose={onClose}
        pie={<button type="button" className="btn btn-k" onClick={onClose}>Entendido</button>}
      />
    )
  }
  return (
    <Modal
      titulo={`¿Finalizar la orden ${orden.numeroOrden}?`}
      icono={<CheckCircle2 className="i" />}
      descripcion="Una orden finalizada ya no se puede editar ni cambiar de estado."
      onClose={onClose}
      pie={
        <>
          <button type="button" className="btn btn-s" onClick={onClose}>Volver</button>
          <button
            type="button"
            className="btn btn-p"
            disabled={cambiar.isPending}
            onClick={() =>
              cambiar.mutate({ numero: orden.numeroOrden, estado: 'FINALIZADA' }, { onSuccess: onClose, onError: (e) => setError(getErrorMessage(e)) })
            }
          >
            Finalizar orden
          </button>
        </>
      }
    >
      <dl className="dl">
        <div><dt>Total</dt><dd className="num">{formatMoney(orden.total)}</dd></div>
        <div><dt>Saldo</dt><dd className="num">{formatMoney(orden.saldo)}</dd></div>
      </dl>
      {orden.saldo > 0 && <Note tono="w">Queda un saldo de {formatMoney(orden.saldo)}. Cóbralo al entregar la moto.</Note>}
      {orden.saldo < 0 && <Note tono="w">El abono supera el total: hay que devolverle al cliente {formatMoney(-orden.saldo)}.</Note>}
      {error && <Note tono="e">{error}</Note>}
    </Modal>
  )
}
