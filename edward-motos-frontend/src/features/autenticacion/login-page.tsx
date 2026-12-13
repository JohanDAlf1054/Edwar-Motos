import { useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, ArrowLeft, Check, Eye, EyeOff, Lock, LogIn, Mail, Moon, Sun, X } from 'lucide-react'
import { findUnmetPasswordRules } from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { useTheme } from '@/lib/tema.ts'
import { changeOwnPassword, login } from './auth.api.ts'
import { CLAVE_PERFIL } from './use-profile.ts'

/**
 * Botón que alterna el modo claro y el oscuro.
 *
 * @returns El botón.
 */
export function ThemeButton({ bordeado }: { bordeado?: boolean }) {
  const { oscuro, toggleTheme } = useTheme()
  const texto = oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
  return (
    <button type="button" className={`ibtn tip tip-r ${bordeado ? 'ibtn-b' : ''}`} data-tip={texto} aria-label={texto} onClick={toggleTheme}>
      {oscuro ? <Sun className="i" /> : <Moon className="i" />}
    </button>
  )
}

/**
 * Marco de las pantallas sin sesión: panel de marca a la izquierda y formulario a la derecha.
 *
 * @param props - Contenido del formulario.
 * @returns La pantalla.
 */
function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="lg">
      <aside className="lg-brand">
        <div className="row" style={{ gap: 12 }}>
          <div className="logo">EM</div>
          <div>
            <p className="m0 b" style={{ fontSize: 17 }}>Edwar Motos</p>
            <p className="m0" style={{ fontSize: 13, color: '#A1A1AA' }}>Taller de motocicletas · Sogamoso, Boyacá</p>
          </div>
        </div>
        <div>
          <h2 style={{ fontSize: 40, lineHeight: 1.1, margin: '0 0 16px', fontWeight: 700 }}>Cada moto, de la recepción a la entrega.</h2>
          <p className="m0" style={{ fontSize: 17, color: '#D4D4D8' }}>
            Registra las órdenes de servicio y sigue el avance de cada moto en el taller.
          </p>
        </div>
        <p className="m0" style={{ fontSize: 13, color: '#A1A1AA' }}>© 2026 Edwar Motos</p>
      </aside>
      <main className="col" style={{ flex: 1, gap: 0 }}>
        <div className="lg-mobilebar" style={{ alignItems: 'center', gap: 8, justifyContent: 'space-between', padding: '8px 8px 8px 16px', borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
          <div className="row">
            <div className="logo logo-s">EM</div>
            <span className="b">Edwar Motos</span>
          </div>
          <ThemeButton />
        </div>
        <div className="lg-top" style={{ display: 'flex', justifyContent: 'flex-end', padding: 16 }}>
          <ThemeButton bordeado />
        </div>
        <div className="lg-form">
          <div className="lg-box">{children}</div>
        </div>
      </main>
    </div>
  )
}

/**
 * Campo de contraseña con el botón de mostrar u ocultar.
 *
 * @param props - Id, valor, función de cambio, autocompletado y si está en error.
 * @returns El campo.
 */
