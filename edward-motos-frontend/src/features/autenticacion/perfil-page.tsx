import { Link, useOutletContext } from 'react-router'
import { KeyRound } from 'lucide-react'
import type { PerfilPropio } from '@edwar-motos/shared'
import { getInitials } from '@/lib/formato.ts'

/**
 * Pantalla del perfil propio: datos de la cuenta y el acceso al cambio de contraseña.
 *
 * @returns La pantalla.
 */
export function PerfilPage() {
  const perfil = useOutletContext<PerfilPropio>()
  return (
    <main className="pg">
      <div className="pg-h"><h2>Mi perfil</h2></div>
      <section className="card sec" style={{ maxWidth: 640 }}>
        <div className="row" style={{ gap: 14 }}>
          <span className="av" style={{ width: 56, height: 56, fontSize: 18 }}>{getInitials(perfil.usuario.nombre)}</span>
          <div className="col"><span className="b brk" style={{ fontSize: 18 }}>{perfil.usuario.nombre}</span><span className="t2">{perfil.rol.nombre}</span></div>
        </div>
        <dl className="dl">
          <div><dt>Correo</dt><dd className="brk">{perfil.usuario.correo}</dd></div>
          <div><dt>Rol</dt><dd>{perfil.rol.nombre}</dd></div>
          <div><dt>Permisos</dt><dd className="num">{perfil.permisos.length}</dd></div>
        </dl>
        <Link to="/cambiar-contrasena" className="btn btn-s" style={{ alignSelf: 'flex-start' }}><KeyRound className="i i18" />Cambiar contraseña</Link>
      </section>
    </main>
  )
}

/**
 * Pantalla de un módulo que no forma parte de esta versión.
 *
 * @returns La pantalla.
 */
export function NoDisponiblePage() {
  return (
    <main className="pg">
      <section className="card vacio">
        <p className="m0 b" style={{ fontSize: 18 }}>Módulo no disponible en esta versión</p>
        <p className="m0 t2">Esta versión incluye órdenes de servicio, clientes y vehículos.</p>
        <Link to="/ordenes" className="btn btn-s">Ir a las órdenes</Link>
      </section>
    </main>
  )
}
