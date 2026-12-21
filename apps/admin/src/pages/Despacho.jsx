import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, Minus, PackageCheck, Plus, Truck, Undo2 } from 'lucide-react'
import { fechaLimaISO, horaDeSalida, lineaPendienteDeEntrega, NOMBRE_ESTADO_DESPACHO, sumarDiasISO } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { useAhora, useDatosVivos } from '../lib/datos'
import { deshacerEntregaParcial, guardarEmpaque, registrarEntrega, traerDespacho } from '../lib/apiClient'
import { fechaCorta, formatoPrecio } from '../utils/formato'
import { Cargando, ErrorCarga, Pill, Portada, Tarjeta } from '../components/bakeos/ui'

/**
 * Fase 2 · D2 — Empaque y despacho. Empaque verifica cada línea (completa o parcial); con todo completo el pedido
 * queda «Empacado». Despacho entrega lo que hay: si falta una parte, el pedido queda «Entrega parcial», abierto, con
 * lo pendiente a la vista. El stock sale solo por lo entregado. El cobro no cambia (se cobra como siempre).
 */

const PESTANAS = [
  { id: 'por_empacar', titulo: 'Por empacar' },
  { id: 'empacado', titulo: 'Empacados' },
  { id: 'entrega_parcial', titulo: 'Entrega parcial' },
]

const MENSAJES = {
  OTRO_LOCAL: 'Ese pedido es de otro local.',
  PEDIDO_POR_PAGAR: 'El pedido espera el pago: todavía no se empaca ni se entrega.',
  PEDIDO_CERRADO: 'El pedido ya está entregado o anulado.',
  PEDIDO_SIN_LOCAL: 'El pedido no tiene local: primero tómalo en Pedidos.',
  ENTREGA_VACIA: 'Pon al menos una cantidad para entregar.',
  CANTIDAD_INVALIDA: 'Alguna cantidad no cuadra con el pedido.',
  ENTREGA_YA_DESHECHA: 'Esa entrega ya estaba deshecha.',
  PEDIDO_ENTREGADO: 'El pedido ya está entregado: usa «Deshacer entrega» en Pedidos.',
}
const mensaje = (err) => MENSAJES[err?.codigo] ?? err?.message ?? 'No se pudo guardar.'

const nombreLinea = (l) => [l.nombre, l.tamano, l.sabor].filter(Boolean).join(' · ')

