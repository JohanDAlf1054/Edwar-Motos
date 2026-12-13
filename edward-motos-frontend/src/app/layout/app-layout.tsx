import { useState, type ComponentType } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useMatches, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  Bike,
  BookOpen,
  ClipboardList,
  LogOut,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  ScrollText,
  Settings,
  ShieldCheck,
  Tag,
  UserCog,
  Users,
  Wrench,
  X,
} from 'lucide-react'
import type { ClavePermiso } from '@edwar-motos/shared'
import { ApiRequestError } from '@/lib/api.ts'
import { getInitials } from '@/lib/formato.ts'
import { ThemeButton } from '@/features/autenticacion/login-page.tsx'
import { hasPermission, logout } from '@/features/autenticacion/auth.api.ts'
import { useProfileQuery } from '@/features/autenticacion/use-profile.ts'
import { InactivityGuard } from './inactivity-guard.tsx'

/** Datos que cada ruta declara en `handle` para el encabezado. */
export interface RouteHandle {
  titulo: string
}

interface ItemMenu {
  to: string
  texto: string
  icono: ComponentType<{ className?: string }>
  permiso?: ClavePermiso
}

const OPERACION: ItemMenu[] = [
  { to: '/ordenes', texto: 'Órdenes de servicio', icono: ClipboardList, permiso: 'ORDENES_SERVICIO:VER' },
  { to: '/clientes', texto: 'Clientes', icono: Users, permiso: 'CLIENTES:VER' },
  { to: '/vehiculos', texto: 'Vehículos', icono: Bike, permiso: 'VEHICULOS:VER' },
]
const CATALOGOS: ItemMenu[] = [
  { to: '/marcas', texto: 'Marcas', icono: Tag, permiso: 'MARCAS:VER' },
  { to: '/procedimientos', texto: 'Procedimientos', icono: Wrench, permiso: 'PROCEDIMIENTOS:VER' },
]
const ADMINISTRACION: ItemMenu[] = [
  { to: '/usuarios', texto: 'Usuarios', icono: UserCog, permiso: 'USUARIOS:VER' },
  { to: '/roles', texto: 'Roles', icono: ShieldCheck, permiso: 'ROLES:VER' },
  { to: '/configuracion', texto: 'Configuración', icono: Settings, permiso: 'CONFIGURACION:VER' },
  { to: '/bitacora', texto: 'Bitácora', icono: ScrollText, permiso: 'BITACORA:VER' },
]

/**
 * Marco de las pantallas con sesión: menú lateral en escritorio, encabezado, navegación inferior en celular
 * y el botón flotante de registrar orden. Sin sesión lleva al inicio de sesión, y con contraseña temporal,
 * a crear la nueva.
 *
 * @returns El marco con la pantalla de la ruta.
 */
