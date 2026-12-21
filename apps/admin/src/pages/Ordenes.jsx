import { useOcultarMenuInferior } from '../components/bakeos/LayoutBakeOS'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { veTodosLosLocales } from '@bakebrothers/domain'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Plus } from 'lucide-react'
import { CORTE_HORA, CORTE_MINUTO, CORTE_TEXTO, compararHoras, estadoEquipo, evaluarCorteOrden, fechaLimaISO, horaDeSalida, sumarDiasISO } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { actualizarEstadoPedido, traerTodo, useAhora, useDatosVivos } from '../lib/datos'
import { fechaCorta, formatoPrecio } from '../utils/formato'
import { fechaDeLaDireccion, localDeLaDireccion, mensajeDeError, ordenarEmpanadas, textoRegistrandoPara } from '../utils/ordenes'
import { Cargando, ErrorCarga, Pill, Portada, Tarjeta } from '../components/bakeos/ui'
import FormMayorista from '../components/ordenes/FormMayorista'
import FormRappi from '../components/ordenes/FormRappi'
import HojaDelDiaBarra, { useTapaBarraHoja } from '../components/ordenes/HojaDelDia'
import { MEDIOS } from '../components/caja/TicketCaja'
import { cobrarPedido, cobradoDelDia } from '../lib/apiClient'

const PESTANAS = [
  { id: 'mayoristas', etiqueta: 'Mayoristas' },
  { id: 'encargos', etiqueta: 'Encargos' },
]
// Direcciones viejas (?ver=lista|mayorista|rappi) siguen funcionando.
const PESTANA_ANTERIOR = { lista: 'encargos', mayorista: 'mayoristas', rappi: 'encargos' }

// Filtro de canal dentro de Encargos (Rappi es un canal más).
const FILTROS_CANAL = [
  { id: 'todos', texto: 'Todos', canales: null },
  { id: 'presencial', texto: 'En el local', canales: ['presencial'] },
  { id: 'whatsapp', texto: 'WhatsApp', canales: ['whatsapp'] },
  { id: 'redes', texto: 'Web y redes', canales: ['web', 'instagram', 'facebook'] },
  { id: 'rappi', texto: 'Rappi', canales: ['rappi'] },
]

const CANAL = {
  mayorista: { texto: 'Mayorista', tono: 'lila' },
  rappi: { texto: 'Rappi', tono: 'prioridad' },
  presencial: { texto: 'Encargo', tono: 'neutro' },
  whatsapp: { texto: 'Encargo · WhatsApp', tono: 'neutro' },
  web: { texto: 'Encargo · Web', tono: 'neutro' },
  instagram: { texto: 'Encargo · Instagram', tono: 'neutro' },
  facebook: { texto: 'Encargo · Facebook', tono: 'neutro' },
}

const TONO_ESTADO = { Confirmado: 'neutro', 'En preparación': 'prioridad', Listo: 'ok', Despachado: 'ok', Anulado: 'neutro', 'Por pagar': 'prioridad' }

/**
 * Las órdenes del día con el MISMO criterio que la hoja impresa (API, planProduccionDia.ts): todos los canales
 * —mayoristas, Rappi y los encargos de WhatsApp, web, redes y presenciales—, sin borradores, y del local elegido
 * («Todos» = sin filtro). Las anuladas se muestran atenuadas (la hoja no las imprime).
 */
async function cargarOrdenes(fecha, sedeId) {
  const ordenes = await traerTodo(() => {
    let q = supabase
      .from('orders')
      .select(
        'numero, estado, canal, horario_entrega, total, total_pendiente, metodo_pago, fuera_de_corte, referencia_externa, nota, sedes(nombre), customers(nombre), order_items(nombre_producto, tamano, cantidad)'
      )
      .eq('fecha_entrega', fecha)
      .neq('estado', 'draft')
      // Una venta de mostrador («Se lleva ahora», en caja) no es una orden ni un encargo (0068).
      .eq('es_mostrador', false)
    if (sedeId) q = q.eq('sede_id', sedeId)
    return q.order('horario_entrega', { ascending: true })
  })
  return ordenes.sort((a, b) => compararHoras(a.horario_entrega, b.horario_entrega))
}

