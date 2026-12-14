import type pg from 'pg'
import type { MedioDeCobro } from './crearPedidoDashboard.js'
import { turnoAbiertoDe } from './caja.js'

/**
 * Cobrar un pedido ya registrado (una orden de mayorista, un encargo «por cobrar»). Si el pedido todavía no tiene total
 * (orden de mayorista «por cotizar»), se puede fijar a mano en el mismo paso. Con lo cobrado igual o mayor al total,
 * el pedido pasa a pagado. Nada se borra: un cobro se anula (0063).
 */
export interface CobrarPedidoInput {
  numero: string
  medio: MedioDeCobro
  /** Monto de este cobro; por defecto, lo que falta. */
  monto?: number | null
  /** Total a mano (solo si el pedido aún no tiene precio: mayoristas «por cotizar»). */
  total?: number | null
  usuarioId: string | null
  /** Si la cuenta solo ve su local, el local; null = todos. */
  soloSede?: string | null
  /** true = la cuenta solo cobra con la caja del local abierta (perfil Caja). */
  exigeCajaAbierta?: boolean
}

export type ResultadoCobro =
  | { ok: true; numero: string; total: number; cobrado: number; saldo: number; estado: string; sinTurno: boolean }
  | { ok: false; error: string; status: number; detalle?: unknown }

const ESTADOS_COBRABLES = ['confirmed', 'payment_pending', 'in_production', 'out_for_delivery', 'delivered', 'paid']

export async function cobrarPedido(client: pg.PoolClient, tenantId: string, input: CobrarPedidoInput): Promise<ResultadoCobro> {
  const { rows } = await client.query(
    `select id, estado, total::float8 as total, total_pendiente, tipo_pedido, sede_id
       from orders where tenant_id = $1 and numero = $2 for update`,
    [tenantId, input.numero]
  )
  const o = rows[0]
  if (!o) return { ok: false, status: 404, error: 'PEDIDO_NO_ENCONTRADO' }
  if (input.soloSede !== undefined && input.soloSede !== null && o.sede_id !== input.soloSede) return { ok: false, status: 403, error: 'OTRO_LOCAL' }
  if (o.tipo_pedido === 'canje') return { ok: false, status: 409, error: 'CANJE_NO_SE_COBRA' }
  if (!ESTADOS_COBRABLES.includes(o.estado)) return { ok: false, status: 409, error: 'PEDIDO_NO_COBRABLE', detalle: { estado: o.estado } }

  let total = Number(o.total)
  if (input.total != null) {
    if (!o.total_pendiente && total > 0) return { ok: false, status: 409, error: 'TOTAL_YA_DEFINIDO', detalle: { total } }
    if (!(input.total > 0) || input.total > 100000) return { ok: false, status: 400, error: 'TOTAL_INVALIDO' }
    total = Math.round(input.total * 100) / 100
    await client.query(`update orders set subtotal = $2, total = $2, total_pendiente = false where id = $1`, [o.id, total])
  }
  if (!(total > 0)) return { ok: false, status: 409, error: 'TOTAL_POR_DEFINIR' }

  const { rows: ya } = await client.query<{ cobrado: number }>(
    `select coalesce(sum(monto), 0)::float8 as cobrado from cobros where order_id = $1 and not anulado`,
    [o.id]
  )
  const cobradoAntes = Number(ya[0].cobrado)
  const falta = Math.round((total - cobradoAntes) * 100) / 100
  if (falta <= 0) return { ok: false, status: 409, error: 'YA_COBRADO', detalle: { total, cobrado: cobradoAntes } }
  const monto = input.monto != null ? Math.round(input.monto * 100) / 100 : falta
  if (!(monto > 0) || monto > falta) return { ok: false, status: 400, error: 'MONTO_INVALIDO', detalle: { falta } }

  const turnoId = await turnoAbiertoDe(client, o.sede_id)
  if (!turnoId && input.exigeCajaAbierta) return { ok: false, status: 409, error: 'CAJA_CERRADA' }
  await client.query(`insert into cobros (tenant_id, order_id, medio, monto, creado_por, caja_turno_id)
       values ($1, $2, $3, $4, (select id from usuarios_dashboard where id::text = $5::text), $6)`, [
    tenantId,
    o.id,
    input.medio,
    monto,
    input.usuarioId,
    turnoId,
  ])
  const cobrado = Math.round((cobradoAntes + monto) * 100) / 100
  let estado: string = o.estado
  // Pagado del todo: un pedido confirmado o por pagar pasa a pagado (los demás ya avanzaron en producción y se quedan).
  if (cobrado >= total) {
    await client.query(`update orders set metodo_pago = $2 where id = $1`, [o.id, input.medio])
    if (o.estado === 'confirmed' || o.estado === 'payment_pending') {
      await client.query(`update orders set estado = 'paid' where id = $1`, [o.id])
      estado = 'paid'
    }
  }
  return { ok: true, numero: input.numero, total, cobrado, saldo: Math.round((total - cobrado) * 100) / 100, estado, sinTurno: !turnoId }
}
