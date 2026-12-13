import { useState } from 'react'
import { Link, useOutletContext, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Bike, ClipboardList, Pencil, Plus, RotateCcw, UserX } from 'lucide-react'
import type { PerfilPropio } from '@edwar-motos/shared'
import { ApiRequestError, getErrorMessage } from '@/lib/api.ts'
import { formatDateTime, formatMoney } from '@/lib/formato.ts'
import { useToast } from '@/lib/toast-context.ts'
import { BrandMark, EmptyState, Modal, Note, OrderStatusBadge, Pager, RecordStatusBadge } from '@/components/app/ui.tsx'
import { hasPermission } from '@/features/autenticacion/auth.api.ts'
import { fetchOrders } from '@/features/ordenes/orden.api.ts'
import { fetchVehicles } from '@/features/vehiculos/vehiculo.api.ts'
import { VehicleFormDialog } from '@/features/vehiculos/vehiculo-form-dialog.tsx'
import { fetchClient, setClientStatus } from './cliente.api.ts'
import { ClientFormDialog } from './cliente-form-dialog.tsx'

/**
 * Pantalla del detalle de un cliente: datos, vehículos e historial de órdenes, con editar, inactivar o
 * reactivar y registrar un vehículo.
 *
 * @returns La pantalla.
 */
