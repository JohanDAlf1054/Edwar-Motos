import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Bike, Camera, ClipboardCheck, Plus } from 'lucide-react'
import { ordenEntradaSchema, type ClienteResumen, type VehiculoResumen } from '@edwar-motos/shared'
import { collectApiErrors, validateForm, type ErroresFormulario } from '@/lib/errores-formulario.ts'
import { formatMoney, formatNumber, formatDate } from '@/lib/formato.ts'
import { useToast } from '@/lib/toast-context.ts'
import { BrandMark, Field, Modal, Note } from '@/components/app/ui.tsx'
import { ClientPicker } from '@/features/clientes/client-picker.tsx'
import { ClientFormDialog } from '@/features/clientes/cliente-form-dialog.tsx'
import { fetchVehicles } from '@/features/vehiculos/vehiculo.api.ts'
import { VehicleFormDialog } from '@/features/vehiculos/vehiculo-form-dialog.tsx'
import { createOrder, fetchProcedures, fetchTechnicians } from './orden.api.ts'
import { ProcedurePicker, TechnicianSelect } from './campos-orden.tsx'

/**
 * Sección numerada del formulario de registro.
 *
 * @param props - Número, título, descripción y contenido.
 * @returns La sección.
 */
function Step({ numero, titulo, descripcion, children }: { numero: number; titulo: string; descripcion?: string; children: ReactNode }) {
  return (
    <section className="card sec">
      <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <span className="paso">{numero}</span>
        <div className="col">
          <h3 className="m0" style={{ fontSize: 17, fontWeight: 600 }}>{titulo}</h3>
          {descripcion && <p className="help">{descripcion}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

/**
 * Pantalla de registro de una orden de servicio: cliente y vehículo, kilometraje, procedimientos, técnico,
 * evidencia (no disponible en esta versión) y abono inicial.
 *
 * @returns La pantalla.
 */
export function RegistrarOrdenPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const showToast = useToast()
  const [cliente, setCliente] = useState<ClienteResumen | undefined>()
  const [vehiculo, setVehiculo] = useState<VehiculoResumen | undefined>()
  const [kilometraje, setKilometraje] = useState('')
  const [ids, setIds] = useState<number[]>([])
  const [otros, setOtros] = useState<string[]>([])
  const [tecnicoId, setTecnicoId] = useState('')
  const [abono, setAbono] = useState('')
  const [errores, setErrores] = useState<ErroresFormulario>({})
  const [crearCliente, setCrearCliente] = useState(false)
  const [crearVehiculo, setCrearVehiculo] = useState(false)
  const [ordenAbierta, setOrdenAbierta] = useState<VehiculoResumen | null>(null)

  const vehiculos = useQuery({
    queryKey: ['vehiculos', 'cliente', cliente?.id],
    queryFn: () => fetchVehicles({ pagina: 1, tamano: 30, clienteId: cliente?.id }),
    enabled: Boolean(cliente),
  })
  const procedimientos = useQuery({ queryKey: ['procedimientos'], queryFn: fetchProcedures, staleTime: 300_000 })
  const tecnicos = useQuery({ queryKey: ['tecnicos'], queryFn: fetchTechnicians, staleTime: 300_000 })
  const registrar = useMutation({
    mutationFn: createOrder,
    onSuccess: (orden) => {
      void queryClient.invalidateQueries({ queryKey: ['ordenes'] })
      void queryClient.invalidateQueries({ queryKey: ['vehiculos'] })
      showToast(`Se registró la orden ${orden.numeroOrden}.`)
      navigate(`/ordenes/${orden.numeroOrden}`, { replace: true })
    },
    onError: (error) => setErrores(collectApiErrors(error)),
  })

  const listo = Boolean(cliente && vehiculo)
  const kmNumero = Number(kilometraje.replace(/[.\s]/g, ''))
  const ultimo = vehiculo?.ultimoKilometraje
  const kmMenor = Boolean(ultimo && kilometraje !== '' && kmNumero < ultimo.kilometraje)
  const camposConError = Object.keys(errores).filter((clave) => clave !== '_').length

  /**
   * Elige el vehículo; si tiene una orden abierta lo avisa y no lo elige.
   *
   * @param elegido - Vehículo.
   */
  function pickVehicle(elegido: VehiculoResumen) {
    if (elegido.ordenAbierta) return setOrdenAbierta(elegido)
    setVehiculo(elegido)
  }

  /**
   * Valida y registra la orden.
   *
   * @param evento - Envío del formulario.
   */
  function submitOrder(evento: FormEvent) {
    evento.preventDefault()
    const resultado = validateForm(ordenEntradaSchema, {
      clienteId: cliente?.id,
      vehiculoId: vehiculo?.id,
      kilometraje,
      tecnicoId: tecnicoId ? Number(tecnicoId) : undefined,
      abonoInicial: abono === '' ? undefined : abono,
      procedimientoIds: ids,
      otros,
    }, { clienteId: 'Selecciona el cliente.', vehiculoId: 'Selecciona el vehículo.', kilometraje: 'Ingresa el kilometraje.', tecnicoId: 'Selecciona el técnico.' })
    if (resultado.errores) {
      setErrores(ids.length + otros.length === 0 ? { ...resultado.errores, procedimientoIds: 'Selecciona al menos un procedimiento.' } : resultado.errores)
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    setErrores({})
    registrar.mutate(resultado.datos)
  }

  const nombresProcedimientos = [
    ...ids.map((id) => procedimientos.data?.find((p) => p.id === id)?.nombre).filter(Boolean),
    ...otros,
  ] as string[]
  const tecnico = tecnicos.data?.find((t) => String(t.id) === tecnicoId)

  const resumen = (
    <section className="card sec" aria-label="Resumen de la orden">
      <h3 className="m0 sec-t">
        <ClipboardCheck className="i" />
        Resumen
      </h3>
      <dl className="dl">
        <div><dt>Cliente</dt><dd className="brk">{cliente?.nombre ?? '—'}</dd></div>
        <div><dt>Vehículo</dt><dd>{vehiculo ? <span className="placa">{vehiculo.placa}</span> : '—'}</dd></div>
        <div><dt>Kilometraje</dt><dd className="num">{kilometraje ? `${formatNumber(kmNumero || 0)} km` : '—'}</dd></div>
        <div><dt>Procedimientos</dt><dd>{nombresProcedimientos.length || '—'}</dd></div>
        <div><dt>Técnico</dt><dd className="brk">{tecnico?.nombre ?? '—'}</dd></div>
        <div><dt>Abono inicial</dt><dd className="num">{abono ? formatMoney(Number(abono.replace(/[.\s$]/g, '')) || 0) : '—'}</dd></div>
      </dl>
      {nombresProcedimientos.length > 0 && (
        <ul className="m0 small t2" style={{ paddingLeft: 18 }}>
          {nombresProcedimientos.map((nombre, i) => <li key={`${nombre}-${i}`} className="brk">{nombre}</li>)}
        </ul>
      )}
      <button type="submit" form="form-orden" className="btn btn-p dsk" disabled={registrar.isPending}>
        <Plus className="i i18" />
        {registrar.isPending ? 'Registrando…' : 'Registrar orden'}
      </button>
      <Link to="/ordenes" className="btn btn-g dsk">Cancelar</Link>
    </section>
  )

  return (
    <main className="pg">
      <div className="pg-h">
        <div className="col" style={{ gap: 6 }}>
          <Link to="/ordenes" className="btn btn-g migas"><ArrowLeft className="i i18" />Órdenes</Link>
          <h2>Registrar orden de servicio</h2>
          <p className="sub m0">Recibe la moto y anota lo que el cliente solicita.</p>
        </div>
      </div>

      {camposConError > 0 && (
        <div className="alert alert-err" role="alert">
          <AlertTriangle className="i i18" />
          <span>Revisa {camposConError === 1 ? 'el campo marcado' : `los ${camposConError} campos marcados`} en rojo.</span>
        </div>
      )}
      {errores._ && <Note tono="e">{errores._}</Note>}

      <div className="reg">
        <form id="form-orden" className="col" style={{ gap: 16 }} onSubmit={submitOrder} noValidate>
          <Step numero={1} titulo="Cliente y vehículo" descripcion="Busca al cliente y elige la moto que se recibe.">
            <Field id="ord-cliente" label="Cliente" error={errores.clienteId}>
              <ClientPicker
                id="ord-cliente"
                valor={cliente}
                onChange={(c) => { setCliente(c); setVehiculo(undefined) }}
                invalido={Boolean(errores.clienteId)}
                onCreate={() => setCrearCliente(true)}
              />
            </Field>
            {cliente && (
              <div className="fld">
                <span className="lbl">Vehículo</span>
                {vehiculos.isPending && <p className="t2 small">Cargando vehículos…</p>}
                {vehiculos.data?.registros.length === 0 && <Note tono="i">Este cliente no tiene vehículos registrados.</Note>}
                <div className="col" style={{ gap: 8 }} role="radiogroup" aria-label="Vehículo">
                  {vehiculos.data?.registros.map((v) => (
                    <label key={v.id} className={`rc ${vehiculo?.id === v.id ? 'rc-on' : ''}`} style={errores.vehiculoId ? { borderColor: 'var(--error)' } : undefined}>
                      <input type="radio" name="vehiculo" checked={vehiculo?.id === v.id} onChange={() => pickVehicle(v)} />
                      <BrandMark nombre={v.marca.nombre} grande />
                      <span className="col grow">
                        <span className="row wrap"><span className="placa">{v.placa}</span>{v.ordenAbierta && <span className="st st-pro">Orden abierta</span>}</span>
                        <span className="t2 small brk">{v.marca.nombre} {v.linea} · {v.modelo} · {v.cilindraje} cc</span>
                      </span>
                    </label>
                  ))}
                </div>
                {errores.vehiculoId && <p className="err">{errores.vehiculoId}</p>}
                <button type="button" className="btn btn-s" style={{ alignSelf: 'flex-start' }} onClick={() => setCrearVehiculo(true)}>
                  <Bike className="i i18" />
                  Crear vehículo para este cliente
                </button>
              </div>
            )}
          </Step>

          <fieldset className="pasos" disabled={!listo}>
            {!listo && <div className="lock">Elige el cliente y un vehículo sin orden abierta para continuar.</div>}
            <Step numero={2} titulo="Kilometraje">
              <Field
                id="ord-km"
                label="Kilometraje actual"
                error={errores.kilometraje}
                help={ultimo ? `Último registro: ${formatNumber(ultimo.kilometraje)} km en ${ultimo.numeroOrden} (${formatDate(ultimo.fecha)}).` : 'Es la primera orden de este vehículo.'}
              >
                <input id="ord-km" className={`inp num ${errores.kilometraje ? 'inp-err' : ''}`} inputMode="numeric" value={kilometraje} onChange={(e) => setKilometraje(e.target.value)} placeholder="Ej.: 18430" />
              </Field>
              {kmMenor && <Note tono="w">El kilometraje es menor que el de la última orden ({formatNumber(ultimo?.kilometraje ?? 0)} km). Revisa que esté bien escrito.</Note>}
            </Step>
            <Step numero={3} titulo="Procedimientos" descripcion="Marca lo que solicita el cliente.">
              <ProcedurePicker ids={ids} otros={otros} onIds={setIds} onOtros={setOtros} error={errores.procedimientoIds ?? errores.otros} />
            </Step>
            <Step numero={4} titulo="Técnico asignado">
              <Field id="ord-tecnico" label="Técnico" error={errores.tecnicoId}>
                <TechnicianSelect id="ord-tecnico" valor={tecnicoId} onChange={setTecnicoId} invalido={Boolean(errores.tecnicoId)} />
              </Field>
            </Step>
            <Step numero={5} titulo="Evidencia de recepción" descripcion="Fotos del estado en que llega la moto.">
              <div className="lock">
                <Camera className="i" />
                La carga de fotos no está disponible en esta versión.
              </div>
            </Step>
            <Step numero={6} titulo="Abono inicial">
              <Field id="ord-abono" label="Abono" opcional error={errores.abonoInicial} help="Valor en pesos que el cliente deja al recibir la moto.">
                <input id="ord-abono" className={`inp num ${errores.abonoInicial ? 'inp-err' : ''}`} inputMode="numeric" value={abono} onChange={(e) => setAbono(e.target.value)} placeholder="Ej.: 50000" />
              </Field>
            </Step>
          </fieldset>
        </form>
        <aside className="dsk side-fija" style={{ top: 16, height: 'auto' }}>{resumen}</aside>
      </div>

      <div className="mob actbar">
        <button type="submit" form="form-orden" className="btn btn-p" style={{ width: '100%' }} disabled={registrar.isPending}>
          <Plus className="i i18" />
          {registrar.isPending ? 'Registrando…' : 'Registrar orden'}
        </button>
      </div>

      {crearCliente && <ClientFormDialog onClose={() => setCrearCliente(false)} onSaved={(c) => { setCliente(c); setVehiculo(undefined) }} />}
      {crearVehiculo && cliente && (
        <VehicleFormDialog
          clienteFijo={{ id: cliente.id, nombre: cliente.nombre }}
          onClose={() => setCrearVehiculo(false)}
          onSaved={(v) => setVehiculo(v)}
        />
      )}
      {ordenAbierta && (
        <Modal
          titulo="Este vehículo tiene una orden abierta"
          icono={<AlertTriangle className="i" />}
          tono="w"
          descripcion={`La moto ${ordenAbierta.placa} ya tiene la orden ${ordenAbierta.ordenAbierta}. Debe finalizarse o cancelarse antes de registrar otra.`}
          onClose={() => setOrdenAbierta(null)}
          pie={
            <>
              <button type="button" className="btn btn-s" onClick={() => setOrdenAbierta(null)}>Elegir otro vehículo</button>
              <Link to={`/ordenes/${ordenAbierta.ordenAbierta}`} className="btn btn-k">Ver la orden</Link>
            </>
          }
        />
      )}
    </main>
  )
}
