import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { contextoTx, withTenantTx } from '../db.js'
import { exigirPerfil, verificarJwtOperador } from '../auth/verificarJwtOperador.js'

/**
 * Buscador de clientes para registrar una venta sin crear duplicados (Entrega C).
 * Desde la 0066 una cuenta de Caja solo ve por RLS los clientes con pedidos de hoy en su local, así que buscar
 * directo en Supabase no encontraría a un cliente que ya existe. Esta ruta busca en TODOS los clientes y devuelve
 * solo lo necesario para elegirlo y facturarle (nombre, teléfonos, DNI/RUC, razón social, dirección fiscal):
 * nada de historial, pedidos ni totales. La usan Caja, Venta digital y Administración (Nuevo pedido).
 */

/** Escapa % _ y \ para usar el texto dentro de un LIKE. */
const literalLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

const SIN_TILDES = `translate(lower(%s), 'áéíóúüñ', 'aeiouun')`
const sinTildes = (expr: string) => SIN_TILDES.replace('%s', expr)

export function dashboardClientesRoutes(app: FastifyInstance) {
  app.get(
    '/api/dashboard/clientes/buscar',
    { preHandler: [verificarJwtOperador, exigirPerfil('caja', 'venta_digital', 'empleado_temporal')] },
    async (req) => {
      const { q } = z.object({ q: z.string().trim().min(2).max(80) }).parse(req.query)
      const digitos = q.replace(/\D/g, '')
      const esNumero = digitos.length >= 3 && /^[\d\s+().-]+$/.test(q)
      const params: string[] = []
      let filtro: string
      if (esNumero) {
        params.push(`%${digitos}%`)
        filtro = `(regexp_replace(coalesce(c.telefono,''), '\\D', '', 'g') like $1
               or regexp_replace(coalesce(c.telefono_secundario,''), '\\D', '', 'g') like $1
               or coalesce(c.dni,'') like $1 or coalesce(c.ruc,'') like $1)`
      } else {
        const texto = q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        params.push(`%${literalLike(texto)}%`)
        filtro = `(${sinTildes('c.nombre')} like $1 or ${sinTildes("coalesce(c.razon_social,'')")} like $1)`
      }
      return withTenantTx(contextoTx(req), async (client) => {
        const { rows } = await client.query(
          `select c.id, c.nombre, c.telefono, c.telefono_secundario, c.dni, c.ruc, c.razon_social, c.direccion_fiscal
             from customers c
            where not coalesce(c.es_interno, false) and ${filtro}
            order by c.nombre_confirmado desc nulls last, c.nombre
            limit 8`,
          params
        )
        return { clientes: rows }
      })
    }
  )
}
