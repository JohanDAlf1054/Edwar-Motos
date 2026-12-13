import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { EstadoOrden, OrdenDetalle } from '@edwar-motos/shared'
import { ESTADO_ORDEN_UI } from '@/lib/formato.ts'
import { useToast } from '@/lib/toast-context.ts'
import { changeOrderStatus } from './orden.api.ts'

/**
 * Hook que cambia el estado de una orden, refresca los listados y avisa con un mensaje.
 *
 * @returns La mutación; recibe `{ numero, estado }`.
 */
export function useChangeOrderStatus() {
  const queryClient = useQueryClient()
  const showToast = useToast()
  return useMutation({
    mutationFn: ({ numero, estado }: { numero: string; estado: Exclude<EstadoOrden, 'CANCELADA'> }) => changeOrderStatus(numero, estado),
    onSuccess: (orden) => {
      queryClient.setQueryData(['orden', orden.numeroOrden], orden)
      void queryClient.invalidateQueries({ queryKey: ['ordenes'] })
      showToast(`La orden ${orden.numeroOrden} pasó a ${ESTADO_ORDEN_UI[orden.estado].texto}.`)
    },
  })
}

/**
 * Cuenta los procedimientos que no están finalizados.
 *
 * @param orden - Detalle de la orden.
 * @returns La cantidad.
 */
export function countPendingProcedures(orden: OrdenDetalle): number {
  return orden.procedimientos.filter((p) => p.estado !== 'FINALIZADO').length
}
