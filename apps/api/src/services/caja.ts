import type pg from 'pg'
import { consultasALaVez, type Consultor } from '../db.js'
import { iniciarTurnoEquipo, turnoEquipoAbierto } from './turnosEquipo.js'

/**
 * Caja por local y turno (0064, Entrega C punto 8).
 *
 * Una caja abierta por local. Al abrir: responsable y efectivo inicial (el número de turno lo pone la base). Mientras
 * está abierta, cada cobro (venta de caja, cobro de una orden) y cada ingreso/egreso de efectivo queda ligado al turno.
 * Al cerrar: arqueo por medio de pago — esperado (lo que dice el sistema) contra contado — con la diferencia y una
 * nota si algo no cuadra (también si en el turno salió stock que no estaba registrado: los «faltantes» de la 0062),
 * y a quién se entrega. El siguiente turno abre con el efectivo contado como sugerencia (se puede corregir).
 *
 * Efectivo esperado = inicial + cobros en efectivo + ingresos − egresos. Los demás medios esperan la suma de sus cobros.
 */

export const MEDIOS_CAJA = ['efectivo', 'yape', 'plin', 'transferencia', 'tarjeta'] as const
export type MedioCaja = (typeof MEDIOS_CAJA)[number]

const centimos = (n: number) => Math.round(n * 100)
const soles = (c: number) => Math.round(c) / 100

export interface LineaArqueo {
  medio: MedioCaja
  esperado: number
  contado: number | null
  diferencia: number | null
}

export interface FaltanteTurno {
  producto: string
  tamano: string | null
  faltante: number
}

export interface ResumenTurno {
  id: string
  sedeId: string
  sedeNombre: string
  fecha: string
  numeroTurno: number
  responsable: { id: string; nombre: string | null }
  abiertoEn: string
  efectivoInicial: number
  cerradoEn: string | null
  cerradoPor: { id: string; nombre: string | null } | null
  entregadoA: { id: string; nombre: string | null } | null
  notaCierre: string | null
  ventas: number
  totalCobrado: number
  porMedio: Record<MedioCaja, number>
  ingresos: number
  egresos: number
  movimientos: { id: string; tipo: 'ingreso' | 'egreso'; monto: number; motivo: string; creadoEn: string; autor: string | null }[]
  /** Esperado por medio (calculado ahora, o el guardado al cerrar). */
  arqueo: LineaArqueo[]
  faltantes: FaltanteTurno[]
}

/** El turno abierto de un local, o null. */
export async function turnoAbiertoDe(client: Consultor, sedeId: string | null): Promise<string | null> {
  if (!sedeId) return null
  const { rows } = await client.query<{ id: string }>(`select id from caja_turnos where sede_id = $1 and cerrado_en is null`, [sedeId])
  return rows[0]?.id ?? null
}

