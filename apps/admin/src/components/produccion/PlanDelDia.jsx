import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Settings2 } from 'lucide-react'
import { AREAS_PRODUCCION, fechaLimaISO, nombreDeArea, sumarDiasISO } from '@bakebrothers/domain'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import { useAhora, useDatosVivos } from '../../lib/datos'
import { ajustarReserva, marcarProducido, traerPlanDelDia } from '../../lib/apiClient'
import HojaDelDiaBarra, { useTapaBarraHoja } from '../ordenes/HojaDelDia'
import { fechaCorta } from '../../utils/formato'
import { mensajeDeError } from '../../utils/ordenes'
import { Cargando, ErrorCarga, Pill, Tarjeta } from '../bakeos/ui'

function LineaPlan({ linea, reserva, puedeMarcar, motivoNoPuede, onMarcar, onAjustar, guardando }) {
  const [otra, setOtra] = useState(false)
  useTapaBarraHoja(otra)
  const [cantidad, setCantidad] = useState(String(linea.total))
  const producida = linea.producida
  const nombre = linea.sabor ? `${linea.nombre} — ${linea.sabor}` : linea.nombre
  const esProducto = linea.origen === 'producto'
  // La empanada sin tamaño es la «grande»: se dice, para no confundirla con la mediana en la hoja.
  const etiquetaGrande = esProducto && linea.esEmpanada && !linea.tamano

  const guardar = (n) => {
    onMarcar(linea, n)
    setOtra(false)
  }

  return (
    <li className="rounded-2xl border border-borde bg-hueso p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-snug">{nombre}</p>
          {(linea.tamano || etiquetaGrande) && <p className="text-xs text-gris">{linea.tamano ?? 'Grande'}</p>}
        </div>
        <p className="shrink-0 text-2xl font-bold leading-none tabular-nums">{linea.total}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gris">
        {linea.porPedido > 0 && <span>Por pedido {linea.porPedido}</span>}
        {linea.porPedido > 0 && linea.vitrina > 0 && <span aria-hidden="true">·</span>}
        {linea.vitrina > 0 && <span>Vitrina {linea.vitrina}</span>}
        {linea.antesDe8 > 0 && <Pill tono="prioridad">{linea.antesDe8} antes de las 8:00</Pill>}
        {linea.origen === 'catering' && <Pill tono="lila">Catering</Pill>}
      </div>

      {esProducto && (
        <div className="mt-3">
          {producida !== null && !otra ? (
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-sm font-semibold text-ok">
                <CheckCircle2 size={16} aria-hidden="true" />
                Producido {producida}
                {producida !== linea.total ? <span className="font-normal text-gris"> de {linea.total}</span> : null}
              </span>
              {puedeMarcar && (
                <button type="button" onClick={() => setOtra(true)} className="h-10 rounded-xl border border-borde px-3 text-xs font-semibold text-gris">
                  Cambiar
                </button>
              )}
            </div>
          ) : otra ? (
            <div className="flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min="0"
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                aria-label={`Cantidad producida de ${nombre}`}
                className="h-11 w-24 rounded-xl border border-borde bg-hueso text-center text-base font-bold outline-none focus:border-acento"
              />
              <button
                type="button"
                disabled={guardando}
                onClick={() => guardar(Number(cantidad))}
                className="h-11 flex-1 rounded-xl bg-tinta text-sm font-semibold text-white disabled:opacity-50"
              >
                Guardar
              </button>
              <button type="button" onClick={() => setOtra(false)} className="h-11 rounded-xl border border-borde px-3 text-sm text-gris">
                Cancelar
              </button>
            </div>
          ) : puedeMarcar ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={guardando}
                onClick={() => guardar(linea.total)}
                className="h-11 flex-1 rounded-xl bg-tinta text-sm font-semibold text-white disabled:opacity-50"
              >
                {guardando ? 'Guardando…' : `Producido (${linea.total})`}
              </button>
              <button type="button" onClick={() => setOtra(true)} className="h-11 rounded-xl border border-borde px-3 text-sm font-semibold text-gris">
                Otra cantidad
              </button>
            </div>
          ) : (
            <p className="text-xs text-gris">{motivoNoPuede}</p>
          )}
          {producida !== null && !otra && reserva && (
            <ReservaLinea reserva={reserva} producida={producida} puedeAjustar={puedeMarcar} onAjustar={(n, motivo) => onAjustar(linea, n, motivo)} />
          )}
        </div>
      )}
    </li>
  )
}

