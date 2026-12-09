// Multimedia de WhatsApp de punta a punta (bloque 1): POST /webhook → descarga del archivo de Meta → bucket privado de
// Storage → entrada en la conversación → derivar a una persona → aviso (campana). Y la URL firmada que pide el panel,
// con los permisos por local.
//
// Sin servicios externos: fetch está mockeado para Meta (graph.facebook.com y la URL temporal del archivo) y para
// Supabase Storage; el SDK de Anthropic también (se prueba que NO se llame con lo que el bot no puede leer). La base es
// Postgres real con el esquema (necesita DATABASE_URL; sin eso se salta).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBaseDeDatosReal = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

process.env.ANTHROPIC_API_KEY ||= 'dummy-para-test-mockeado-nunca-sale-un-request-real'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_llave-de-prueba-nunca-real'
process.env.SUPABASE_URL = 'https://supabase.prueba.local'

const mockCreate = vi.fn()
vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}))

const mockConfig = vi.fn()
vi.mock('../src/repositories/configuracionBotRepo.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/repositories/configuracionBotRepo.js')>()),
  leerConfiguracionBot: (...args: unknown[]) => mockConfig(...args),
}))

vi.mock('../src/auth/verificarJwtOperador.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/auth/verificarJwtOperador.js')>()),
  verificarJwtOperador: async (
    req: { headers: Record<string, string | undefined>; operador?: unknown },
    reply: { code: (n: number) => { send: (b: unknown) => unknown } }
  ) => {
    const perfiles = req.headers['x-test-perfiles']
    if (!perfiles) return reply.code(401).send({ error: 'NO_AUTORIZADO' })
    req.operador = { id: '00000000-0000-0000-0000-0000000000aa', rol: perfiles.includes('administracion') ? 'admin' : 'operador', sedeId: req.headers['x-test-sede'] ?? null, perfiles: perfiles.split(',') }
  },
}))

// —— fetch simulado: Meta + Storage ——
type Archivo = { mime: string; bytes: Buffer; fileSize?: number }
const archivosMeta = new Map<string, Archivo>()
const subidas: { ruta: string; mime: string; bytes: number; auth: string | null }[] = []
const envios: { para: string; texto: string }[] = []
let storageFalla = false

