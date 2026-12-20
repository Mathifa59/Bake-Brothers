/**
 * Fase 2 · D3 — traslados entre locales y la liquidación de la ruta. Lógica pura, sin base de datos.
 *
 * Un traslado NO es venta: sale de un local y entra al otro con lo que el local de destino confirma. Lo que no llega queda
 * como «faltante en traslado» y la recepción exige una nota.
 *
 * La ruta (salida a calle) se liquida al volver, por línea: cargado − vendido − devuelto − perdido = diferencia. Tiene que
 * dar 0; si no, la liquidación necesita una nota. El efectivo esperado es lo vendido en efectivo; lo cobrado por Yape,
 * Plin, transferencia o tarjeta va aparte y no entra al efectivo que se entrega a la caja.
 * Todo el dinero se cuenta en céntimos enteros para que no aparezcan diferencias de redondeo.
 */

// ———————————————————————————————————————————————————————————————— traslados ————

export interface LineaTraslado {
  cantidadEnviada: number
  cantidadRecibida: number | null
}

/** Lo que no llegó de una línea (0 si llegó todo o todavía no se recibe). */
export const faltanteEnTraslado = (l: LineaTraslado): number =>
  l.cantidadRecibida === null ? 0 : Math.max(0, l.cantidadEnviada - l.cantidadRecibida)

export type ProblemaRecepcion =
  | { tipo: 'falta_linea' }
  | { tipo: 'cantidad_no_valida'; indice: number }
  | { tipo: 'recibe_mas_de_lo_enviado'; indice: number; enviada: number; recibida: number }
  | { tipo: 'falta_nota'; faltante: number }

/**
 * Valida una recepción: cada línea con lo recibido (entero, de 0 a lo enviado) y, si llegó menos, una nota (3+ letras).
 * Devuelve el primer problema o null si está bien.
 */
export function validarRecepcion(lineas: readonly { cantidadEnviada: number; cantidadRecibida: number | null | undefined }[], nota: string | null | undefined): ProblemaRecepcion | null {
  let faltante = 0
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i]
    if (l.cantidadRecibida === null || l.cantidadRecibida === undefined) return { tipo: 'falta_linea' }
    if (!Number.isInteger(l.cantidadRecibida) || l.cantidadRecibida < 0) return { tipo: 'cantidad_no_valida', indice: i }
    if (l.cantidadRecibida > l.cantidadEnviada) return { tipo: 'recibe_mas_de_lo_enviado', indice: i, enviada: l.cantidadEnviada, recibida: l.cantidadRecibida }
    faltante += l.cantidadEnviada - l.cantidadRecibida
  }
  if (faltante > 0 && (nota ?? '').trim().length < 3) return { tipo: 'falta_nota', faltante }
  return null
}

// ———————————————————————————————————————————————————————————————— ruta ————

export const VEHICULOS_RUTA = ['auto', 'moto', 'a_pie'] as const
export type VehiculoRuta = (typeof VEHICULOS_RUTA)[number]
export const NOMBRE_VEHICULO: Record<VehiculoRuta, string> = { auto: 'Auto', moto: 'Moto', a_pie: 'A pie' }
export const esVehiculoRuta = (v: unknown): v is VehiculoRuta => typeof v === 'string' && (VEHICULOS_RUTA as readonly string[]).includes(v)

export const MEDIOS_RUTA = ['efectivo', 'yape', 'plin', 'transferencia', 'tarjeta'] as const
export type MedioRuta = (typeof MEDIOS_RUTA)[number]
export const NOMBRE_MEDIO_RUTA: Record<MedioRuta, string> = {
  efectivo: 'Efectivo',
  yape: 'Yape',
  plin: 'Plin',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
}

export interface LineaRuta {
  /** Lo que salió del local (cargado). */
  cargado: number
  vendido: number
  devuelto: number
  perdido: number
}

/** Lo que todavía va en la ruta: cargado − vendido − devuelto − perdido (nunca negativo en pantalla). */
export const enRuta = (l: LineaRuta): number => Math.max(0, l.cargado - l.vendido - l.devuelto - l.perdido)

/** Diferencia de la línea: cargado − vendido − devuelto − perdido. Tiene que ser 0 al liquidar. */
export const diferenciaLinea = (l: LineaRuta): number => l.cargado - l.vendido - l.devuelto - l.perdido

const aCentimos = (soles: number): number => Math.round(Number(soles) * 100)
const aSoles = (centimos: number): number => centimos / 100

export interface VentaRutaResumen {
  total: number
  medio: MedioRuta
  anulada?: boolean
}

