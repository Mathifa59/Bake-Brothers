import { useCallback, useEffect, useMemo, useState } from 'react'
import { Banknote, Bike, Car, Footprints, Printer, ShoppingCart, Undo2, X } from 'lucide-react'
import { calcularLiquidacion, MEDIOS_RUTA, NOMBRE_MEDIO_RUTA, NOMBRE_VEHICULO, sumarDiasISO } from '@bakebrothers/domain'
import { abrirLiquidacion, anularVentaRuta, historialRutas, liquidarRuta, listarRutas, mensajeDeError, venderEnRuta } from '../../lib/trasladosApi'
import { formatoSoles, hoyLima } from '../../utils/unidades'
import { Cargando, ErrorCarga, Pill, Tarjeta } from '../bakeos/ui'
import { Campo, claseEntrada, Hoja, MensajeError } from '../equipo/campos'
import { Contador, fechaHora, horaCorta, nombreLinea, Segmento } from './comunes'

/**
 * La ruta (Fase 2 · D3), sobre la «Salida a calle» de Unidades. Lo que va en la ruta ya salió del local; vender en la
 * ruta no mueve el stock del local. Se vende al precio de la lista Calle (Unidades → Precios). Al volver se liquida:
 * devuelto (vuelve al stock), perdido con motivo, y el efectivo entra a la caja abierta del local.
 */

const ICONO_VEHICULO = { auto: Car, moto: Bike, a_pie: Footprints }

function Vehiculo({ v }) {
  if (!v) return null
  const Icono = ICONO_VEHICULO[v]
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-gris">
      <Icono size={14} aria-hidden="true" />
      {NOMBRE_VEHICULO[v]}
    </span>
  )
}

// ———————————————————————————————————————————————————————————————— vender ————

function HojaVender({ ruta, onCerrar, onHecho }) {
  const [cant, setCant] = useState({})
  const [medio, setMedio] = useState('efectivo')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const [ok, setOk] = useState(null)
  const lineas = ruta.lineas.filter((l) => l.enRuta > 0)
  const totalC = lineas.reduce((a, l) => a + (cant[l.id] ?? 0) * Math.round((l.precioCalle ?? 0) * 100), 0)
  const elegidas = lineas.filter((l) => (cant[l.id] ?? 0) > 0)

  const vender = async () => {
    if (elegidas.length === 0) return setError('Toca + en lo que vendiste.')
    setEnviando(true)
    setError(null)
    try {
      const r = await venderEnRuta(
        ruta.id,
        elegidas.map((l) => ({ itemId: l.id, cantidad: cant[l.id] })),
        medio
      )
      setOk(`Venta registrada: ${formatoSoles(r.total)} en ${NOMBRE_MEDIO_RUTA[medio].toLowerCase()}.`)
      setCant({})
      setMedio('efectivo')
      onHecho()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Hoja
      titulo={`Vender · ${ruta.responsable ?? 'ruta'}`}
      onCerrar={onCerrar}
      aviso={
        <>
          <MensajeError texto={error} />
          {ok && !error && <p role="status" className="rounded-xl bg-ok-suave px-3 py-2 text-sm font-semibold text-ok">{ok}</p>}
        </>
      }
      pie={
        <div className="space-y-2">
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-borde/60 p-1" role="radiogroup" aria-label="Medio de pago">
            {MEDIOS_RUTA.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={medio === m}
                onClick={() => setMedio(m)}
                className={`min-h-11 rounded-lg px-0.5 text-[12px] font-semibold leading-tight transition-colors ${medio === m ? 'bg-hueso shadow-sm' : 'text-gris'}`}
              >
                {m === 'transferencia' ? 'Transf.' : NOMBRE_MEDIO_RUTA[m]}
              </button>
            ))}
          </div>
          <button type="button" onClick={vender} disabled={enviando || totalC === 0} className="flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-ok text-lg font-bold text-white disabled:opacity-40">
            <ShoppingCart size={20} aria-hidden="true" />
            {enviando ? 'Guardando…' : totalC > 0 ? `Cobrar ${formatoSoles(totalC / 100)}` : 'Cobrar'}
          </button>
        </div>
      }
    >
      {lineas.length === 0 && <p className="rounded-xl bg-borde/40 px-3.5 py-3 text-sm text-gris">Ya no queda nada en la ruta.</p>}
      <ul className="space-y-2">
        {lineas.map((l) => (
          <li key={l.id} className={`flex items-center gap-3 rounded-2xl border p-3 ${(cant[l.id] ?? 0) > 0 ? 'border-ok/40 bg-ok-suave/40' : 'border-borde bg-white'}`}>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold leading-snug">{nombreLinea(l)}</p>
              <p className="text-xs text-gris">
                {l.precioCalle === null ? <span className="font-semibold text-acento-oscuro">Sin precio Calle</span> : formatoSoles(l.precioCalle)} · quedan {l.enRuta}
              </p>
            </div>
            <Contador
              valor={cant[l.id] ?? 0}
              max={l.precioCalle === null ? 0 : l.enRuta}
              mostrarMax={false}
              etiqueta={`Vendidas de ${nombreLinea(l)}`}
              onCambiar={(n) => {
                setOk(null)
                setCant((c) => ({ ...c, [l.id]: n }))
              }}
            />
          </li>
        ))}
      </ul>
      {lineas.some((l) => l.precioCalle === null) && (
        <p className="text-xs text-gris">Un producto sin precio en la lista Calle no se puede vender. Administración lo carga en Unidades → Precios.</p>
      )}
    </Hoja>
  )
}

