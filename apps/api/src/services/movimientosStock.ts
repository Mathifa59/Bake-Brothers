import type pg from 'pg'

/**
 * Cada cambio del conteo de stock es un MOVIMIENTO con su tipo (migración 0062): un trigger lo aplica a `stock.cantidad`
 * (nunca baja de 0; lo que falte queda en `faltante`). Solo mueve filas que existen y llevan conteo; si no, queda anotado
 * y no cambia nada. Aquí se arma el insert para que nadie vuelva a escribir `stock.cantidad` a mano (eso quedaría como
 * un «ajuste» genérico de la red de seguridad).
 */
export type TipoMovimientoStock =
  | 'entrada_produccion'
  | 'reserva'
  | 'liberacion'
  | 'venta'
  | 'canje'
  | 'traslado_salida'
  | 'traslado_entrada'
  | 'devolucion'
  | 'merma'
  | 'ajuste'
  | 'recepcion_compra'

export interface MovimientoStock {
  sedeId: string
  productId: string
  productSizeId: string | null
  tipo: TipoMovimientoStock
  /** Con signo: positivo entra, negativo sale (la base exige el signo correcto para cada tipo). 0 no se registra. */
  cantidad: number
  motivo?: string | null
  orderId?: string | null
  referenciaTipo?: 'caja_turno' | 'salida_unidad' | 'porcionado' | 'produccion' | 'entrega' | 'traslado' | null
  referenciaId?: string | null
  destino?: 'vitrina' | 'mayorista' | 'ruta' | null
  cajaTurnoId?: string | null
  usuarioId?: string | null
  /** Merma (0071): motivo de la lista, precio de catálogo al momento, costo (vacío por ahora) y turno del equipo. */
  mermaMotivo?: 'quemado' | 'roto' | 'mal_formado' | 'vencido' | 'otro' | null
  valorUnitario?: number | null
  costoUnitario?: number | null
  turnoEquipoId?: string | null
}

export interface MovimientoRegistrado {
  id: string
  saldoDespues: number | null
  faltante: number
}

export async function registrarMovimientoStock(db: pg.PoolClient, m: MovimientoStock): Promise<MovimientoRegistrado | null> {
  if (!m.cantidad) return null
  // Las columnas de la 0071 solo se mandan cuando se usan (la API puede correr un momento antes que la migración).
  const extra = m.mermaMotivo != null || m.valorUnitario != null || m.costoUnitario != null || m.turnoEquipoId != null
  const { rows } = await db.query<{ id: string; saldo_despues: number | null; faltante: number }>(
    `insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, motivo, order_id,
                                    referencia_tipo, referencia_id, destino, caja_turno_id, creado_por${extra ? ', merma_motivo, valor_unitario, costo_unitario, turno_equipo_id' : ''})
     select p.tenant_id, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, (select id from usuarios_dashboard where id::text = $12::text)${extra ? ', $13, $14, $15, $16' : ''}
       from products p where p.id = $2
     returning id, saldo_despues, faltante`,
    [
      m.sedeId,
      m.productId,
      m.productSizeId,
      m.tipo,
      m.cantidad,
      m.motivo ?? null,
      m.orderId ?? null,
      m.referenciaTipo ?? null,
      m.referenciaId ?? null,
      m.destino ?? null,
      m.cajaTurnoId ?? null,
      m.usuarioId ?? null,
      ...(extra ? [m.mermaMotivo ?? null, m.valorUnitario ?? null, m.costoUnitario ?? null, m.turnoEquipoId ?? null] : []),
    ]
  )
  const r = rows[0]
  return r ? { id: r.id, saldoDespues: r.saldo_despues, faltante: Number(r.faltante) } : null
}

/** Asegura que exista la fila de stock con conteo (en 0) para poder registrarle una entrada. No toca una fila existente. */
export async function asegurarFilaConConteo(db: pg.PoolClient, sedeId: string, productId: string, sizeId: string | null): Promise<void> {
  const { rows } = await db.query(
    `select id from stock where sede_id = $1 and product_id = $2 and product_size_id is not distinct from $3`,
    [sedeId, productId, sizeId]
  )
  if (rows[0]) return
  await db.query(`insert into stock (sede_id, product_id, product_size_id, disponible, cantidad) values ($1, $2, $3, true, 0)`, [
    sedeId,
    productId,
    sizeId,
  ])
}
