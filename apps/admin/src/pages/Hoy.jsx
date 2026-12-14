import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Check, ClipboardCheck, Download, Flag, Loader2, Printer, Repeat2, Sun, Truck, UserRound, Users, X } from 'lucide-react'
import { NOMBRE_DESTINO } from '@bakebrothers/domain'
import { useAuth } from '../context/AuthContext'
import { useDatosVivos } from '../lib/datos'
import {
  agregarPendienteTurno,
  agregarPrioridadTurno,
  asignarPuestoTurno,
  cambiarPendienteTurno,
  cambiarPrioridadTurno,
  cerrarTurnoEquipo,
  datosDeHoy,
  guardarPuestoTurno,
  iniciarTurnoEquipo,
  listaDePuestos,
  quitarPuestoTurno,
  recibirTurnoEquipo,
  rutaQueSaleHoy,
  urlDePdf,
} from '../lib/apiClient'
import { Cargando, EncabezadoBloque, ErrorCarga, Hero, Pill, Portada, Tarjeta } from '../components/bakeos/ui'

/**
 * «Hoy» (Fase 2, D1): la primera pantalla al entrar. Por local y fecha:
 *   · arriba, lo que le toca a quien mira (su puesto y sus pendientes);
 *   · el turno del equipo: líder, puestos, prioridades, pendientes y relevo («Recibir turno»);
 *   · los avisos «Faltan N de X para las HH:MM»;
 *   · «Qué sale hoy»: cada salida con destino y hora (sin hora al final) y lo que queda para la tienda, imprimible en 80 mm.
 * Todos la ven; la editan el líder del turno abierto y Administración (eso lo decide la API).
 */

const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit' }) : '—')
const fechaLarga = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-PE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })

const MENSAJES = {
  TURNO_YA_ABIERTO: 'Ya hay un turno abierto en este local.',
  SIN_TURNO_ABIERTO: 'No hay un turno abierto en este local.',
  TURNO_CERRADO: 'Ese turno ya está cerrado.',
  NADA_POR_RECIBIR: 'No hay un turno por recibir.',
  NOTA_REQUERIDA: 'Escribe la nota del relevo.',
  SOLO_LIDER: 'Solo el líder del turno o Administración pueden cambiar esto.',
  SOLO_ENCARGADO: 'Solo una persona encargada del local o Administración inicia el turno.',
  SOLO_ADMIN: 'Solo Administración cambia la lista de puestos.',
  DEMASIADAS_PRIORIDADES: 'Máximo 10 prioridades: que la lista sea corta.',
  PUESTO_REPETIDO: 'Ese puesto ya existe.',
  SEDE_NO_VALIDA: 'Elige un local.',
}
const mensaje = (err) => MENSAJES[err?.codigo] ?? err?.message ?? 'No se pudo completar la acción.'

