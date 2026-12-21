import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownCircle, ArrowUpCircle, Download, History, Lock, PackageX, Printer, Unlock, Wallet, X } from 'lucide-react'
import { fechaLimaISO, sumarDiasISO } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { abrirCaja, cerrarCaja, estadoDeCaja, historialDeCaja, movimientoDeCaja, rutaCierreDeCaja, urlDePdf } from '../lib/apiClient'
import { Cargando, ErrorCarga, Hero, Pill, Portada, Tarjeta } from '../components/bakeos/ui'

/**
 * Caja por local y turno (Entrega C).
 *   1 · Abrir caja: efectivo inicial (sugerido: lo que entregó el turno anterior). El número de turno lo pone el sistema.
 *   2 · Turno abierto: ventas y lo cobrado por medio de pago, ingresos y egresos de efectivo con motivo.
 *   3 · Arqueo al cerrar: esperado vs contado por medio, diferencia con nota, lo que salió sin stock registrado y a
 *       quién se entrega. El cierre se imprime en 80 mm.
 * Caja ve solo su turno; Administración elige el local y ve el historial de arqueos.
 */

const MEDIOS = [
  { id: 'efectivo', nombre: 'Efectivo' },
  { id: 'yape', nombre: 'Yape' },
  { id: 'plin', nombre: 'Plin' },
  { id: 'transferencia', nombre: 'Transferencia' },
  { id: 'tarjeta', nombre: 'Tarjeta' },
]
const nombreMedio = (id) => MEDIOS.find((m) => m.id === id)?.nombre ?? id
const soles = (n) => `S/ ${Number(n ?? 0).toFixed(2)}`
const hora = (iso) => new Date(iso).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' })
const fechaCorta = (iso) => iso.split('-').reverse().slice(0, 2).join('/')

const MENSAJES = {
  CAJA_YA_ABIERTA: 'Ya hay una caja abierta en este local.',
  CAJA_CERRADA: 'La caja de este local está cerrada.',
  NOTA_REQUERIDA: 'Algo no cuadra: escribe una nota que lo explique.',
  FALTA_CONTAR: 'Cuenta todos los medios que tuvieron cobros.',
  EFECTIVO_REQUERIDO: 'Cuenta el efectivo.',
  SEDE_REQUERIDA: 'Elige un local.',
  SIN_SEDE_ASIGNADA: 'Tu cuenta no tiene un local asignado.',
  CUENTA_NO_ENCONTRADA: 'Tu cuenta no se encontró. Vuelve a entrar.',
}
const mensaje = (err) => MENSAJES[err?.codigo] ?? err?.message ?? 'No se pudo completar la acción.'

function Monto({ id, valor, onCambio, etiqueta, autoFocus }) {
  return (
    <label htmlFor={id} className="block">
      {etiqueta && <span className="mb-1 block text-xs font-semibold text-gris">{etiqueta}</span>}
      <div className="flex h-12 items-center rounded-xl border border-borde bg-hueso px-3 focus-within:border-acento">
        <span className="text-sm text-gris">S/</span>
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min="0"
          step="0.10"
          autoFocus={autoFocus}
          value={valor}
          onChange={(e) => onCambio(e.target.value)}
          className="ml-2 w-full bg-transparent text-lg font-bold tabular-nums outline-none"
        />
      </div>
    </label>
  )
}

