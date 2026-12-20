import { describe, expect, it } from 'vitest'
import {
  calcularLiquidacion,
  cobradoPorMedio,
  enRuta,
  faltanteEnTraslado,
  pestanasTraslados,
  puedeVerRuta,
  totalVentaRuta,
  validarLiquidacion,
  validarRecepcion,
} from '../src/index.js'

describe('traslados entre locales', () => {
  it('el faltante es lo enviado menos lo recibido (0 si aún no se recibe)', () => {
    expect(faltanteEnTraslado({ cantidadEnviada: 10, cantidadRecibida: 8 })).toBe(2)
    expect(faltanteEnTraslado({ cantidadEnviada: 10, cantidadRecibida: 10 })).toBe(0)
    expect(faltanteEnTraslado({ cantidadEnviada: 10, cantidadRecibida: null })).toBe(0)
  })

  it('recibir todo no pide nota; recibir menos sí', () => {
    expect(validarRecepcion([{ cantidadEnviada: 5, cantidadRecibida: 5 }], null)).toBeNull()
    expect(validarRecepcion([{ cantidadEnviada: 5, cantidadRecibida: 3 }], '')).toEqual({ tipo: 'falta_nota', faltante: 2 })
    expect(validarRecepcion([{ cantidadEnviada: 5, cantidadRecibida: 3 }], 'se cayeron en el camino')).toBeNull()
  })

  it('no se recibe más de lo enviado ni se deja una línea sin cantidad', () => {
    expect(validarRecepcion([{ cantidadEnviada: 5, cantidadRecibida: 6 }], null)).toMatchObject({ tipo: 'recibe_mas_de_lo_enviado' })
    expect(validarRecepcion([{ cantidadEnviada: 5, cantidadRecibida: null }], null)).toEqual({ tipo: 'falta_linea' })
    expect(validarRecepcion([{ cantidadEnviada: 5, cantidadRecibida: -1 }], null)).toMatchObject({ tipo: 'cantidad_no_valida' })
  })
})

describe('ruta', () => {
  it('lo que va en la ruta es cargado − vendido − devuelto − perdido', () => {
    expect(enRuta({ cargado: 20, vendido: 12, devuelto: 0, perdido: 1 })).toBe(7)
  })

  it('el total de una venta se cuenta en céntimos', () => {
    expect(totalVentaRuta(3, 2.9)).toBe(8.7)
    expect(totalVentaRuta(7, 0.1)).toBe(0.7)
  })

  it('el efectivo esperado es solo lo vendido en efectivo, sin anuladas', () => {
    const c = cobradoPorMedio([
      { total: 9, medio: 'efectivo' },
      { total: 6, medio: 'yape' },
      { total: 3, medio: 'efectivo', anulada: true },
      { total: 4.5, medio: 'efectivo' },
    ])
    expect(c.efectivo).toBe(13.5)
    expect(c.yape).toBe(6)
  })

  it('una liquidación que cuadra no pide notas', () => {
    const lineas = [{ cargado: 20, vendido: 15, devuelto: 4, perdido: 1, motivoPerdida: 'se cayó' }]
    const ventas = [{ total: 45, medio: 'efectivo' as const }]
    const liq = calcularLiquidacion(lineas, ventas, 45)
    expect(liq.diferenciaUnidades).toBe(0)
    expect(liq.pideNotaUnidades).toBe(false)
    expect(liq.pideNotaEfectivo).toBe(false)
    expect(validarLiquidacion(lineas, ventas, { efectivoEntregado: 45 })).toBeNull()
  })

  it('si faltan unidades o efectivo, pide nota', () => {
    const lineas = [{ cargado: 20, vendido: 15, devuelto: 3, perdido: 0 }]
    const ventas = [{ total: 45, medio: 'efectivo' as const }, { total: 6, medio: 'yape' as const }]
    expect(validarLiquidacion(lineas, ventas, { efectivoEntregado: 45 })).toEqual({ tipo: 'falta_nota_unidades', diferencia: 2 })
    expect(validarLiquidacion(lineas, ventas, { efectivoEntregado: 40, notaDiferencia: 'dos regaladas' })).toEqual({ tipo: 'falta_nota_efectivo', diferencia: -5 })
    expect(validarLiquidacion(lineas, ventas, { efectivoEntregado: 40, notaDiferencia: 'dos regaladas', notaEfectivo: 'vuelto mal dado' })).toBeNull()
    // Yape no entra al efectivo.
    expect(calcularLiquidacion(lineas, ventas, 45).otrosMedios.yape).toBe(6)
  })

  it('no se devuelve ni se pierde más de lo que queda, y lo perdido lleva motivo', () => {
    expect(validarLiquidacion([{ cargado: 10, vendido: 8, devuelto: 3, perdido: 0 }], [], { efectivoEntregado: 0 })).toEqual({
      tipo: 'devuelve_o_pierde_de_mas',
      indice: 0,
      disponible: 2,
    })
    expect(validarLiquidacion([{ cargado: 10, vendido: 8, devuelto: 1, perdido: 1 }], [], { efectivoEntregado: 0 })).toEqual({ tipo: 'perdido_sin_motivo', indice: 0 })
  })

  it('«Traslados»: Caja ve las dos pestañas, Producción solo entre locales, Órdenes solo la ruta; Venta digital no entra', () => {
    expect(puedeVerRuta(['caja'], '/traslados')).toBe(true)
    expect(puedeVerRuta(['ordenes'], '/traslados')).toBe(true)
    expect(puedeVerRuta(['venta_digital'], '/traslados')).toBe(false)
    expect(pestanasTraslados(['caja'])).toEqual({ entreLocales: true, ruta: true })
    expect(pestanasTraslados(['produccion'])).toEqual({ entreLocales: true, ruta: false })
    expect(pestanasTraslados(['ordenes'])).toEqual({ entreLocales: false, ruta: true })
    expect(pestanasTraslados(['administracion'])).toEqual({ entreLocales: true, ruta: true })
  })
})