const TONO_DESTINO = {
  mayorista: 'bg-lila-suave text-lila',
  ruta: 'bg-sky-100 text-sky-800',
  encargo: 'bg-acento-suave text-acento-oscuro',
  vitrina: 'bg-ok-suave text-ok',
}
function Destino({ destino }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${TONO_DESTINO[destino]}`}>{NOMBRE_DESTINO[destino]}</span>
}

const campo = 'h-11 w-full min-w-0 rounded-xl border border-borde bg-white px-3 text-[15px] outline-none focus:border-acento'
const botonOscuro = 'inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-tinta px-4 text-sm font-semibold text-white transition hover:bg-tinta/90 active:scale-[0.98] disabled:opacity-50'
const botonClaro = 'inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-borde bg-white px-4 text-sm font-semibold transition hover:bg-borde/40 active:scale-[0.98] disabled:opacity-50'
const iconoBoton = 'grid h-9 w-9 shrink-0 place-items-center rounded-lg text-gris transition hover:bg-borde/50 disabled:opacity-30'

// ——————————————————————————————————————————————————————————— lo tuyo ————
function LoTuyo({ mio, puedeMarcar, onMarcar }) {
  const nada = mio.puestos.length === 0 && mio.pendientes.length === 0
  return (
    <Tarjeta className="border-acento/40 bg-acento-suave/40">
      <p className="text-[10.5px] font-bold uppercase tracking-wide text-acento-oscuro">Lo tuyo hoy</p>
      {nada ? (
        <p className="mt-1.5 text-sm text-gris">No tienes puesto ni pendientes asignados en este turno.</p>
      ) : (
        <>
          {mio.puestos.length > 0 && (
            <p className="mt-1.5 text-lg font-bold leading-snug">
              {mio.puestos.join(' · ')}
            </p>
          )}
          {mio.pendientes.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {mio.pendientes.map((p) => (
                <li key={p.id} className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!puedeMarcar}
                    onClick={() => onMarcar(p.id, true)}
                    aria-label={`Marcar hecho: ${p.texto}`}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 border-acento-oscuro/60 bg-white transition hover:bg-ok-suave"
                  />
                  <span className="text-[15px] leading-snug">{p.texto}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————————————————— relevo ————
function Relevo({ turno, puedeRecibir, hayAbierto, puedeIniciar, onRecibir, enviando }) {
  return (
    <Tarjeta className="border-amber-300 bg-amber-50">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-800">
          <Repeat2 size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-bold uppercase tracking-wide text-amber-800">Relevo por recibir</p>
          <p className="mt-1 text-sm font-semibold">
            Turno {turno.numeroTurno} · cerró {turno.cerradoPor ?? turno.lider.nombre} a las {hora(turno.cerradoEn)}
          </p>
          <blockquote className="mt-2 whitespace-pre-line rounded-xl bg-white/70 p-3 text-[15px] leading-snug">{turno.notaRelevo}</blockquote>
          {puedeRecibir && (
            <button type="button" disabled={enviando} onClick={onRecibir} className={`${botonOscuro} mt-3 w-full sm:w-auto`}>
              <ClipboardCheck size={16} aria-hidden="true" /> {hayAbierto ? 'Recibir turno' : puedeIniciar ? 'Recibir e iniciar turno' : 'Recibir turno'}
            </button>
          )}
        </div>
      </div>
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————————————————— turno ————
function TarjetaTurno({ datos, yo, onIniciar, enviando }) {
  const { turno, turnosDelDia, permisos, porRecibir, fecha, hoy } = datos
  const abierto = turno && !turno.cerradoEn ? turno : null
  return (
    <Hero>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold uppercase tracking-wide text-white/60">
            {datos.sede.nombre} · {fecha === hoy ? 'hoy' : fechaLarga(fecha)}
          </p>
          {abierto ? (
            <>
              <p className="mt-1.5 text-2xl font-bold leading-tight">Turno {abierto.numeroTurno}</p>
              <p className="mt-1 text-sm text-white/75">
                Abierto desde las {hora(abierto.abiertoEn)}
                {abierto.cajaTurnoId ? ' · con la caja' : ''}
              </p>
            </>
          ) : turno ? (
            <>
              <p className="mt-1.5 text-2xl font-bold leading-tight">Turno {turno.numeroTurno} cerrado</p>
              <p className="mt-1 text-sm text-white/75">
                {hora(turno.abiertoEn)} – {hora(turno.cerradoEn)}
              </p>
            </>
          ) : (
            <p className="mt-1.5 text-2xl font-bold leading-tight">Sin turno</p>
          )}
        </div>
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/10">
          <Sun size={20} aria-hidden="true" />
        </span>
      </div>

      {turno && (
        <div className="mt-4 flex items-center gap-2.5 rounded-2xl bg-white/10 p-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-acento text-sm font-bold text-tinta">
            {turno.lider.nombre.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/55">Líder del turno</p>
            <p className="truncate font-semibold">
              {turno.lider.nombre}
              {turno.lider.id === yo ? ' (tú)' : ''}
            </p>
          </div>
        </div>
      )}

      {!abierto && fecha === hoy && (
        <div className="mt-4">
          {permisos.iniciar && !porRecibir ? (
            <button type="button" disabled={enviando} onClick={onIniciar} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-acento px-5 font-bold text-tinta transition hover:brightness-105 active:scale-[0.98] disabled:opacity-60 sm:w-auto">
              <Flag size={17} aria-hidden="true" /> Iniciar turno
            </button>
          ) : !permisos.iniciar ? (
            <p className="text-sm text-white/70">Lo inicia la persona encargada del local al abrir la caja o con «Iniciar turno».</p>
          ) : null}
        </div>
      )}

      {turnosDelDia.length > 1 && (
        <p className="mt-3 text-xs text-white/55">
          Turnos del día:{' '}
          {turnosDelDia.map((t) => `${t.numeroTurno} (${t.lider.nombre}${t.cerradoEn ? `, ${hora(t.abiertoEn)}–${hora(t.cerradoEn)}` : ', abierto'})`).join(' · ')}
        </p>
      )}
    </Hero>
  )
}

// ——————————————————————————————————————————————————————————— faltantes ————
function Faltantes({ faltantes }) {
  if (faltantes.length === 0) return null
  return (
    <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4">
      <p className="flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-wide text-red-700">
        <AlertTriangle size={15} aria-hidden="true" /> No alcanza lo producido
      </p>
      <ul className="mt-2 space-y-1">
        {faltantes.map((f) => (
          <li key={f.clave} className="text-[15px] font-semibold text-red-800">
            {f.texto}
          </li>
        ))}
      </ul>
    </div>
  )
}

// ——————————————————————————————————————————————————————————— equipo ————
function Equipo({ datos, editar, hacer }) {
  const [persona, setPersona] = useState('')
  const [puesto, setPuesto] = useState('')
  const porPuesto = useMemo(() => {
    const m = new Map()
    for (const a of datos.asignaciones) m.set(a.puesto, [...(m.get(a.puesto) ?? []), a])
    return [...m.entries()]
  }, [datos.asignaciones])
  const asignar = () =>
    hacer(async () => {
      await asignarPuestoTurno(datos.sede.id, persona, puesto)
      setPersona('')
    })
  return (
    <Tarjeta>
      <EncabezadoBloque etiqueta="Equipo del turno" titulo="Quién está y dónde" derecha={<Users size={18} className="text-gris" aria-hidden="true" />} />
      {porPuesto.length === 0 ? (
        <p className="text-sm text-gris">{datos.turno ? 'Todavía no hay puestos asignados.' : 'Sin turno, no hay puestos.'}</p>
      ) : (
        <ul className="divide-y divide-borde">
          {porPuesto.map(([nombre, gente]) => (
            <li key={nombre} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
              <span className="w-28 shrink-0 text-sm font-semibold">{nombre}</span>
              <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {gente.map((a) => (
                  <span key={a.id} className="inline-flex items-center gap-1 rounded-full bg-borde/60 py-1 pl-2.5 pr-1 text-[13px] font-medium">
                    {a.nombre}
                    {editar && (
                      <button type="button" onClick={() => hacer(() => quitarPuestoTurno(a.id))} aria-label={`Quitar a ${a.nombre} de ${nombre}`} className="grid h-5 w-5 place-items-center rounded-full text-gris hover:bg-white">
                        <X size={12} />
                      </button>
                    )}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {editar && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <select aria-label="Persona" value={persona} onChange={(e) => setPersona(e.target.value)} className={campo}>
            <option value="">Persona…</option>
            {datos.equipo.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
          <select aria-label="Puesto" value={puesto} onChange={(e) => setPuesto(e.target.value)} className={campo}>
            <option value="">Puesto…</option>
            {datos.puestos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
          <button type="button" disabled={!persona || !puesto} onClick={asignar} className={botonOscuro}>
            Asignar
          </button>
        </div>
      )}
      {datos.permisos.esAdministracion && <ListaDePuestos hacer={hacer} />}
    </Tarjeta>
  )
}

/** Administración edita la lista de puestos (agregar y ocultar). */
function ListaDePuestos({ hacer }) {
  const [nuevo, setNuevo] = useState('')
  const [todos, setTodos] = useState(null)
  const cargar = () => listaDePuestos().then((r) => setTodos(r.puestos)).catch(() => setTodos([]))
  useEffect(() => {
    cargar()
  }, [])
  // Cada cambio de la lista recarga «Hoy» (para los selectores) y la lista completa (con los ocultos).
  const cambiar = (fn) => hacer(async () => {
    await fn()
    await cargar()
  })
  const activos = (todos ?? []).filter((p) => p.activo)
  const ocultos = (todos ?? []).filter((p) => !p.activo)
  return (
    <details className="mt-3 rounded-xl border border-dashed border-borde px-3 py-2">
      <summary className="cursor-pointer text-sm font-semibold text-gris">Lista de puestos (Administración)</summary>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {activos.map((p) => (
          <li key={p.id} className="inline-flex items-center gap-1 rounded-full border border-borde bg-white py-1 pl-2.5 pr-1 text-[13px]">
            {p.nombre}
            <button type="button" onClick={() => cambiar(() => guardarPuestoTurno({ id: p.id, activo: false }))} aria-label={`Ocultar el puesto ${p.nombre}`} className="grid h-5 w-5 place-items-center rounded-full text-gris hover:bg-borde/60">
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
      {ocultos.length > 0 && (
        <div className="mt-2">
          <p className="text-[11px] font-bold uppercase tracking-wide text-gris">Ocultos</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {ocultos.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => cambiar(() => guardarPuestoTurno({ id: p.id, activo: true }))}
                  aria-label={`Volver a mostrar el puesto ${p.nombre}`}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-borde px-2.5 py-1 text-[13px] text-gris hover:border-tinta hover:text-tinta"
                >
                  {p.nombre} · Mostrar
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-2 flex gap-2">
        <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Nuevo puesto" maxLength={40} className={campo} />
        <button type="button" disabled={nuevo.trim().length < 2} onClick={() => cambiar(async () => { await guardarPuestoTurno({ nombre: nuevo.trim() }); setNuevo('') })} className={botonClaro}>
          Agregar
        </button>
      </div>
    </details>
  )
}

// ——————————————————————————————————————————————————————————— prioridades ————
function Prioridades({ datos, editar, hacer }) {
  const [texto, setTexto] = useState('')
  const lista = datos.prioridades
  return (
    <Tarjeta>
      <EncabezadoBloque etiqueta="Prioridades del turno" titulo={lista.length ? `${lista.length} en orden` : null} />
      {lista.length === 0 && <p className="text-sm text-gris">Sin prioridades anotadas.</p>}
      <ol className="space-y-1.5">
        {lista.map((p, i) => (
          <li key={p.id} className="flex items-center gap-2 rounded-xl bg-white px-2.5 py-2 ring-1 ring-borde">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-tinta text-xs font-bold text-white">{i + 1}</span>
            <span className="min-w-0 flex-1 text-[15px] leading-snug">{p.texto}</span>
            {editar && (
              <span className="flex shrink-0">
                <button type="button" disabled={i === 0} onClick={() => hacer(() => cambiarPrioridadTurno(p.id, { mover: 'arriba' }))} aria-label="Subir" className={iconoBoton}>
                  <ArrowUp size={16} />
                </button>
                <button type="button" disabled={i === lista.length - 1} onClick={() => hacer(() => cambiarPrioridadTurno(p.id, { mover: 'abajo' }))} aria-label="Bajar" className={iconoBoton}>
                  <ArrowDown size={16} />
                </button>
                <button type="button" onClick={() => hacer(() => cambiarPrioridadTurno(p.id, { quitar: true }))} aria-label={`Quitar: ${p.texto}`} className={iconoBoton}>
                  <X size={16} />
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {editar && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            hacer(async () => {
              await agregarPrioridadTurno(datos.sede.id, texto)
              setTexto('')
            })
          }}
        >
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Agregar prioridad" maxLength={200} className={campo} />
          <button type="submit" disabled={!texto.trim()} className={botonOscuro}>
            Agregar
          </button>
        </form>
      )}
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————————————————— pendientes ————
function Pendientes({ datos, editar, yo, hacer }) {
  const [texto, setTexto] = useState('')
  const [responsable, setResponsable] = useState('')
  const abiertos = datos.pendientes.filter((p) => !p.hecho).length
  return (
    <Tarjeta>
      <EncabezadoBloque etiqueta="Pendientes" titulo={datos.pendientes.length ? `${abiertos} sin terminar` : null} />
      {datos.pendientes.length === 0 && <p className="text-sm text-gris">Sin pendientes.</p>}
      <ul className="space-y-1.5">
        {datos.pendientes.map((p) => {
          const puedeMarcar = editar || (p.responsable?.id === yo && !datos.turno?.cerradoEn)
          return (
            <li key={p.id} className={`flex items-start gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-borde ${p.hecho ? 'bg-borde/30' : 'bg-white'}`}>
              <button
                type="button"
                disabled={!puedeMarcar}
                onClick={() => hacer(() => cambiarPendienteTurno(p.id, { hecho: !p.hecho }))}
                aria-label={p.hecho ? `Desmarcar: ${p.texto}` : `Marcar hecho: ${p.texto}`}
                aria-pressed={p.hecho}
                className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 transition ${p.hecho ? 'border-ok bg-ok text-white' : 'border-borde bg-white hover:border-ok'} disabled:cursor-default`}
              >
                {p.hecho && <Check size={15} strokeWidth={3} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={`text-[15px] leading-snug ${p.hecho ? 'text-gris line-through' : ''}`}>{p.texto}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gris">
                  <UserRound size={12} aria-hidden="true" /> {p.responsable?.nombre ?? 'Sin responsable'}
                  {p.hecho && p.hechoPor && <span>· hecho por {p.hechoPor}</span>}
                  {p.deTurnoAnterior && <Pill tono="lila">Del turno anterior</Pill>}
                </p>
              </div>
              {editar && (
                <button type="button" onClick={() => hacer(() => cambiarPendienteTurno(p.id, { quitar: true }))} aria-label={`Quitar: ${p.texto}`} className={iconoBoton}>
                  <X size={16} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {editar && (
        <form
          className="mt-3 grid gap-2 sm:grid-cols-[1fr_11rem_auto]"
          onSubmit={(e) => {
            e.preventDefault()
            hacer(async () => {
              await agregarPendienteTurno(datos.sede.id, texto, responsable)
              setTexto('')
            })
          }}
        >
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nuevo pendiente" maxLength={300} className={campo} />
          <select aria-label="Responsable" value={responsable} onChange={(e) => setResponsable(e.target.value)} className={campo}>
            <option value="">Sin responsable</option>
            {datos.equipo.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
          <button type="submit" disabled={!texto.trim()} className={botonOscuro}>
            Agregar
          </button>
        </form>
      )}
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————————————————— qué sale hoy ————
const nombreCompleto = (f) => [f.nombre, f.tamano, f.sabor].filter(Boolean).join(' · ')

function QueSaleHoy({ queSale, onImprimir, titulo = 'Qué sale hoy' }) {
  const { filas, stock } = queSale
  const yaSalieron = filas.filter((f) => f.salio).length
  return (
    <Tarjeta className="p-0">
      <div className="flex items-start justify-between gap-3 p-4 pb-2">
        <div>
          <p className="text-[10.5px] font-bold uppercase tracking-wide text-gris">{titulo}</p>
          <h2 className="mt-1 text-base font-semibold">{filas.length ? `${filas.length} ${filas.length === 1 ? 'salida' : 'salidas'}, por hora${yaSalieron ? ` · ${yaSalieron} ya ${yaSalieron === 1 ? 'salió' : 'salieron'}` : ''}` : 'Nada programado'}</h2>
        </div>
        <button type="button" onClick={onImprimir} className={botonClaro}>
          <Printer size={16} aria-hidden="true" /> <span>Ticket</span>
        </button>
      </div>
      {filas.length > 0 && (
        <ul className="divide-y divide-borde border-t border-borde">
          {filas.map((f, i) => (
            <li key={`${f.pedido ?? 'v'}-${f.nombre}-${f.tamano ?? ''}-${i}`} className={`flex items-center gap-3 px-4 py-2.5 ${f.salio ? 'bg-crema/60 text-gris' : ''}`}>
              <span className={`w-[4.25rem] shrink-0 text-sm font-bold tabular-nums ${f.minutos === null ? 'text-gris' : ''}`}>
                {f.minutos === null ? <span className="rounded-md bg-borde/70 px-1.5 py-0.5 text-[11px]">Sin hora</span> : f.hora}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold leading-tight">{nombreCompleto(f)}</p>
                <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-gris">
                  <Destino destino={f.destino} />
                  {f.salio && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10.5px] font-bold text-emerald-800">
                      <Check size={11} aria-hidden="true" /> Salió
                    </span>
                  )}
                  <span className="truncate">{[f.pedido, f.cliente].filter(Boolean).join(' · ')}</span>
                </p>
              </div>
              <span className="shrink-0 text-xl font-bold tabular-nums">{f.cantidad}</span>
            </li>
          ))}
        </ul>
      )}
      {stock.length > 0 && (
        <div className="border-t border-borde p-4">
          <p className="text-[10.5px] font-bold uppercase tracking-wide text-gris">Stock del día por destino</p>
          <ul className="mt-2 space-y-2">
            {stock.map((s) => (
              <li key={s.clave} className="rounded-xl bg-white p-3 ring-1 ring-borde">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="min-w-0 truncate font-semibold">{nombreCompleto(s)}</p>
                  <p className="shrink-0 text-xs text-gris">{s.producido === null ? `Plan ${s.planificado}` : `Producido ${s.producido}`}</p>
                </div>
                <dl className="mt-2 grid grid-cols-4 gap-1.5 text-center">
                  {[
                    ['Mayorista', s.mayorista, 'mayorista'],
                    ['Encargo', s.encargo, 'encargo'],
                    ['Ruta', s.ruta, 'ruta'],
                    ['Para tienda', s.paraTienda, 'vitrina'],
                  ].map(([etq, n, d]) => (
                    <div key={etq} className={`rounded-lg px-1 py-1.5 ${n > 0 ? TONO_DESTINO[d] : 'bg-borde/40 text-gris'}`}>
                      <dt className="text-[10px] font-bold uppercase leading-none">{etq}</dt>
                      <dd className="mt-1 text-lg font-bold leading-none tabular-nums">{n}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Tarjeta>
  )
}

function VistaTicket({ ruta, titulo, onCerrar }) {
  const [url, setUrl] = useState(null)
  const [error, setError] = useState(null)
  const marco = useRef(null)
  useEffect(() => {
    let vivo = true
    let actual = null
    urlDePdf(ruta)
      .then((u) => {
        actual = u
        if (vivo) setUrl(u)
        else URL.revokeObjectURL(u)
      })
      .catch((e) => vivo && setError(e.message))
    const esc = (e) => e.key === 'Escape' && onCerrar()
    window.addEventListener('keydown', esc)
    return () => {
      vivo = false
      if (actual) URL.revokeObjectURL(actual)
      window.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruta])
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6">
      <div className="flex h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-hueso shadow-2xl sm:h-[85dvh] sm:rounded-3xl">
        <div className="flex items-center gap-2 border-b border-borde px-4 py-3">
          <p className="min-w-0 flex-1 truncate font-bold">{titulo}</p>
          {url && (
            <>
              <a href={url} download="que-sale-hoy.pdf" className="flex h-10 items-center gap-1.5 rounded-xl border border-borde px-3 text-sm font-semibold">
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
          {error ? <p className="p-4 text-sm text-red-700">{error}</p> : url ? <iframe ref={marco} src={`${url}#view=FitH&navpanes=0`} title={titulo} className="h-full w-full" /> : <Cargando texto="Armando el ticket…" />}
        </div>
      </div>
    </div>
  )
}

// ——————————————————————————————————————————————————————————— cerrar turno ————
function CerrarTurno({ sedeId, hacer }) {
  const [abierto, setAbierto] = useState(false)
  const [nota, setNota] = useState('')
  if (!abierto)
    return (
      <button type="button" onClick={() => setAbierto(true)} className={`${botonClaro} w-full`}>
        <Truck size={16} aria-hidden="true" /> Cerrar turno (relevo)
      </button>
    )
  return (
    <Tarjeta>
      <EncabezadoBloque etiqueta="Relevo" titulo="Nota para el turno siguiente" />
      <p className="-mt-1 mb-2 text-sm text-gris">Qué quedó pendiente, qué falta y qué tienen que saber. Los pendientes sin terminar pasan solos al siguiente turno.</p>
      <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={4} maxLength={1000} autoFocus className="w-full rounded-xl border border-borde bg-white p-3 text-[15px] outline-none focus:border-acento" />
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setAbierto(false)} className={botonClaro}>
          Cancelar
        </button>
        <button type="button" disabled={!nota.trim()} onClick={() => hacer(() => cerrarTurnoEquipo(sedeId, nota))} className={`${botonOscuro} flex-1`}>
          Cerrar turno
        </button>
      </div>
    </Tarjeta>
  )
}

// ——————————————————————————————————————————————————————————— página ————
export default function Hoy() {
  const { session } = useAuth()
  const yo = session?.user?.id
  const [sedeId, setSedeId] = useState(() => localStorage.getItem('hoy_sede') ?? '')
  const [fecha, setFecha] = useState('')
  const [accion, setAccion] = useState({ enviando: false, error: null })
  const [ticket, setTicket] = useState(false)
  const { datos, error, cargando, recargar } = useDatosVivos(() => datosDeHoy(sedeId || undefined, fecha || undefined), {
    deps: [sedeId, fecha],
    refrescarCadaMs: 60_000,
  })

  const hacer = async (fn) => {
    setAccion({ enviando: true, error: null })
    try {
      await fn()
      await recargar()
      setAccion({ enviando: false, error: null })
    } catch (err) {
      setAccion({ enviando: false, error: mensaje(err) })
    }
  }
  const elegirSede = (id) => {
    setSedeId(id)
    localStorage.setItem('hoy_sede', id)
  }

  if (cargando) return <Cargando />
  if (!datos) return <ErrorCarga mensaje={error} />

  const editar = datos.permisos.editar
  const abierto = datos.turno && !datos.turno.cerradoEn
  const fechaVista = datos.fecha

  return (
    <div className="space-y-4 pb-6">
      <Portada titulo="Hoy" subtitulo="El turno del local: quién está, qué toca y qué sale.">
        {(datos.sedes.length > 0 || !datos.soloHoy) && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {datos.sedes.length > 0 && (
              <select aria-label="Local" value={datos.sede.id} onChange={(e) => elegirSede(e.target.value)} className={`${campo} font-semibold sm:w-56`}>
                {datos.sedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            )}
            {!datos.soloHoy && (
              <input type="date" aria-label="Fecha" value={fechaVista} onChange={(e) => setFecha(e.target.value === datos.hoy ? '' : e.target.value)} className={`${campo} sm:w-48`} />
            )}
            {fechaVista !== datos.hoy && (
              <button type="button" onClick={() => setFecha('')} className={botonClaro}>
                Volver a hoy
              </button>
            )}
          </div>
        )}
      </Portada>

      {/* Mientras se guarda una acción (y se recarga la pantalla) se avisa abajo, para que nadie toque dos veces. */}
      {accion.enviando && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-4 z-40 mx-auto flex max-w-xs items-center justify-center gap-2 rounded-full bg-tinta px-4 py-2.5 text-sm font-semibold text-white shadow-lg"
          style={{ bottom: 'calc(var(--nav-inferior, 0px) + 1rem)' }}
        >
          <Loader2 size={16} className="animate-spin" />
          Guardando…
        </div>
      )}
      {/* Fijo abajo: el error de una acción se ve aunque el bloque donde se tocó esté lejos del principio de la página. */}
      {accion.error && (
        <div
          role="alert"
          className="fixed inset-x-4 z-40 mx-auto flex max-w-lg items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 shadow-lg"
          style={{ bottom: 'calc(var(--nav-inferior, 0px) + 1rem)' }}
        >
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <span className="flex-1">{accion.error}</span>
          <button type="button" onClick={() => setAccion((a) => ({ ...a, error: null }))} aria-label="Cerrar aviso" className="grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-red-100">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start">
        <div className="space-y-4">
          {fechaVista === datos.hoy && <LoTuyo mio={datos.mio} puedeMarcar={!accion.enviando} onMarcar={(id) => hacer(() => cambiarPendienteTurno(id, { hecho: true }))} />}
          {datos.porRecibir && (
            <Relevo
              turno={datos.porRecibir}
              puedeRecibir={datos.permisos.recibir}
              hayAbierto={abierto}
              puedeIniciar={datos.permisos.iniciar}
              enviando={accion.enviando}
              onRecibir={() => hacer(() => (abierto ? recibirTurnoEquipo(datos.sede.id) : iniciarTurnoEquipo(datos.sede.id, true)))}
            />
          )}
          <TarjetaTurno datos={datos} yo={yo} enviando={accion.enviando} onIniciar={() => hacer(() => iniciarTurnoEquipo(datos.sede.id))} />
          <Faltantes faltantes={datos.faltantes} />
          <Equipo datos={datos} editar={editar} hacer={hacer} />
          <Prioridades datos={datos} editar={editar} hacer={hacer} />
          <Pendientes datos={datos} editar={editar} yo={yo} hacer={hacer} />
          {editar && <CerrarTurno sedeId={datos.sede.id} hacer={hacer} />}
        </div>
        <div className="space-y-4">
          <QueSaleHoy queSale={datos.queSale} titulo={fechaVista === datos.hoy ? 'Qué sale hoy' : `Qué sale el ${fechaLarga(fechaVista)}`} onImprimir={() => setTicket(true)} />
        </div>
      </div>

      {ticket && <VistaTicket ruta={rutaQueSaleHoy(datos.sede.id, fechaVista)} titulo={`${fechaVista === datos.hoy ? 'Qué sale hoy' : `Qué sale el ${fechaLarga(fechaVista)}`} · ${datos.sede.nombre}`} onCerrar={() => setTicket(false)} />}
    </div>
  )
}
