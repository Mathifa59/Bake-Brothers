import type pg from 'pg'
import { consultasALaVez, type Consultor } from '../db.js'
import { cargarPlanDelDia, type PlanDelDia } from './planProduccionDia.js'

/**
 * Turno del equipo de un local y la pantalla «Hoy» (Fase 2, D1; migración 0069).
 *
 * Un turno abierto por local (varios por día, numerados por la base). Lo abre una cuenta «Encargado» del local (o
 * Administración) con «Iniciar turno», o solo, cuando un Encargado abre la caja. Se cierra con el relevo (nota del líder);
 * cerrar la caja no lo cierra. Los pendientes sin terminar pasan al turno siguiente al abrirlo, y el nuevo líder toca
 * «Recibir turno».
 *
 * Quién puede qué lo decide la ruta (`dashboardHoy.ts`); aquí solo se escriben los datos.
 */

export type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string; detalle?: Record<string, unknown> }

export interface TurnoEquipo {
  id: string
  sedeId: string
  numeroTurno: number
  fecha: string
  lider: { id: string; nombre: string }
  cajaTurnoId: string | null
  abiertoEn: string
  cerradoEn: string | null
  cerradoPor: string | null
  notaRelevo: string | null
  recibidoPor: string | null
  recibidoEn: string | null
}

const fechaISO = (d: unknown): string => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))
const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null)

const SELECT_TURNO = `
  select t.*, coalesce(l.nombre, l.usuario, 'Sin nombre') as lider_nombre,
         coalesce(c.nombre, c.usuario) as cerrado_por_nombre, coalesce(r.nombre, r.usuario) as recibido_por_nombre
    from turnos_equipo t
    join usuarios_dashboard l on l.id = t.lider_id
    left join usuarios_dashboard c on c.id = t.cerrado_por
    left join usuarios_dashboard r on r.id = t.recibido_por`

function aTurno(r: Record<string, unknown>): TurnoEquipo {
  return {
    id: r.id as string,
    sedeId: r.sede_id as string,
    numeroTurno: Number(r.numero_turno),
    fecha: fechaISO(r.fecha),
    lider: { id: r.lider_id as string, nombre: r.lider_nombre as string },
    cajaTurnoId: (r.caja_turno_id as string) ?? null,
    abiertoEn: iso(r.abierto_en)!,
    cerradoEn: iso(r.cerrado_en),
    cerradoPor: (r.cerrado_por_nombre as string) ?? null,
    notaRelevo: (r.nota_relevo as string) ?? null,
    recibidoPor: (r.recibido_por_nombre as string) ?? null,
    recibidoEn: iso(r.recibido_en),
  }
}

export async function turnoEquipoAbierto(client: Consultor, sedeId: string): Promise<TurnoEquipo | null> {
  const { rows } = await client.query(`${SELECT_TURNO} where t.sede_id = $1 and t.cerrado_en is null`, [sedeId])
  return rows[0] ? aTurno(rows[0]) : null
}

export async function turnoEquipoPorId(client: pg.PoolClient, id: string): Promise<TurnoEquipo | null> {
  const { rows } = await client.query(`${SELECT_TURNO} where t.id = $1`, [id])
  return rows[0] ? aTurno(rows[0]) : null
}

/** El último turno cerrado del local que todavía nadie recibió (solo el más reciente cuenta). */
export async function turnoPorRecibir(client: Consultor, sedeId: string): Promise<TurnoEquipo | null> {
  const { rows } = await client.query(`${SELECT_TURNO} where t.sede_id = $1 and t.cerrado_en is not null order by t.cerrado_en desc limit 1`, [sedeId])
  const t = rows[0] ? aTurno(rows[0]) : null
  return t && !t.recibidoEn ? t : null
}

/**
 * Abre el turno del equipo del local con su líder. Los pendientes sin terminar del local pasan a este turno. Con
 * `recibir`, además marca como recibido el último turno cerrado (el líder nuevo lo recibe al empezar).
 */
