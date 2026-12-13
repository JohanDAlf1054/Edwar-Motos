import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type { EstadoServicio, HealthReport } from '@edwar-motos/shared'
import { useHealthQuery } from './use-health-query.ts'

/** Nombre con el que se muestra cada servicio comprobado por la API. */
const SERVICE_LABELS: Record<keyof HealthReport['servicios'], string> = {
  postgresql: 'PostgreSQL',
  mongodb: 'MongoDB',
}

const OK_BADGE_CLASS =
  'bg-emerald-600/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400'

/**
 * Etiqueta con el estado de un servicio: verde si responde y roja si falla.
 *
 * @param props.estado - Estado informado por la API para el servicio (o para el conjunto).
 * @returns Una insignia con el texto «Operativo» o «Con fallo».
 */
function StatusBadge({ estado }: { estado: EstadoServicio }) {
  return estado === 'ok' ? (
    <Badge className={OK_BADGE_CLASS}>Operativo</Badge>
  ) : (
    <Badge variant="destructive">Con fallo</Badge>
  )
}

/**
 * Página que consulta `GET /api/health` y muestra el estado general de la API y el de
 * PostgreSQL y MongoDB. Tiene estados de carga, de informe con fallo (503) y de API
 * inalcanzable, y un botón para volver a consultar.
 *
 * @returns La tarjeta con el resultado de la comprobación.
 */
export function HealthPage() {
  const { data: lastReport, error, isPending, isError, isFetching, refetch } = useHealthQuery()
  // Tras un fallo, TanStack Query conserva el último informe correcto: no se muestra como actual
  const data = isError ? undefined : lastReport

  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-base">Estado del sistema</CardTitle>
          <CardDescription>Comprobación de la API y de sus bases de datos.</CardDescription>
          <CardAction>
            {isFetching ? (
              <Badge variant="secondary">Comprobando…</Badge>
            ) : data ? (
              <StatusBadge estado={data.estado} />
            ) : (
              <Badge variant="destructive">Sin conexión</Badge>
            )}
          </CardAction>
        </CardHeader>

        <CardContent aria-live="polite" aria-busy={isFetching} className={isFetching ? 'opacity-60' : undefined}>
          {isPending && <p className="text-muted-foreground">Comprobando el estado de la API…</p>}

          {isError && (
            <p role="alert" className="text-destructive">
              {error.message}
            </p>
          )}

          {data && (
            <ul className="divide-y">
              {(Object.keys(SERVICE_LABELS) as Array<keyof typeof SERVICE_LABELS>).map((servicio) => (
                <li key={servicio} className="flex items-center justify-between py-2">
                  <span>{SERVICE_LABELS[servicio]}</span>
                  <StatusBadge estado={data.servicios[servicio]} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>

        <CardFooter className="justify-end">
          {/* focusableWhenDisabled: mientras consulta queda con aria-disabled y conserva el foco del teclado */}
          <Button
            variant="outline"
            className="data-disabled:pointer-events-none data-disabled:opacity-50"
            onClick={() => {
              if (!isFetching) void refetch()
            }}
            disabled={isFetching}
            focusableWhenDisabled
          >
            Reintentar
          </Button>
        </CardFooter>
      </Card>
    </main>
  )
}