vi.stubGlobal(
  'fetch',
  vi.fn(async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    const headers = new Headers(init?.headers)
    if (u.startsWith('https://graph.facebook.com/') && u.endsWith('/messages')) {
      const body = JSON.parse(String(init?.body))
      envios.push({ para: body.to, texto: body.text?.body })
      return new Response('{"messages":[{"id":"wamid.SALIDA"}]}', { status: 200 })
    }
    if (u.startsWith('https://graph.facebook.com/')) {
      const id = decodeURIComponent(u.split('/').pop()!)
      const a = archivosMeta.get(id)
      if (!a) return new Response('{"error":{"message":"no existe"}}', { status: 404 })
      return Response.json({ url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${id}`, mime_type: a.mime, sha256: 'x', file_size: a.fileSize ?? a.bytes.length, id })
    }
    if (u.startsWith('https://lookaside.fbsbx.com/')) {
      const id = new URL(u).searchParams.get('mid')!
      return new Response(new Uint8Array(archivosMeta.get(id)!.bytes), { status: 200 })
    }
    if (u.startsWith('https://supabase.prueba.local/storage/v1/object/sign/')) {
      const ruta = u.split('/storage/v1/object/sign/')[1]
      return Response.json({ signedURL: `/object/sign/${ruta}?token=firma-de-prueba` })
    }
    if (u.startsWith('https://supabase.prueba.local/storage/v1/object/')) {
      if (storageFalla) return new Response('{"message":"bucket caído"}', { status: 500 })
      const bytes = init?.body instanceof Uint8Array ? init.body.length : 0
      subidas.push({ ruta: decodeURIComponent(u.split('/storage/v1/object/whatsapp-media/')[1]), mime: headers.get('content-type') ?? '', bytes, auth: headers.get('apikey') })
      return Response.json({ Key: 'ok' })
    }
    throw new Error(`fetch inesperado en el test: ${u}`)
  })
)

const { buildApp } = await import('../src/app.js')
const { sembrarConexion, quitarConexion } = await import('./conexionDePrueba.js')

const PHONE_ID = 'PHONE_ID_MULTIMEDIA'
const APAGADO = { botActivo: false, bienvenidaActiva: false, mensajeBienvenida: '' }
const ENCENDIDO = { botActivo: true, bienvenidaActiva: false, mensajeBienvenida: '' }
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

let n = 0
const telefono = () => `5199955${String(1000 + n++)}`

function payload(tel: string, mensaje: Record<string, unknown>) {
  const id = `wamid.MULTI_${Date.now()}_${n++}`
  return {
    id,
    cuerpo: {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA_DE_PRUEBA',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '51999999999', phone_number_id: PHONE_ID },
                contacts: [{ profile: { name: 'Cliente multimedia' }, wa_id: tel }],
                messages: [{ from: tel, id, timestamp: String(Math.floor(Date.now() / 1000)), ...mensaje }],
              },
            },
          ],
        },
      ],
    },
  }
}

describe.skipIf(!hayBaseDeDatosReal)('multimedia de WhatsApp (bloque 1)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let tenantId: string
  let sedeA: string
  let sedeB: string
  const telefonos: string[] = []

  beforeAll(async () => {
    tenantId = (await pool.query(`select id from tenants where slug = 'bake-brothers'`)).rows[0].id
    sedeA = (await pool.query(`insert into sedes (nombre) values ('TEST multimedia A') returning id`)).rows[0].id
    sedeB = (await pool.query(`insert into sedes (nombre) values ('TEST multimedia B') returning id`)).rows[0].id
    await sembrarConexion(pool, { sedeId: sedeA, phoneNumberId: PHONE_ID })
    app = await buildApp()
  })
  afterAll(async () => {
    await app.close()
    await pool.query(`delete from mensajes_webhook_procesados where mensaje_id like 'wamid.MULTI_%'`)
    await pool.query(`delete from avisos where conversacion_id in (select id from conversaciones where external_id = any($1))`, [telefonos])
    await pool.query(`delete from conversaciones where external_id = any($1)`, [telefonos])
    await pool.query(`delete from customers where telefono = any($1)`, [telefonos.map((t) => `+${t}`)])
    await quitarConexion(pool, { sedeId: sedeA, phoneNumberId: PHONE_ID })
    await pool.query(`delete from sedes where id = any($1)`, [[sedeA, sedeB]])
    await pool.end()
  })
  beforeEach(() => {
    archivosMeta.clear()
    subidas.length = 0
    envios.length = 0
    storageFalla = false
  })
  afterEach(() => {
    mockCreate.mockReset()
    mockConfig.mockReset()
  })

  async function enviar(tel: string, mensaje: Record<string, unknown>) {
    telefonos.push(tel)
    const p = payload(tel, mensaje)
    const r = await app.inject({ method: 'POST', url: '/webhook', payload: p.cuerpo })
    expect(r.statusCode).toBe(200)
    await esperar(600)
    return p.id
  }
  const conversacion = async (tel: string) =>
    (await pool.query(`select id, estado, historial, contexto, sede_id from conversaciones where tenant_id = $1 and external_id = $2`, [tenantId, tel])).rows[0]
  const media = async (mensajeId: string) => (await pool.query(`select * from mensajes_media where mensaje_id = $1`, [mensajeId])).rows[0]
  const avisos = async (conversacionId: string) =>
    (await pool.query(`select tipo, titulo, cuerpo from avisos where conversacion_id = $1 order by creado_en`, [conversacionId])).rows

  it('bot apagado: una nota de voz se descarga, se guarda en el bucket privado y queda en la conversación (con aviso)', async () => {
    mockConfig.mockResolvedValue(APAGADO)
    archivosMeta.set('AUDIO1', { mime: 'audio/ogg; codecs=opus', bytes: Buffer.alloc(4096, 7) })
    const tel = telefono()
    const id = await enviar(tel, { type: 'audio', audio: { id: 'AUDIO1', mime_type: 'audio/ogg; codecs=opus', voice: true } })

    expect(subidas).toHaveLength(1)
    expect(subidas[0]).toMatchObject({ mime: 'audio/ogg; codecs=opus', bytes: 4096, auth: 'sb_secret_llave-de-prueba-nunca-real' })
    const fila = await media(id)
    expect(fila).toMatchObject({ tipo: 'audio', estado: 'guardado', tamano_bytes: '4096', media_id_meta: 'AUDIO1' })
    expect(subidas[0].ruta).toBe(fila.ruta_storage)

    const c = await conversacion(tel)
    expect(c.estado).toBe('escalada')
    expect(c.historial).toHaveLength(1)
    expect(c.historial[0]).toMatchObject({ rol: 'cliente', texto: '🎤 Nota de voz', tipo: 'audio', wamid: id, media: { id: fila.id, tipo: 'audio', estado: 'guardado', notaDeVoz: true } })
    expect(mockCreate).not.toHaveBeenCalled()
    expect(envios).toHaveLength(0)
    expect(await avisos(c.id)).toEqual([expect.objectContaining({ tipo: 'esperando_persona', cuerpo: '🎤 Nota de voz' })])
  })

  it('bot encendido: un audio pasa a una persona con aviso, el cliente recibe un aviso fijo y el modelo no se llama', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    archivosMeta.set('AUDIO2', { mime: 'audio/ogg', bytes: Buffer.alloc(100) })
    const tel = telefono()
    await enviar(tel, { type: 'audio', audio: { id: 'AUDIO2', mime_type: 'audio/ogg', voice: true } })
    const c = await conversacion(tel)
    expect(c.estado).toBe('escalada')
    expect(c.contexto.ultimaEscalacion.motivo).toMatch(/audio/)
    expect(c.historial.map((h: { rol: string }) => h.rol)).toEqual(['cliente', 'bot'])
    expect(envios).toEqual([{ para: tel, texto: expect.stringMatching(/Recibimos tu audio/) }])
    expect(mockCreate).not.toHaveBeenCalled()
    expect(await avisos(c.id)).toEqual([expect.objectContaining({ tipo: 'esperando_persona' })])
  })

  it('bot encendido: un documento y un video también pasan a una persona', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    archivosMeta.set('DOC1', { mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4 prueba') })
    archivosMeta.set('VID1', { mime: 'video/mp4', bytes: Buffer.alloc(2048) })
    const t1 = telefono()
    const t2 = telefono()
    const idDoc = await enviar(t1, { type: 'document', document: { id: 'DOC1', filename: 'pedido.pdf', mime_type: 'application/pdf', caption: 'mi pedido' } })
    await enviar(t2, { type: 'video', video: { id: 'VID1', mime_type: 'video/mp4' } })
    const c1 = await conversacion(t1)
    expect(c1.estado).toBe('escalada')
    expect(c1.historial[0]).toMatchObject({ texto: '📄 Documento: pedido.pdf · mi pedido', pie: 'mi pedido', media: { nombreArchivo: 'pedido.pdf', estado: 'guardado' } })
    expect((await media(idDoc)).ruta_storage).toMatch(/\.pdf$/)
    expect((await conversacion(t2)).estado).toBe('escalada')
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('archivo de más de 25 MB: no se descarga, queda «muy grande», y la conversación igual pasa a una persona', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    archivosMeta.set('GRANDE', { mime: 'application/pdf', bytes: Buffer.alloc(10), fileSize: 40 * 1024 * 1024 })
    const tel = telefono()
    const id = await enviar(tel, { type: 'document', document: { id: 'GRANDE', filename: 'planos.pdf', mime_type: 'application/pdf' } })
    expect(subidas).toHaveLength(0)
    expect(await media(id)).toMatchObject({ estado: 'muy_grande', ruta_storage: null, tamano_bytes: String(40 * 1024 * 1024) })
    const c = await conversacion(tel)
    expect(c.historial[0].media).toMatchObject({ estado: 'muy_grande', tamanoBytes: 40 * 1024 * 1024 })
    expect(c.estado).toBe('escalada')
  })

  it('si Storage falla, el mensaje igual queda anotado (archivo «no se pudo guardar») y nadie se queda sin aviso', async () => {
    mockConfig.mockResolvedValue(APAGADO)
    storageFalla = true
    archivosMeta.set('FOTO_FALLA', { mime: 'image/jpeg', bytes: Buffer.alloc(500) })
    const tel = telefono()
    const id = await enviar(tel, { type: 'image', image: { id: 'FOTO_FALLA', mime_type: 'image/jpeg' } })
    expect(await media(id)).toMatchObject({ estado: 'fallo', ruta_storage: null })
    const c = await conversacion(tel)
    expect(c.historial[0]).toMatchObject({ texto: '📷 Foto', media: { estado: 'fallo' } })
    expect(c.estado).toBe('escalada')
    expect((await avisos(c.id)).length).toBe(1)
  })

  it('bot encendido: una ubicación va al bot como texto y la entrada guarda las coordenadas para el mapa', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    mockCreate.mockResolvedValue({ content: [{ type: 'text', text: 'Gracias, ya vi tu ubicación.' }], stop_reason: 'end_turn' })
    const tel = telefono()
    await enviar(tel, { type: 'location', location: { latitude: -12.1756, longitude: -77.0089, name: 'Mi casa' } })
    expect(mockCreate).toHaveBeenCalled()
    const pedido = JSON.stringify(mockCreate.mock.calls[0][0].messages)
    expect(pedido).toContain('Ubicación: Mi casa (-12.17560, -77.00890)')
    const c = await conversacion(tel)
    expect(c.historial[0]).toMatchObject({ rol: 'cliente', tipo: 'location', ubicacion: { latitud: -12.1756, longitud: -77.0089, nombre: 'Mi casa' } })
  })

  it('bot encendido: un sticker en una conversación con el bot solo se anota (no deriva ni avisa); si ya la tiene una persona, avisa', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    archivosMeta.set('STK1', { mime: 'image/webp', bytes: Buffer.alloc(300) })
    archivosMeta.set('STK2', { mime: 'image/webp', bytes: Buffer.alloc(300) })
    const tel = telefono()
    await enviar(tel, { type: 'sticker', sticker: { id: 'STK1', mime_type: 'image/webp' } })
    let c = await conversacion(tel)
    expect(c.estado).toBe('activa')
    expect(c.historial).toHaveLength(1)
    expect(await avisos(c.id)).toHaveLength(0)
    expect(envios).toHaveLength(0)

    await pool.query(`update conversaciones set estado = 'escalada' where id = $1`, [c.id])
    await enviar(tel, { type: 'sticker', sticker: { id: 'STK2', mime_type: 'image/webp' } })
    c = await conversacion(tel)
    expect(c.historial).toHaveLength(2)
    expect(await avisos(c.id)).toEqual([expect.objectContaining({ tipo: 'mensaje_nuevo', cuerpo: 'Sticker' })])
  })

  it('una reacción queda anotada sin cambiar el estado ni avisar, y no abre la ventana', async () => {
    mockConfig.mockResolvedValue(APAGADO)
    const tel = telefono()
    await enviar(tel, { type: 'reaction', reaction: { message_id: 'wamid.X', emoji: '❤️' } })
    const c = await conversacion(tel)
    expect(c.estado).toBe('activa')
    expect(c.historial[0]).toMatchObject({ texto: 'Reaccionó ❤️', tipo: 'reaction', noAbreVentana: true })
    expect(await avisos(c.id)).toHaveLength(0)
  })

  it('un tipo no soportado queda visible, pasa a una persona y avisa (bot encendido)', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    const tel = telefono()
    await enviar(tel, { type: 'unsupported', errors: [{ code: 131051, title: 'Message type unknown' }] })
    const c = await conversacion(tel)
    expect(c.estado).toBe('escalada')
    expect(c.historial[0]).toMatchObject({ texto: 'Mensaje no soportado (tipo unsupported)', tipo: 'no_soportado:unsupported' })
    expect(await avisos(c.id)).toEqual([expect.objectContaining({ tipo: 'esperando_persona' })])
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('bot encendido: una foto se guarda UNA vez y la lectura de la captura reusa esos bytes (no la baja dos veces)', async () => {
    mockConfig.mockResolvedValue(ENCENDIDO)
    // El modelo «lee» la imagen y dice que no es un comprobante → pasa a una persona.
    mockCreate.mockResolvedValue({ content: [{ type: 'tool_use', id: 't', name: 'registrar_lectura', input: { esComprobante: false, legible: true } }], stop_reason: 'tool_use' })
    archivosMeta.set('FOTO_OK', { mime: 'image/jpeg', bytes: Buffer.alloc(800, 1) })
    const tel = telefono()
    const id = await enviar(tel, { type: 'image', image: { id: 'FOTO_OK', mime_type: 'image/jpeg', caption: 'así la quiero' } })
    const fetchs = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(([u]) => String(u).includes('FOTO_OK'))
    expect(fetchs).toHaveLength(2) // GET /{media_id} + la descarga: una sola vez
    expect(await media(id)).toMatchObject({ estado: 'guardado' })
    const c = await conversacion(tel)
    expect(c.historial[0]).toMatchObject({ rol: 'cliente', media: { tipo: 'image', estado: 'guardado' }, pie: 'así la quiero' })
    expect(c.estado).toBe('escalada')
    expect((await avisos(c.id)).map((a: { tipo: string }) => a.tipo)).toContain('esperando_persona')
  })

  describe('URL firmada para el panel', () => {
    let conv: { id: string }
    let mediaId: string
    let mediaGrandeId: string
    beforeAll(async () => {
      mockConfig.mockResolvedValue(APAGADO)
      archivosMeta.set('URL1', { mime: 'application/pdf', bytes: Buffer.from('%PDF') })
      archivosMeta.set('URL_GRANDE', { mime: 'video/mp4', bytes: Buffer.alloc(1), fileSize: 30 * 1024 * 1024 })
      const tel = telefono()
      const id1 = await enviar(tel, { type: 'document', document: { id: 'URL1', filename: 'menú navidad.pdf', mime_type: 'application/pdf' } })
      const id2 = await enviar(tel, { type: 'video', video: { id: 'URL_GRANDE', mime_type: 'video/mp4' } })
      conv = await conversacion(tel)
      await pool.query(`update conversaciones set sede_id = $2 where id = $1`, [conv.id, sedeA])
      mediaId = (await media(id1)).id
      mediaGrandeId = (await media(id2)).id
    })
    const pedir = (convId: string, mId: string, headers: Record<string, string>, q = '') =>
      app.inject({ method: 'GET', url: `/api/dashboard/conversaciones/${convId}/media/${mId}${q}`, headers })

    it('sin sesión: 401', async () => {
      expect((await pedir(conv.id, mediaId, {})).statusCode).toBe(401)
    })
    it('venta digital: URL firmada de 5 minutos, sin caché; con ?descargar=1 lleva el nombre del archivo', async () => {
      const r = await pedir(conv.id, mediaId, { 'x-test-perfiles': 'venta_digital' })
      expect(r.statusCode).toBe(200)
      expect(r.headers['cache-control']).toBe('no-store')
      const json = r.json()
      expect(json).toMatchObject({ ok: true, tipo: 'document', nombreArchivo: 'menú navidad.pdf', venceEnSegundos: 300 })
      expect(json.url).toMatch(/^https:\/\/supabase\.prueba\.local\/storage\/v1\/object\/sign\/whatsapp-media\/.+token=firma-de-prueba/)
      expect(json.url).not.toContain('sb_secret')
      const d = (await pedir(conv.id, mediaId, { 'x-test-perfiles': 'venta_digital' }, '?descargar=1')).json()
      expect(new URL(d.url).searchParams.get('download')).toBe('menú navidad.pdf')
    })
    it('empleado de OTRO local: 403; del mismo local: 200; caja/producción (sin perfil de conversaciones): 403', async () => {
      expect((await pedir(conv.id, mediaId, { 'x-test-perfiles': 'empleado_temporal', 'x-test-sede': sedeB })).statusCode).toBe(403)
      expect((await pedir(conv.id, mediaId, { 'x-test-perfiles': 'empleado_temporal', 'x-test-sede': sedeA })).statusCode).toBe(200)
      expect((await pedir(conv.id, mediaId, { 'x-test-perfiles': 'caja', 'x-test-sede': sedeA })).statusCode).toBe(403)
      expect((await pedir(conv.id, mediaId, { 'x-test-perfiles': 'produccion', 'x-test-sede': sedeA })).statusCode).toBe(403)
    })
    it('un archivo de otra conversación no se firma por su id suelto (404)', async () => {
      const otra = (await pool.query(`insert into conversaciones (tenant_id, canal, external_id) values ($1, 'whatsapp', $2) returning id`, [tenantId, telefono()])).rows[0].id
      telefonos.push(String(n - 1))
      expect((await pedir(otra, mediaId, { 'x-test-perfiles': 'administracion' })).statusCode).toBe(404)
      await pool.query(`delete from conversaciones where id = $1`, [otra])
    })
    it('un archivo que no se guardó (muy grande) responde 410 con la explicación', async () => {
      const r = await pedir(conv.id, mediaGrandeId, { 'x-test-perfiles': 'administracion' })
      expect(r.statusCode).toBe(410)
      expect(r.json()).toMatchObject({ error: 'ARCHIVO_NO_GUARDADO', detalle: expect.stringMatching(/25 MB/) })
    })
  })
})