export async function iniciarTurnoEquipo(
  client: pg.PoolClient,
  tenantId: string,
  input: { sedeId: string; liderId: string; cajaTurnoId?: string | null; recibir?: boolean }
): Promise<Resultado<{ turno: TurnoEquipo }>> {
  if (await turnoEquipoAbierto(client, input.sedeId)) return { ok: false, error: 'TURNO_YA_ABIERTO' }
  const { rows: u } = await client.query(`select 1 from usuarios_dashboard where id::text = $1::text and activo`, [input.liderId])
  if (!u[0]) return { ok: false, error: 'CUENTA_NO_ENCONTRADA' }
  let id: string
  try {
    const { rows } = await client.query<{ id: string }>(
      `insert into turnos_equipo (tenant_id, sede_id, lider_id, caja_turno_id) values ($1, $2, $3, $4) returning id`,
      [tenantId, input.sedeId, input.liderId, input.cajaTurnoId ?? null]
    )
    id = rows[0].id
  } catch (err) {
    if ((err as { code?: string }).code === '23505') return { ok: false, error: 'TURNO_YA_ABIERTO' }
    throw err
  }
  await client.query(`update turnos_equipo_pendientes set turno_id = $2 where sede_id = $1 and hecho_en is null and turno_id <> $2`, [input.sedeId, id])
  if (input.recibir) await recibirTurno(client, { sedeId: input.sedeId, usuarioId: input.liderId })
  return { ok: true, turno: (await turnoEquipoPorId(client, id))! }
}

/** Relevo: cierra el turno abierto con la nota del líder. Los pendientes sin terminar quedan para el siguiente turno. */
export async function cerrarTurnoEquipo(
  client: pg.PoolClient,
  input: { turnoId: string; usuarioId: string; nota: string }
): Promise<Resultado<{ turno: TurnoEquipo }>> {
  const nota = input.nota.trim()
  if (!nota) return { ok: false, error: 'NOTA_REQUERIDA' }
  const { rowCount } = await client.query(
    `update turnos_equipo set cerrado_en = now(), cerrado_por = $2, nota_relevo = $3 where id = $1 and cerrado_en is null`,
    [input.turnoId, input.usuarioId, nota]
  )
  if (!rowCount) return { ok: false, error: 'TURNO_CERRADO' }
  return { ok: true, turno: (await turnoEquipoPorId(client, input.turnoId))! }
}

/** «Recibir turno»: queda registrado quién recibió el último turno cerrado del local y a qué hora. */
export async function recibirTurno(client: pg.PoolClient, input: { sedeId: string; usuarioId: string }): Promise<Resultado<{ turno: TurnoEquipo }>> {
  const t = await turnoPorRecibir(client, input.sedeId)
  if (!t) return { ok: false, error: 'NADA_POR_RECIBIR' }
  await client.query(`update turnos_equipo set recibido_por = $2, recibido_en = now() where id = $1 and recibido_en is null`, [t.id, input.usuarioId])
  return { ok: true, turno: (await turnoEquipoPorId(client, t.id))! }
}

// ——————————————————————————————————————— puestos, prioridades y pendientes ————

export async function asignarPuesto(client: pg.PoolClient, input: { turnoId: string; usuarioId: string; puestoId: string; por: string }): Promise<Resultado> {
  const { rows: p } = await client.query(`select 1 from puestos_turno where id = $1 and activo`, [input.puestoId])
  if (!p[0]) return { ok: false, error: 'PUESTO_NO_VALIDO' }
  const { rows: u } = await client.query(`select 1 from usuarios_dashboard where id = $1 and activo`, [input.usuarioId])
  if (!u[0]) return { ok: false, error: 'PERSONA_NO_VALIDA' }
  await client.query(
    `insert into turnos_equipo_puestos (turno_id, usuario_id, puesto_id, asignado_por) values ($1, $2, $3, $4) on conflict do nothing`,
    [input.turnoId, input.usuarioId, input.puestoId, input.por]
  )
  return { ok: true }
}

export async function quitarPuesto(client: pg.PoolClient, turnoId: string, asignacionId: string): Promise<Resultado> {
  const { rowCount } = await client.query(`delete from turnos_equipo_puestos where id = $1 and turno_id = $2`, [asignacionId, turnoId])
  return rowCount ? { ok: true } : { ok: false, error: 'NO_ENCONTRADO' }
}