// ——————————————————————————————————————————————————————————— abrir ————
function AbrirCaja({ estado, local, responsable, onAbierta, sedeId }) {
  const [monto, setMonto] = useState(estado.sugerenciaInicial != null ? String(estado.sugerenciaInicial) : '')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const abrir = async () => {
    setEnviando(true)
    setError(null)
    try {
      await abrirCaja({ efectivoInicial: Number(monto), ...(sedeId ? { sedeId } : {}) })
      onAbierta()
    } catch (err) {
      setError(mensaje(err))
    } finally {
      setEnviando(false)
    }
  }
  const corrigio = estado.sugerenciaInicial != null && monto !== '' && Number(monto) !== estado.sugerenciaInicial
  return (
    <Tarjeta className="mx-auto max-w-md space-y-4 p-5">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-acento-suave text-acento-oscuro">
          <Unlock size={20} aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-lg font-bold leading-tight">Abrir caja</h2>
          <p className="text-sm text-gris">
            {local} · {responsable}
          </p>
        </div>
      </div>
      <Monto id="efectivo-inicial" etiqueta="Efectivo inicial" valor={monto} onCambio={setMonto} autoFocus />
      {estado.ultimoCierre && (
        <p className="text-xs text-gris">
          El turno {estado.ultimoCierre.numeroTurno} del {fechaCorta(estado.ultimoCierre.fecha)} entregó {soles(estado.sugerenciaInicial)}
          {estado.ultimoCierre.entregadoA ? ` a ${estado.ultimoCierre.entregadoA}` : ''}.
          {corrigio && <span className="font-semibold text-acento-oscuro"> Cambiaste el monto: queda registrado.</span>}
        </p>
      )}
      <p className="text-xs text-gris">El número de turno lo pone el sistema (1, 2, 3… en el día).</p>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={enviando || monto === '' || Number(monto) < 0}
        onClick={abrir}
        className="h-12 w-full rounded-xl bg-tinta text-base font-semibold text-white transition-opacity disabled:opacity-40"
      >
        {enviando ? 'Abriendo…' : 'Abrir caja'}
      </button>
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————— ingreso / egreso ————
function MovimientoForm({ tipo, sedeId, efectivoEnCaja, onListo, onCancelar }) {
  const [monto, setMonto] = useState('')
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  // Un egreso mayor al efectivo de la caja la deja en negativo: casi siempre es un error de tipeo. Se avisa y pide un
  // segundo toque (no se bloquea: puede que el efectivo inicial se haya anotado mal).
  const [confirmaNegativo, setConfirmaNegativo] = useState(false)
  const dejaNegativo = tipo === 'egreso' && Number(monto) > (efectivoEnCaja ?? Infinity) + 0.005
  const guardar = async () => {
    if (dejaNegativo && !confirmaNegativo) {
      setConfirmaNegativo(true)
      return
    }
    setEnviando(true)
    setError(null)
    try {
      await movimientoDeCaja({ tipo, monto: Number(monto), motivo: motivo.trim(), ...(sedeId ? { sedeId } : {}) })
      onListo()
    } catch (err) {
      setError(mensaje(err))
    } finally {
      setEnviando(false)
    }
  }
  return (
    <div className="space-y-2.5 rounded-2xl border border-borde bg-crema/60 p-3">
      <p className="text-sm font-semibold">{tipo === 'ingreso' ? 'Ingreso de efectivo' : 'Egreso de efectivo'}</p>
      <Monto
        id={`mov-${tipo}`}
        valor={monto}
        onCambio={(v) => {
          setMonto(v)
          setConfirmaNegativo(false)
        }}
        autoFocus
      />
      <input
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        placeholder={tipo === 'ingreso' ? 'Motivo: ej. sencillo del banco' : 'Motivo: ej. compra de bolsas'}
        aria-label="Motivo"
        className="h-11 w-full rounded-xl border border-borde bg-hueso px-3 text-sm outline-none focus:border-acento"
      />
      {dejaNegativo && (
        <p role={confirmaNegativo ? 'alert' : undefined} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          En caja hay {soles(efectivoEnCaja)}: este egreso la deja en {soles(efectivoEnCaja - Number(monto))}. Revisa el monto.
          {confirmaNegativo && <span className="mt-1 block font-semibold">Toca de nuevo para registrarlo igual.</span>}
        </p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={enviando || !(Number(monto) > 0) || motivo.trim().length < 3}
          onClick={guardar}
          className={`h-11 flex-1 rounded-xl text-sm font-semibold text-white disabled:opacity-40 ${confirmaNegativo ? 'bg-amber-700' : 'bg-tinta'}`}
        >
          {enviando ? 'Guardando…' : confirmaNegativo ? 'Registrar igual' : 'Registrar'}
        </button>
        <button type="button" onClick={onCancelar} className="h-11 rounded-xl border border-borde px-4 text-sm text-gris">
          Cancelar
        </button>
      </div>
    </div>
  )
}

// ——————————————————————————————————————————————————————————— arqueo ————
function Arqueo({ turno, personas, sedeId, yo, onCerrada, onCancelar }) {
  const lineas = turno.arqueo.filter((l) => l.medio === 'efectivo' || l.esperado > 0)
  const [contado, setContado] = useState(() => Object.fromEntries(lineas.map((l) => [l.medio, ''])))
  const [nota, setNota] = useState('')
  const [entregaA, setEntregaA] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const dif = (l) => (contado[l.medio] === '' ? null : Math.round((Number(contado[l.medio]) - l.esperado) * 100) / 100)
  const hayDif = lineas.some((l) => (dif(l) ?? 0) !== 0)
  const pideNota = hayDif || turno.faltantes.length > 0
  const completo = lineas.every((l) => contado[l.medio] !== '')
  const cerrar = async () => {
    setEnviando(true)
    setError(null)
    try {
      const r = await cerrarCaja({
        contado: Object.fromEntries(lineas.map((l) => [l.medio, Number(contado[l.medio])])),
        nota: nota.trim() || null,
        entregadoA: entregaA || null,
        ...(sedeId ? { sedeId } : {}),
      })
      onCerrada(r.turno)
    } catch (err) {
      setError(mensaje(err))
    } finally {
      setEnviando(false)
    }
  }
  return (
    <Tarjeta className="space-y-4 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Arqueo · turno {turno.numeroTurno}</h2>
        <button type="button" onClick={onCancelar} aria-label="Volver al turno" className="grid h-10 w-10 place-items-center rounded-xl text-gris hover:bg-borde/50">
          <X size={18} />
        </button>
      </div>
      <div className="overflow-hidden rounded-2xl border border-borde">
        <div className="grid grid-cols-[minmax(0,1fr)_4.25rem_5.5rem_3.5rem] gap-1.5 bg-crema/70 px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-gris sm:grid-cols-[minmax(0,1fr)_7rem_9rem_6rem] sm:gap-2">
          <span>Medio</span>
          <span className="text-right">Esperado</span>
          <span className="text-right">Contado</span>
          <span className="text-right">Dif.</span>
        </div>
        {lineas.map((l) => {
          const d = dif(l)
          return (
            <div key={l.medio} className="grid grid-cols-[minmax(0,1fr)_4.25rem_5.5rem_3.5rem] items-center gap-1.5 border-t border-borde px-3 py-2 sm:grid-cols-[minmax(0,1fr)_7rem_9rem_6rem] sm:gap-2">
              <span className="truncate text-sm font-semibold">{nombreMedio(l.medio)}</span>
              <span className="text-right text-sm tabular-nums">{l.esperado.toFixed(2)}</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="0.10"
                value={contado[l.medio]}
                onChange={(e) => setContado((c) => ({ ...c, [l.medio]: e.target.value }))}
                aria-label={`Contado en ${nombreMedio(l.medio)}`}
                className="h-10 w-full rounded-lg border border-borde bg-hueso px-2 text-right text-sm font-bold tabular-nums outline-none focus:border-acento"
              />
              <span className={`text-right text-sm font-bold tabular-nums ${d === null ? 'text-gris' : d === 0 ? 'text-ok' : 'text-red-700'}`}>
                {d === null ? '—' : d > 0 ? `+${d.toFixed(2)}` : d.toFixed(2)}
              </span>
            </div>
          )
        })}
      </div>

      {turno.faltantes.length > 0 && (
        <div className="rounded-2xl bg-acento-suave/60 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-semibold text-acento-oscuro">
            <PackageX size={16} aria-hidden="true" /> Salió sin stock registrado
          </p>
          <ul className="mt-1 space-y-0.5">
            {turno.faltantes.map((f) => (
              <li key={`${f.producto}-${f.tamano}`}>
                {f.faltante} × {f.producto}
                {f.tamano ? ` (${f.tamano})` : ''}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-gris">Es una diferencia a explicar en la nota.</p>
        </div>
      )}

      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-gris">Nota {pideNota ? '(obligatoria: algo no cuadra)' : '(opcional)'}</span>
        <textarea
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          rows={2}
          placeholder="Qué pasó con la diferencia…"
          className="w-full rounded-xl border border-borde bg-hueso p-3 text-sm outline-none focus:border-acento"
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-gris">Entrega a</span>
        <select value={entregaA} onChange={(e) => setEntregaA(e.target.value)} className="h-11 w-full rounded-xl border border-borde bg-hueso px-3 text-sm outline-none focus:border-acento">
          <option value="">Nadie (cierre del día)</option>
          {personas
            .filter((p) => p.id !== yo)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={enviando || !completo || (pideNota && nota.trim().length < 3)}
        onClick={cerrar}
        className="h-12 w-full rounded-xl bg-tinta text-base font-semibold text-white disabled:opacity-40"
      >
        {enviando ? 'Cerrando…' : `Cerrar turno ${turno.numeroTurno}`}
      </button>
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————————— cierre en PDF ————
function VistaCierre({ turnoId, titulo, onCerrar }) {
  const [url, setUrl] = useState(null)
  const [error, setError] = useState(null)
  const marco = useRef(null)
  const cerrarRef = useRef(onCerrar)
  cerrarRef.current = onCerrar
  useEffect(() => {
    let vivo = true
    let actual = null
    urlDePdf(rutaCierreDeCaja(turnoId))
      .then((u) => {
        actual = u
        if (vivo) setUrl(u)
        else URL.revokeObjectURL(u)
      })
      .catch((e) => vivo && setError(e.message))
    const esc = (e) => e.key === 'Escape' && cerrarRef.current()
    window.addEventListener('keydown', esc)
    return () => {
      vivo = false
      if (actual) URL.revokeObjectURL(actual)
      window.removeEventListener('keydown', esc)
    }
  }, [turnoId])
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6">
      <div className="flex h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-hueso shadow-2xl sm:h-[85dvh] sm:rounded-3xl">
        <div className="flex items-center gap-2 border-b border-borde px-4 py-3">
          <p className="min-w-0 flex-1 truncate font-bold">{titulo}</p>
          {url && (
            <>
              <a href={url} download="cierre-de-caja.pdf" className="flex h-10 items-center gap-1.5 rounded-xl border border-borde px-3 text-sm font-semibold">
                <Download size={15} aria-hidden="true" /> <span className="hidden sm:inline">Descargar</span>
              </a>
              <button type="button" onClick={() => marco.current?.contentWindow?.print()} className="flex h-10 items-center gap-1.5 rounded-xl bg-tinta px-3 text-sm font-semibold text-white">
                <Printer size={15} aria-hidden="true" /> Imprimir
              </button>
            </>
          )}
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="grid h-10 w-10 place-items-center rounded-xl text-gris hover:bg-borde/50">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 bg-borde/40">
          {error ? <p className="p-4 text-sm text-red-700">{error}</p> : url ? <iframe ref={marco} src={`${url}#view=FitH&navpanes=0`} title={titulo} className="h-full w-full" /> : <Cargando texto="Armando el cierre…" />}
        </div>
      </div>
    </div>
  )
}

// ————————————————————————————————————————————————————— turno abierto ————
function TurnoAbierto({ turno, sedeId, onCambio, onArqueo }) {
  const [form, setForm] = useState(null)
  const medios = MEDIOS.filter((m) => m.id === 'efectivo' || turno.porMedio[m.id] > 0)
  const esperadoEfectivo = turno.arqueo.find((l) => l.medio === 'efectivo')?.esperado ?? 0
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Hero>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-white/60">Turno {turno.numeroTurno} · desde {hora(turno.abiertoEn)}</p>
              <p className="mt-1 text-sm text-white/80">{turno.responsable.nombre ?? 'Sin nombre'}</p>
            </div>
            <Pill tono="ok">Abierta</Pill>
          </div>
          <p className="mt-4 text-4xl font-bold tracking-tight tabular-nums">{soles(turno.totalCobrado)}</p>
          <p className="text-sm text-white/70">
            {turno.ventas} {turno.ventas === 1 ? 'venta cobrada' : 'ventas cobradas'}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {medios.map((m) => (
              <div key={m.id} className="rounded-2xl bg-white/10 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-white/60">{m.nombre}</p>
                <p className="text-lg font-bold tabular-nums">{turno.porMedio[m.id].toFixed(2)}</p>
              </div>
            ))}
          </div>
        </Hero>
        {turno.faltantes.length > 0 && (
          <Tarjeta className="flex items-start gap-3 border-acento/40 bg-acento-suave/40">
            <PackageX size={18} className="mt-0.5 shrink-0 text-acento-oscuro" aria-hidden="true" />
            <p className="text-sm">
              Salió sin stock registrado:{' '}
              {turno.faltantes.map((f) => `${f.faltante} × ${f.producto}${f.tamano ? ` (${f.tamano})` : ''}`).join(', ')}.{' '}
              <span className="text-gris">Se explica al cerrar.</span>
            </p>
          </Tarjeta>
        )}
        <Link to="/nuevo-pedido" className="flex h-12 items-center justify-center rounded-xl bg-acento-oscuro text-base font-semibold text-white shadow-sm transition-transform active:scale-[0.99]">
          Ir a vender
        </Link>
      </div>

      <div className="space-y-4">
        <Tarjeta className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold">Efectivo en caja</h2>
            <span className="text-lg font-bold tabular-nums">{soles(esperadoEfectivo)}</span>
          </div>
          <p className="text-xs text-gris">
            Inicial {soles(turno.efectivoInicial)} + ventas en efectivo {soles(turno.porMedio.efectivo)} + ingresos {soles(turno.ingresos)} − egresos {soles(turno.egresos)}
          </p>
          {form ? (
            <MovimientoForm
              tipo={form}
              sedeId={sedeId}
              efectivoEnCaja={esperadoEfectivo}
              onCancelar={() => setForm(null)}
              onListo={() => {
                setForm(null)
                onCambio()
              }}
            />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setForm('ingreso')} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-borde text-sm font-semibold transition-colors hover:bg-crema">
                <ArrowDownCircle size={16} className="text-ok" aria-hidden="true" /> Ingreso
              </button>
              <button type="button" onClick={() => setForm('egreso')} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-borde text-sm font-semibold transition-colors hover:bg-crema">
                <ArrowUpCircle size={16} className="text-red-700" aria-hidden="true" /> Egreso
              </button>
            </div>
          )}
          {turno.movimientos.length > 0 && (
            <ul className="divide-y divide-borde border-t border-borde text-sm">
              {turno.movimientos.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate">{m.motivo}</span>
                    <span className="text-xs text-gris">
                      {hora(m.creadoEn)}
                      {m.autor ? ` · ${m.autor}` : ''}
                    </span>
                  </span>
                  <span className={`shrink-0 font-bold tabular-nums ${m.tipo === 'ingreso' ? 'text-ok' : 'text-red-700'}`}>
                    {m.tipo === 'ingreso' ? '+' : '−'}
                    {m.monto.toFixed(2)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>
        <button type="button" onClick={onArqueo} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-tinta text-base font-semibold text-white">
          <Lock size={17} aria-hidden="true" /> Cerrar / cambiar turno
        </button>
      </div>
    </div>
  )
}

// ——————————————————————————————————————————————————————————— historial ————
function Historial({ sedes }) {
  const hoy = fechaLimaISO()
  const [desde, setDesde] = useState(sumarDiasISO(hoy, -6))
  const [hasta, setHasta] = useState(hoy)
  const [sede, setSede] = useState('')
  const [filas, setFilas] = useState(null)
  const [error, setError] = useState(null)
  const [ver, setVer] = useState(null)
  useEffect(() => {
    setFilas(null)
    setError(null)
    historialDeCaja(desde, hasta, sede || null)
      .then(setFilas)
      .catch((e) => setError(mensaje(e)))
  }, [desde, hasta, sede])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" value={desde} onChange={(e) => e.target.value && setDesde(e.target.value)} aria-label="Desde" className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm" />
        <input type="date" value={hasta} onChange={(e) => e.target.value && setHasta(e.target.value)} aria-label="Hasta" className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm" />
        <select value={sede} onChange={(e) => setSede(e.target.value)} aria-label="Local" className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm font-semibold">
          <option value="">Todos los locales</option>
          {sedes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nombre}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorCarga mensaje={error} />}
      {!filas && !error && <Cargando texto="Cargando arqueos…" />}
      {filas && filas.length === 0 && <Tarjeta className="text-center text-sm text-gris">No hay turnos de caja en esas fechas.</Tarjeta>}
      {filas && filas.length > 0 && (
        <ul className="grid gap-2 lg:grid-cols-2">
          {filas.map((t) => (
            <li key={t.id}>
              <Tarjeta className="flex items-start gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {t.sedeNombre} · turno {t.numeroTurno} · {fechaCorta(t.fecha)}
                  </p>
                  <p className="text-xs text-gris">
                    {t.responsable ?? 'Sin nombre'} · {hora(t.abiertoEn)}–{t.cerradoEn ? hora(t.cerradoEn) : 'abierta'}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Pill>{soles(t.totalCobrado)}</Pill>
                    {t.cerradoEn ? (
                      <Pill tono={t.diferencia === 0 ? 'ok' : 'prioridad'}>{t.diferencia === 0 ? 'Cuadra' : `Diferencia ${t.diferencia > 0 ? '+' : ''}${t.diferencia.toFixed(2)}`}</Pill>
                    ) : (
                      <Pill tono="lila">Abierta</Pill>
                    )}
                    {t.faltantes > 0 && <Pill tono="prioridad">{t.faltantes} sin stock</Pill>}
                  </div>
                  {t.nota && <p className="mt-2 text-sm text-gris">«{t.nota}»</p>}
                </div>
                <button type="button" onClick={() => setVer(t)} aria-label="Ver cierre" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-borde text-gris hover:bg-crema">
                  <Printer size={16} />
                </button>
              </Tarjeta>
            </li>
          ))}
        </ul>
      )}
      {ver && <VistaCierre turnoId={ver.id} titulo={`Cierre · ${ver.sedeNombre} · turno ${ver.numeroTurno}`} onCerrar={() => setVer(null)} />}
    </div>
  )
}

// ——————————————————————————————————————————————————————————— pantalla ————
export default function Caja() {
  const { perfil, session } = useAuth()
  const esAdmin = perfil?.rol === 'admin'
  const [sedes, setSedes] = useState([])
  const [sedeId, setSedeId] = useState('')
  const [pestana, setPestana] = useState('caja')
  const [estado, setEstado] = useState(null)
  const [error, setError] = useState(null)
  const [arqueo, setArqueo] = useState(false)
  const [cerrado, setCerrado] = useState(null)

  useEffect(() => {
    if (!esAdmin) return
    supabase
      .from('sedes')
      .select('id, nombre')
      .eq('activo', true)
      .order('nombre')
      .then(({ data }) => {
        setSedes(data ?? [])
        setSedeId((s) => s || data?.[0]?.id || '')
      })
  }, [esAdmin])

  const sedeParam = esAdmin ? sedeId : null
  const cargar = useCallback(() => {
    if (esAdmin && !sedeId) return
    setError(null)
    estadoDeCaja(sedeParam)
      .then(setEstado)
      .catch((e) => setError(mensaje(e)))
  }, [esAdmin, sedeId, sedeParam])
  useEffect(() => {
    setEstado(null)
    cargar()
  }, [cargar])

  const local = esAdmin ? (sedes.find((s) => s.id === sedeId)?.nombre ?? '') : (perfil?.sedeNombre ?? '')
  const turno = estado?.abierto
  const subtitulo = useMemo(() => (turno ? `${local} · turno ${turno.numeroTurno} abierto` : `${local} · caja cerrada`), [turno, local])

  return (
    <div>
      <Portada titulo="Caja" subtitulo={estado ? subtitulo : local} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {esAdmin && (
          <>
            {[
              { id: 'caja', t: 'Caja', icono: Wallet },
              { id: 'historial', t: 'Historial de arqueos', icono: History },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={pestana === p.id}
                onClick={() => setPestana(p.id)}
                className={`flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors ${pestana === p.id ? 'bg-tinta text-white' : 'bg-borde/60 text-gris hover:bg-borde'}`}
              >
                <p.icono size={15} aria-hidden="true" /> {p.t}
              </button>
            ))}
            {pestana === 'caja' && (
              <select value={sedeId} onChange={(e) => setSedeId(e.target.value)} aria-label="Local" className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm font-semibold outline-none focus:border-acento">
                {sedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
      </div>

      {pestana === 'historial' && esAdmin ? (
        <Historial sedes={sedes} />
      ) : (
        <>
          {error && <ErrorCarga mensaje={error} />}
          {!estado && !error && <Cargando texto="Abriendo la caja…" />}
          {cerrado && (
            <Tarjeta className="mb-4 flex flex-wrap items-center gap-3 border-ok/30 bg-ok-suave/50">
              <p className="min-w-0 flex-1 text-sm">
                <b>Turno {cerrado.numeroTurno} cerrado.</b>{' '}
                {cerrado.entregadoA ? `Entregado a ${cerrado.entregadoA.nombre}.` : 'Sin entrega (cierre del día).'}
              </p>
              <button type="button" onClick={() => setCerrado((c) => ({ ...c, verPdf: true }))} className="flex h-10 items-center gap-1.5 rounded-xl bg-tinta px-3 text-sm font-semibold text-white">
                <Printer size={15} aria-hidden="true" /> Imprimir cierre
              </button>
            </Tarjeta>
          )}
          {estado && !turno && <AbrirCaja key={sedeId} estado={estado} local={local} responsable={perfil?.nombre ?? 'Tú'} sedeId={sedeParam} onAbierta={() => { setCerrado(null); cargar() }} />}
          {estado && turno && !arqueo && <TurnoAbierto turno={turno} sedeId={sedeParam} onCambio={cargar} onArqueo={() => setArqueo(true)} />}
          {estado && turno && arqueo && (
            <Arqueo
              turno={turno}
              personas={estado.personas ?? []}
              sedeId={sedeParam}
              yo={session?.user?.id}
              onCancelar={() => setArqueo(false)}
              onCerrada={(t) => {
                setArqueo(false)
                setCerrado(t)
                cargar()
              }}
            />
          )}
          {cerrado?.verPdf && <VistaCierre turnoId={cerrado.id} titulo={`Cierre · turno ${cerrado.numeroTurno}`} onCerrar={() => setCerrado((c) => ({ ...c, verPdf: false }))} />}
        </>
      )}
    </div>
  )
}
