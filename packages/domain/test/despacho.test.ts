import { describe, expect, it } from 'vitest'
import {
  estadoDespacho,
  lineaPendienteDeEntrega,
  montoDeEntrega,
  textoMotivoMerma,
  todoEmpacado,
  todoEntregado,
  validarEmpaque,
  validarEntrega,
} from '../src/index.js'

const l = (cantidad: number, cantidadEmpacada = 0, cantidadEntregada = 0) => ({ cantidad, cantidadEmpacada, cantidadEntregada })

describe('estado de despacho (sin estados nuevos del pedido)', () => {
  it('sale de lo empacado y lo entregado', () => {
    expect(estadoDespacho({ estado: 'out_for_delivery', empacadoEn: null, entregaParcialEn: null })).toBe('por_empacar')
    expect(estadoDespacho({ estado: 'out_for_delivery', empacadoEn: '2026-12-20', entregaParcialEn: null })).toBe('empacado')
    expect(estadoDespacho({ estado: 'out_for_delivery', empacadoEn: '2026-12-20', entregaParcialEn: '2026-12-20' })).toBe('entrega_parcial')
    expect(estadoDespacho({ estado: 'delivered', empacadoEn: null, entregaParcialEn: '2026-12-20' })).toBe('entregado')
    expect(estadoDespacho({ estado: 'payment_pending', empacadoEn: null, entregaParcialEn: null })).toBe('por_pagar')
    expect(estadoDespacho({ estado: 'cancelled', empacadoEn: null, entregaParcialEn: null })).toBe('anulado')
  })
})

describe('empaque', () => {
  it('completo solo si cada línea está entera', () => {
    expect(todoEmpacado([l(6, 6), l(2, 2)])).toBe(true)
    expect(todoEmpacado([l(6, 5), l(2, 2)])).toBe(false)
    expect(todoEmpacado([])).toBe(false)
  })
  it('valida cantidades', () => {
    expect(validarEmpaque([l(6)], [6])).toBeNull()
    expect(validarEmpaque([l(6)], [7])).toEqual({ indice: 0, motivo: 'MAYOR_QUE_PEDIDO' })
    expect(validarEmpaque([l(6)], [-1])).toEqual({ indice: 0, motivo: 'NEGATIVA' })
    expect(validarEmpaque([l(6)], [1.5])).toEqual({ indice: 0, motivo: 'NO_ENTERA' })
  })
})

describe('entregas parciales', () => {
  it('no deja entregar más de lo que falta ni una entrega vacía', () => {
    expect(validarEntrega([l(10, 0, 6)], [4])).toBeNull()
    expect(validarEntrega([l(10, 0, 6)], [5])).toEqual({ indice: 0, motivo: 'MAYOR_QUE_PENDIENTE' })
    expect(validarEntrega([l(10), l(2)], [0, 0])).toBe('VACIA')
  })
  it('pendiente y entregado', () => {
    expect(lineaPendienteDeEntrega(l(10, 0, 6))).toBe(4)
    expect(todoEntregado([l(10, 0, 10), l(1, 0, 1)])).toBe(true)
    expect(todoEntregado([l(10, 0, 9)])).toBe(false)
  })
  it('monto sin errores de decimales', () => {
    expect(montoDeEntrega([{ precioUnitario: 8.9 }, { precioUnitario: 0.1 }], [3, 3])).toBe(27)
  })
})

describe('merma', () => {
  it('«otro» pide nota; los demás llevan su nombre', () => {
    expect(textoMotivoMerma('quemado')).toEqual({ ok: true, texto: 'Quemado' })
    expect(textoMotivoMerma('roto', 'se cayó la bandeja')).toEqual({ ok: true, texto: 'Roto: se cayó la bandeja' })
    expect(textoMotivoMerma('otro', '')).toEqual({ ok: false, error: 'NOTA_REQUERIDA' })
    expect(textoMotivoMerma('otro', 'probado por el cliente')).toEqual({ ok: true, texto: 'probado por el cliente' })
  })
})