// ———————————————————————————————————————————————————————————————— liquidar ————

function HojaLiquidar({ ruta, onCerrar, onHecho }) {
  const [filas, setFilas] = useState(() =>
    Object.fromEntries(ruta.lineas.map((l) => [l.id, { devuelto: Math.max(0, l.cargado - l.vendido - l.perdido), perdido: l.perdido, motivo: l.motivoPerdida ?? '' }]))
  )
  const esperado = ruta.cobrado.efectivo
  const [entregado, setEntregado] = useState(String(esperado.toFixed(2)))
  const [notaDif, setNotaDif] = useState('')
  const [notaEfe, setNotaEfe] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)

  const montoEntregado = Number(String(entregado).replace(',', '.'))
  const liq = useMemo(
    () =>
      calcularLiquidacion(
        ruta.lineas.map((l) => ({ cargado: l.cargado, vendido: l.vendido, devuelto: filas[l.id].devuelto, perdido: filas[l.id].perdido })),
        ruta.ventas,
        Number.isFinite(montoEntregado) ? montoEntregado : 0
      ),
    [ruta, filas, montoEntregado]
  )
  const cambiar = (id, campo, valor) => setFilas((f) => ({ ...f, [id]: { ...f[id], [campo]: valor } }))

  const liquidar = async () => {
    if (!Number.isFinite(montoEntregado) || montoEntregado < 0) return setError('Escribe el efectivo que entregó (0 si nada).')
    setEnviando(true)
    setError(null)
    try {
      await liquidarRuta(ruta.id, {
        lineas: ruta.lineas.map((l) => ({ itemId: l.id, devuelto: filas[l.id].devuelto, perdido: filas[l.id].perdido, motivoPerdida: filas[l.id].motivo.trim() || null })),
        efectivoEntregado: Math.round(montoEntregado * 100) / 100,
        notaDiferencia: notaDif.trim() || null,
        notaEfectivo: notaEfe.trim() || null,
      })
      onHecho(ruta.id)
      onCerrar()
    } catch (err) {
      setError(mensajeDeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const otros = Object.entries(liq.otrosMedios).filter(([, v]) => v > 0)
  return (
    <Hoja
      titulo={`Liquidar · ${ruta.responsable ?? 'ruta'}`}
      onCerrar={onCerrar}
      aviso={<MensajeError texto={error} />}
      pie={
        <button type="button" onClick={liquidar} disabled={enviando} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-tinta text-base font-semibold text-white disabled:opacity-50">
          <Banknote size={18} aria-hidden="true" />
          {enviando ? 'Guardando…' : montoEntregado > 0 ? `Liquidar y pasar ${formatoSoles(montoEntregado)} a la caja` : 'Liquidar'}
        </button>
      }
    >
      <section className="space-y-2" aria-label="Unidades">
        <p className="text-sm font-semibold">Lo que volvió y lo que se perdió</p>
        {ruta.lineas.map((l) => {
          const f = filas[l.id]
          const dif = l.cargado - l.vendido - f.devuelto - f.perdido
          const tope = Math.max(0, l.cargado - l.vendido)
          return (
            <div key={l.id} className={`rounded-2xl border p-3 ${dif !== 0 ? 'border-amber-300 bg-amber-50/60' : 'border-borde bg-white'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 break-words text-[15px] font-semibold leading-snug">{nombreLinea(l)}</p>
                <p className="shrink-0 text-xs tabular-nums text-gris">
                  cargó {l.cargado} · vendió {l.vendido}
                </p>
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm">Volvió</span>
                  <Contador valor={f.devuelto} max={tope - f.perdido} mostrarMax={false} etiqueta={`Volvieron de ${nombreLinea(l)}`} onCambiar={(n) => cambiar(l.id, 'devuelto', n)} />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm">Perdido</span>
                  <Contador valor={f.perdido} max={tope - f.devuelto} mostrarMax={false} etiqueta={`Perdidas de ${nombreLinea(l)}`} onCambiar={(n) => cambiar(l.id, 'perdido', n)} />
                </div>
              </div>
              {f.perdido > 0 && (
                <input
                  value={f.motivo}
                  onChange={(e) => cambiar(l.id, 'motivo', e.target.value)}
                  maxLength={200}
                  placeholder="Motivo de lo perdido (obligatorio)"
                  aria-label={`Motivo de lo perdido de ${nombreLinea(l)}`}
                  className={`${claseEntrada} mt-2`}
                />
              )}
              <p className={`mt-2 text-xs tabular-nums ${dif !== 0 ? 'font-semibold text-amber-900' : 'text-gris'}`}>
                {l.cargado} − {l.vendido} − {f.devuelto} − {f.perdido} = {dif}
                {dif !== 0 ? ' · no cuadra' : ' · cuadra'}
              </p>
            </div>
          )
        })}
        {liq.pideNotaUnidades && (
          <Campo etiqueta={`Faltan ${liq.diferenciaUnidades} unidades: ¿qué pasó? (obligatorio)`} htmlFor="liq-nota-dif">
            <input id="liq-nota-dif" value={notaDif} onChange={(e) => setNotaDif(e.target.value)} maxLength={300} className={claseEntrada} />
          </Campo>
        )}
      </section>

      <section className="space-y-2 rounded-2xl bg-borde/30 p-3.5" aria-label="Efectivo">
        <div className="flex items-baseline justify-between">
          <p className="text-sm font-semibold">Efectivo esperado</p>
          <p className="text-lg font-bold tabular-nums">{formatoSoles(liq.efectivoEsperado)}</p>
        </div>
        <Campo etiqueta="Efectivo que entrega" htmlFor="liq-entregado" ayuda="Entra a la caja abierta del local como «liquidación de ruta».">
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold text-gris">S/</span>
            <input id="liq-entregado" inputMode="decimal" value={entregado} onChange={(e) => setEntregado(e.target.value)} className={`${claseEntrada} text-lg font-bold tabular-nums`} />
          </div>
        </Campo>
        {liq.pideNotaEfectivo && (
          <>
            <p className={`text-sm font-semibold ${liq.diferenciaEfectivo < 0 ? 'text-red-700' : 'text-amber-900'}`}>
              {liq.diferenciaEfectivo < 0 ? `Faltan ${formatoSoles(-liq.diferenciaEfectivo)}` : `Sobran ${formatoSoles(liq.diferenciaEfectivo)}`}
            </p>
            <Campo etiqueta="¿Qué pasó con el efectivo? (obligatorio)" htmlFor="liq-nota-efe">
              <input id="liq-nota-efe" value={notaEfe} onChange={(e) => setNotaEfe(e.target.value)} maxLength={300} className={claseEntrada} />
            </Campo>
          </>
        )}
        {otros.length > 0 && (
          <p className="text-xs text-gris">
            Aparte (no entra al efectivo): {otros.map(([m, v]) => `${NOMBRE_MEDIO_RUTA[m]} ${formatoSoles(v)}`).join(' · ')}
          </p>
        )}
      </section>
    </Hoja>
  )
}

// ———————————————————————————————————————————————————————————————— tarjeta ————

function Resumen({ ruta }) {
  const medios = Object.entries(ruta.cobrado).filter(([, v]) => v > 0)
  return (
    <p className="mt-2 text-xs text-gris">
      Vendido <b className="text-tinta">{formatoSoles(ruta.totalVendido)}</b>
      {medios.length > 0 && ` (${medios.map(([m, v]) => `${NOMBRE_MEDIO_RUTA[m]} ${formatoSoles(v)}`).join(' · ')})`}
    </p>
  )
}

function TarjetaRuta({ ruta, onVender, onLiquidar, onCambio }) {
  const [verVentas, setVerVentas] = useState(false)
  const [anular, setAnular] = useState(null)
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState(null)
  const enCurso = !ruta.liquidadaEn
  const quedan = ruta.lineas.reduce((a, l) => a + l.enRuta, 0)

  const confirmarAnular = async () => {
    setError(null)
    try {
      await anularVentaRuta(anular, motivo.trim())
      setAnular(null)
      setMotivo('')
      onCambio()
    } catch (err) {
      setError(mensajeDeError(err))
    }
  }

  return (
    <Tarjeta>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-[15px] font-bold">{ruta.responsable ?? 'Ruta sin responsable'}</p>
        <Vehiculo v={ruta.vehiculo} />
        {enCurso ? <Pill tono="prioridad">En ruta</Pill> : <Pill tono="ok">Liquidada</Pill>}
        <span className="ml-auto text-xs text-gris">
          {ruta.sede} · salió {horaCorta(ruta.salioEn)}
        </span>
      </div>

      <div className="mt-3 overflow-hidden rounded-xl border border-borde">
        <div className="grid grid-cols-[minmax(0,1fr)_3rem_3rem_3.5rem] gap-1 bg-borde/40 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gris">
          <span>Producto</span>
          <span className="text-right">Cargó</span>
          <span className="text-right">Vend.</span>
          <span className="text-right">{enCurso ? 'Quedan' : 'Dif.'}</span>
        </div>
        <ul>
          {ruta.lineas.map((l) => {
            const dif = l.cargado - l.vendido - l.devuelto - l.perdido
            return (
              <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_3rem_3rem_3.5rem] items-center gap-1 border-t border-borde/60 px-3 py-2 text-sm">
                <span className="min-w-0 break-words leading-snug">{nombreLinea(l)}</span>
                <span className="text-right tabular-nums text-gris">{l.cargado}</span>
                <span className="text-right tabular-nums text-gris">{l.vendido}</span>
                <span className={`text-right text-base font-bold tabular-nums ${!enCurso && dif !== 0 ? 'text-amber-900' : ''}`}>{enCurso ? l.enRuta : dif}</span>
              </li>
            )
          })}
        </ul>
      </div>
      <Resumen ruta={ruta} />
      {!enCurso && (
        <p className="mt-1 text-xs text-gris">
          Efectivo: esperado {formatoSoles(ruta.efectivoEsperado)} · entregó {formatoSoles(ruta.efectivoEntregado)}
          {ruta.notaEfectivo ? ` · «${ruta.notaEfectivo}»` : ''}
          {ruta.notaDiferencia ? ` · Unidades: «${ruta.notaDiferencia}»` : ''}
        </p>
      )}

      {enCurso ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => onVender(ruta)} disabled={quedan === 0} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ok px-3 text-base font-bold text-white disabled:opacity-40">
            <ShoppingCart size={18} aria-hidden="true" />
            Vender
          </button>
          <button type="button" onClick={() => onLiquidar(ruta)} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-tinta px-3 text-base font-semibold text-white">
            <Banknote size={18} aria-hidden="true" />
            Liquidar
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => abrirLiquidacion(ruta.id, ruta.fecha)} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-borde bg-white text-sm font-semibold">
          <Printer size={16} aria-hidden="true" />
          Ticket de la liquidación
        </button>
      )}

      {ruta.ventas.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setVerVentas((v) => !v)} className="min-h-11 text-sm font-semibold text-acento-oscuro">
            {verVentas ? 'Ocultar ventas' : `Ver ventas (${ruta.ventas.filter((v) => !v.anulada).length})`}
          </button>
          {verVentas && (
            <ul className="space-y-1">
              {ruta.ventas.map((v) => (
                <li key={v.id} className={`rounded-xl bg-borde/30 px-3 py-2 text-sm ${v.anulada ? 'opacity-50' : ''}`}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 break-words leading-snug">
                      {v.cantidad} × {v.producto}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{formatoSoles(v.total)}</span>
                    {enCurso && !v.anulada && (
                      <button type="button" aria-label={`Anular venta de ${v.producto}`} onClick={() => setAnular(v.id)} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-gris hover:text-red-700">
                        <Undo2 size={15} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-gris">
                    {NOMBRE_MEDIO_RUTA[v.medio]} · {horaCorta(v.creadoEn)}
                    {v.por ? ` · ${v.por}` : ''}
                    {v.anulada ? ` · anulada: «${v.motivoAnulacion}»` : ''}
                  </p>
                  {anular === v.id && (
                    <div className="mt-2 flex gap-2">
                      <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (obligatorio)" aria-label="Motivo para anular la venta" maxLength={300} className={claseEntrada} />
                      <button type="button" disabled={motivo.trim().length < 3} onClick={confirmarAnular} className="min-h-11 shrink-0 rounded-xl bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-40">
                        Anular
                      </button>
                      <button type="button" aria-label="Cancelar" onClick={() => setAnular(null)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-gris">
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <MensajeError texto={error} />
        </div>
      )}
    </Tarjeta>
  )
}

// ———————————————————————————————————————————————————————————————— historial (Administración) ————

function Historial({ sedes }) {
  const hoy = hoyLima()
  const [f, setF] = useState({ desde: sumarDiasISO(hoy, -7), hasta: hoy, sedeId: '', persona: '' })
  const [estado, setEstado] = useState({ cargando: true, lista: [], error: null })

  useEffect(() => {
    let vivo = true
    setEstado((e) => ({ ...e, cargando: true }))
    const t = setTimeout(() => {
      historialRutas(f)
        .then((d) => vivo && setEstado({ cargando: false, lista: d.liquidaciones ?? [], error: null }))
        .catch((err) => vivo && setEstado({ cargando: false, lista: [], error: mensajeDeError(err) }))
    }, 250)
    return () => {
      vivo = false
      clearTimeout(t)
    }
  }, [f])

  const totales = estado.lista.reduce(
    (a, r) => ({ vendido: a.vendido + r.totalVendido, esperado: a.esperado + (r.efectivoEsperado ?? 0), entregado: a.entregado + (r.efectivoEntregado ?? 0) }),
    { vendido: 0, esperado: 0, entregado: 0 }
  )
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Campo etiqueta="Desde" htmlFor="h-desde">
          <input id="h-desde" type="date" value={f.desde} max={f.hasta} onChange={(e) => setF({ ...f, desde: e.target.value })} className={claseEntrada} />
        </Campo>
        <Campo etiqueta="Hasta" htmlFor="h-hasta">
          <input id="h-hasta" type="date" value={f.hasta} min={f.desde} onChange={(e) => setF({ ...f, hasta: e.target.value })} className={claseEntrada} />
        </Campo>
        <Campo etiqueta="Local" htmlFor="h-sede">
          <select id="h-sede" value={f.sedeId} onChange={(e) => setF({ ...f, sedeId: e.target.value })} className={claseEntrada}>
            <option value="">Todos</option>
            {sedes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Persona" htmlFor="h-persona">
          <input id="h-persona" value={f.persona} onChange={(e) => setF({ ...f, persona: e.target.value })} placeholder="Quién llevó la ruta" className={claseEntrada} />
        </Campo>
      </div>
      {estado.cargando && <Cargando texto="Leyendo las liquidaciones…" />}
      {estado.error && <ErrorCarga mensaje={estado.error} />}
      {!estado.cargando && !estado.error && (
        <>
          <Tarjeta className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gris">Vendido</p>
              <p className="text-base font-bold tabular-nums">{formatoSoles(totales.vendido)}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gris">Efectivo esperado</p>
              <p className="text-base font-bold tabular-nums">{formatoSoles(totales.esperado)}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gris">Entregado</p>
              <p className={`text-base font-bold tabular-nums ${Math.round(totales.entregado * 100) !== Math.round(totales.esperado * 100) ? 'text-red-700' : ''}`}>{formatoSoles(totales.entregado)}</p>
            </div>
          </Tarjeta>
          {estado.lista.length === 0 && <Tarjeta className="text-center text-sm text-gris">No hay liquidaciones con esos filtros.</Tarjeta>}
          <ul className="space-y-2">
            {estado.lista.map((r) => {
              const difEfe = Math.round(((r.efectivoEntregado ?? 0) - (r.efectivoEsperado ?? 0)) * 100) / 100
              return (
                <li key={r.id}>
                  <Tarjeta className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">
                        {r.responsable ?? 'Sin responsable'} <span className="font-normal text-gris">· {r.sede}</span>
                      </p>
                      <p className="text-xs text-gris">
                        {fechaHora(r.liquidadaEn)} · vendió {formatoSoles(r.totalVendido)} · entregó {formatoSoles(r.efectivoEntregado)}
                        {difEfe !== 0 && <b className={difEfe < 0 ? ' text-red-700' : ' text-amber-900'}> ({difEfe < 0 ? 'faltan' : 'sobran'} {formatoSoles(Math.abs(difEfe))})</b>}
                        {r.diferenciaUnidades ? <b className="text-amber-900"> · {r.diferenciaUnidades} und. sin cuadrar</b> : null}
                      </p>
                    </div>
                    <button type="button" onClick={() => abrirLiquidacion(r.id, r.fecha)} className="flex min-h-11 items-center gap-1.5 rounded-xl border border-borde bg-white px-3 text-sm font-semibold">
                      <Printer size={15} aria-hidden="true" />
                      Ticket
                    </button>
                  </Tarjeta>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

// ———————————————————————————————————————————————————————————————— pestaña ————

export default function Ruta({ sedes, esAdmin }) {
  const [vista, setVista] = useState('hoy')
  const [estado, setEstado] = useState({ cargando: true, enCurso: [], liquidadasHoy: [], error: null })
  const [hoja, setHoja] = useState(null)
  const [recienLiquidada, setRecienLiquidada] = useState(null)

  const cargar = useCallback(async () => {
    try {
      const d = await listarRutas()
      setEstado({ cargando: false, enCurso: d.enCurso ?? [], liquidadasHoy: d.liquidadasHoy ?? [], error: null })
      return d
    } catch (err) {
      setEstado({ cargando: false, enCurso: [], liquidadasHoy: [], error: mensajeDeError(err) })
      return null
    }
  }, [])
  useEffect(() => {
    cargar()
  }, [cargar])

  // La hoja de vender sigue abierta después de cada venta: se refresca con lo que queda en la ruta.
  const rutaDeHoja = hoja ? (estado.enCurso.find((r) => r.id === hoja.ruta.id) ?? hoja.ruta) : null

  return (
    <div className="space-y-3">
      {esAdmin && (
        <Segmento
          etiqueta="Qué ver de la ruta"
          valor={vista}
          onCambio={setVista}
          opciones={[
            ['hoy', 'En ruta y hoy'],
            ['historial', 'Historial'],
          ]}
        />
      )}
      {vista === 'historial' && esAdmin ? (
        <Historial sedes={sedes} />
      ) : (
        <>
          {recienLiquidada && (
            <div role="status" className="flex flex-wrap items-center gap-2 rounded-2xl bg-ok-suave px-4 py-3 text-sm text-ok">
              <span className="min-w-0 flex-1 font-semibold">Ruta liquidada. El efectivo ya está en la caja.</span>
              <button type="button" onClick={() => abrirLiquidacion(recienLiquidada.id, recienLiquidada.fecha)} className="flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 font-semibold text-tinta">
                <Printer size={15} aria-hidden="true" />
                Imprimir ticket
              </button>
            </div>
          )}
          {estado.cargando && <Cargando texto="Leyendo las rutas…" />}
          {estado.error && <ErrorCarga mensaje={estado.error} />}
          {!estado.cargando && !estado.error && estado.enCurso.length === 0 && (
            <Tarjeta className="text-center text-sm text-gris">
              No hay rutas en la calle. Una ruta aparece aquí cuando su salida a calle se confirma en Unidades («Confirmar que salió»).
            </Tarjeta>
          )}
          <ul className="grid gap-3 lg:grid-cols-2">
            {estado.enCurso.map((r) => (
              <li key={r.id}>
                <TarjetaRuta ruta={r} onVender={(x) => setHoja({ tipo: 'vender', ruta: x })} onLiquidar={(x) => setHoja({ tipo: 'liquidar', ruta: x })} onCambio={cargar} />
              </li>
            ))}
          </ul>
          {estado.liquidadasHoy.length > 0 && (
            <>
              <h3 className="pt-2 text-sm font-bold text-gris">Liquidadas hoy</h3>
              <ul className="grid gap-3 lg:grid-cols-2">
                {estado.liquidadasHoy.map((r) => (
                  <li key={r.id}>
                    <TarjetaRuta ruta={r} onCambio={cargar} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {hoja?.tipo === 'vender' && rutaDeHoja && <HojaVender ruta={rutaDeHoja} onCerrar={() => setHoja(null)} onHecho={cargar} />}
      {hoja?.tipo === 'liquidar' && (
        <HojaLiquidar
          ruta={hoja.ruta}
          onCerrar={() => setHoja(null)}
          onHecho={async (id) => {
            const d = await cargar()
            const r = d?.liquidadasHoy?.find((x) => x.id === id)
            setRecienLiquidada(r ? { id: r.id, fecha: r.fecha } : { id, fecha: hoyLima() })
          }}
        />
      )}
    </div>
  )
}