export function ClienteDetallePage() {
  const id = Number(useParams().id)
  const perfil = useOutletContext<PerfilPropio>()
  const queryClient = useQueryClient()
  const showToast = useToast()
  const [dialogo, setDialogo] = useState<'editar' | 'estado' | 'vehiculo' | null>(null)
  const [bloqueo, setBloqueo] = useState<string | null>(null)
  const [paginaOrdenes, setPaginaOrdenes] = useState(1)
  const cliente = useQuery({ queryKey: ['cliente', id], queryFn: () => fetchClient(id) })
  const vehiculos = useQuery({ queryKey: ['vehiculos', 'cliente', id], queryFn: () => fetchVehicles({ pagina: 1, tamano: 30, clienteId: id }) })
  const ordenes = useQuery({ queryKey: ['ordenes', 'cliente', id, paginaOrdenes], queryFn: () => fetchOrders({ pagina: paginaOrdenes, tamano: 10, clienteId: id }) })
  const cambiarEstado = useMutation({
    mutationFn: (accion: 'inactivar' | 'reactivar') => setClientStatus(id, accion),
    onSuccess: (actualizado) => {
      queryClient.setQueryData(['cliente', id], actualizado)
      void queryClient.invalidateQueries({ queryKey: ['clientes'] })
      showToast(actualizado.estado === 'ACTIVO' ? `Se reactivó a ${actualizado.nombre}.` : `Se inactivó a ${actualizado.nombre}.`)
      setDialogo(null)
    },
    onError: (e) => {
      setDialogo(null)
      if (e instanceof ApiRequestError && e.codigo === 'CONFLICTO') setBloqueo(e.message)
      else setBloqueo(getErrorMessage(e))
    },
  })

  if (cliente.isPending) return <main className="pg"><p className="spin">Cargando el cliente…</p></main>
  if (cliente.error) {
    return (
      <main className="pg">
        <Link to="/clientes" className="btn btn-g migas"><ArrowLeft className="i i18" />Clientes</Link>
        <section className="card"><EmptyState titulo="No se pudo abrir el cliente" texto={getErrorMessage(cliente.error)} /></section>
      </main>
    )
  }
  const datos = cliente.data
  const activo = datos.estado === 'ACTIVO'

  return (
    <main className="pg">
      <div className="col" style={{ gap: 6 }}>
        <Link to="/clientes" className="btn btn-g migas"><ArrowLeft className="i i18" />Clientes</Link>
        <div className="pg-h">
          <div className="col" style={{ gap: 6 }}>
            <div className="row wrap" style={{ gap: 12 }}><h2>{datos.nombre}</h2><RecordStatusBadge estado={datos.estado} /></div>
            <p className="sub m0 num">CC {datos.identificacion}</p>
          </div>
          <div className="acts">
            {hasPermission(perfil, 'CLIENTES:INACTIVAR') && (
              activo
                ? <button type="button" className="btn btn-d" onClick={() => setDialogo('estado')}><UserX className="i i18" />Inactivar</button>
                : <button type="button" className="btn btn-s" onClick={() => setDialogo('estado')}><RotateCcw className="i i18" />Reactivar</button>
            )}
            {activo && hasPermission(perfil, 'CLIENTES:EDITAR') && <button type="button" className="btn btn-s" onClick={() => setDialogo('editar')}><Pencil className="i i18" />Editar</button>}
            {activo && hasPermission(perfil, 'VEHICULOS:CREAR') && <button type="button" className="btn btn-p full" onClick={() => setDialogo('vehiculo')}><Plus className="i i18" />Registrar vehículo</button>}
          </div>
        </div>
      </div>
      {!activo && <Note tono="i">Este cliente está inactivo: no se le pueden registrar órdenes ni vehículos.</Note>}

      <div className="det2">
        <section className="card sec" aria-label="Datos del cliente">
          <h3 className="sec-t">Datos del cliente</h3>
          <dl className="dl">
            <div><dt>Nombre</dt><dd className="brk">{datos.nombre}</dd></div>
            <div><dt>Identificación</dt><dd className="num">CC {datos.identificacion}</dd></div>
            <div><dt>Teléfono principal</dt><dd className="num"><a href={`tel:+57${datos.telefonoPrincipal}`}>{datos.telefonoPrincipal}</a></dd></div>
            <div><dt>Teléfono secundario</dt><dd className="num">{datos.telefonoSecundario ?? '—'}</dd></div>
            <div><dt>Registrado</dt><dd className="num">{formatDateTime(datos.fechaCreacion)}</dd></div>
          </dl>
        </section>

        <div className="col" style={{ gap: 20 }}>
          <section className="card" aria-label="Vehículos">
            <div className="sec" style={{ paddingBottom: 12 }}><h3 className="sec-t"><Bike className="i" />Vehículos</h3></div>
            {vehiculos.data?.registros.length === 0 ? (
              <EmptyState titulo="Sin vehículos" texto="Este cliente todavía no tiene vehículos registrados." />
            ) : (
              <div className="tw">
                <div className="trow vgrid thead"><div>Placa</div><div>Marca y línea</div><div>Modelo</div><div>Cilindraje</div><div /></div>
                {vehiculos.data?.registros.map((v) => (
                  <div key={v.id} className="trow vgrid tbody-row">
                    <div><Link to={`/vehiculos/${v.id}`} className="row-a placa" style={{ textDecoration: 'none' }}>{v.placa}</Link></div>
                    <div className="veh brk"><BrandMark nombre={v.marca.nombre} />{v.marca.nombre} {v.linea}</div>
                    <div className="num">{v.modelo}</div>
                    <div className="num">{v.cilindraje} cc</div>
                    <div>{v.ordenAbierta && <span className="st st-pro">Abierta</span>}</div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card" aria-label="Historial de órdenes">
            <div className="sec" style={{ paddingBottom: 12 }}><h3 className="sec-t"><ClipboardList className="i" />Historial de órdenes</h3></div>
            {ordenes.data?.registros.length === 0 ? (
              <EmptyState titulo="Sin órdenes" texto="Este cliente todavía no tiene órdenes de servicio." />
            ) : (
              <>
                {ordenes.data?.registros.map((o) => (
                  <div key={o.id} className="row wrap tbody-row" style={{ padding: '12px 24px', justifyContent: 'space-between' }}>
                    <span className="col">
                      <Link to={`/ordenes/${o.numeroOrden}`} className="row-a b num" style={{ textDecoration: 'none' }}>{o.numeroOrden}</Link>
                      <span className="t2 small num">{formatDateTime(o.fechaRecepcion)} · {o.vehiculo.placa}</span>
                    </span>
                    <span className="row"><span className="num b">{formatMoney(o.total)}</span><OrderStatusBadge estado={o.estado} /></span>
                  </div>
                ))}
                {ordenes.data && <Pager pagina={ordenes.data.pagina} tamano={10} total={ordenes.data.total} onPage={setPaginaOrdenes} onSize={() => undefined} />}
              </>
            )}
          </section>
        </div>
      </div>

      {dialogo === 'editar' && <ClientFormDialog cliente={datos} onClose={() => setDialogo(null)} />}
      {dialogo === 'vehiculo' && <VehicleFormDialog clienteFijo={{ id: datos.id, nombre: datos.nombre }} onClose={() => setDialogo(null)} />}
      {dialogo === 'estado' && (
        <Modal
          titulo={activo ? `¿Inactivar a ${datos.nombre}?` : `¿Reactivar a ${datos.nombre}?`}
          icono={activo ? <UserX className="i" /> : <RotateCcw className="i" />}
          tono={activo ? 'e' : 'n'}
          descripcion={activo ? 'No se le podrán registrar órdenes ni vehículos hasta que se reactive. Su historial se conserva.' : 'Podrá volver a recibir órdenes de servicio.'}
          onClose={() => setDialogo(null)}
          pie={
            <>
              <button type="button" className="btn btn-s" onClick={() => setDialogo(null)}>Volver</button>
              <button type="button" className={`btn ${activo ? 'btn-d' : 'btn-p'}`} disabled={cambiarEstado.isPending} onClick={() => cambiarEstado.mutate(activo ? 'inactivar' : 'reactivar')}>
                {activo ? 'Inactivar' : 'Reactivar'}
              </button>
            </>
          }
        />
      )}
      {bloqueo && (
        <Modal
          titulo={`No puedes inactivar a ${datos.nombre}`}
          icono={<AlertTriangle className="i" />}
          tono="e"
          descripcion={bloqueo}
          onClose={() => setBloqueo(null)}
          pie={<button type="button" className="btn btn-k" onClick={() => setBloqueo(null)}>Entendido</button>}
        />
      )}
    </main>
  )
}