export function AppLayout() {
  const perfil = useProfileQuery()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const matches = useMatches()
  const [menuOculto, setMenuOculto] = useState(false)
  const [mas, setMas] = useState(false)

  if (perfil.isPending) return <p className="spin">Cargando…</p>
  if (perfil.error) {
    if (perfil.error instanceof ApiRequestError && perfil.error.status === 401) return <Navigate to="/login" replace />
    return <p className="spin">{perfil.error.message}</p>
  }
  const datos = perfil.data
  if (datos.usuario.requiereCambioContrasena) return <Navigate to="/cambiar-contrasena" replace />

  const titulo = [...matches].reverse().map((m) => (m.handle as RouteHandle | undefined)?.titulo).find(Boolean) ?? 'Edwar Motos'
  const visibles = (items: ItemMenu[]) => items.filter((item) => !item.permiso || hasPermission(datos, item.permiso))
  const catalogos = visibles(CATALOGOS)
  const administracion = visibles(ADMINISTRACION)
  const puedeRegistrar = hasPermission(datos, 'ORDENES_SERVICIO:CREAR')

  /**
   * Cierra la sesión y vuelve al inicio de sesión.
   *
   * @param motivo - Cierre manual o por inactividad.
   */
  async function endSession(motivo: 'CIERRE_MANUAL' | 'INACTIVIDAD' = 'CIERRE_MANUAL') {
    await logout(motivo).catch(() => undefined)
    queryClient.clear()
    navigate('/login', { replace: true })
  }

  const enlaceMenu = (item: ItemMenu) => (
    <NavLink key={item.to} to={item.to} className={({ isActive }) => `nav ${isActive ? 'nav-on' : ''}`}>
      <item.icono className="i" />
      {item.texto}
    </NavLink>
  )

  return (
    <div className="app">
      {!menuOculto && (
        <aside className="dsk sidebar side-fija">
          <div className="side-top">
            <div className="logo">EM</div>
            <div>
              <p className="m0 b" style={{ fontSize: 16, color: 'var(--side-text)' }}>Edwar Motos</p>
              <p className="m0" style={{ fontSize: 12, color: 'var(--side-muted)' }}>Taller y repuestos</p>
            </div>
            <button type="button" className="ibtn tip tip-r" data-tip="Ocultar menú" aria-label="Ocultar menú" onClick={() => setMenuOculto(true)} style={{ marginLeft: 'auto', color: 'var(--side-text)' }}>
              <PanelLeftClose className="i" />
            </button>
          </div>
          <nav aria-label="Menú principal">
            <p className="nav-k">Operación</p>
            {visibles(OPERACION).map(enlaceMenu)}
            {catalogos.length > 0 && <p className="nav-k">Catálogos</p>}
            {catalogos.map(enlaceMenu)}
            {administracion.length > 0 && <p className="nav-k">Administración</p>}
            {administracion.map(enlaceMenu)}
          </nav>
        </aside>
      )}

      <div className="main-col">
        <header className="dsk hdr">
          <div className="row" style={{ gap: 12 }}>
            {menuOculto && (
              <button type="button" className="ibtn tip" data-tip="Mostrar menú" aria-label="Mostrar menú" onClick={() => setMenuOculto(false)}>
                <Menu className="i" />
              </button>
            )}
            <h1 className="ell">{titulo}</h1>
          </div>
          <div className="row">
            <ThemeButton bordeado />
            <span className="sep-v" aria-hidden="true" />
            <Link to="/perfil" className="btn btn-g" style={{ padding: '0 10px 0 6px', gap: 10 }} aria-label={`Mi perfil: ${datos.usuario.nombre}, ${datos.rol.nombre}`}>
              <span className="av">{getInitials(datos.usuario.nombre)}</span>
              <span className="col" style={{ gap: 0, alignItems: 'flex-start', lineHeight: 1.2 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{datos.usuario.nombre}</span>
                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)' }}>{datos.rol.nombre} · Mi perfil</span>
              </span>
            </Link>
            <button type="button" className="btn btn-g" style={{ color: 'var(--text-2)' }} onClick={() => endSession()}>
              <LogOut className="i i18" />
              Cerrar sesión
            </button>
          </div>
        </header>

        <header className="mob hdr-m">
          <div className="row" style={{ gap: 10 }}>
            <div className="logo logo-s">EM</div>
            <h1>{titulo}</h1>
          </div>
          <div className="row" style={{ gap: 2 }}>
            <ThemeButton />
            <Link to="/perfil" className="ibtn" aria-label="Mi perfil">
              <span className="av" style={{ width: 34, height: 34 }}>{getInitials(datos.usuario.nombre)}</span>
            </Link>
          </div>
        </header>

        <Outlet context={datos} />

        {puedeRegistrar && location.pathname === '/ordenes' && (
          <Link to="/ordenes/registrar" className="btn btn-p fab mob">
            <Plus className="i" />
            Registrar orden
          </Link>
        )}

        {location.pathname !== '/ordenes/registrar' && (<nav className="mob bnav" aria-label="Navegación principal">
          {visibles(OPERACION).map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => `bn ${isActive ? 'bn-on' : ''}`}>
              <item.icono className="i" />
              {item.texto === 'Órdenes de servicio' ? 'Órdenes' : item.texto}
            </NavLink>
          ))}
          <button type="button" className="bn" onClick={() => setMas(true)} aria-haspopup="dialog">
            <MoreHorizontal className="i" />
            Más
          </button>
        </nav>)}
      </div>

      {mas && (
        <>
          <div className="ov" onClick={() => setMas(false)} />
          <div className="sheet" role="dialog" aria-label="Más opciones">
            <div className="row" style={{ justifyContent: 'space-between', padding: '4px 0 8px' }}>
              <p className="m0 b" style={{ fontSize: 17 }}>Más opciones</p>
              <button type="button" className="ibtn" aria-label="Cerrar" onClick={() => setMas(false)}>
                <X className="i" />
              </button>
            </div>
            {[...catalogos, ...administracion].map((item) => (
              <Link key={item.to} to={item.to} className="srow" onClick={() => setMas(false)}>
                <item.icono className="i" />
                {item.texto}
              </Link>
            ))}
            <Link to="/perfil" className="srow" onClick={() => setMas(false)}>
              <BookOpen className="i" />
              Mi perfil
            </Link>
            <button type="button" className="srow" style={{ width: '100%', background: 'none', border: 0, cursor: 'pointer' }} onClick={() => endSession()}>
              <LogOut className="i" />
              Cerrar sesión
            </button>
          </div>
        </>
      )}

      <InactivityGuard onExpire={() => endSession('INACTIVIDAD')} />
    </div>
  )
}
