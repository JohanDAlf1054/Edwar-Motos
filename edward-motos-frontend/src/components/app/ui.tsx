import { useEffect, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, ChevronDown, X } from 'lucide-react'
import { TAMANOS_PAGINA, type EstadoOrden } from '@edwar-motos/shared'
import { ESTADO_ORDEN_UI, formatNumber } from '@/lib/formato.ts'
import { ToastContext } from '@/lib/toast-context.ts'

/**
 * Proveedor de los mensajes de confirmación (toast) que se cierran solos a los 4 s.
 *
 * @param props - `children`.
 * @returns El proveedor con el mensaje activo.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [mensaje, setMensaje] = useState<string | null>(null)
  useEffect(() => {
    if (!mensaje) return
    const id = setTimeout(() => setMensaje(null), 4000)
    return () => clearTimeout(id)
  }, [mensaje])
  return (
    <ToastContext value={setMensaje}>
      {children}
      {mensaje && (
        <div className="toast card toast-c" role="status">
          <CheckCircle2 className="i" style={{ color: 'var(--ok-fg)' }} />
          <span className="grow brk">{mensaje}</span>
          <button type="button" className="ibtn" aria-label="Cerrar mensaje" onClick={() => setMensaje(null)}>
            <X className="i i18" />
          </button>
        </div>
      )}
    </ToastContext>
  )
}

/**
 * Diálogo modal: en escritorio centrado y en celular como hoja inferior.
 *
 * @param props - Título, ícono opcional, contenido, pie y función de cierre.
 * @returns El diálogo.
 */