async function cargarCatalogo() {
  const [productos, mayoristas] = await Promise.all([
    supabase.from('products').select('id, nombre, modo_produccion, product_sizes(id, tamano, precio, visible_publico)').order('nombre'),
    supabase.from('customers').select('id, nombre, tamano_habitual, hora_habitual').eq('es_mayorista', true).order('nombre'),
  ])
  if (productos.error) throw productos.error
  if (mayoristas.error) throw mayoristas.error
  const todos = productos.data
  return {
    empanadas: ordenarEmpanadas(todos),
    // Postres y lo demás que se pide por línea (no empanadas, no bebidas: no se producen).
    postres: todos.filter((p) => !/^empanada\b/i.test(p.nombre) && p.modo_produccion !== 'no_produce'),
    todos,
    mayoristas: mayoristas.data,
  }
}

function resumenLineas(items) {
  if (!items?.length) return 'Sin líneas'
  const cuenta = (xs) => xs.reduce((n, i) => n + i.cantidad, 0)
  const empanadas = items.filter((i) => /^empanada\b/i.test(i.nombre_producto))
  const otros = items.filter((i) => !/^empanada\b/i.test(i.nombre_producto))
  const partes = []
  const med = empanadas.filter((i) => i.tamano === 'Mediana')
  const gr = empanadas.filter((i) => i.tamano !== 'Mediana')
  if (med.length) partes.push(`${cuenta(med)} empanadas medianas`)
  if (gr.length) partes.push(`${cuenta(gr)} empanadas grandes`)
  if (otros.length) partes.push(otros.map((i) => `${i.cantidad} × ${i.nombre_producto}${i.tamano ? ` (${i.tamano})` : ''}`).join(', '))
  return partes.join(' · ')
}

const ESTADOS_AVANZADOS = ['in_production', 'out_for_delivery', 'delivered']
/** ¿Ya está pagada? Por sus cobros (Entrega B) o, para pedidos de antes, por su estado y medio de pago. */
function estaPagada(o, cobrado) {
  const total = Number(o.total)
  if (o.estado === 'cancelled') return false
  if (total > 0 && cobrado >= total - 0.001) return true
  if (o.estado === 'paid') return true
  return o.canal !== 'mayorista' && ESTADOS_AVANZADOS.includes(o.estado) && o.metodo_pago && o.metodo_pago !== 'contraentrega'
}

function CobroEnOrden({ orden, cobrado, onCobrada }) {
  const [abierto, setAbierto] = useState(false)
  useTapaBarraHoja(abierto)
  const [medio, setMedio] = useState('efectivo')
  const [totalTexto, setTotalTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const sinTotal = orden.total_pendiente || !(Number(orden.total) > 0)
  const totalManual = totalTexto.trim() ? Number(totalTexto.replace(',', '.')) : null
  const falta = sinTotal ? totalManual : Math.max(0, Number(orden.total) - cobrado)
  const cobrar = async () => {
    setEnviando(true)
    setError(null)
    try {
      await cobrarPedido(orden.numero, { medio, ...(sinTotal ? { total: totalManual } : {}) })
      setAbierto(false)
      onCobrada()
    } catch (e) {
      setError(mensajeDeError(e))
    } finally {
      setEnviando(false)
    }
  }
  if (!abierto)
    return (
      <button type="button" onClick={() => setAbierto(true)} className="h-10 flex-1 rounded-xl bg-tinta px-3 text-xs font-bold text-white transition hover:bg-black">
        Cobrar
      </button>
    )
  return (
    <div className="mt-2 w-full space-y-2 rounded-xl border border-borde bg-white p-2.5">
      {sinTotal && (
        <input
          value={totalTexto}
          onChange={(e) => setTotalTexto(e.target.value.replace(/[^\d.,]/g, ''))}
          inputMode="decimal"
          placeholder="Total S/ (a mano)"
          aria-label="Total de la orden"
          className="h-10 w-full rounded-lg border border-borde px-3 text-sm outline-none focus:border-acento"
        />
      )}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Medio de pago">
        {MEDIOS.map(([v, t]) => (
          <button key={v} type="button" role="radio" aria-checked={medio === v} onClick={() => setMedio(v)} className={`rounded-full px-2.5 py-1 text-xs font-semibold ${medio === v ? 'bg-acento-oscuro text-white' : 'border border-borde'}`}>
            {t}
          </button>
        ))}
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setAbierto(false)} className="h-10 rounded-lg border border-borde px-3 text-xs font-semibold">
          Cancelar
        </button>
        <button type="button" disabled={enviando || !(falta > 0)} onClick={cobrar} className="h-10 flex-1 rounded-lg bg-tinta text-xs font-bold text-white disabled:opacity-50">
          {enviando ? 'Cobrando…' : falta > 0 ? `Cobrar ${formatoPrecio(falta)}` : 'Escribe el total'}
        </button>
      </div>
    </div>
  )
}