function Contador({ valor, max, onCambiar, etiqueta }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={etiqueta}>
      <button
        type="button"
        onClick={() => onCambiar(Math.max(0, valor - 1))}
        disabled={valor <= 0}
        aria-label="Uno menos"
        className="grid h-10 w-10 place-items-center rounded-xl border border-borde bg-hueso text-tinta transition active:scale-95 disabled:opacity-30"
      >
        <Minus size={16} aria-hidden="true" />
      </button>
      <span className="w-14 text-center text-base font-bold tabular-nums">
        {valor}
        <span className="text-xs font-medium text-gris">/{max}</span>
      </span>
      <button
        type="button"
        onClick={() => onCambiar(Math.min(max, valor + 1))}
        disabled={valor >= max}
        aria-label="Uno más"
        className="grid h-10 w-10 place-items-center rounded-xl border border-borde bg-hueso text-tinta transition active:scale-95 disabled:opacity-30"
      >
        <Plus size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

function Empaque({ pedido, onListo }) {
  const [cant, setCant] = useState(() => Object.fromEntries(pedido.lineas.map((l) => [l.id, l.cantidadEmpacada])))
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const completo = pedido.lineas.every((l) => cant[l.id] >= l.cantidad)
  const guardar = async () => {
    setEnviando(true)
    setError(null)
    try {
      await guardarEmpaque(pedido.numero, pedido.lineas.map((l) => ({ itemId: l.id, cantidad: cant[l.id] })))
      onListo()
    } catch (err) {
      setError(mensaje(err))
    } finally {
      setEnviando(false)
    }
  }
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {pedido.lineas.map((l) => {
          const lleno = cant[l.id] >= l.cantidad
          return (
            <li key={l.id} className={`flex items-center gap-3 rounded-xl border p-2.5 transition-colors ${lleno ? 'border-ok/40 bg-ok-suave/50' : 'border-borde bg-hueso'}`}>
              <button
                type="button"
                onClick={() => setCant((c) => ({ ...c, [l.id]: lleno ? 0 : l.cantidad }))}
                aria-pressed={lleno}
                aria-label={`${lleno ? 'Quitar' : 'Marcar'} completo: ${nombreLinea(l)}`}
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border-2 transition active:scale-95 ${lleno ? 'border-ok bg-ok text-white' : 'border-borde bg-white text-transparent'}`}
              >
                <Check size={18} strokeWidth={3} aria-hidden="true" />
              </button>
              <p className="min-w-0 flex-1 text-sm font-semibold leading-snug">{nombreLinea(l)}</p>
              <Contador valor={cant[l.id]} max={l.cantidad} etiqueta={`Empacado de ${nombreLinea(l)}`} onCambiar={(n) => setCant((c) => ({ ...c, [l.id]: n }))} />
            </li>
          )
        })}
      </ul>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        disabled={enviando}
        onClick={guardar}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-tinta text-sm font-semibold text-white shadow-sm transition hover:opacity-90 active:scale-[.99] disabled:opacity-50"
      >
        <PackageCheck size={18} aria-hidden="true" />
        {enviando ? 'Guardando…' : completo ? 'Listo: todo empacado' : 'Guardar lo empacado'}
      </button>
    </div>
  )
}

function Entrega({ pedido, onListo }) {
  const pendientes = pedido.lineas.filter((l) => lineaPendienteDeEntrega(l) > 0)
  const [cant, setCant] = useState(() => Object.fromEntries(pendientes.map((l) => [l.id, lineaPendienteDeEntrega(l)])))
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const total = pendientes.reduce((n, l) => n + lineaPendienteDeEntrega(l), 0)
  const ahora = pendientes.reduce((n, l) => n + (cant[l.id] ?? 0), 0)
  const quedan = pendientes.filter((l) => (cant[l.id] ?? 0) < lineaPendienteDeEntrega(l))
  // Falta cobrar: se avisa y la entrega pide un segundo toque, para que nadie se lleve un pedido sin pagar por descuido.
  const debe = (pedido.porCobrar ?? 0) > 0 || pedido.totalPorCotizar
  const [confirmaSinCobro, setConfirmaSinCobro] = useState(false)
  const entregar = async () => {
    if (debe && !confirmaSinCobro) {
      setConfirmaSinCobro(true)
      return
    }
    setEnviando(true)
    setError(null)
    try {
      await registrarEntrega(
        pedido.numero,
        pendientes.filter((l) => cant[l.id] > 0).map((l) => ({ itemId: l.id, cantidad: cant[l.id] })),
        nota.trim()
      )
      onListo()
    } catch (err) {
      setError(mensaje(err))
    } finally {
      setEnviando(false)
    }
  }
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {pendientes.map((l) => (
          <li key={l.id} className="flex items-center gap-3 rounded-xl border border-borde bg-hueso p-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-snug">{nombreLinea(l)}</p>
              {l.cantidadEntregada > 0 && <p className="text-xs text-gris">Ya entregado {l.cantidadEntregada} de {l.cantidad}</p>}
            </div>
            <Contador valor={cant[l.id]} max={lineaPendienteDeEntrega(l)} etiqueta={`Entregar de ${nombreLinea(l)}`} onCambiar={(n) => setCant((c) => ({ ...c, [l.id]: n }))} />
          </li>
        ))}
      </ul>
      {quedan.length > 0 && ahora > 0 && (
        <p className="rounded-xl bg-acento-suave/60 px-3 py-2 text-[13px] text-acento-oscuro">
          Queda pendiente: {quedan.map((l) => `${lineaPendienteDeEntrega(l) - (cant[l.id] ?? 0)} ${l.nombre}`).join(', ')}. El pedido sigue abierto.
        </p>
      )}
      {debe && (
        <p role={confirmaSinCobro ? 'alert' : undefined} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          {pedido.totalPorCotizar ? (
            <>
              <span className="font-semibold">Total por cotizar y sin cobrar.</span> Cóbralo en Órdenes antes de entregar, o entrégalo si se cobra después.
            </>
          ) : (
            <>
              <span className="font-semibold">Falta cobrar {formatoPrecio(pedido.porCobrar)}.</span> Cóbralo en Órdenes antes de entregar, o entrégalo si se cobra después.
            </>
          )}
          {confirmaSinCobro && <span className="mt-1 block font-semibold">Toca de nuevo para entregar sin cobrar.</span>}
        </p>
      )}
      <input
        type="text"
        value={nota}
        onChange={(e) => setNota(e.target.value)}
        maxLength={300}
        placeholder="Nota (opcional): ej. el resto lo recoge mañana"
        aria-label="Nota de la entrega"
        className="h-11 w-full rounded-xl border border-borde bg-hueso px-3 text-sm outline-none transition focus:border-acento"
      />
      {error && <p role="alert" className="rounded-xl bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        disabled={enviando || ahora === 0}
        onClick={entregar}
        className={`flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-white shadow-sm transition hover:opacity-90 active:scale-[.99] disabled:opacity-40 ${confirmaSinCobro ? 'bg-amber-700' : 'bg-ok'}`}
      >
        <Truck size={18} aria-hidden="true" />
        {enviando
          ? 'Guardando…'
          : `${ahora === total ? 'Entregar todo' : `Entregar ${ahora} de ${total}`}${confirmaSinCobro ? ' sin cobrar' : ''}`}
      </button>
    </div>
  )
}

function Entregas({ pedido, esAdmin, onListo }) {
  const [abierta, setAbierta] = useState(null)
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState(null)
  if (pedido.entregas.length === 0) return null
  const deshacer = async (id) => {
    setError(null)
    try {
      await deshacerEntregaParcial(pedido.numero, id, motivo.trim())
      setAbierta(null)
      setMotivo('')
      onListo()
    } catch (err) {
      setError(mensaje(err))
    }
  }
  return (
    <div className="mt-3 border-t border-borde pt-3">
      <p className="text-[11px] font-bold uppercase tracking-wider text-gris">Entregas</p>
      <ul className="mt-1.5 space-y-1.5">
        {pedido.entregas.map((e) => (
          <li key={e.id} className="text-[13px]">
            <div className="flex items-center gap-2">
              <span className="font-semibold">#{e.numero}</span>
              <span className="text-gris">
                {new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' }).format(new Date(e.entregadoEn))}
                {e.por ? ` · ${e.por}` : ''} · {formatoPrecio(e.monto)}
              </span>
              {esAdmin && abierta !== e.id && (
                <button type="button" onClick={() => setAbierta(e.id)} className="ml-auto flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-acento-oscuro">
                  <Undo2 size={13} aria-hidden="true" /> Deshacer
                </button>
              )}
            </div>
            {e.nota && <p className="text-xs text-gris">{e.nota}</p>}
            {abierta === e.id && (
              <div className="mt-1.5 flex gap-2">
                <input
                  value={motivo}
                  onChange={(x) => setMotivo(x.target.value)}
                  placeholder="Motivo (obligatorio)"
                  aria-label="Motivo para deshacer la entrega"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-borde bg-hueso px-3 text-sm outline-none focus:border-acento"
                />
                <button type="button" disabled={motivo.trim().length < 3} onClick={() => deshacer(e.id)} className="h-10 rounded-xl bg-tinta px-3 text-xs font-semibold text-white disabled:opacity-40">
                  Deshacer
                </button>
                <button type="button" onClick={() => setAbierta(null)} className="h-10 rounded-xl border border-borde px-3 text-xs text-gris">
                  No
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 rounded-xl bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
    </div>
  )
}

function TarjetaDespacho({ pedido, hoy, abierto, onAbrir, esAdmin, mostrarSede, onListo }) {
  const [modo, setModo] = useState(pedido.despacho === 'por_empacar' ? 'empacar' : 'entregar')
  const piezas = pedido.lineas.reduce((n, l) => n + l.cantidad, 0)
  const entregadas = pedido.lineas.reduce((n, l) => n + l.cantidadEntregada, 0)
  const tono = pedido.despacho === 'entrega_parcial' ? 'prioridad' : pedido.despacho === 'empacado' ? 'ok' : 'neutro'
  return (
    <li className={`rounded-2xl border bg-white shadow-sm transition-shadow ${abierto ? 'border-acento/40 shadow-md' : 'border-borde hover:shadow-md'}`}>
      <button type="button" onClick={onAbrir} aria-expanded={abierto} className="flex w-full items-start gap-3 p-3.5 text-left">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-bold tracking-tight">{pedido.numero}</span>
            <Pill tono={tono}>{NOMBRE_ESTADO_DESPACHO[pedido.despacho]}</Pill>
            {pedido.fechaEntrega !== hoy && <Pill>Del {fechaCorta(pedido.fechaEntrega)}</Pill>}
          </div>
          <p className="mt-0.5 truncate text-[13px] text-gris">
            {horaDeSalida(pedido.hora) ?? 'Sin hora'} · {pedido.tipoEntrega === 'tienda' ? 'Recojo' : 'Delivery'}
            {pedido.cliente ? ` · ${pedido.cliente}` : ''}
            {mostrarSede && pedido.sede ? ` · ${pedido.sede}` : ''}
          </p>
          <p className="mt-1 truncate text-[13px] font-medium">
            {pedido.lineas.map((l) => `${l.cantidad} × ${l.nombre}`).join(' · ')}
          </p>
          <p className="mt-0.5 text-xs text-gris">
            {piezas} {piezas === 1 ? 'pieza' : 'piezas'}
            {entregadas > 0 && <span className="text-acento-oscuro"> · faltan {piezas - entregadas}</span>}
          </p>
        </div>
        <ChevronDown size={20} aria-hidden="true" className={`mt-1 shrink-0 text-gris transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <div className="border-t border-borde px-3.5 pb-3.5 pt-3">
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-borde/50 p-1" role="tablist" aria-label="Qué hacer">
            {[
              { id: 'empacar', t: 'Empacar' },
              { id: 'entregar', t: 'Entregar' },
            ].map((x) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={modo === x.id}
                onClick={() => setModo(x.id)}
                className={`h-10 rounded-lg text-sm font-semibold transition ${modo === x.id ? 'bg-white text-tinta shadow-sm' : 'text-gris'}`}
              >
                {x.t}
              </button>
            ))}
          </div>
          {modo === 'empacar' ? <Empaque pedido={pedido} onListo={onListo} /> : <Entrega pedido={pedido} onListo={onListo} />}
          <Entregas pedido={pedido} esAdmin={esAdmin} onListo={onListo} />
        </div>
      )}
    </li>
  )
}

export default function Despacho() {
  const { perfil } = useAuth()
  const esAdmin = perfil?.rol === 'admin'
  const hoy = fechaLimaISO(useAhora(60_000))
  const manana = sumarDiasISO(hoy, 1)
  const [fecha, setFecha] = useState(hoy)
  const [sedes, setSedes] = useState([])
  const [sedeId, setSedeId] = useState('')
  const [pestana, setPestana] = useState('por_empacar')
  const [abierto, setAbierto] = useState(null)

  useEffect(() => {
    if (!esAdmin) return
    supabase
      .from('sedes')
      .select('id, nombre')
      .eq('activo', true)
      .order('nombre')
      .then(({ data }) => setSedes(data ?? []))
  }, [esAdmin])

  const { datos, error, recargar } = useDatosVivos(() => traerDespacho(fecha, esAdmin ? sedeId || null : null), {
    tablas: ['orders'],
    deps: [fecha, sedeId],
    refrescarCadaMs: 60_000,
  })
  const pedidos = useMemo(() => (datos?.pedidos ?? []).filter((p) => p.despacho !== 'por_pagar'), [datos])
  const porPestana = (id) => pedidos.filter((p) => p.despacho === id)
  const porPagar = (datos?.pedidos ?? []).filter((p) => p.despacho === 'por_pagar').length
  const visibles = porPestana(pestana)
  const variasSedes = new Set(pedidos.map((p) => p.sede)).size > 1

  return (
    <>
      <Portada titulo="Despacho" subtitulo="Empacar y entregar: lo que falta queda a la vista" />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {[
          { f: hoy, t: 'Hoy' },
          { f: manana, t: 'Mañana' },
        ].map((x) => (
          <button
            key={x.t}
            type="button"
            aria-pressed={fecha === x.f}
            onClick={() => setFecha(x.f)}
            className={`h-11 rounded-full px-4 text-sm font-semibold transition-colors ${fecha === x.f ? 'bg-acento-suave text-acento-oscuro' : 'bg-borde/60 text-gris'}`}
          >
            {x.t}
          </button>
        ))}
        {esAdmin && (
          <select
            value={sedeId}
            onChange={(e) => setSedeId(e.target.value)}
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

      <div className="mt-3">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-borde/50 p-1" role="tablist" aria-label="Estado">
          {PESTANAS.map((p) => {
            const n = porPestana(p.id).length
            return (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={pestana === p.id}
                onClick={() => {
                  setPestana(p.id)
                  setAbierto(null)
                }}
                className={`flex h-14 flex-col items-center justify-center rounded-xl px-1 transition ${pestana === p.id ? 'bg-white text-tinta shadow-sm' : 'text-gris'}`}
              >
                <span className={`text-lg font-bold leading-none tabular-nums ${pestana === p.id && n > 0 ? 'text-acento-oscuro' : ''}`}>{n}</span>
                <span className="mt-1 text-[11.5px] font-semibold leading-none">{p.titulo}</span>
              </button>
            )
          })}
        </div>
      </div>

      {porPagar > 0 && (
        <p className="mt-2 px-1 text-[13px] text-gris">
          <span className="font-semibold text-tinta">{porPagar}</span> pedido(s) esperando pago: se empacan cuando se pague.
        </p>
      )}
      {error && <ErrorCarga mensaje={error} />}
      {!datos && !error && <Cargando texto="Cargando pedidos…" />}
      {datos && visibles.length === 0 && (
        <Tarjeta className="mt-3 text-center text-sm text-gris">
          {pestana === 'por_empacar' ? 'Nada por empacar.' : pestana === 'empacado' ? 'Ningún pedido empacado esperando entrega.' : 'Ningún pedido con entrega parcial.'}
        </Tarjeta>
      )}
      {datos && visibles.length > 0 && (
        <ul className="mt-3 grid gap-3 lg:grid-cols-2">
          {visibles.map((p) => (
            <TarjetaDespacho
              key={`${p.numero}-${p.despacho}-${p.lineas.map((l) => `${l.cantidadEmpacada}.${l.cantidadEntregada}`).join(',')}`}
              pedido={p}
              hoy={hoy}
              abierto={abierto === p.numero}
              onAbrir={() => setAbierto((a) => (a === p.numero ? null : p.numero))}
              esAdmin={esAdmin}
              mostrarSede={variasSedes}
              onListo={() => {
                setAbierto(null)
                recargar()
              }}
            />
          ))}
        </ul>
      )}
    </>
  )
}
