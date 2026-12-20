/**
 * Fase 2 · D2 — empaque, despacho y merma. Lógica pura, sin base de datos.
 *
 * No hay estados nuevos del pedido (plan aprobado 2026-12-14): sigue en «Listo» y lo que se muestra sale de cuánto se
 * empacó y cuánto se entregó de cada línea.
 */

export type EstadoDespacho = 'por_empacar' | 'empacado' | 'entrega_parcial' | 'entregado' | 'anulado' | 'por_pagar'

export const NOMBRE_ESTADO_DESPACHO: Record<EstadoDespacho, string> = {
  por_empacar: 'Por empacar',
  empacado: 'Empacado',
  entrega_parcial: 'Entrega parcial',
  entregado: 'Entregado',
  anulado: 'Anulado',
  por_pagar: 'Por pagar',
}

/** Estados en los que se puede empacar o entregar (el «por pagar» espera el pago; anulado y entregado ya cerraron). */
export const ESTADOS_DESPACHABLES: readonly string[] = ['confirmed', 'paid', 'in_production', 'out_for_delivery']

export interface LineaDespacho {
  cantidad: number
  cantidadEmpacada: number
  cantidadEntregada: number
}

export function estadoDespacho(p: { estado: string; empacadoEn: string | null; entregaParcialEn: string | null }): EstadoDespacho {
  if (p.estado === 'delivered') return 'entregado'
  if (p.estado === 'cancelled') return 'anulado'
  if (p.estado === 'payment_pending' || p.estado === 'draft') return 'por_pagar'
  if (p.entregaParcialEn) return 'entrega_parcial'
  if (p.empacadoEn) return 'empacado'
  return 'por_empacar'
}

export const lineaPendienteDeEntrega = (l: LineaDespacho): number => Math.max(0, l.cantidad - l.cantidadEntregada)

/** ¿Todas las líneas quedan verificadas en empaque? */
export const todoEmpacado = (lineas: readonly LineaDespacho[]): boolean =>
  lineas.length > 0 && lineas.every((l) => l.cantidadEmpacada >= l.cantidad)

/** ¿Con esta entrega se entrega todo lo que faltaba? */
export const todoEntregado = (lineas: readonly LineaDespacho[]): boolean =>
  lineas.length > 0 && lineas.every((l) => l.cantidadEntregada >= l.cantidad)

export type ProblemaCantidades = { indice: number; motivo: 'NEGATIVA' | 'NO_ENTERA' | 'MAYOR_QUE_PEDIDO' | 'MAYOR_QUE_PENDIENTE' }

/** Cantidades verificadas en empaque: enteras, entre 0 y lo pedido. */
export function validarEmpaque(lineas: readonly LineaDespacho[], cantidades: readonly number[]): ProblemaCantidades | null {
  for (let i = 0; i < lineas.length; i++) {
    const n = cantidades[i]
    if (!Number.isInteger(n)) return { indice: i, motivo: 'NO_ENTERA' }
    if (n < 0) return { indice: i, motivo: 'NEGATIVA' }
    if (n > lineas[i].cantidad) return { indice: i, motivo: 'MAYOR_QUE_PEDIDO' }
  }
  return null
}

/** Cantidades de una entrega: enteras, entre 0 y lo que falta entregar de cada línea; al menos una mayor que 0. */
export function validarEntrega(lineas: readonly LineaDespacho[], cantidades: readonly number[]): ProblemaCantidades | 'VACIA' | null {
  let alguna = false
  for (let i = 0; i < lineas.length; i++) {
    const n = cantidades[i] ?? 0
    if (!Number.isInteger(n)) return { indice: i, motivo: 'NO_ENTERA' }
    if (n < 0) return { indice: i, motivo: 'NEGATIVA' }
    if (n > lineaPendienteDeEntrega(lineas[i])) return { indice: i, motivo: 'MAYOR_QUE_PENDIENTE' }
    if (n > 0) alguna = true
  }
  return alguna ? null : 'VACIA'
}

/** Valor de lo entregado en una entrega: cantidad × precio de cada línea (los centavos, en enteros para no arrastrar decimales). */
export function montoDeEntrega(lineas: readonly { precioUnitario: number }[], cantidades: readonly number[]): number {
  let centimos = 0
  lineas.forEach((l, i) => {
    centimos += Math.round(l.precioUnitario * 100) * (cantidades[i] ?? 0)
  })
  return centimos / 100
}

// ———————————————————————————————————————————————————————————————— merma ————

export type MotivoMerma = 'quemado' | 'roto' | 'mal_formado' | 'vencido' | 'otro'

export const MOTIVOS_MERMA: readonly { id: MotivoMerma; nombre: string }[] = [
  { id: 'quemado', nombre: 'Quemado' },
  { id: 'roto', nombre: 'Roto' },
  { id: 'mal_formado', nombre: 'Mal formado' },
  { id: 'vencido', nombre: 'Vencido' },
  { id: 'otro', nombre: 'Otro' },
]

export const esMotivoMerma = (v: unknown): v is MotivoMerma => MOTIVOS_MERMA.some((m) => m.id === v)

/** Texto del motivo que queda en el movimiento: el nombre del motivo; «otro» exige una nota (la degustación va por canje). */
export function textoMotivoMerma(motivo: MotivoMerma, nota?: string | null): { ok: true; texto: string } | { ok: false; error: 'NOTA_REQUERIDA' } {
  const n = (nota ?? '').trim()
  if (motivo === 'otro') {
    if (n.length < 3) return { ok: false, error: 'NOTA_REQUERIDA' }
    return { ok: true, texto: n.slice(0, 300) }
  }
  const nombre = MOTIVOS_MERMA.find((m) => m.id === motivo)!.nombre
  return { ok: true, texto: n ? `${nombre}: ${n}`.slice(0, 300) : nombre }
}