async function cargarResumen(client: Consultor, turnoId: string): Promise<ResumenTurno | null> {
  // Las cinco consultas solo dependen del turno: van juntas (con el pool, a la vez).
  const [{ rows }, { rows: cobros }, { rows: ventas }, { rows: movs }, { rows: falt }] = await consultasALaVez(client, [
  () => client.query(
    `select t.*, t.fecha::text as fecha, s.nombre as sede_nombre,
            ur.nombre as responsable_nombre, uc.nombre as cerrado_por_nombre, ue.nombre as entregado_a_nombre
       from caja_turnos t
       join sedes s on s.id = t.sede_id
       left join usuarios_dashboard ur on ur.id = t.responsable_id
       left join usuarios_dashboard uc on uc.id = t.cerrado_por
       left join usuarios_dashboard ue on ue.id = t.entregado_a
      where t.id = $1`,
    [turnoId]
  ),
  () => client.query<{ medio: MedioCaja; total: string; pedidos: number }>(
    `select medio, sum(monto)::text as total, count(distinct order_id)::int as pedidos
       from cobros where caja_turno_id = $1 and not anulado group by medio`,
    [turnoId]
  ),
  () => client.query<{ n: number }>(
    `select count(distinct order_id)::int as n from cobros where caja_turno_id = $1 and not anulado`,
    [turnoId]
  ),
  () => client.query(
    `select m.id, m.tipo, m.monto, m.motivo, m.creado_en, u.nombre as autor
       from caja_movimientos m left join usuarios_dashboard u on u.id = m.creado_por
      where m.caja_turno_id = $1 order by m.creado_en`,
    [turnoId]
  ),
  () => client.query(
    `select p.nombre as producto, ps.tamano, sum(f.faltante)::int as faltante
       from stock_faltantes f
       join products p on p.id = f.product_id
       left join product_sizes ps on ps.id = f.product_size_id
      where f.caja_turno_id = $1
      group by p.nombre, ps.tamano order by p.nombre`,
    [turnoId]
  ),
  ] as const)
  const t = rows[0]
  if (!t) return null

  const porMedio = Object.fromEntries(MEDIOS_CAJA.map((m) => [m, 0])) as Record<MedioCaja, number>
  for (const c of cobros) porMedio[c.medio] = Number(c.total)
  const ingresosC = movs.filter((m) => m.tipo === 'ingreso').reduce((a, m) => a + centimos(Number(m.monto)), 0)
  const egresosC = movs.filter((m) => m.tipo === 'egreso').reduce((a, m) => a + centimos(Number(m.monto)), 0)
  const totalC = MEDIOS_CAJA.reduce((a, m) => a + centimos(porMedio[m]), 0)

  const esperadoDe = (m: MedioCaja) =>
    m === 'efectivo' ? soles(centimos(Number(t.efectivo_inicial)) + centimos(porMedio.efectivo) + ingresosC - egresosC) : porMedio[m]
  const arqueo: LineaArqueo[] = Array.isArray(t.arqueo)
    ? t.arqueo
    : MEDIOS_CAJA.map((m) => ({ medio: m, esperado: esperadoDe(m), contado: null, diferencia: null }))

  return {
    id: t.id,
    sedeId: t.sede_id,
    sedeNombre: t.sede_nombre,
    fecha: t.fecha,
    numeroTurno: t.numero_turno,
    responsable: { id: t.responsable_id, nombre: t.responsable_nombre },
    abiertoEn: new Date(t.abierto_en).toISOString(),
    efectivoInicial: Number(t.efectivo_inicial),
    cerradoEn: t.cerrado_en ? new Date(t.cerrado_en).toISOString() : null,
    cerradoPor: t.cerrado_por ? { id: t.cerrado_por, nombre: t.cerrado_por_nombre } : null,
    entregadoA: t.entregado_a ? { id: t.entregado_a, nombre: t.entregado_a_nombre } : null,
    notaCierre: t.nota_cierre,
    ventas: ventas[0]?.n ?? 0,
    totalCobrado: soles(totalC),
    porMedio,
    ingresos: soles(ingresosC),
    egresos: soles(egresosC),
    movimientos: movs.map((m) => ({
      id: m.id,
      tipo: m.tipo,
      monto: Number(m.monto),
      motivo: m.motivo,
      creadoEn: new Date(m.creado_en).toISOString(),
      autor: m.autor,
    })),
    arqueo,
    faltantes: t.resumen?.faltantes ?? falt.map((f) => ({ producto: f.producto, tamano: f.tamano, faltante: Number(f.faltante) })),
  }
}

export interface EstadoCaja {
  abierto: ResumenTurno | null
  /** Con la caja cerrada: lo que el último turno del local entregó en efectivo (sugerencia para abrir). */
  sugerenciaInicial: number | null
  ultimoCierre: { id: string; numeroTurno: number; fecha: string; entregadoA: string | null } | null
}

export async function estadoCaja(client: Consultor, sedeId: string): Promise<EstadoCaja> {
  const [abiertoId, { rows }] = await consultasALaVez(client, [
    () => turnoAbiertoDe(client, sedeId),
    () =>
      client.query(
        `select t.id, t.numero_turno, t.fecha::text as fecha, t.arqueo, ue.nombre as entregado_a
           from caja_turnos t left join usuarios_dashboard ue on ue.id = t.entregado_a
          where t.sede_id = $1 and t.cerrado_en is not null order by t.cerrado_en desc limit 1`,
        [sedeId]
      ),
  ] as const)
  const abierto = abiertoId ? await cargarResumen(client, abiertoId) : null
  const u = rows[0]
  const efectivo = u ? (u.arqueo as LineaArqueo[]).find((l) => l.medio === 'efectivo')?.contado ?? null : null
  return {
    abierto,
    sugerenciaInicial: abierto ? null : efectivo,
    ultimoCierre: u
      ? { id: u.id, numeroTurno: u.numero_turno, fecha: u.fecha, entregadoA: u.entregado_a }
      : null,
  }
}

export type ResultadoCaja<T> = ({ ok: true } & T) | { ok: false; error: string; detalle?: Record<string, unknown> }

