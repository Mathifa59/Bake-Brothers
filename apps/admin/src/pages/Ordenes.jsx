import { useOcultarMenuInferior } from '../components/bakeos/LayoutBakeOS'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { veTodosLosLocales } from '@bakebrothers/domain'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Plus } from 'lucide-react'
import { CORTE_HORA, CORTE_MINUTO, CORTE_TEXTO, estadoEquipo, evaluarCorteOrden, fechaLimaISO, sumarDiasISO } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { actualizarEstadoPedido, traerTodo, useAhora, useDatosVivos } from '../lib/datos'
import { fechaCorta, formatoPrecio } from '../utils/formato'
import { fechaDeLaDireccion, localDeLaDireccion, mensajeDeError, ordenarEmpanadas, textoRegistrandoPara } from '../utils/ordenes'
import { Cargando, ErrorCarga, Pill, Portada, Tarjeta } from '../components/bakeos/ui'
import FormMayorista from '../components/ordenes/FormMayorista'
import FormRappi from '../components/ordenes/FormRappi'
import ImprimirHojas from '../components/ordenes/ImprimirHojas'

const PESTANAS = [
  { id: 'lista', etiqueta: 'Del día' },
  { id: 'mayorista', etiqueta: 'Mayorista' },
  { id: 'rappi', etiqueta: 'Rappi' },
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
  return traerTodo(() => {
    let q = supabase
      .from('orders')
      .select(
        'numero, estado, canal, horario_entrega, total, total_pendiente, fuera_de_corte, referencia_externa, nota, sedes(nombre), customers(nombre), order_items(nombre_producto, tamano, cantidad)'
      )
      .eq('fecha_entrega', fecha)
      .neq('estado', 'draft')
    if (sedeId) q = q.eq('sede_id', sedeId)
    return q.order('horario_entrega', { ascending: true })
  })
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

function TarjetaOrden({ orden, onAnular, anulando }) {
  const estado = estadoEquipo(orden.estado)
  const canal = CANAL[orden.canal] ?? CANAL.presencial
  const puedeAnular = orden.estado === 'confirmed' || orden.estado === 'paid'
  return (
    <li className={`rounded-2xl border border-borde bg-hueso p-3.5 ${orden.estado === 'cancelled' ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">
            {orden.canal === 'rappi' ? `Rappi ${orden.referencia_externa ?? ''}` : (orden.customers?.nombre ?? 'Cliente')}
          </p>
          <p className="text-xs text-gris">
            {orden.numero} · {orden.horario_entrega}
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
      </div>
      {puedeAnular && (
        <button
          type="button"
          disabled={anulando === orden.numero}
          onClick={() => onAnular(orden)}
          className="mt-3 h-10 w-full rounded-xl border border-borde text-xs font-semibold text-gris disabled:opacity-50"
        >
          Anular
        </button>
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
  const pestana = PESTANAS.some((p) => p.id === params.get('ver')) ? params.get('ver') : 'lista'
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

      <div role="tablist" aria-label="Órdenes" className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-borde/60 p-1 md:max-w-md">
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={pestana === p.id}
            onClick={() => cambiar({ ver: p.id === 'lista' ? null : p.id })}
            className={`h-11 rounded-lg text-sm font-semibold transition-colors ${pestana === p.id ? 'bg-tinta text-white' : 'text-gris'}`}
          >
            {p.etiqueta}
          </button>
        ))}
      </div>

      {errorAccion && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {errorAccion}
        </p>
      )}

      <div className="mt-4 pb-8">
        {pestana === 'lista' && (
          <>
            {error && <ErrorCarga mensaje={error} />}
            {!ordenes && !error && <Cargando texto="Cargando órdenes…" />}
            {ordenes && (
              <>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-sm text-gris">
                    {ordenes.filter((o) => o.estado !== 'cancelled').length} orden(es) para {fecha === hoy ? 'hoy' : fecha === manana ? 'mañana' : fechaCorta(fecha)}
                  </p>
                  <Link
                    to="/nuevo-pedido"
                    onClick={irANuevoEncargo}
                    className="flex h-10 items-center gap-1.5 rounded-xl border border-tinta px-3 text-xs font-semibold text-tinta"
                  >
                    <Plus size={14} aria-hidden="true" />
                    Nuevo encargo
                  </Link>
                </div>
                <ImprimirHojas fecha={fecha} sedeId={sedeId} esAdmin={eligeLocal} />
                {ordenes.length === 0 ? (
                  <Tarjeta className="text-center text-sm text-gris">No hay órdenes para esa fecha{sedeId ? ` en ${nombreLocal ?? 'este local'}` : ''}. Registra una en Mayorista o Rappi.</Tarjeta>
                ) : (
                  <ul className="grid gap-2.5 xl:grid-cols-2 2xl:grid-cols-3">
                    {ordenes.map((o) => (
                      <TarjetaOrden key={o.numero} orden={o} onAnular={anular} anulando={anulando} />
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}

        {pestana !== 'lista' && errorCatalogo && <ErrorCarga mensaje={errorCatalogo} />}
        {pestana !== 'lista' && !catalogo && !errorCatalogo && <Cargando texto="Cargando catálogo…" />}
        {pestana !== 'lista' && (
          <p className="mb-3 rounded-xl border border-acento/40 bg-acento-suave px-3 py-2.5 text-sm font-semibold text-acento-oscuro" aria-live="polite">
            {destino}
          </p>
        )}
        {catalogo && (
          <div hidden={pestana !== 'mayorista'}>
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
        {catalogo && (
          <div hidden={pestana !== 'rappi'}>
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
      </div>
    </>
  )
}
