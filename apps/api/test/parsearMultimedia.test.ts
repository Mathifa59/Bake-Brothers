// Parser de WhatsApp: TODOS los tipos de mensaje, con payloads con la forma real que manda la Cloud API de Meta
// (webhook `messages`, v21). Nada se descarta en silencio: lo que no se reconoce vuelve como `no_soportado`.
import { describe, expect, it } from 'vitest'
import { parsearMensajesWhatsApp, textoVisibleDeMensaje } from '../src/bot/parsearMensajesWhatsApp.js'
import { estadoVentana24h } from '@bakebrothers/domain'

const PHONE_ID = '106540352242922'
const FROM = '51912345678'

function payload(...mensajes: Record<string, unknown>[]) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550783881', phone_number_id: PHONE_ID },
              contacts: [{ profile: { name: 'Sheena Nelson' }, wa_id: FROM }],
              messages: mensajes.map((m, i) => ({ from: FROM, id: `wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA${i}`, timestamp: '1749416383', ...m })),
            },
          },
        ],
      },
    ],
  }
}
const uno = (m: Record<string, unknown>) => {
  const r = parsearMensajesWhatsApp(payload(m))
  expect(r).toHaveLength(1)
  return r[0]
}

describe('parsearMensajesWhatsApp — todos los tipos', () => {
  it('texto', () => {
    const m = uno({ type: 'text', text: { body: 'Hola, ¿tienen torta de chocolate?' } })
    expect(m).toMatchObject({ tipo: 'text', texto: 'Hola, ¿tienen torta de chocolate?', telefono: FROM, phoneNumberId: PHONE_ID, nombrePerfil: 'Sheena Nelson' })
    expect(m.media).toBeUndefined()
  })

  it('foto con pie: media + imagen (para la captura de pago)', () => {
    const m = uno({
      type: 'image',
      image: { caption: 'Así la quiero', mime_type: 'image/jpeg', sha256: 'f4aW4SBb1ec9Xcu4uyVRB9Mo3nVaD25D5WaRo3IYxYU=', id: '1084024543596007' },
    })
    expect(m).toMatchObject({ tipo: 'image', texto: 'Así la quiero' })
    expect(m.media).toEqual({ tipo: 'image', mediaId: '1084024543596007', mimeType: 'image/jpeg', sha256: 'f4aW4SBb1ec9Xcu4uyVRB9Mo3nVaD25D5WaRo3IYxYU=' })
    expect(m.imagen).toEqual({ mediaId: '1084024543596007', mimeType: 'image/jpeg' })
    expect(textoVisibleDeMensaje(m)).toBe('📷 Foto · Así la quiero')
  })

  it('nota de voz (audio con voice: true)', () => {
    const m = uno({ type: 'audio', audio: { mime_type: 'audio/ogg; codecs=opus', sha256: 'abc=', id: '1003383421387256', voice: true } })
    expect(m).toMatchObject({ tipo: 'audio', texto: '' })
    expect(m.media).toMatchObject({ tipo: 'audio', mediaId: '1003383421387256', mimeType: 'audio/ogg; codecs=opus', notaDeVoz: true })
    expect(m.imagen).toBeUndefined()
    expect(textoVisibleDeMensaje(m)).toBe('🎤 Nota de voz')
  })

  it('audio reenviado (sin voice)', () => {
    const m = uno({ type: 'audio', audio: { mime_type: 'audio/mpeg', id: '555' } })
    expect(m.media?.notaDeVoz).toBeUndefined()
    expect(textoVisibleDeMensaje(m)).toBe('🎤 Audio')
  })

  it('documento PDF con nombre y pie', () => {
    const m = uno({
      type: 'document',
      document: { caption: 'Mi comprobante', filename: 'boleta-noviembre.pdf', mime_type: 'application/pdf', sha256: 'xyz=', id: '1073997961390066' },
    })
    expect(m.media).toMatchObject({ tipo: 'document', nombreArchivo: 'boleta-noviembre.pdf', mimeType: 'application/pdf' })
    expect(textoVisibleDeMensaje(m)).toBe('📄 Documento: boleta-noviembre.pdf · Mi comprobante')
  })

  it('video', () => {
    const m = uno({ type: 'video', video: { mime_type: 'video/mp4', sha256: 'v=', id: '1257290045716476' } })
    expect(m.media).toMatchObject({ tipo: 'video', mimeType: 'video/mp4' })
    expect(textoVisibleDeMensaje(m)).toBe('🎬 Video')
  })

  it('sticker (animado)', () => {
    const m = uno({ type: 'sticker', sticker: { mime_type: 'image/webp', sha256: 's=', id: '1288937515705426', animated: true } })
    expect(m.media).toMatchObject({ tipo: 'sticker', mimeType: 'image/webp', animado: true })
    expect(m.imagen).toBeUndefined() // un sticker nunca se lee como captura de pago
    expect(textoVisibleDeMensaje(m)).toBe('Sticker')
  })

  it('ubicación con nombre y dirección (texto para el bot + datos para el mapa)', () => {
    const m = uno({ type: 'location', location: { address: 'Av. Los Horizontes 820, Chorrillos', latitude: -12.1756, longitude: -77.0089, name: 'Mi casa' } })
    expect(m.ubicacion).toEqual({ latitud: -12.1756, longitud: -77.0089, nombre: 'Mi casa', direccion: 'Av. Los Horizontes 820, Chorrillos' })
    expect(m.texto).toBe('Ubicación: Mi casa · Av. Los Horizontes 820, Chorrillos (-12.17560, -77.00890)')
  })

  it('ubicación en vivo sin nombre', () => {
    const m = uno({ type: 'location', location: { latitude: -12.2, longitude: -77.01 } })
    expect(m.tipo).toBe('location')
    expect(m.texto).toBe('Ubicación: (-12.20000, -77.01000)')
  })

  it('contactos', () => {
    const m = uno({
      type: 'contacts',
      contacts: [
        {
          name: { first_name: 'Ana', last_name: 'Torres', formatted_name: 'Ana Torres' },
          phones: [{ phone: '+51 987 654 321', type: 'CELL', wa_id: '51987654321' }],
        },
      ],
    })
    expect(m.contactos).toEqual([{ nombre: 'Ana Torres', telefonos: ['+51 987 654 321'] }])
    expect(m.texto).toBe('Contacto: Ana Torres +51 987 654 321')
  })

  it('respuesta a botón y a lista (interactive) → texto', () => {
    expect(uno({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'si', title: 'Sí, confirmo' } } })).toMatchObject({
      tipo: 'interactive',
      texto: 'Sí, confirmo',
    })
    expect(
      uno({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'cedros', title: 'Cedros', description: 'Recojo en tienda' } } })
    ).toMatchObject({ tipo: 'interactive', texto: 'Cedros — Recojo en tienda' })
  })

  it('botón de respuesta rápida de una plantilla (button) → texto', () => {
    expect(uno({ type: 'button', context: { from: '15550783881', id: 'wamid.X' }, button: { payload: 'CONFIRMAR', text: 'Confirmar pedido' } })).toMatchObject({
      tipo: 'button',
      texto: 'Confirmar pedido',
    })
  })

  it('reacción: queda anotada y no abre la ventana de 24 h', () => {
    const m = uno({ type: 'reaction', reaction: { message_id: 'wamid.ORIGINAL', emoji: '👍' } })
    expect(m).toMatchObject({ tipo: 'reaction', reaccion: { emoji: '👍', aMensajeId: 'wamid.ORIGINAL' } })
    expect(textoVisibleDeMensaje(m)).toBe('Reaccionó 👍')
    expect(textoVisibleDeMensaje(uno({ type: 'reaction', reaction: { message_id: 'wamid.ORIGINAL' } }))).toBe('Quitó su reacción')
  })

  it('tipo que Meta marca unsupported (p. ej. una encuesta) → no_soportado, con su tipo', () => {
    const m = uno({ type: 'unsupported', errors: [{ code: 131051, title: 'Message type unknown', message: 'Message type unknown' }] })
    expect(m).toMatchObject({ tipo: 'no_soportado', tipoOriginal: 'unsupported', texto: '' })
    expect(textoVisibleDeMensaje(m)).toBe('Mensaje no soportado (tipo unsupported)')
  })

  it('tipos que Bake OS no dibuja (pedido de catálogo, sistema) → no_soportado', () => {
    expect(uno({ type: 'order', order: { catalog_id: '1', product_items: [] } })).toMatchObject({ tipo: 'no_soportado', tipoOriginal: 'order' })
    expect(uno({ type: 'system', system: { body: 'cambió de número' } })).toMatchObject({ tipo: 'no_soportado', tipoOriginal: 'system' })
  })

  it('un mensaje mal formado (audio sin id) tampoco se pierde', () => {
    expect(uno({ type: 'audio', audio: { mime_type: 'audio/ogg' } })).toMatchObject({ tipo: 'no_soportado', tipoOriginal: 'audio' })
  })

  it('varios mensajes en un mismo envío de Meta: todos vuelven, en orden', () => {
    const r = parsearMensajesWhatsApp(
      payload(
        { type: 'text', text: { body: 'Te mando mi ubicación' } },
        { type: 'location', location: { latitude: -12.1, longitude: -77 } },
        { type: 'audio', audio: { id: 'A1', mime_type: 'audio/ogg', voice: true } }
      )
    )
    expect(r.map((m) => m.tipo)).toEqual(['text', 'location', 'audio'])
  })

  it('sin id o sin remitente sí se ignora (no hay a quién anotarlo); statuses no son mensajes', () => {
    expect(parsearMensajesWhatsApp(payload({ id: undefined, type: 'text', text: { body: 'x' } }))).toEqual([])
    const soloEstados = {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PHONE_ID }, statuses: [{ id: 'wamid.X', status: 'read' }] } }] }],
    }
    expect(parsearMensajesWhatsApp(soloEstados)).toEqual([])
  })
})

describe('ventana de 24 h con cualquier mensaje del cliente', () => {
  const ahora = new Date('2026-12-10T12:00:00Z')
  it('un audio, una foto o una ubicación abren la ventana igual que un texto', () => {
    const hace1h = new Date(ahora.getTime() - 3_600_000).toISOString()
    for (const tipo of ['audio', 'image', 'location', 'sticker', 'document']) {
      expect(estadoVentana24h([{ rol: 'cliente', en: hace1h, tipo } as never], ahora).abierta).toBe(true)
    }
  })
  it('una reacción no la abre', () => {
    const hace1h = new Date(ahora.getTime() - 3_600_000).toISOString()
    expect(estadoVentana24h([{ rol: 'cliente', en: hace1h, noAbreVentana: true }], ahora).abierta).toBe(false)
  })
})
