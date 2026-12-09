import { describe, expect, it } from 'vitest'
import { combinarEntrega, errorDeEntrega, estadoEntregaDeMeta, type EntregaMensaje } from '../src/index.js'

const e = (estado: EntregaMensaje['estado'], en = '2026-12-09T15:00:00Z'): EntregaMensaje => ({ estado, en })

describe('estados de entrega de WhatsApp', () => {
  it('traduce los estados de Meta y descarta los demás', () => {
    expect(estadoEntregaDeMeta('sent')).toBe('enviado')
    expect(estadoEntregaDeMeta('delivered')).toBe('entregado')
    expect(estadoEntregaDeMeta('read')).toBe('leido')
    expect(estadoEntregaDeMeta('failed')).toBe('fallido')
    expect(estadoEntregaDeMeta('deleted')).toBeNull()
    expect(estadoEntregaDeMeta(undefined)).toBeNull()
  })

  it('nunca retrocede y el fallido gana', () => {
    expect(combinarEntrega(null, e('enviado')).estado).toBe('enviado')
    expect(combinarEntrega(e('leido'), e('entregado')).estado).toBe('leido')
    expect(combinarEntrega(e('entregado'), e('leido')).estado).toBe('leido')
    expect(combinarEntrega(e('entregado'), e('fallido')).estado).toBe('fallido')
    expect(combinarEntrega(e('fallido'), e('leido')).estado).toBe('fallido')
  })

  it('arma el motivo de un fallo conocido y conserva lo que dijo Meta', () => {
    const r = errorDeEntrega({ code: 131047, title: 'Re-engagement message', error_data: { details: 'Message failed to send because more than 24 hours have passed' } })
    expect(r.codigo).toBe(131047)
    expect(r.motivo).toMatch(/24 horas/)
    expect(r.detalleMeta).toContain('Re-engagement message')
  })

  it('un código desconocido o sin datos nunca queda vacío', () => {
    expect(errorDeEntrega({ code: 999999, title: 'Raro' }).motivo).toBe('Meta no entregó el mensaje (código 999999).')
    expect(errorDeEntrega(undefined).motivo).toBe('Meta no entregó el mensaje.')
    expect(errorDeEntrega({ code: '131026' }).motivo).toMatch(/no tener WhatsApp/)
  })
})