/** «50 producidos · 20 reservados · 30 para vender · Ajustar»: lo de los encargos queda apartado del stock. */
function ReservaLinea({ reserva, producida, puedeAjustar, onAjustar }) {
  const [abierto, setAbierto] = useState(false)
  useTapaBarraHoja(abierto)
  const [n, setN] = useState(String(reserva.reservados))
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const motivoOk = motivo.trim().length >= 3
  const guardar = async () => {
    setEnviando(true)
    const ok = await onAjustar(Number(n), motivo.trim())
    setEnviando(false)
    if (ok) {
      setAbierto(false)
      setMotivo('')
    }
  }
  return (
    <div className="mt-2 rounded-xl bg-crema/70 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]">
        <span className="tabular-nums">
          <b>{producida}</b> producidos
        </span>
        <span aria-hidden="true" className="text-gris">·</span>
        <span className="tabular-nums">
          <b>{reserva.reservados}</b> reservados
        </span>
        <span aria-hidden="true" className="text-gris">·</span>
        <span className="tabular-nums font-semibold text-ok">
          {reserva.paraVender === null ? 'sin conteo' : `${reserva.paraVender} para vender`}
        </span>
        {puedeAjustar && !abierto && (
          <button type="button" onClick={() => setAbierto(true)} className="ml-auto h-8 rounded-lg px-2 text-xs font-semibold text-acento-oscuro underline-offset-2 hover:underline">
            Ajustar
          </button>
        )}
      </div>
      {abierto && (
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-2">
            <label className="text-xs text-gris" htmlFor={`res-${reserva.productId}-${reserva.tamano ?? ''}`}>
              Reservar
            </label>
            <input
              id={`res-${reserva.productId}-${reserva.tamano ?? ''}`}
              type="number"
              inputMode="numeric"
              min="0"
              value={n}
              onChange={(e) => setN(e.target.value)}
              className="h-10 w-20 rounded-xl border border-borde bg-hueso text-center text-base font-bold outline-none focus:border-acento"
            />
          </div>
          <input
            type="text"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Motivo (obligatorio): ej. el cliente cambió a 18"
            aria-label="Motivo del ajuste"
            className="h-10 w-full rounded-xl border border-borde bg-hueso px-3 text-sm outline-none focus:border-acento"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!motivoOk || enviando || n === ''}
              onClick={guardar}
              className="h-10 flex-1 rounded-xl bg-tinta text-sm font-semibold text-white disabled:opacity-40"
            >
              {enviando ? 'Guardando…' : 'Guardar ajuste'}
            </button>
            <button type="button" onClick={() => setAbierto(false)} className="h-10 rounded-xl border border-borde px-3 text-sm text-gris">
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Reemplaza (o agrega) la reserva de una línea del plan con lo que devolvió la API. */
function conReserva(reservas, linea, cambios) {
  const lista = reservas ?? []
  const es = (r) => r.productId === linea.productId && (r.tamano ?? null) === (linea.tamano ?? null)
  if (lista.some(es)) return lista.map((r) => (es(r) ? { ...r, ...cambios } : r))
  return [...lista, { productId: linea.productId, tamano: linea.tamano ?? null, saldo: null, reservados: 0, paraVender: null, ...cambios }]
}

/**
 * Plan del día: lo que se produce POR PEDIDO (órdenes, encargos, Rappi, catering, tienda) más lo que se produce PARA
 * VITRINA (plan fijo por sede). Al marcar un producto como producido entra al stock de esa sede y se apartan los
 * encargos del día: «producidos · reservados · para vender · Ajustar».
 */
export default function PlanDelDia() {
  const { perfil } = useAuth()
  const esAdmin = perfil?.rol === 'admin'
  const ahora = useAhora(60_000)
  const hoy = fechaLimaISO(ahora)
  const manana = sumarDiasISO(hoy, 1)
  const [fecha, setFecha] = useState(hoy)
  const [sedes, setSedes] = useState([])
  const [sedeId, setSedeId] = useState('') // admin: '' = todas las sedes
  const [guardando, setGuardando] = useState(null)
  const [errorAccion, setErrorAccion] = useState(null)

  useEffect(() => {
    if (!esAdmin) return
    supabase
      .from('sedes')
      .select('id, nombre')
      .eq('activo', true)
      .order('nombre')
      .then(({ data }) => setSedes(data ?? []))
  }, [esAdmin])

  const { datos: plan, error, recargar, ajustarDatos } = useDatosVivos(() => traerPlanDelDia(fecha, esAdmin ? sedeId || null : null), {
    tablas: ['orders'],
    deps: [fecha, sedeId],
    refrescarCadaMs: 60_000,
  })

  const marcar = async (linea, cantidadProducida) => {
    setGuardando(linea.clave)
    setErrorAccion(null)
    try {
      const r = await marcarProducido({
        fecha,
        ...(esAdmin ? { sedeId } : {}),
        productId: linea.productId,
        tamano: linea.tamano,
        cantidadProducida,
      })
      // La tarjeta cambia apenas responde la API (producidos · reservados · para vender), y después se recarga el plan.
      ajustarDatos((p) => ({
        ...p,
        lineas: p.lineas.map((l) => (l.clave === linea.clave ? { ...l, producida: cantidadProducida } : l)),
        reservas: conReserva(p.reservas, linea, { saldo: r?.cantidadStock ?? null, reservados: r?.reservadosDelDia ?? 0, paraVender: r?.paraVender ?? null }),
      }))
      await recargar()
    } catch (err) {
      setErrorAccion(mensajeDeError(err))
    } finally {
      setGuardando(null)
    }
  }

  const ajustar = async (linea, reservados, motivo) => {
    setErrorAccion(null)
    try {
      const r = await ajustarReserva({ fecha, ...(esAdmin ? { sedeId } : {}), productId: linea.productId, tamano: linea.tamano, reservados, motivo })
      ajustarDatos((p) => ({
        ...p,
        reservas: conReserva(p.reservas, linea, { reservados: r?.reservadosDelDia ?? reservados, paraVender: r?.paraVender ?? null }),
      }))
      await recargar()
      return true
    } catch (err) {
      setErrorAccion(mensajeDeError(err))
      return false
    }
  }
  const reservaDe = (l) => (plan?.reservas ?? []).find((r) => r.productId === l.productId && (r.tamano ?? null) === (l.tamano ?? null))

  // La hoja del día (todas las órdenes en un PDF) es la principal; el resumen y la hoja de cada área van en «Más».
  const parciales = [
    { hoja: 'produccion', texto: 'Solo el resumen de producción' },
    ...AREAS_PRODUCCION.map((a) => ({ hoja: 'produccion', texto: `Hoja de ${a.nombre}`, extra: { area: a.id } })),
  ]

  const puedeMarcar = !esAdmin || !!sedeId
  const motivoNoPuede = 'Elige un local para marcar lo producido.'

  // Agrupa por área, en el orden que ya trae el plan.
  const grupos = []
  for (const l of plan?.lineas ?? []) {
    const nombre = nombreDeArea(l.area)
    const g = grupos.find((x) => x.nombre === nombre)
    if (g) g.lineas.push(l)
    else grupos.push({ nombre, lineas: [l] })
  }

  return (
    <section aria-labelledby="plan-titulo" className="mt-4">
      <div className="flex items-end justify-between gap-2">
        <h2 id="plan-titulo" className="text-lg font-bold tracking-tight">
          Plan del día
        </h2>
        {esAdmin && (
          <Link to="/plan-vitrina" className="flex h-10 items-center gap-1.5 rounded-xl border border-borde px-3 text-xs font-semibold text-gris">
            <Settings2 size={14} aria-hidden="true" />
            Plan de vitrina
          </Link>
        )}
      </div>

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
        <label className="sr-only" htmlFor="plan-fecha">
          Otra fecha
        </label>
        <input
          id="plan-fecha"
          type="date"
          value={fecha}
          onChange={(e) => e.target.value && setFecha(e.target.value)}
          className="h-11 rounded-full border border-borde bg-hueso px-3 text-sm outline-none focus:border-acento"
        />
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


      {errorAccion && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {errorAccion}
        </p>
      )}
      {error && <ErrorCarga mensaje={error} />}
      {!plan && !error && <Cargando texto="Armando el plan…" />}

      {plan && (
        <div className="mt-3 space-y-3">
          {/* Fase 2: lo comprometido (mayoristas, encargos y ruta) supera lo producido. Mismo aviso que en «Hoy». */}
          {plan.faltantes?.length > 0 && (
            <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-3">
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-red-700">No alcanza lo producido</p>
              <ul className="mt-1 space-y-0.5">
                {plan.faltantes.map((f) => (
                  <li key={f.clave} className="text-sm font-semibold text-red-800">
                    {f.texto}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(plan.pagoPendiente > 0 || plan.sinAsignar > 0 || plan.combosSinDetalle > 0) && (
            <Tarjeta className="space-y-1 p-3 text-sm">
              {plan.pagoPendiente > 0 && (
                <p>
                  <span className="font-semibold">{plan.pagoPendiente}</span> pedido(s) esperando pago <span className="text-gris">— todavía no están en el plan.</span>
                </p>
              )}
              {plan.sinAsignar > 0 && (
                <p>
                  <span className="font-semibold">{plan.sinAsignar}</span> pedido(s) sin local <span className="text-gris">— nadie los tomó todavía («Me lo quedo» en Pedidos).</span>
                </p>
              )}
              {plan.combosSinDetalle > 0 && (
                <p>
                  <span className="font-semibold">{plan.combosSinDetalle}</span> combo(s) con cambios sin detalle <span className="text-gris">— revisa qué eligió el cliente.</span>
                </p>
              )}
            </Tarjeta>
          )}

          {plan.lineas.length === 0 ? (
            <Tarjeta className="text-center text-sm text-gris">
              Nada para producir {fecha === hoy ? 'hoy' : fecha === manana ? 'mañana' : `el ${fechaCorta(fecha)}`}: no hay pedidos ni plan de vitrina cargado.
            </Tarjeta>
          ) : (
            grupos.map((g) => (
              <div key={g.nombre}>
                <h3 className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-gris">{g.nombre}</h3>
                <ul className="space-y-2">
                  {g.lineas.map((l) => (
                    <LineaPlan
                      key={l.clave}
                      linea={l}
                      reserva={reservaDe(l)}
                      onAjustar={ajustar}
                      puedeMarcar={puedeMarcar}
                      motivoNoPuede={motivoNoPuede}
                      onMarcar={marcar}
                      guardando={guardando === l.clave}
                    />
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}
      <HojaDelDiaBarra
        fecha={fecha}
        sedeId={sedeId}
        esAdmin={esAdmin}
        nombreLocal={esAdmin ? (sedes.find((x) => x.id === sedeId)?.nombre ?? null) : (perfil?.sedeNombre ?? null)}
        parciales={parciales}
      />
    </section>
  )
}
