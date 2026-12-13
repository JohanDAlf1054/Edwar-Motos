import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Clock } from 'lucide-react'
import { apiRequest } from '@/lib/api.ts'
import { Modal } from '@/components/app/ui.tsx'

const AVISO_SEGUNDOS = 60
const EVENTOS = ['mousedown', 'keydown', 'touchstart', 'scroll'] as const

/**
 * Vigila la inactividad: un minuto antes del tiempo configurado avisa con una cuenta regresiva y, si nadie
 * responde, cierra la sesión.
 *
 * @param props - `onExpire`, que cierra la sesión.
 * @returns El diálogo de aviso cuando corresponde.
 */
export function InactivityGuard({ onExpire }: { onExpire: () => void }) {
  const ajustes = useQuery({
    queryKey: ['sesion-ajustes'],
    queryFn: () => apiRequest<{ tiempoInactividadMinutos: number }>('/me/sesion'),
    staleTime: Infinity,
  })
  const minutos = ajustes.data?.tiempoInactividadMinutos ?? 60
  const ultimaActividad = useRef<number | null>(null)
  const [restante, setRestante] = useState<number | null>(null)

  useEffect(() => {
    ultimaActividad.current ??= Date.now()
    const registrarActividad = () => {
      if (restante === null) ultimaActividad.current = Date.now()
    }
    EVENTOS.forEach((evento) => window.addEventListener(evento, registrarActividad, { passive: true }))
    const intervalo = setInterval(() => {
      const quedan = Math.ceil(((ultimaActividad.current ?? Date.now()) + minutos * 60_000 - Date.now()) / 1000)
      if (quedan <= 0) {
        clearInterval(intervalo)
        onExpire()
      } else if (quedan <= AVISO_SEGUNDOS) {
        setRestante(quedan)
      }
    }, 1000)
    return () => {
      clearInterval(intervalo)
      EVENTOS.forEach((evento) => window.removeEventListener(evento, registrarActividad))
    }
  }, [minutos, onExpire, restante])

  if (restante === null) return null
  return (
    <Modal
      titulo="¿Sigues ahí?"
      icono={<Clock className="i" />}
      tono="w"
      descripcion={`Por seguridad, tu sesión se cerrará en ${restante} segundos por inactividad.`}
      onClose={() => {
        ultimaActividad.current = Date.now()
        setRestante(null)
      }}
      pie={
        <>
          <button type="button" className="btn btn-s" onClick={onExpire}>Cerrar sesión</button>
          <button
            type="button"
            className="btn btn-p"
            onClick={() => {
              ultimaActividad.current = Date.now()
              setRestante(null)
            }}
          >
            Seguir conectado
          </button>
        </>
      }
    />
  )
}
