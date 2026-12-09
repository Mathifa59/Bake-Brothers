import type { FastifyInstance } from 'fastify'
import { pool } from '../db.js'
import { exigirAdmin, verificarJwtOperador } from '../auth/verificarJwtOperador.js'
import { usoAlmacenamiento } from '../services/usoAlmacenamiento.js'

/** Ajustes → Almacenamiento (solo Administración): espacio usado frente al límite del plan de Supabase. */
export function dashboardAlmacenamientoRoutes(app: FastifyInstance) {
  app.get('/api/dashboard/almacenamiento', { preHandler: [verificarJwtOperador, exigirAdmin] }, async (_req, reply) => {
    return reply.code(200).header('Cache-Control', 'no-store').send(await usoAlmacenamiento(pool))
  })
}
