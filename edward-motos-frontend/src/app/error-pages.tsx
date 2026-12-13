import { useEffect, type ReactNode } from 'react'
import { Link, useRouteError } from 'react-router'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * Tarjeta centrada con un título, una explicación y un botón para volver al inicio.
 *
 * @param props.title - Título de la tarjeta.
 * @param props.description - Explicación breve, sin detalles técnicos.
 * @param props.action - Enlace o botón de salida que se muestra al pie.
 * @returns La pantalla completa con la tarjeta.
 */
function MessagePage({ title, description, action }: { title: string; description: string; action: ReactNode }) {
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-base">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent />
        <CardFooter className="justify-end">{action}</CardFooter>
      </Card>
    </main>
  )
}

/**
 * Pantalla para una dirección que no corresponde a ninguna ruta de la web.
 *
 * @returns La tarjeta «Página no encontrada» con un enlace al inicio.
 */
export function NotFoundPage() {
  return (
    <MessagePage
      title="Página no encontrada"
      description="La dirección que abriste no existe en esta aplicación."
      action={
        <Link to="/" className={buttonVariants({ variant: 'outline' })}>
          Ir al inicio
        </Link>
      }
    />
  )
}

/**
 * Pantalla que reemplaza a una ruta cuando falla al dibujarse o al cargar. No muestra el mensaje
 * ni la pila del error (son detalles técnicos): los escribe en la consola para quien desarrolla.
 * El botón recarga la página completa para salir del estado de error.
 *
 * @returns La tarjeta «Ocurrió un error inesperado» con un enlace al inicio.
 */
export function RouteErrorPage() {
  const error = useRouteError()

  useEffect(() => {
    console.error('Error en la ruta:', error)
  }, [error])

  return (
    <MessagePage
      title="Ocurrió un error inesperado"
      description="No se pudo mostrar esta pantalla. Vuelve al inicio e inténtalo de nuevo."
      action={
        // Enlace normal (recarga completa): un <Link> conservaría el estado que provocó el error
        <a href="/" className={buttonVariants({ variant: 'outline' })}>
          Ir al inicio
        </a>
      }
    />
  )
}