/** Lo cobrado en la ruta por medio (sin las anuladas), en soles. `efectivo` es el efectivo esperado. */
export function cobradoPorMedio(ventas: readonly VentaRutaResumen[]): Record<MedioRuta, number> {
  const c: Record<MedioRuta, number> = { efectivo: 0, yape: 0, plin: 0, transferencia: 0, tarjeta: 0 }
  for (const v of ventas) if (!v.anulada) c[v.medio] += aCentimos(v.total)
  return { efectivo: aSoles(c.efectivo), yape: aSoles(c.yape), plin: aSoles(c.plin), transferencia: aSoles(c.transferencia), tarjeta: aSoles(c.tarjeta) }
}

/** Total de una venta en ruta: cantidad × precio, en soles con 2 decimales (céntimos enteros). */
export const totalVentaRuta = (cantidad: number, precio: number): number => aSoles(cantidad * aCentimos(precio))

export interface Liquidacion {
  lineas: Array<LineaRuta & { diferencia: number }>
  /** Suma de las diferencias de todas las líneas. */
  diferenciaUnidades: number
  efectivoEsperado: number
  efectivoEntregado: number
  /** entregado − esperado (negativo = falta plata). */
  diferenciaEfectivo: number
  otrosMedios: Omit<Record<MedioRuta, number>, 'efectivo'>
  /** ¿Pide nota por unidades? (alguna línea no cuadra) */
  pideNotaUnidades: boolean
  /** ¿Pide nota por efectivo? (entregado distinto del esperado) */
  pideNotaEfectivo: boolean
}

export function calcularLiquidacion(lineas: readonly LineaRuta[], ventas: readonly VentaRutaResumen[], efectivoEntregado: number): Liquidacion {
  const conDif = lineas.map((l) => ({ ...l, diferencia: diferenciaLinea(l) }))
  const cobrado = cobradoPorMedio(ventas)
  const esperadoC = aCentimos(cobrado.efectivo)
  const entregadoC = aCentimos(efectivoEntregado)
  const { efectivo: _e, ...otros } = cobrado
  return {
    lineas: conDif,
    diferenciaUnidades: conDif.reduce((a, l) => a + l.diferencia, 0),
    efectivoEsperado: aSoles(esperadoC),
    efectivoEntregado: aSoles(entregadoC),
    diferenciaEfectivo: aSoles(entregadoC - esperadoC),
    otrosMedios: otros,
    pideNotaUnidades: conDif.some((l) => l.diferencia !== 0),
    pideNotaEfectivo: entregadoC !== esperadoC,
  }
}

export type ProblemaLiquidacion =
  | { tipo: 'cantidad_no_valida'; indice: number }
  | { tipo: 'devuelve_o_pierde_de_mas'; indice: number; disponible: number }
  | { tipo: 'perdido_sin_motivo'; indice: number }
  | { tipo: 'efectivo_no_valido' }
  | { tipo: 'falta_nota_unidades'; diferencia: number }
  | { tipo: 'falta_nota_efectivo'; diferencia: number }

/**
 * Valida una liquidación antes de cerrarla. Lo devuelto y lo perdido no pueden pasar lo que queda después de lo vendido;
 * lo perdido lleva motivo; una diferencia de unidades o de efectivo lleva nota.
 */
export function validarLiquidacion(
  lineas: readonly (LineaRuta & { motivoPerdida?: string | null })[],
  ventas: readonly VentaRutaResumen[],
  d: { efectivoEntregado: number; notaDiferencia?: string | null; notaEfectivo?: string | null }
): ProblemaLiquidacion | null {
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i]
    for (const n of [l.devuelto, l.perdido]) if (!Number.isInteger(n) || n < 0) return { tipo: 'cantidad_no_valida', indice: i }
    const disponible = Math.max(0, l.cargado - l.vendido)
    if (l.devuelto + l.perdido > disponible) return { tipo: 'devuelve_o_pierde_de_mas', indice: i, disponible }
    if (l.perdido > 0 && (l.motivoPerdida ?? '').trim().length < 3) return { tipo: 'perdido_sin_motivo', indice: i }
  }
  if (!Number.isFinite(d.efectivoEntregado) || d.efectivoEntregado < 0) return { tipo: 'efectivo_no_valido' }
  const liq = calcularLiquidacion(lineas, ventas, d.efectivoEntregado)
  if (liq.pideNotaUnidades && (d.notaDiferencia ?? '').trim().length < 3) return { tipo: 'falta_nota_unidades', diferencia: liq.diferenciaUnidades }
  if (liq.pideNotaEfectivo && (d.notaEfectivo ?? '').trim().length < 3) return { tipo: 'falta_nota_efectivo', diferencia: liq.diferenciaEfectivo }
  return null
}
