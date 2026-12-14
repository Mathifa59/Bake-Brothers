import type { FastifyInstance, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { fechaLimaISO } from '@bakebrothers/domain'
import { contextoTx, pool, withTenantTx, type Consultor } from '../db.js'
import { verificarJwtOperador, type OperadorAutenticado } from '../auth/verificarJwtOperador.js'
import {
  agregarPendiente,
  agregarPrioridad,
  asignarPuesto,
  cambiarPendiente,
  cambiarPrioridad,
  cargarHoy,
  cerrarTurnoEquipo,
  guardarPuesto,
  iniciarTurnoEquipo,
  listarPuestos,
  pendientePorId,
  quitarPuesto,
  recibirTurno,
  turnoEquipoAbierto,
  turnoEquipoPorId,
  turnoPorRecibir,
  type TurnoEquipo,
} from '../services/turnosEquipo.js'
import { generarQueSaleHoyPdf } from '../services/queSaleHoyPdf.js'

/**
 * «Hoy» (Fase 2, D1): la primera pantalla al entrar, por local y fecha. La ven todos los perfiles; la editan el líder del
 * turno abierto y Administración.
 *   · Una cuenta con local trabaja en SU local (lo que mande como local se ignora); sin local (Administración, Venta
 *     digital, Órdenes) elige el local.
 *   · Una cuenta solo de Caja ve solo el día de hoy (igual que en Pedidos, 0066).
 *   · Iniciar turno: Administración, o una cuenta «Encargado» de ese local (que queda como líder).
 *   · Un pendiente lo puede marcar hecho también la persona responsable (además del líder y Administración).
 */

const esAdministracion = (o: OperadorAutenticado) => o.rol === 'admin' || o.perfiles.includes('administracion')
const soloVeHoy = (o: OperadorAutenticado) => !esAdministracion(o) && o.perfiles.length > 0 && o.perfiles.every((p) => p === 'caja')
const puedeIniciar = (o: OperadorAutenticado, sedeId: string) => esAdministracion(o) || (o.esEncargado === true && o.sedeId === sedeId)
const puedeEditar = (o: OperadorAutenticado, t: TurnoEquipo | null): t is TurnoEquipo =>
  !!t && !t.cerradoEn && (esAdministracion(o) || t.lider.id === o.id)

async function sedeDeHoy(client: Consultor, o: OperadorAutenticado, pedida: string | undefined): Promise<string | null> {
  if (!esAdministracion(o) && o.sedeId) return o.sedeId
  if (pedida) {
    const { rows } = await client.query(`select id from sedes where id = $1 and activo`, [pedida])
    return rows[0]?.id ?? null
  }
  const { rows } = await client.query(`select id from sedes where activo order by nombre limit 1`)
  return rows[0]?.id ?? null
}

const CODIGOS: Record<string, number> = {
  TURNO_YA_ABIERTO: 409,
  TURNO_CERRADO: 409,
  SIN_TURNO_ABIERTO: 409,
  NADA_POR_RECIBIR: 409,
  NOTA_REQUERIDA: 422,
  DEMASIADAS_PRIORIDADES: 422,
  PUESTO_REPETIDO: 409,
  NO_ENCONTRADO: 404,
  SEDE_NO_VALIDA: 400,
  SOLO_LIDER: 403,
  SOLO_ENCARGADO: 403,
  SOLO_ADMIN: 403,
}

const uuid = z.string().uuid()
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const conSede = z.object({ sedeId: uuid.optional() })

type Fallo = { ok: false; error: string }
const fallo = (error: string): Fallo => ({ ok: false, error })

export function dashboardHoyRoutes(app: FastifyInstance) {
  const sesion = [verificarJwtOperador]

  /** Corre una acción sobre el turno abierto del local, si quien la pide lo puede editar. */
  const conTurnoEditable = async <T>(
    req: FastifyRequest,
    pedida: string | undefined,
    fn: (client: pg.PoolClient, turno: TurnoEquipo) => Promise<T>
  ): Promise<T | Fallo> =>
    withTenantTx(contextoTx(req), async (client) => {
      const o = req.operador!
      const sedeId = await sedeDeHoy(client, o, pedida)
      if (!sedeId) return fallo('SEDE_NO_VALIDA')
      const turno = await turnoEquipoAbierto(client, sedeId)
      if (!turno) return fallo('SIN_TURNO_ABIERTO')
      if (!puedeEditar(o, turno)) return fallo('SOLO_LIDER')
      return fn(client, turno)
    })

  /** Igual, pero el turno sale del elemento (una prioridad o un puesto): tiene que ser el turno abierto. */
  const conTurnoDe = async <T>(
    req: FastifyRequest,
    turnoId: string | null,
    fn: (client: pg.PoolClient, turno: TurnoEquipo) => Promise<T>
  ): Promise<T | Fallo> =>
    withTenantTx(contextoTx(req), async (client) => {
      const turno = turnoId ? await turnoEquipoPorId(client, turnoId) : null
      if (!turno) return fallo('NO_ENCONTRADO')
      if (turno.cerradoEn) return fallo('TURNO_CERRADO')
      if (!puedeEditar(req.operador!, turno)) return fallo('SOLO_LIDER')
      return fn(client, turno)
    })

  app.get('/api/dashboard/hoy', { preHandler: sesion }, async (req, reply) => {
    const q = z.object({ sedeId: uuid.optional(), fecha: fecha.optional() }).parse(req.query)
    const o = req.operador!
    const hoy = fechaLimaISO(new Date())
    const dia = soloVeHoy(o) ? hoy : (q.fecha ?? hoy)
    // Solo lectura: sin transacción, con el pool, para que las consultas vayan a la vez en varias conexiones.
    const eligeLocal = esAdministracion(o) || !o.sedeId
    const { rows: sedes } = eligeLocal
      ? await pool.query<{ id: string; nombre: string }>(`select id, nombre from sedes where activo order by nombre`)
      : { rows: [] as { id: string; nombre: string }[] }
    const sedeId = eligeLocal ? (q.sedeId ? (sedes.find((x) => x.id === q.sedeId)?.id ?? null) : (sedes[0]?.id ?? null)) : o.sedeId
    const datos = sedeId ? await cargarHoy(pool, req.tenantId, { sedeId, fecha: dia, hoy, usuarioId: o.id }) : null
    let r = null
    if (sedeId && datos) {
      const abierto = datos.turno && !datos.turno.cerradoEn ? datos.turno : null
      const editar = puedeEditar(o, abierto)
      r = {
        ...datos,
        hoy,
        soloHoy: soloVeHoy(o),
        sedes,
        permisos: {
          editar,
          iniciar: dia === hoy && !abierto && puedeIniciar(o, sedeId),
          recibir: !!datos.porRecibir && (editar || (!abierto && puedeIniciar(o, sedeId))),
          esAdministracion: esAdministracion(o),
        },
      }
    }
    if (!r) return reply.code(400).send({ ok: false, error: 'SEDE_NO_VALIDA' })
    return r
  })

  app.post('/api/dashboard/hoy/iniciar', { preHandler: sesion }, async (req, reply) => {
    const b = conSede.extend({ recibir: z.boolean().optional() }).parse(req.body ?? {})
    const o = req.operador!
    const r = await withTenantTx(contextoTx(req), async (client) => {
      const sedeId = await sedeDeHoy(client, o, b.sedeId)
      if (!sedeId) return { ok: false as const, error: 'SEDE_NO_VALIDA' }
      if (!puedeIniciar(o, sedeId)) return { ok: false as const, error: 'SOLO_ENCARGADO' }
      return iniciarTurnoEquipo(client, req.tenantId, { sedeId, liderId: o.id, recibir: b.recibir })
    })
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/recibir', { preHandler: sesion }, async (req, reply) => {
    const b = conSede.parse(req.body ?? {})
    const r = await conTurnoEditable(req, b.sedeId, (client, turno) => recibirTurno(client, { sedeId: turno.sedeId, usuarioId: req.operador!.id }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/cerrar', { preHandler: sesion }, async (req, reply) => {
    const b = conSede.extend({ nota: z.string().max(1000) }).parse(req.body)
    const r = await conTurnoEditable(req, b.sedeId, (client, turno) => cerrarTurnoEquipo(client, { turnoId: turno.id, usuarioId: req.operador!.id, nota: b.nota }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/puestos', { preHandler: sesion }, async (req, reply) => {
    const b = conSede.extend({ usuarioId: uuid, puestoId: uuid }).parse(req.body)
    const r = await conTurnoEditable(req, b.sedeId, (client, turno) =>
      asignarPuesto(client, { turnoId: turno.id, usuarioId: b.usuarioId, puestoId: b.puestoId, por: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/puestos/:id/quitar', { preHandler: sesion }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const turnoId = await withTenantTx(contextoTx(req), async (c) => (await c.query(`select turno_id from turnos_equipo_puestos where id = $1`, [id])).rows[0]?.turno_id ?? null)
    const r = await conTurnoDe(req, turnoId, (client, turno) => quitarPuesto(client, turno.id, id))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/prioridades', { preHandler: sesion }, async (req, reply) => {
    const b = conSede.extend({ texto: z.string().trim().min(1).max(200) }).parse(req.body)
    const r = await conTurnoEditable(req, b.sedeId, (client, turno) => agregarPrioridad(client, { turnoId: turno.id, texto: b.texto, por: req.operador!.id }))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/prioridades/:id', { preHandler: sesion }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z
      .object({ texto: z.string().trim().min(1).max(200).optional(), mover: z.enum(['arriba', 'abajo']).optional(), quitar: z.boolean().optional() })
      .parse(req.body)
    const turnoId = await withTenantTx(contextoTx(req), async (c) => (await c.query(`select turno_id from turnos_equipo_prioridades where id = $1`, [id])).rows[0]?.turno_id ?? null)
    const r = await conTurnoDe(req, turnoId, (client, turno) => cambiarPrioridad(client, turno.id, id, b))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.post('/api/dashboard/hoy/pendientes', { preHandler: sesion }, async (req, reply) => {
    const b = conSede.extend({ texto: z.string().trim().min(1).max(300), responsableId: uuid.nullish() }).parse(req.body)
    const r = await conTurnoEditable(req, b.sedeId, (client, turno) =>
      agregarPendiente(client, req.tenantId, { turno, texto: b.texto, responsableId: b.responsableId ?? null, por: req.operador!.id })
    )
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  // Un pendiente lo cambia el líder del turno abierto o Administración; la persona responsable solo puede marcarlo hecho.
  app.post('/api/dashboard/hoy/pendientes/:id', { preHandler: sesion }, async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params)
    const b = z.object({ hecho: z.boolean().optional(), responsableId: uuid.nullable().optional(), quitar: z.boolean().optional() }).parse(req.body)
    const o = req.operador!
    const r = await withTenantTx(contextoTx(req), async (client) => {
      const p = await pendientePorId(client, id)
      if (!p) return fallo('NO_ENCONTRADO')
      const turno = await turnoEquipoPorId(client, p.turnoId)
      const soloMarcar = b.responsableId === undefined && !b.quitar && b.hecho !== undefined
      const esResponsable = p.responsableId === o.id
      const cerrado = !!turno?.cerradoEn
      if (!puedeEditar(o, turno) && !(soloMarcar && esResponsable)) return fallo(cerrado ? 'TURNO_CERRADO' : 'SOLO_LIDER')
      return cambiarPendiente(client, id, b, o.id)
    })
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  app.get('/api/dashboard/hoy/que-sale.pdf', { preHandler: sesion }, async (req, reply) => {
    const q = z.object({ sedeId: uuid.optional(), fecha: fecha.optional(), formato: z.enum(['ticket', 'ticket58']).default('ticket') }).parse(req.query)
    const o = req.operador!
    const hoy = fechaLimaISO(new Date())
    const dia = soloVeHoy(o) ? hoy : (q.fecha ?? hoy)
    const sedeId = await sedeDeHoy(pool, o, q.sedeId)
    const datos = sedeId ? await cargarHoy(pool, req.tenantId, { sedeId, fecha: dia, hoy, usuarioId: o.id }) : null
    if (!datos) return reply.code(400).send({ ok: false, error: 'SEDE_NO_VALIDA' })
    const impreso = new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' }).format(new Date())
    const pdf = await generarQueSaleHoyPdf(
      { sede: datos.sede.nombre, fecha: datos.fecha, filas: datos.queSale.filas, stock: datos.queSale.stock, faltantes: datos.faltantes, impreso },
      q.formato === 'ticket58' ? 58 : 80
    )
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="que-sale-${datos.fecha}.pdf"`).send(pdf)
  })

  // ——— lista de puestos: la ven todos; la edita Administración ———
  app.get('/api/dashboard/puestos', { preHandler: sesion }, async (req) =>
    withTenantTx(contextoTx(req), async (client) => ({ puestos: await listarPuestos(client) }))
  )

  app.post('/api/dashboard/puestos', { preHandler: sesion }, async (req, reply) => {
    if (!esAdministracion(req.operador!)) return reply.code(403).send({ ok: false, error: 'SOLO_ADMIN' })
    const b = z
      .object({ id: uuid.optional(), nombre: z.string().trim().min(2).max(40).optional(), orden: z.number().int().min(0).max(999).optional(), activo: z.boolean().optional() })
      .refine((x) => x.id || x.nombre, 'Falta el nombre')
      .parse(req.body)
    const r = await withTenantTx(contextoTx(req), (client) => guardarPuesto(client, req.tenantId, b))
    if (!r.ok) return reply.code(CODIGOS[r.error] ?? 400).send(r)
    return r
  })

  // Para que la pantalla sepa si hay algo por recibir sin cargar todo (lo usa el aviso del encabezado).
  app.get('/api/dashboard/hoy/por-recibir', { preHandler: sesion }, async (req) => {
    const q = conSede.parse(req.query)
    return withTenantTx(contextoTx(req), async (client) => {
      const sedeId = await sedeDeHoy(client, req.operador!, q.sedeId)
      return { porRecibir: sedeId ? await turnoPorRecibir(client, sedeId) : null }
    })
  })
}
