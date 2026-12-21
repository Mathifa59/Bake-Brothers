import { describe, expect, it } from 'vitest'
import { saldoPorCobrar } from '../src/services/despacho.js'

// Despacho avisa antes de entregar un pedido que no está cobrado (hallazgo de las pruebas generales: BB-2510 se
// entregó por cobrar sin ningún aviso).
describe('saldoPorCobrar', () => {
  it('un pedido por cobrar sin cobros debe todo el total', () => {
    expect(saldoPorCobrar({ estado: 'confirmed', tipo_pedido: 'venta', total_pendiente: false, total: '47.40', cobrado: '0' })).toEqual({ porCobrar: 47.4, totalPorCotizar: false })
  })
  it('con un cobro parcial debe la diferencia, sin errores de centavos', () => {
    expect(saldoPorCobrar({ estado: 'out_for_delivery', total: '47.40', cobrado: '20.10' }).porCobrar).toBe(27.3)
  })
  it('cobrado completo, pagado por adelantado o canje: no debe nada', () => {
    expect(saldoPorCobrar({ estado: 'confirmed', total: '47.40', cobrado: '47.40' }).porCobrar).toBe(0)
    expect(saldoPorCobrar({ estado: 'paid', total: '47.40', cobrado: '0' }).porCobrar).toBe(0)
    expect(saldoPorCobrar({ estado: 'confirmed', tipo_pedido: 'canje', total: '0', cobrado: '0' }).porCobrar).toBe(0)
  })
  it('un mayorista con total por cotizar y sin cobro queda marcado aunque su total sea 0', () => {
    expect(saldoPorCobrar({ estado: 'confirmed', total_pendiente: true, total: '0', cobrado: '0' })).toEqual({ porCobrar: 0, totalPorCotizar: true })
    expect(saldoPorCobrar({ estado: 'confirmed', total_pendiente: true, total: '0', cobrado: '50' }).totalPorCotizar).toBe(false)
  })
})