export async function agregarPrioridad(client: pg.PoolClient, input: { turnoId: string; texto: string; por: string }): Promise<Resultado> {
  const { rows } = await client.query(`select coalesce(max(orden), 0) + 1 as siguiente, count(*)::int as n from turnos_equipo_prioridades where turno_id = $1`, [input.turnoId])
  if (rows[0].n >= 10) return { ok: false, error: 'DEMASIADAS_PRIORIDADES' }
  await client.query(`insert into turnos_equipo_prioridades (turno_id, texto, orden, creado_por) values ($1, $2, $3, $4)`, [
    input.turnoId,
    input.texto.trim(),
    rows[0].siguiente,
    input.por,
  ])
  return { ok: true }
}

/** Cambia el texto, sube/baja un lugar o quita una prioridad del turno. */
export async function cambiarPrioridad(
  client: pg.PoolClient,
  turnoId: string,
  id: string,
  cambio: { texto?: string; mover?: 'arriba' | 'abajo'; quitar?: boolean }
): Promise<Resultado> {
  const { rows } = await client.query(`select id, orden from turnos_equipo_prioridades where turno_id = $1 order by orden, creado_en`, [turnoId])
  const i = rows.findIndex((r) => r.id === id)
  if (i < 0) return { ok: false, error: 'NO_ENCONTRADO' }
  if (cambio.quitar) {
    await client.query(`delete from turnos_equipo_prioridades where id = $1`, [id])
    return { ok: true }
  }
  if (cambio.texto !== undefined) await client.query(`update turnos_equipo_prioridades set texto = $2 where id = $1`, [id, cambio.texto.trim()])
  if (cambio.mover) {
    const j = cambio.mover === 'arriba' ? i - 1 : i + 1
    if (j >= 0 && j < rows.length) {
      const orden = rows.map((r) => r.id as string)
      ;[orden[i], orden[j]] = [orden[j], orden[i]]
      for (const [k, pid] of orden.entries()) await client.query(`update turnos_equipo_prioridades set orden = $2 where id = $1`, [pid, k + 1])
    }
  }
  return { ok: true }
}

export async function agregarPendiente(
  client: pg.PoolClient,
  tenantId: string,
  input: { turno: TurnoEquipo; texto: string; responsableId: string | null; por: string }
): Promise<Resultado> {
  if (input.responsableId) {
    const { rows } = await client.query(`select 1 from usuarios_dashboard where id = $1 and activo`, [input.responsableId])
    if (!rows[0]) return { ok: false, error: 'PERSONA_NO_VALIDA' }
  }
  await client.query(
    `insert into turnos_equipo_pendientes (tenant_id, sede_id, turno_id, turno_origen_id, texto, responsable_id, creado_por)
     values ($1, $2, $3, $3, $4, $5, $6)`,
    [tenantId, input.turno.sedeId, input.turno.id, input.texto.trim(), input.responsableId, input.por]
  )
  return { ok: true }
}

export interface PendienteFila {
  id: string
  turnoId: string
  texto: string
  responsableId: string | null
}

export async function pendientePorId(client: pg.PoolClient, id: string): Promise<PendienteFila | null> {
  const { rows } = await client.query(`select id, turno_id, texto, responsable_id from turnos_equipo_pendientes where id = $1`, [id])
  return rows[0] ? { id: rows[0].id, turnoId: rows[0].turno_id, texto: rows[0].texto, responsableId: rows[0].responsable_id } : null
}

export async function cambiarPendiente(
  client: pg.PoolClient,
  id: string,
  cambio: { hecho?: boolean; responsableId?: string | null; quitar?: boolean },
  por: string
): Promise<Resultado> {
  if (cambio.quitar) {
    await client.query(`delete from turnos_equipo_pendientes where id = $1`, [id])
    return { ok: true }
  }
  if (cambio.responsableId !== undefined) {
    if (cambio.responsableId) {
      const { rows } = await client.query(`select 1 from usuarios_dashboard where id = $1 and activo`, [cambio.responsableId])
      if (!rows[0]) return { ok: false, error: 'PERSONA_NO_VALIDA' }
    }
    await client.query(`update turnos_equipo_pendientes set responsable_id = $2 where id = $1`, [id, cambio.responsableId])
  }
  if (cambio.hecho !== undefined) {
    await client.query(
      `update turnos_equipo_pendientes set hecho_en = case when $2 then now() end, hecho_por = case when $2 then $3::uuid end where id = $1`,
      [id, cambio.hecho, por]
    )
  }
  return { ok: true }
}