function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  invalido,
  ver,
  onToggle,
}: {
  id: string
  value: string
  onChange: (valor: string) => void
  autoComplete: string
  invalido?: boolean
  ver: boolean
  onToggle?: () => void
}) {
  return (
    <div style={{ position: 'relative' }}>
      <span className="ico-in">
        <Lock className="i i18" />
      </span>
      <input
        id={id}
        type={ver ? 'text' : 'password'}
        className={`inp pl ${onToggle ? 'pr' : ''} ${invalido ? 'inp-err' : ''}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        aria-invalid={invalido || undefined}
        required
      />
      {onToggle && (
        <button
          type="button"
          className="ibtn tip tip-r"
          data-tip={ver ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          aria-label={ver ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          onClick={onToggle}
          style={{ position: 'absolute', right: 2, top: 2 }}
        >
          {ver ? <EyeOff className="i i18" /> : <Eye className="i i18" />}
        </button>
      )}
    </div>
  )
}

/**
 * Pantalla de inicio de sesión. La recuperación por correo no está disponible en esta versión.
 *
 * @returns La pantalla.
 */
export function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [correo, setCorreo] = useState('')
  const [contrasena, setContrasena] = useState('')
  const [ver, setVer] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [recuperar, setRecuperar] = useState(false)

  /**
   * Envía las credenciales y lleva a las órdenes o al cambio de contraseña.
   *
   * @param evento - Envío del formulario.
   */
  async function submitLogin(evento: FormEvent) {
    evento.preventDefault()
    setEnviando(true)
    setError(null)
    try {
      const respuesta = await login(correo, contrasena)
      await queryClient.invalidateQueries({ queryKey: CLAVE_PERFIL })
      navigate(respuesta.requiereCambioContrasena ? '/cambiar-contrasena' : '/ordenes', { replace: true })
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setEnviando(false)
    }
  }

  if (recuperar) {
    return (
      <AuthLayout>
        <button type="button" className="lnk" style={{ alignSelf: 'flex-start' }} onClick={() => setRecuperar(false)}>
          <ArrowLeft className="i i16" />
          Volver al inicio de sesión
        </button>
        <div>
          <h1>Recuperar contraseña</h1>
          <p className="sub">La recuperación por correo todavía no está disponible.</p>
        </div>
        <div className="nota nota-i">
          <AlertCircle className="i i18" />
          <span>Comunícate con el administrador del taller para que restablezca tu contraseña.</span>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <form className="col" style={{ gap: 20 }} onSubmit={submitLogin} noValidate>
        <div>
          <h1>Iniciar sesión</h1>
          <p className="sub">Ingresa con tu correo y tu contraseña.</p>
        </div>
        {error && (
          <div className="alert alert-err" role="alert">
            <AlertCircle className="i i18" />
            <span className="brk">{error}</span>
          </div>
        )}
        <div className="fld">
          <label htmlFor="correo" className="lbl">Correo electrónico</label>
          <div style={{ position: 'relative' }}>
            <span className="ico-in">
              <Mail className="i i18" />
            </span>
            <input
              id="correo"
              type="email"
              className="inp pl"
              placeholder="nombre@correo.com"
              autoComplete="username"
              value={correo}
              onChange={(e) => setCorreo(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="fld">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <label htmlFor="clave" className="lbl">Contraseña</label>
            <button type="button" className="lnk" onClick={() => setRecuperar(true)}>¿Olvidaste tu contraseña?</button>
          </div>
          <PasswordInput id="clave" value={contrasena} onChange={setContrasena} autoComplete="current-password" ver={ver} onToggle={() => setVer(!ver)} />
        </div>
        <button type="submit" className="btn btn-p" disabled={enviando || !correo || !contrasena}>
          <LogIn className="i i18" />
          {enviando ? 'Ingresando…' : 'Iniciar sesión'}
        </button>
        <p className="m0 t2 small" style={{ textAlign: 'center' }}>¿No puedes ingresar? Comunícate con el administrador del taller.</p>
      </form>
    </AuthLayout>
  )
}

const REGLAS = [
  { clave: 'LONGITUD_MINIMA', texto: 'Mínimo 8 caracteres' },
  { clave: 'MAYUSCULA', texto: 'Una letra mayúscula' },
  { clave: 'NUMERO', texto: 'Un número' },
  { clave: 'SIMBOLO', texto: 'Un símbolo, por ejemplo ! # $ %' },
] as const

/**
 * Pantalla para crear la contraseña nueva cuando se ingresó con una temporal.
 *
 * @returns La pantalla.
 */
export function ChangePasswordPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [nueva, setNueva] = useState('')
  const [confirmar, setConfirmar] = useState('')
  const [ver, setVer] = useState(false)
  const [intento, setIntento] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const faltan = new Set<string>(findUnmetPasswordRules(nueva))
  const cumple = faltan.size === 0 && nueva.length > 0
  const coincide = nueva === confirmar && confirmar.length > 0

  /**
   * Guarda la contraseña nueva si cumple las reglas y coincide con la confirmación.
   *
   * @param evento - Envío del formulario.
   */
  async function submitPassword(evento: FormEvent) {
    evento.preventDefault()
    setIntento(true)
    if (!cumple || !coincide) return
    setEnviando(true)
    setError(null)
    try {
      await changeOwnPassword(nueva)
      await queryClient.invalidateQueries({ queryKey: CLAVE_PERFIL })
      navigate('/ordenes', { replace: true })
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <AuthLayout>
      <form className="col" style={{ gap: 20 }} onSubmit={submitPassword} noValidate>
        <span className="badge" style={{ alignSelf: 'flex-start' }}>
          <Lock className="i i16" />
          Ingresaste con una contraseña temporal
        </span>
        <div>
          <h1>Crea tu nueva contraseña</h1>
          <p className="sub">Para continuar, crea una contraseña que solo tú conozcas.</p>
        </div>
        {error && (
          <div className="alert alert-err" role="alert">
            <AlertCircle className="i i18" />
            <span className="brk">{error}</span>
          </div>
        )}
        <div className="fld">
          <label htmlFor="nueva" className="lbl">Nueva contraseña</label>
          <PasswordInput id="nueva" value={nueva} onChange={setNueva} autoComplete="new-password" invalido={intento && !cumple} ver={ver} onToggle={() => setVer(!ver)} />
          <ul className="rules" id="reglas">
            {REGLAS.map((regla) => {
              const ok = nueva.length > 0 && !faltan.has(regla.clave)
              return (
                <li key={regla.clave} className={ok ? 'ok' : ''} style={!ok && intento ? { color: 'var(--error)' } : undefined}>
                  {ok ? <Check className="i i16" /> : intento ? <X className="i i16" /> : <span style={{ width: 16 }}>•</span>}
                  {regla.texto}
                </li>
              )
            })}
          </ul>
        </div>
        <div className="fld">
          <label htmlFor="confirmar" className="lbl">Confirma la contraseña</label>
          <PasswordInput id="confirmar" value={confirmar} onChange={setConfirmar} autoComplete="new-password" invalido={intento && !coincide} ver={ver} />
          {intento && !coincide && (
            <p className="err">
              <AlertCircle className="i i16" />
              Las contraseñas no coinciden.
            </p>
          )}
        </div>
        <button type="submit" className="btn btn-p" disabled={enviando}>
          <Check className="i i18" />
          {enviando ? 'Guardando…' : 'Guardar y continuar'}
        </button>
        <p className="m0 t2 small" style={{ textAlign: 'center' }}>Podrás usar el sistema cuando guardes la nueva contraseña.</p>
      </form>
    </AuthLayout>
  )
}