export async function abrirCaja(
  client: pg.PoolClient,
  tenantId: string,
  input: { sedeId: string; efectivoInicial: number; usuarioId: string }
): Promise<ResultadoCaja<{ turno: ResumenTurno }>> {
  if (!(input.efectivoInicial >= 0)) return { ok: false, error: 'EFECTIVO_INVALIDO' }
  if (await turnoAbiertoDe(client, input.sedeId)) return { ok: false, error: 'CAJA_YA_ABIERTA' }
  const { rows: u } = await client.query<{ es_encargado: boolean | null }>(`select es_encargado from usuarios_dashboard where id::text = $1::text`, [input.usuarioId])
  if (!u[0]) return { ok: false, error: 'CUENTA_NO_ENCONTRADA' }
  try {
    const { rows } = await client.query<{ id: string }>(
      `insert into caja_turnos (tenant_id, sede_id, responsable_id, efectivo_inicial) values ($1, $2, $3, $4) returning id`,
      [tenantId, input.sedeId, input.usuarioId, input.efectivoInicial]
    )
    // Fase 2: un Encargado que abre la caja abre también el turno del equipo, si no hay uno (queda de líder). Cerrar la
    // caja NO lo cierra: el turno del equipo se cierra con el relevo.
    if (u[0].es_encargado && !(await turnoEquipoAbierto(client, input.sedeId))) {
      await iniciarTurnoEquipo(client, tenantId, { sedeId: input.sedeId, liderId: input.usuarioId, cajaTurnoId: rows[0].id })
    }
    return { ok: true, turno: (await cargarResumen(client, rows[0].id))! }
  } catch (err) {
    // Dos aperturas a la vez: la segunda choca con «una caja abierta por local».
    if ((err as { code?: string }).code === '23505') return { ok: false, error: 'CAJA_YA_ABIERTA' }
    throw err
  }
}

export async function registrarMovimientoCaja(
  client: pg.PoolClient,
  tenantId: string,
  input: { sedeId: string; tipo: 'ingreso' | 'egreso'; monto: number; motivo: string; usuarioId: string | null }
): Promise<ResultadoCaja<{ turno: ResumenTurno }>> {
  const turnoId = await turnoAbiertoDe(client, input.sedeId)
  if (!turnoId) return { ok: false, error: 'CAJA_CERRADA' }
  if (!(input.monto > 0)) return { ok: false, error: 'MONTO_INVALIDO' }
  if (input.motivo.trim().length < 3) return { ok: false, error: 'MOTIVO_REQUERIDO' }
  await client.query(
    `insert into caja_movimientos (tenant_id, caja_turno_id, tipo, monto, motivo, creado_por)
     values ($1, $2, $3, $4, $5, (select id from usuarios_dashboard where id::text = $6::text))`,
    [tenantId, turnoId, input.tipo, input.monto, input.motivo.trim(), input.usuarioId]
  )
  return { ok: true, turno: (await cargarResumen(client, turnoId))! }
}

/**
 * Cierra la caja abierta del local con el arqueo. `contado` por medio de pago (el efectivo es obligatorio; un medio
 * sin esperado y sin contado no se anota). Si algo no cuadra —una diferencia o stock que salió sin estar registrado—
 * la nota es obligatoria.
 */