// ——————————————————————————————————————— lista de puestos (Administración) ————

export interface Puesto {
  id: string
  nombre: string
  orden: number
  activo: boolean
}

export async function listarPuestos(client: Consultor, soloActivos = false): Promise<Puesto[]> {
  const { rows } = await client.query(`select id, nombre, orden, activo from puestos_turno ${soloActivos ? 'where activo' : ''} order by orden, nombre`)
  return rows.map((r) => ({ id: r.id, nombre: r.nombre, orden: Number(r.orden), activo: r.activo }))
}

export async function guardarPuesto(
  client: pg.PoolClient,
  tenantId: string,
  input: { id?: string; nombre?: string; orden?: number; activo?: boolean }
): Promise<Resultado<{ puesto: Puesto }>> {
  try {
    if (input.id) {
      const { rows } = await client.query(
        `update puestos_turno set nombre = coalesce($2, nombre), orden = coalesce($3, orden), activo = coalesce($4, activo) where id = $1
         returning id, nombre, orden, activo`,
        [input.id, input.nombre?.trim() ?? null, input.orden ?? null, input.activo ?? null]
      )
      if (!rows[0]) return { ok: false, error: 'NO_ENCONTRADO' }
      return { ok: true, puesto: { ...rows[0], orden: Number(rows[0].orden) } }
    }
    // Un nombre que ya existe oculto vuelve a mostrarse (no se puede crear dos veces: el nombre es único sin mayúsculas).
    const existente = await client.query(`select id, activo from puestos_turno where lower(nombre) = lower($1)`, [input.nombre!.trim()])
    if (existente.rows[0]) {
      if (existente.rows[0].activo) return { ok: false, error: 'PUESTO_REPETIDO' }
      const { rows } = await client.query(`update puestos_turno set activo = true where id = $1 returning id, nombre, orden, activo`, [existente.rows[0].id])
      return { ok: true, puesto: { ...rows[0], orden: Number(rows[0].orden) } }
    }
    const { rows } = await client.query(
      `insert into puestos_turno (tenant_id, nombre, orden) values ($1, $2, coalesce($3, (select coalesce(max(orden), 0) + 1 from puestos_turno)))
       returning id, nombre, orden, activo`,
      [tenantId, input.nombre!.trim(), input.orden ?? null]
    )
    return { ok: true, puesto: { ...rows[0], orden: Number(rows[0].orden) } }
  } catch (err) {
    if ((err as { code?: string }).code === '23505') return { ok: false, error: 'PUESTO_REPETIDO' }
    throw err
  }
}

// ——————————————————————————————————————— la pantalla «Hoy» ————

export interface Persona {
  id: string
  nombre: string
}

export interface DatosHoy {
  fecha: string
  sede: { id: string; nombre: string }
  /** El turno que se muestra: el abierto (si la fecha es hoy) o el último de esa fecha; null = ninguno. */
  turno: TurnoEquipo | null
  turnosDelDia: TurnoEquipo[]
  /** El último turno cerrado del local que nadie recibió todavía. */
  porRecibir: TurnoEquipo | null
  puestos: Puesto[]
  equipo: Persona[]
  asignaciones: { id: string; usuarioId: string; nombre: string; puestoId: string; puesto: string }[]
  prioridades: { id: string; texto: string; orden: number }[]
  pendientes: {
    id: string
    texto: string
    responsable: Persona | null
    hecho: boolean
    hechoPor: string | null
    hechoEn: string | null
    /** Vino de un turno anterior (pasó al cerrarse aquel). */
    deTurnoAnterior: boolean
  }[]
  /** Lo que le toca a quien mira: sus puestos en el turno y sus pendientes sin terminar del local. */
  mio: { puestos: string[]; pendientes: { id: string; texto: string }[] }
  queSale: PlanDelDia['queSale']
  faltantes: PlanDelDia['faltantes']
  reservas: PlanDelDia['reservas']
}