export function Modal({
  titulo,
  descripcion,
  icono,
  tono = 'n',
  ancho,
  onClose,
  children,
  pie,
}: {
  titulo: string
  descripcion?: ReactNode
  icono?: ReactNode
  tono?: 'n' | 'w' | 'e'
  ancho?: number
  onClose: () => void
  children?: ReactNode
  pie?: ReactNode
}) {
  useEffect(() => {
    const cerrarConEscape = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', cerrarConEscape)
    return () => window.removeEventListener('keydown', cerrarConEscape)
  }, [onClose])
  return (
    <div className="ov" onMouseDown={(evento) => evento.target === evento.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label={titulo} style={ancho ? { maxWidth: ancho } : undefined}>
        <div className="dlg-h">
          <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
            {icono && <span className={`dlg-ico dlg-ico-${tono}`}>{icono}</span>}
            <div className="col">
              <h2 className="brk">{titulo}</h2>
              {descripcion && <p className="t2 brk" style={{ fontSize: 14 }}>{descripcion}</p>}
            </div>
          </div>
          <button type="button" className="ibtn" aria-label="Cerrar" onClick={onClose}>
            <X className="i" />
          </button>
        </div>
        {children}
        {pie && <div className="dlg-f">{pie}</div>}
      </div>
    </div>
  )
}

/**
 * Campo de formulario con etiqueta, ayuda y error en rojo debajo.
 *
 * @param props - Id, etiqueta, error, ayuda, si es obligatorio u opcional, y el control.
 * @returns El campo.
 */
export function Field({
  id,
  label,
  error,
  help,
  opcional,
  children,
}: {
  id: string
  label: string
  error?: string
  help?: ReactNode
  opcional?: boolean
  children: ReactNode
}) {
  return (
    <div className="fld">
      <label htmlFor={id} className="lbl">
        {label} {opcional && <span className="opc">(opcional)</span>}
      </label>
      {children}
      {help && !error && <p className="help">{help}</p>}
      {error && (
        <p className="err" id={`${id}-err`}>
          <AlertCircle className="i i16" />
          <span className="brk">{error}</span>
        </p>
      )}
    </div>
  )
}

/**
 * Lista desplegable con el estilo del diseño.
 *
 * @param props - Atributos del `select` y sus opciones como `children`.
 * @returns El control.
 */
export function SelectInput({ invalido, children, ...props }: React.ComponentProps<'select'> & { invalido?: boolean }) {
  return (
    <div style={{ position: 'relative' }}>
      <select {...props} className={`inp ${invalido ? 'inp-err' : ''}`} aria-invalid={invalido || undefined}>
        {children}
      </select>
      <span className="ico-r">
        <ChevronDown className="i i18" />
      </span>
    </div>
  )
}

/**
 * Insignia del estado de una orden.
 *
 * @param props - Estado y tamaño.
 * @returns La insignia.
 */
export function OrderStatusBadge({ estado, grande }: { estado: EstadoOrden; grande?: boolean }) {
  const ui = ESTADO_ORDEN_UI[estado]
  return <span className={`st ${ui.cls} ${grande ? 'st-lg' : ''}`}>{ui.texto}</span>
}

/**
 * Insignia de activo o inactivo.
 *
 * @param props - Estado del registro.
 * @returns La insignia.
 */
export function RecordStatusBadge({ estado }: { estado: 'ACTIVO' | 'INACTIVO' }) {
  return <span className={`st ${estado === 'ACTIVO' ? 'st-act' : 'st-ina'}`}>{estado === 'ACTIVO' ? 'Activo' : 'Inactivo'}</span>
}

/**
 * Marca sin logo: la inicial en un cuadro.
 *
 * @param props - Nombre de la marca y si va en tamaño grande.
 * @returns La marca.
 */
export function BrandMark({ nombre, grande }: { nombre: string; grande?: boolean }) {
  return (
    <span className={`mk ${grande ? 'mk-l' : ''}`} aria-hidden="true">
      {nombre.charAt(0).toUpperCase()}
    </span>
  )
}

/**
 * Paginación del listado con selector de filas por página.
 *
 * @param props - Página, tamaño, total y funciones de cambio.
 * @returns La barra de paginación, o nada si no hay registros.
 */
export function Pager({
  pagina,
  tamano,
  total,
  onPage,
  onSize,
}: {
  pagina: number
  tamano: number
  total: number
  onPage: (pagina: number) => void
  onSize: (tamano: number) => void
}) {
  if (total === 0) return null
  const paginas = Math.max(1, Math.ceil(total / tamano))
  const desde = (pagina - 1) * tamano + 1
  const hasta = Math.min(total, pagina * tamano)
  const visibles = Array.from({ length: paginas }, (_, i) => i + 1).filter(
    (numero) => numero === 1 || numero === paginas || Math.abs(numero - pagina) <= 1,
  )
  return (
    <div className="pgr">
      <div className="row wrap" style={{ gap: 12 }}>
        <span className="t2 num small">
          {formatNumber(desde)}–{formatNumber(hasta)} de {formatNumber(total)}
        </span>
        <label className="row small t2">
          Filas por página
          <select className="inp" style={{ height: 40, width: 76 }} value={tamano} onChange={(e) => onSize(Number(e.target.value))}>
            {TAMANOS_PAGINA.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
      <nav className="row" aria-label="Paginación">
        <button type="button" className="btn btn-s pgn" aria-label="Página anterior" disabled={pagina <= 1} onClick={() => onPage(pagina - 1)}>
          <ChevronLeft className="i i18" />
        </button>
        {visibles.map((numero, i) => (
          <span key={numero} className="row">
            {i > 0 && numero - (visibles[i - 1] ?? 0) > 1 && <span className="t3">…</span>}
            <button
              type="button"
              className={`btn btn-s pgn dsk ${numero === pagina ? 'pgn-on' : ''}`}
              aria-current={numero === pagina ? 'page' : undefined}
              onClick={() => onPage(numero)}
            >
              {numero}
            </button>
          </span>
        ))}
        <span className="mob small t2 num">
          {pagina} / {paginas}
        </span>
        <button type="button" className="btn btn-s pgn" aria-label="Página siguiente" disabled={pagina >= paginas} onClick={() => onPage(pagina + 1)}>
          <ChevronRight className="i i18" />
        </button>
      </nav>
    </div>
  )
}

/**
 * Mensaje de carga, error o vacío dentro de una tarjeta.
 *
 * @param props - Título, texto y acción opcional.
 * @returns El bloque.
 */
export function EmptyState({ titulo, texto, accion }: { titulo: string; texto?: string; accion?: ReactNode }) {
  return (
    <div className="vacio">
      <p className="m0 b" style={{ fontSize: 17 }}>
        {titulo}
      </p>
      {texto && <p className="m0 t2 brk">{texto}</p>}
      {accion}
    </div>
  )
}

/**
 * Nota informativa, de advertencia o de error.
 *
 * @param props - Tono y contenido.
 * @returns La nota.
 */
export function Note({ tono, children }: { tono: 'i' | 'w' | 'e'; children: ReactNode }) {
  return (
    <div className={`nota nota-${tono}`} role={tono === 'e' ? 'alert' : undefined}>
      <AlertCircle className="i i18" />
      <div className="brk">{children}</div>
    </div>
  )
}