export async function cerrarCaja(
  client: pg.PoolClient,
  input: {
    sedeId: string
    contado: Partial<Record<MedioCaja, number>>
    nota: string | null
    entregadoA: string | null
    usuarioId: string
  }
): Promise<ResultadoCaja<{ turno: ResumenTurno }>> {
  const turnoId = await turnoAbiertoDe(client, input.sedeId)
  if (!turnoId) return { ok: false, error: 'CAJA_CERRADA' }
  if (input.contado.efectivo === undefined || input.contado.efectivo === null) return { ok: false, error: 'EFECTIVO_REQUERIDO' }
  for (const v of Object.values(input.contado)) if (v !== undefined && (typeof v !== 'number' || !(v >= 0))) return { ok: false, error: 'CONTADO_INVALIDO' }

  const r = (await cargarResumen(client, turnoId))!
  const arqueo: LineaArqueo[] = r.arqueo
    .map((l): LineaArqueo | null => {
      const contado = input.contado[l.medio]
      if (contado === undefined) return l.esperado === 0 ? null : { ...l, contado: null, diferencia: null }
      return { ...l, contado, diferencia: soles(centimos(contado) - centimos(l.esperado)) }
    })
    .filter((l): l is LineaArqueo => l !== null)
  const sinContar = arqueo.filter((l) => l.contado === null).map((l) => l.medio)
  if (sinContar.length > 0) return { ok: false, error: 'FALTA_CONTAR', detalle: { medios: sinContar } }

  const hayDiferencia = arqueo.some((l) => (l.diferencia ?? 0) !== 0)
  const nota = input.nota?.trim() || null
  if ((hayDiferencia || r.faltantes.length > 0) && (!nota || nota.length < 3)) {
    return { ok: false, error: 'NOTA_REQUERIDA', detalle: { diferencias: hayDiferencia, faltantes: r.faltantes.length } }
  }
  if (input.entregadoA) {
    const { rows } = await client.query(`select 1 from usuarios_dashboard where id = $1 and activo`, [input.entregadoA])
    if (!rows[0]) return { ok: false, error: 'PERSONA_NO_ENCONTRADA' }
  }

  await client.query(
    `update caja_turnos
        set cerrado_en = now(), cerrado_por = (select id from usuarios_dashboard where id::text = $2::text), arqueo = $3::jsonb,
            nota_cierre = $4, entregado_a = $5, resumen = $6::jsonb
      where id = $1`,
    [
      turnoId,
      input.usuarioId,
      JSON.stringify(arqueo),
      nota,
      input.entregadoA,
      JSON.stringify({ ventas: r.ventas, totalCobrado: r.totalCobrado, porMedio: r.porMedio, ingresos: r.ingresos, egresos: r.egresos, faltantes: r.faltantes }),
    ]
  )
  return { ok: true, turno: (await cargarResumen(client, turnoId))! }
}

export async function resumenTurno(client: Consultor, turnoId: string): Promise<ResumenTurno | null> {
  return cargarResumen(client, turnoId)
}

export interface TurnoHistorial {
  id: string
  sedeNombre: string
  fecha: string
  numeroTurno: number
  responsable: string | null
  abiertoEn: string
  cerradoEn: string | null
  totalCobrado: number
  diferencia: number
  faltantes: number
  nota: string | null
}

/** Historial de arqueos (Administración): turnos de un rango de fechas, con su diferencia total y sus faltantes. */
export async function historialCaja(client: Consultor, input: { desde: string; hasta: string; sedeId: string | null }): Promise<TurnoHistorial[]> {
  const { rows } = await client.query(
    `select t.id, s.nombre as sede, t.fecha::text as fecha, t.numero_turno, u.nombre as responsable, t.abierto_en, t.cerrado_en,
            t.arqueo, t.resumen, t.nota_cierre
       from caja_turnos t join sedes s on s.id = t.sede_id left join usuarios_dashboard u on u.id = t.responsable_id
      where t.fecha between $1 and $2 and ($3::uuid is null or t.sede_id = $3)
      order by t.fecha desc, s.nombre, t.numero_turno desc`,
    [input.desde, input.hasta, input.sedeId]
  )
  const out: TurnoHistorial[] = []
  for (const t of rows) {
    let total = 0
    let diferencia = 0
    let faltantes = 0
    if (t.cerrado_en) {
      total = Number(t.resumen?.totalCobrado ?? 0)
      diferencia = soles((t.arqueo as LineaArqueo[]).reduce((a, l) => a + centimos(l.diferencia ?? 0), 0))
      faltantes = (t.resumen?.faltantes ?? []).reduce((a: number, f: FaltanteTurno) => a + f.faltante, 0)
    } else {
      const r = await cargarResumen(client, t.id)
      total = r?.totalCobrado ?? 0
      faltantes = (r?.faltantes ?? []).reduce((a, f) => a + f.faltante, 0)
    }
    out.push({
      id: t.id,
      sedeNombre: t.sede,
      fecha: t.fecha,
      numeroTurno: t.numero_turno,
      responsable: t.responsable,
      abiertoEn: new Date(t.abierto_en).toISOString(),
      cerradoEn: t.cerrado_en ? new Date(t.cerrado_en).toISOString() : null,
      totalCobrado: total,
      diferencia,
      faltantes,
      nota: t.nota_cierre,
    })
  }
  return out
}

/** Personas a las que se puede entregar la caja: el personal activo del local (Caja) y Administración. */
export async function personasParaEntregar(client: Consultor, sedeId: string): Promise<{ id: string; nombre: string }[]> {
  const { rows } = await client.query(
    `select id, coalesce(nombre, usuario, 'Sin nombre') as nombre from usuarios_dashboard
      where activo and ((sede_id = $1 and perfiles && array['caja','empleado_temporal']) or rol = 'admin')
      order by nombre`,
    [sedeId]
  )
  return rows
}