export async function cargarHoy(
  client: Consultor,
  tenantId: string,
  input: { sedeId: string; fecha: string; hoy: string; usuarioId: string }
): Promise<DatosHoy | null> {
  // Primera tanda, todo a la vez (la base está lejos de la API: una tras otra sumaban ~9 s en producción).
  const esHoy = input.fecha === input.hoy
  const [{ rows: sede }, { rows: delDia }, abierto, porRecibir, { rows: equipo }, { rows: misPend }, plan, puestos] = await consultasALaVez(client, [
    () => client.query(`select id, nombre from sedes where id = $1`, [input.sedeId]),
    () => client.query(`${SELECT_TURNO} where t.sede_id = $1 and t.fecha = $2 order by t.numero_turno`, [input.sedeId, input.fecha]),
    () => (esHoy ? turnoEquipoAbierto(client, input.sedeId) : Promise.resolve(null)),
    () => (esHoy ? turnoPorRecibir(client, input.sedeId) : Promise.resolve(null)),
    () => client.query(
      `select id, coalesce(nombre, usuario, 'Sin nombre') as nombre from usuarios_dashboard
        where activo and (sede_id = $1 or sede_id is null) order by nombre`,
      [input.sedeId]
    ),
    () => client.query(
      `select id, texto from turnos_equipo_pendientes where sede_id = $1 and responsable_id = $2 and hecho_en is null order by creado_en`,
      [input.sedeId, input.usuarioId]
    ),
    () => cargarPlanDelDia(client, tenantId, input.fecha, input.sedeId),
    () => listarPuestos(client, true),
  ] as const)
  if (!sede[0]) return null
  const turnosDelDia = delDia.map(aTurno)
  const turno = abierto ?? turnosDelDia[turnosDelDia.length - 1] ?? null

  // Segunda tanda (necesita saber qué turno se muestra), también a la vez.
  let asignaciones: DatosHoy['asignaciones'] = []
  let prioridades: DatosHoy['prioridades'] = []
  let pendientes: DatosHoy['pendientes'] = []
  if (turno) {
    const [{ rows: a }, { rows: pr }, { rows: pe }] = await consultasALaVez(client, [
      () => client.query(
        `select a.id, a.usuario_id, coalesce(u.nombre, u.usuario, 'Sin nombre') as nombre, a.puesto_id, p.nombre as puesto
           from turnos_equipo_puestos a
           join usuarios_dashboard u on u.id = a.usuario_id
           join puestos_turno p on p.id = a.puesto_id
          where a.turno_id = $1 order by p.orden, nombre`,
        [turno.id]
      ),
      () => client.query(`select id, texto, orden from turnos_equipo_prioridades where turno_id = $1 order by orden, creado_en`, [turno.id]),
      () => client.query(
        `select pe.id, pe.texto, pe.responsable_id, coalesce(r.nombre, r.usuario) as responsable, pe.hecho_en,
                coalesce(h.nombre, h.usuario) as hecho_por, pe.turno_origen_id <> pe.turno_id as de_antes
           from turnos_equipo_pendientes pe
           left join usuarios_dashboard r on r.id = pe.responsable_id
           left join usuarios_dashboard h on h.id = pe.hecho_por
          where pe.turno_id = $1
          order by (pe.hecho_en is not null), pe.creado_en`,
        [turno.id]
      ),
    ] as const)
    asignaciones = a.map((r) => ({ id: r.id, usuarioId: r.usuario_id, nombre: r.nombre, puestoId: r.puesto_id, puesto: r.puesto }))
    prioridades = pr.map((r) => ({ id: r.id, texto: r.texto, orden: Number(r.orden) }))
    pendientes = pe.map((r) => ({
      id: r.id,
      texto: r.texto,
      responsable: r.responsable_id ? { id: r.responsable_id, nombre: r.responsable ?? 'Sin nombre' } : null,
      hecho: r.hecho_en !== null,
      hechoPor: r.hecho_por ?? null,
      hechoEn: iso(r.hecho_en),
      deTurnoAnterior: r.de_antes,
    }))
  }

  return {
    fecha: input.fecha,
    sede: sede[0],
    turno,
    turnosDelDia,
    porRecibir,
    puestos,
    equipo,
    asignaciones,
    prioridades,
    pendientes,
    mio: {
      puestos: turno && !turno.cerradoEn ? asignaciones.filter((a) => a.usuarioId === input.usuarioId).map((a) => a.puesto) : [],
      pendientes: misPend,
    },
    queSale: plan.queSale,
    faltantes: plan.faltantes,
    reservas: plan.reservas,
  }
}