function TarjetaOrden({ orden, onAnular, anulando, cobrado, onCobrada }) {
  const estado = estadoEquipo(orden.estado)
  const canal = CANAL[orden.canal] ?? CANAL.presencial
  const puedeAnular = orden.estado === 'confirmed' || orden.estado === 'paid'
  const pagada = estaPagada(orden, cobrado)
  const puedeCobrar = !pagada && orden.estado !== 'cancelled' && orden.estado !== 'draft'
  return (
    <li className={`rounded-2xl border border-borde bg-hueso p-3.5 ${orden.estado === 'cancelled' ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">
            {orden.canal === 'rappi' ? `Rappi ${orden.referencia_externa ?? ''}` : (orden.customers?.nombre ?? 'Cliente')}
          </p>
          <p className="text-xs text-gris">
            {orden.numero} · {horaDeSalida(orden.horario_entrega) ?? 'Sin hora'}
            {orden.sedes?.nombre ? ` · ${orden.sedes.nombre}` : ''}
          </p>
        </div>
        <Pill tono={TONO_ESTADO[estado] ?? 'neutro'}>{estado}</Pill>
      </div>
      <p className="mt-2 text-sm leading-snug">{resumenLineas(orden.order_items)}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Pill tono={canal.tono}>{canal.texto}</Pill>
        {orden.total_pendiente ? <Pill tono="neutro">Total por cotizar</Pill> : <span className="text-xs font-semibold">{formatoPrecio(orden.total)}</span>}
        {orden.fuera_de_corte && <Pill tono="prioridad">Fuera de corte</Pill>}
        {orden.estado !== 'cancelled' && <Pill tono={pagada ? 'ok' : 'prioridad'}>{pagada ? 'Pagado' : 'Por cobrar'}</Pill>}
      </div>
      {(puedeCobrar || puedeAnular) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {puedeAnular && (
            <button
              type="button"
              disabled={anulando === orden.numero}
              onClick={() => onAnular(orden)}
              className="h-10 rounded-xl border border-borde px-3 text-xs font-semibold text-gris hover:border-tinta/30 disabled:opacity-50"
            >
              Anular
            </button>
          )}
          {puedeCobrar && <CobroEnOrden orden={orden} cobrado={cobrado} onCobrada={onCobrada} />}
        </div>
      )}
    </li>
  )
}

export default function Ordenes() {
  const { perfil } = useAuth()
  // Administración y los perfiles sin filtro de local (ordenes) eligen el local; el resto trabaja en el suyo.
  const eligeLocal = veTodosLosLocales(perfil?.perfiles, 'ordenes')
  const ahora = useAhora(30_000)
  const hoy = fechaLimaISO(ahora)
  const manana = sumarDiasISO(hoy, 1)
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [sedes, setSedes] = useState([])
  const [errorAccion, setErrorAccion] = useState(null)
  const [anulando, setAnulando] = useState(null)

  // La fecha, el local y la pestaña viven en la dirección (/ordenes?fecha=…&local=…&ver=…): sobreviven a recargar,
  // viajan a Nuevo pedido y vuelven. Sin fecha en la dirección se mira «mañana», el día en que se trabaja esta lista.
  const fecha = fechaDeLaDireccion(params.get('fecha')) ?? manana
  const verPedido = PESTANA_ANTERIOR[params.get('ver')] ?? params.get('ver')
  const pestana = PESTANAS.some((p) => p.id === verPedido) ? verPedido : 'mayoristas'
  const [filtroCanal, setFiltroCanal] = useState('todos')
  const [formMayorista, setFormMayorista] = useState(params.get('ver') === 'mayorista')
  const [formRappi, setFormRappi] = useState(params.get('ver') === 'rappi')
  const localElegido = localDeLaDireccion(params.get('local'))
  // Administración arranca en el primer local (como siempre); el perfil Órdenes no se filtra por local: «Todos».
  const localPorDefecto = perfil?.rol === 'admin' ? (sedes[0]?.id ?? '') : ''
  const sedeId = eligeLocal ? (localElegido === 'todos' ? '' : (localElegido ?? localPorDefecto)) : (perfil?.sedeId ?? '')
  const nombreLocal = eligeLocal ? (sedes.find((s) => s.id === sedeId)?.nombre ?? null) : (perfil?.sedeNombre ?? null)
  const destino = textoRegistrandoPara(fecha, nombreLocal)

  const cambiar = useCallback(
    (cambios) =>
      setParams(
        (actual) => {
          const nuevo = new URLSearchParams(actual)
          for (const [k, v] of Object.entries(cambios)) {
            if (v === null || v === undefined || v === '') nuevo.delete(k)
            else nuevo.set(k, v)
          }
          return nuevo
        },
        { replace: true }
      ),
    [setParams]
  )
  const elegirFecha = (f) => cambiar({ fecha: f === manana ? null : f })

  // Una orden a medio llenar no se pierde al cambiar de fecha, local o pestaña (los formularios quedan montados);
  // solo al salir de Órdenes, y para eso se pregunta antes.
  const [pendientes, setPendientes] = useState({ mayorista: false, rappi: false })
  const marcarMayorista = useCallback((v) => setPendientes((p) => (p.mayorista === v ? p : { ...p, mayorista: v })), [])
  const marcarRappi = useCallback((v) => setPendientes((p) => (p.rappi === v ? p : { ...p, rappi: v })), [])
  const hayPendiente = pendientes.mayorista || pendientes.rappi
  // En el celular, mientras hay una orden a medio llenar, la barra de abajo se esconde (queda solo «Registrar»).
  useOcultarMenuInferior(hayPendiente)
  useEffect(() => {
    if (!hayPendiente) return
    const avisar = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [hayPendiente])

  // «Nuevo encargo» abre Nuevo pedido con esta fecha y este local, y trae de vuelta a esta misma vista.
  const volver = `/ordenes?${new URLSearchParams({ fecha, ...(eligeLocal ? { local: sedeId || 'todos' } : {}) }).toString()}`
  const irANuevoEncargo = (e) => {
    e.preventDefault()
    if (hayPendiente && !window.confirm('Tienes una orden a medio llenar en Mayorista o Rappi. Si sales, se pierde. ¿Salir igual?')) return
    const q = new URLSearchParams({ fecha, volver })
    if (eligeLocal && sedeId) q.set('local', sedeId)
    navigate(`/nuevo-pedido?${q.toString()}`)
  }

  useEffect(() => {
    if (!eligeLocal) return
    supabase
      .from('sedes')
      .select('id, nombre')
      .eq('activo', true)
      .order('nombre')
      .then(({ data }) => setSedes(data ?? []))
  }, [eligeLocal])

  const { datos: ordenes, error, recargar } = useDatosVivos(() => cargarOrdenes(fecha, sedeId), { tablas: ['orders'], deps: [fecha, sedeId] })
  // Lo cobrado de cada orden (los cobros se leen por la API): se refresca con cada cambio de las órdenes.
  const [cobrado, setCobrado] = useState({})
  useEffect(() => {
    // Recién cuando llegan las órdenes (antes se pedía también con la lista vacía: dos o tres llamadas al abrir).
    if (!ordenes) return
    let vivo = true
    cobradoDelDia(fecha, eligeLocal ? sedeId : null)
      .then((c) => vivo && setCobrado(c))
      .catch(() => vivo && setCobrado({}))
    return () => {
      vivo = false
    }
  }, [fecha, sedeId, eligeLocal, ordenes])
  const mayoristas = (ordenes ?? []).filter((o) => o.canal === 'mayorista')
  const canalesFiltro = FILTROS_CANAL.find((f) => f.id === filtroCanal)?.canales
  const encargos = (ordenes ?? []).filter((o) => o.canal !== 'mayorista' && (!canalesFiltro || canalesFiltro.includes(o.canal)))
  const cuentaCanal = (f) => (ordenes ?? []).filter((o) => o.canal !== 'mayorista' && o.estado !== 'cancelled' && (!f.canales || f.canales.includes(o.canal))).length
  const { datos: catalogo, error: errorCatalogo, recargar: recargarCatalogo } = useDatosVivos(cargarCatalogo)

  const corte = useMemo(() => evaluarCorteOrden(ahora, fecha), [ahora, fecha])
  const mananaEsLaFecha = fecha === manana
  const minutosHastaCorte = useMemo(() => {
    if (!mananaEsLaFecha || corte.fueraDeCorte) return null
    const partes = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ahora).split(':').map(Number)
    return CORTE_HORA * 60 + CORTE_MINUTO - (partes[0] * 60 + partes[1])
  }, [ahora, mananaEsLaFecha, corte])

  const anular = async (orden) => {
    if (!window.confirm(`¿Anular la orden ${orden.numero}?`)) return
    setAnulando(orden.numero)
    setErrorAccion(null)
    const problema = await actualizarEstadoPedido(orden.numero, 'cancelled')
    setAnulando(null)
    if (problema) setErrorAccion(problema)
    recargar()
  }

  const alRegistrar = () => {
    recargar()
    recargarCatalogo()
  }

  return (
    <>
      <Portada titulo="Órdenes" subtitulo="Mayoristas, Rappi y encargos" />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {[
          { f: hoy, t: 'Hoy' },
          { f: manana, t: 'Mañana' },
        ].map((x) => (
          <button
            key={x.t}
            type="button"
            aria-pressed={fecha === x.f}
            onClick={() => elegirFecha(x.f)}
            className={`h-11 rounded-full px-4 text-sm font-semibold transition-colors ${fecha === x.f ? 'bg-acento-suave text-acento-oscuro' : 'bg-borde/60 text-gris'}`}
          >
            {x.t}
          </button>
        ))}
        <label className="sr-only" htmlFor="ord-fecha">
          Otra fecha
        </label>
        <input
          id="ord-fecha"
          type="date"
          value={fecha}
          onChange={(e) => {
            if (fechaDeLaDireccion(e.target.value)) elegirFecha(e.target.value)
          }}
          className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm outline-none focus:border-acento"
        />
        {eligeLocal && sedes.length > 0 && (
          <select
            value={sedeId}
            onChange={(e) => cambiar({ local: e.target.value || 'todos' })}
            aria-label="Local"
            className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm font-semibold outline-none focus:border-acento"
          >
            <option value="">Todos los locales</option>
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        )}
      </div>

      {mananaEsLaFecha && (
        <Tarjeta className={`mt-3 flex items-center gap-3 p-3 ${corte.fueraDeCorte ? 'border-acento bg-acento-suave' : ''}`}>
          <AlertTriangle size={18} className={corte.fueraDeCorte ? 'text-acento-oscuro' : 'text-gris'} aria-hidden="true" />
          <p className="text-sm">
            {corte.fueraDeCorte ? (
              <>
                <span className="font-semibold text-acento-oscuro">Ya pasó el corte de las {CORTE_TEXTO}</span> — las órdenes nuevas para mañana se registran igual, marcadas «fuera de corte».
              </>
            ) : (
              <>
                Corte a las <span className="font-semibold">{CORTE_TEXTO}</span>
                {minutosHastaCorte !== null && minutosHastaCorte > 0 && (
                  <span className="text-gris"> · faltan {Math.floor(minutosHastaCorte / 60) > 0 ? `${Math.floor(minutosHastaCorte / 60)} h ` : ''}{minutosHastaCorte % 60} min</span>
                )}
              </>
            )}
          </p>
        </Tarjeta>
      )}

      <div role="tablist" aria-label="Órdenes" className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-borde/60 p-1 md:max-w-sm">
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={pestana === p.id}
            onClick={() => cambiar({ ver: p.id === 'mayoristas' ? null : p.id })}
            className={`h-11 rounded-lg text-sm font-semibold transition-colors ${pestana === p.id ? 'bg-tinta text-white shadow-sm' : 'text-gris hover:text-tinta'}`}
          >
            {p.etiqueta}
            {ordenes && (
              <span className={`ml-1.5 text-xs ${pestana === p.id ? 'text-white/70' : ''}`}>
                {(p.id === 'mayoristas' ? mayoristas : (ordenes ?? []).filter((o) => o.canal !== 'mayorista')).filter((o) => o.estado !== 'cancelled').length}
              </span>
            )}
          </button>
        ))}
      </div>

      {errorAccion && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {errorAccion}
        </p>
      )}
      {error && <ErrorCarga mensaje={error} />}
      {!ordenes && !error && <Cargando texto="Cargando órdenes…" />}

      <div className="mt-4">
        {/* ——— Mayoristas ——— */}
        <div hidden={pestana !== 'mayoristas'}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-sm text-gris">
              {mayoristas.filter((o) => o.estado !== 'cancelled').length} orden(es) para {fecha === hoy ? 'hoy' : fecha === manana ? 'mañana' : fechaCorta(fecha)}
            </p>
            <button
              type="button"
              aria-expanded={formMayorista}
              onClick={() => setFormMayorista((x) => !x)}
              className={`flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${formMayorista ? 'border border-borde text-gris' : 'bg-tinta text-white shadow-sm hover:bg-black'}`}
            >
              <Plus size={14} aria-hidden="true" className={formMayorista ? 'rotate-45 transition' : 'transition'} />
              {formMayorista ? 'Cerrar' : 'Nueva orden'}
            </button>
          </div>
          {errorCatalogo && <ErrorCarga mensaje={errorCatalogo} />}
          {catalogo && (
            <div hidden={!formMayorista} className="mb-5 rounded-3xl border border-borde/70 bg-white p-4 shadow-sm">
              <p className="mb-3 rounded-xl border border-acento/40 bg-acento-suave px-3 py-2.5 text-sm font-semibold text-acento-oscuro" aria-live="polite">
                {destino}
              </p>
              <FormMayorista
                empanadas={catalogo.empanadas}
                postres={catalogo.postres}
                mayoristas={catalogo.mayoristas}
                fecha={fecha}
                corte={corte}
                sedeId={eligeLocal ? sedeId : undefined}
                destino={destino}
                onPendiente={marcarMayorista}
                onRegistrada={alRegistrar}
              />
            </div>
          )}
          {ordenes && mayoristas.length === 0 ? (
            <Tarjeta className="text-center text-sm text-gris">No hay órdenes de mayoristas para esa fecha{sedeId ? ` en ${nombreLocal ?? 'este local'}` : ''}.</Tarjeta>
          ) : (
            <ul className="grid gap-2.5 xl:grid-cols-2 2xl:grid-cols-3">
              {mayoristas.map((o) => (
                <TarjetaOrden key={o.numero} orden={o} onAnular={anular} anulando={anulando} cobrado={cobrado[o.numero] ?? 0} onCobrada={recargar} />
              ))}
            </ul>
          )}
        </div>

        {/* ——— Encargos (incluye Rappi como canal) ——— */}
        <div hidden={pestana !== 'encargos'}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]" role="group" aria-label="Canal">
              {FILTROS_CANAL.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filtroCanal === f.id}
                  onClick={() => setFiltroCanal(f.id)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition ${filtroCanal === f.id ? 'bg-tinta text-white' : 'border border-borde bg-white text-tinta hover:border-tinta/40'}`}
                >
                  {f.texto} <span className="opacity-60">{ordenes ? cuentaCanal(f) : ''}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                aria-expanded={formRappi}
                onClick={() => setFormRappi((x) => !x)}
                className="flex h-10 items-center gap-1.5 rounded-xl border border-borde bg-white px-3 text-xs font-semibold text-tinta hover:border-tinta/40"
              >
                <Plus size={14} aria-hidden="true" />
                Pedido Rappi
              </button>
              <Link to="/nuevo-pedido" onClick={irANuevoEncargo} className="flex h-10 items-center gap-1.5 rounded-xl bg-tinta px-3 text-xs font-bold text-white shadow-sm hover:bg-black">
                <Plus size={14} aria-hidden="true" />
                Nuevo encargo
              </Link>
            </div>
          </div>
          {catalogo && (
            <div hidden={!formRappi} className="mb-5 rounded-3xl border border-borde/70 bg-white p-4 shadow-sm">
              <p className="mb-3 rounded-xl border border-acento/40 bg-acento-suave px-3 py-2.5 text-sm font-semibold text-acento-oscuro" aria-live="polite">
                {destino}
              </p>
              <FormRappi
                productos={catalogo.todos}
                fecha={fecha}
                corte={corte}
                sedeId={eligeLocal ? sedeId : undefined}
                destino={destino}
                onPendiente={marcarRappi}
                onRegistrada={alRegistrar}
              />
            </div>
          )}
          {ordenes && encargos.length === 0 ? (
            <Tarjeta className="text-center text-sm text-gris">No hay encargos {filtroCanal !== 'todos' ? 'de ese canal ' : ''}para esa fecha.</Tarjeta>
          ) : (
            <ul className="grid gap-2.5 xl:grid-cols-2 2xl:grid-cols-3">
              {encargos.map((o) => (
                <TarjetaOrden key={o.numero} orden={o} onAnular={anular} anulando={anulando} cobrado={cobrado[o.numero] ?? 0} onCobrada={recargar} />
              ))}
            </ul>
          )}
        </div>
      </div>

      <HojaDelDiaBarra
        fecha={fecha}
        sedeId={sedeId}
        esAdmin={eligeLocal}
        nombreLocal={nombreLocal}
        oculta={hayPendiente}
        parciales={[
          { hoja: 'mayoristas', texto: 'Solo mayoristas' },
          { hoja: 'agendados', texto: 'Solo agendados' },
        ]}
      />
      <div className="h-6" />
    </>
  )
}
