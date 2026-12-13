import { useState } from 'react'
import { Link, useOutletContext, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRightLeft, ClipboardList, Pencil, User } from 'lucide-react'
import type { ClienteResumen, PerfilPropio } from '@edwar-motos/shared'
import { getErrorMessage } from '@/lib/api.ts'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/formato.ts'
import { useToast } from '@/lib/toast-context.ts'
import { BrandMark, EmptyState, Field, Modal, Note, OrderStatusBadge, Pager } from '@/components/app/ui.tsx'
import { hasPermission } from '@/features/autenticacion/auth.api.ts'
import { ClientPicker } from '@/features/clientes/client-picker.tsx'
import { fetchOrders } from '@/features/ordenes/orden.api.ts'
import { fetchVehicle, transferVehicle } from './vehiculo.api.ts'
import { VehicleFormDialog } from './vehiculo-form-dialog.tsx'

/**
 * Pantalla del detalle de un vehículo: datos, propietario, historial de órdenes, editar y transferir.
 *
 * @returns La pantalla.
 */
export function VehiculoDetallePage() {
  const id = Number(useParams().id)
  const perfil = useOutletContext<PerfilPropio>()
  const queryClient = useQueryClient()
  const showToast = useToast()
  const [dialogo, setDialogo] = useState<'editar' | 'transferir' | 'confirmar' | null>(null)
  const [destino, setDestino] = useState<ClienteResumen | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const vehiculo = useQuery({ queryKey: ['vehiculo', id], queryFn: () => fetchVehicle(id) })
  const ordenes = useQuery({ queryKey: ['ordenes', 'vehiculo', id, pagina], queryFn: () => fetchOrders({ pagina, tamano: 10, vehiculoId: id }) })
  const transferir = useMutation({
    mutationFn: (clienteId: number) => transferVehicle(id, clienteId),
    onSuccess: (actualizado) => {
      queryClient.setQueryData(['vehiculo', id], actualizado)
      void queryClient.invalidateQueries({ queryKey: ['vehiculos'] })
      showToast(`El vehículo ${actualizado.placa} ahora es de ${actualizado.cliente.nombre}.`)
      setDialogo(null)
      setDestino(undefined)
    },
    onError: (e) => setError(getErrorMessage(e)),
  })

  if (vehiculo.isPending) return <main className="pg"><p className="spin">Cargando el vehículo…</p></main>
  if (vehiculo.error) {
    return (
      <main className="pg">
        <Link to="/vehiculos" className="btn btn-g migas"><ArrowLeft className="i i18" />Vehículos</Link>
        <section className="card"><EmptyState titulo="No se pudo abrir el vehículo" texto={getErrorMessage(vehiculo.error)} /></section>
      </main>
    )
  }
  const v = vehiculo.data

  return (
    <main className="pg">
      <div className="col" style={{ gap: 6 }}>
        <Link to="/vehiculos" className="btn btn-g migas"><ArrowLeft className="i i18" />Vehículos</Link>
        <div className="pg-h">
          <div className="row" style={{ gap: 14 }}>
            <BrandMark nombre={v.marca.nombre} grande />
            <div className="col" style={{ gap: 6 }}>
              <h2><span className="placa" style={{ fontSize: 20, height: 36, padding: '0 12px' }}>{v.placa}</span></h2>
              <p className="sub m0 brk">{v.marca.nombre} {v.linea} · {v.modelo}</p>
            </div>
          </div>
          <div className="acts">
            {hasPermission(perfil, 'VEHICULOS:TRANSFERIR') && <button type="button" className="btn btn-s" onClick={() => { setError(null); setDialogo('transferir') }}><ArrowRightLeft className="i i18" />Transferir a otro cliente</button>}
            {hasPermission(perfil, 'VEHICULOS:EDITAR') && <button type="button" className="btn btn-p" onClick={() => setDialogo('editar')}><Pencil className="i i18" />Editar</button>}
          </div>
        </div>
      </div>
      {v.ordenAbierta && <Note tono="i">Este vehículo tiene la orden abierta <Link to={`/ordenes/${v.ordenAbierta}`} className="b">{v.ordenAbierta}</Link>.</Note>}

      <div className="det2">
        <div className="col" style={{ gap: 20 }}>
          <section className="card sec" aria-label="Datos del vehículo">
            <h3 className="sec-t">Datos del vehículo</h3>
            <dl className="dl">
              <div><dt>Placa</dt><dd><span className="placa">{v.placa}</span></dd></div>
              <div><dt>Marca</dt><dd>{v.marca.nombre}</dd></div>
              <div><dt>Línea</dt><dd className="brk">{v.linea}</dd></div>
              <div><dt>Modelo</dt><dd className="num">{v.modelo}</dd></div>
              <div><dt>Cilindraje</dt><dd className="num">{formatNumber(v.cilindraje)} cc</dd></div>
              <div><dt>Último kilometraje</dt><dd className="num">{v.ultimoKilometraje ? `${formatNumber(v.ultimoKilometraje.kilometraje)} km` : '—'}</dd></div>
            </dl>
          </section>
          <section className="card sec" aria-label="Propietario">
            <div className="sec-h">
              <h3 className="sec-t"><User className="i" />Propietario</h3>
              {hasPermission(perfil, 'CLIENTES:VER') && <Link to={`/clientes/${v.cliente.id}`} className="lnk">Ver cliente</Link>}
            </div>
            <div className="col"><span className="b brk">{v.cliente.nombre}</span><span className="t2 small num">CC {v.cliente.identificacion}</span></div>
          </section>
        </div>

        <section className="card" aria-label="Historial de órdenes">
          <div className="sec" style={{ paddingBottom: 12 }}><h3 className="sec-t"><ClipboardList className="i" />Historial de órdenes</h3></div>
          {ordenes.data?.registros.length === 0 ? (
            <EmptyState titulo="Sin órdenes" texto="Este vehículo todavía no tiene órdenes de servicio." />
          ) : (
            <>
              {ordenes.data?.registros.map((o) => (
                <div key={o.id} className="row wrap tbody-row" style={{ padding: '12px 24px', justifyContent: 'space-between' }}>
                  <span className="col">
                    <Link to={`/ordenes/${o.numeroOrden}`} className="row-a b num" style={{ textDecoration: 'none' }}>{o.numeroOrden}</Link>
                    <span className="t2 small num brk">{formatDateTime(o.fechaRecepcion)} · {o.cliente.nombre}</span>
                  </span>
                  <span className="row"><span className="num b">{formatMoney(o.total)}</span><OrderStatusBadge estado={o.estado} /></span>
                </div>
              ))}
              {ordenes.data && <Pager pagina={ordenes.data.pagina} tamano={10} total={ordenes.data.total} onPage={setPagina} onSize={() => undefined} />}
            </>
          )}
        </section>
      </div>

      {dialogo === 'editar' && <VehicleFormDialog vehiculo={v} onClose={() => setDialogo(null)} />}
      {dialogo === 'transferir' && (
        <Modal
          titulo="Transferir a otro cliente"
          icono={<ArrowRightLeft className="i" />}
          descripcion={`La moto ${v.placa} pasará a ser del cliente que elijas. Sus órdenes anteriores conservan los datos del propietario de entonces.`}
          onClose={() => setDialogo(null)}
          pie={
            <>
              <button type="button" className="btn btn-s" onClick={() => setDialogo(null)}>Cancelar</button>
              <button type="button" className="btn btn-p" disabled={!destino || Boolean(v.ordenAbierta)} onClick={() => setDialogo('confirmar')}>Continuar</button>
            </>
          }
        >
          {v.ordenAbierta ? (
            <Note tono="e">No puedes transferir este vehículo mientras tenga la orden abierta {v.ordenAbierta}.</Note>
          ) : (
            <Field id="destino" label="Cliente nuevo">
              <ClientPicker id="destino" valor={destino} onChange={setDestino} excluirId={v.cliente.id} />
            </Field>
          )}
        </Modal>
      )}
      {dialogo === 'confirmar' && destino && (
        <Modal
          titulo={`¿Transferir ${v.placa} a ${destino.nombre}?`}
          icono={<ArrowRightLeft className="i" />}
          tono="w"
          descripcion={`Dejará de aparecer en los vehículos de ${v.cliente.nombre}.`}
          onClose={() => setDialogo(null)}
          pie={
            <>
              <button type="button" className="btn btn-s" onClick={() => setDialogo('transferir')}>Volver</button>
              <button type="button" className="btn btn-p" disabled={transferir.isPending} onClick={() => transferir.mutate(destino.id)}>Transferir</button>
            </>
          }
        >
          {error && <Note tono="e">{error}</Note>}
        </Modal>
      )}
    </main>
  )
}
