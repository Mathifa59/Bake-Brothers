// Bloque 2 de multimedia: enviar foto/PDF desde Conversaciones, estados de entrega (enviado, entregado, leído y
// FALLIDO con motivo) desde los `statuses` de Meta, y el uso de Storage para Ajustes.
//
// Sin servicios externos: fetch mockeado para Meta (subir archivo, enviar mensaje) y para Supabase Storage (subir,
// listar). La base es Postgres real con el esquema (necesita DATABASE_URL; sin eso se salta).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBaseDeDatosReal = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

process.env.ANTHROPIC_API_KEY ||= 'dummy-para-test-mockeado-nunca-sale-un-request-real'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_llave-de-prueba-nunca-real'
process.env.SUPABASE_URL = 'https://supabase.prueba.local'

vi.mock('../src/auth/verificarJwtOperador.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/auth/verificarJwtOperador.js')>()),
  verificarJwtOperador: async (
    req: { headers: Record<string, string | undefined>; operador?: unknown },
    reply: { code: (n: number) => { send: (b: unknown) => unknown } }
  ) => {
    const perfiles = req.headers['x-test-perfiles']
    if (!perfiles) return reply.code(401).send({ error: 'NO_AUTORIZADO' })
    req.operador = { id: '00000000-0000-0000-0000-0000000000ab', rol: perfiles.includes('administracion') ? 'admin' : 'operador', sedeId: req.headers['x-test-sede'] ?? null, perfiles: perfiles.split(',') }
  },
}))

const mockSend = vi.fn()
vi.mock('web-push', () => ({ sendNotification: (...a: unknown[]) => mockSend(...a), generateVAPIDKeys: vi.fn() }))

// —— fetch simulado ——
type Llamada = { url: string; cuerpo: unknown }
const subidasMeta: { tipo: string | null; nombre: string | null; bytes: number }[] = []
const mensajesMeta: Llamada[] = []
const subidasStorage: { ruta: string; mime: string }[] = []
let metaSubidaFalla = false
let wamidSiguiente = 1

vi.stubGlobal(
  'fetch',
  vi.fn(async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    if (u.startsWith('https://graph.facebook.com/') && u.endsWith('/media')) {
      if (metaSubidaFalla) return new Response('{"error":{"message":"archivo rechazado"}}', { status: 400 })
      const form = init?.body as FormData
      const file = form.get('file') as File
      subidasMeta.push({ tipo: form.get('type') as string, nombre: file?.name ?? null, bytes: file ? (await file.arrayBuffer()).byteLength : 0 })
      return Response.json({ id: 'MEDIA_SUBIDA_1' })
    }
    if (u.startsWith('https://graph.facebook.com/') && u.endsWith('/messages')) {
      mensajesMeta.push({ url: u, cuerpo: JSON.parse(String(init?.body)) })
      return Response.json({ messages: [{ id: `wamid.ENVIO_${wamidSiguiente++}` }] })
    }
    if (u === 'https://supabase.prueba.local/storage/v1/bucket') {
      return Response.json([{ id: 'whatsapp-media' }, { id: 'catalogo' }])
    }
    if (u === 'https://supabase.prueba.local/storage/v1/object/list/catalogo') {
      const { prefix } = JSON.parse(String(init?.body))
      if (prefix === '') return Response.json([{ name: 'productos', id: null, metadata: null }, { name: 'logo.webp', id: 'a', metadata: { size: 1000 } }])
      if (prefix === 'productos') return Response.json([{ name: 'x.webp', id: 'b', metadata: { size: 2500 } }, { name: 'y.webp', id: 'c', metadata: { size: 500 } }])
      return Response.json([])
    }
    if (u.startsWith('https://supabase.prueba.local/storage/v1/object/sign/')) {
      return Response.json({ signedURL: `/object/sign/${u.split('/object/sign/')[1]}?token=firma` })
    }
    if (u.startsWith('https://supabase.prueba.local/storage/v1/object/whatsapp-media/')) {
      subidasStorage.push({ ruta: decodeURIComponent(u.split('/whatsapp-media/')[1]), mime: new Headers(init?.headers).get('content-type') ?? '' })
      return Response.json({ Key: 'ok' })
    }
    throw new Error(`fetch inesperado en el test: ${u}`)
  })
)

const { buildApp } = await import('../src/app.js')
const { sembrarConexion, quitarConexion } = await import('./conexionDePrueba.js')
const { parsearEstadosWhatsApp } = await import('../src/bot/parsearMensajesWhatsApp.js')
const { procesarEstadosWhatsApp } = await import('../src/bot/procesarEstadosWhatsApp.js')
const { anotarWamidSalida } = await import('../src/repositories/conversacionesRepo.js')
const { olvidarUsoAlmacenamiento } = await import('../src/services/usoAlmacenamiento.js')

const PHONE_ID = 'PHONE_ID_ENVIO_ESTADOS'
/** La cuenta del panel que usa el mock de verificarJwtOperador (la que «envía»). */
const OPERADOR = '00000000-0000-0000-0000-0000000000ab'
const OTRA_PERSONA = '00000000-0000-0000-0000-0000000000ac'
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)])
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 2)])

function payloadEstados(statuses: Record<string, unknown>[]) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '51999999999', phone_number_id: PHONE_ID }, statuses } }] }],
  }
}

describe('parser de estados de entrega', () => {
  it('lee enviado, entregado, leído y fallido con su motivo; ignora lo demás', () => {
    const estados = parsearEstadosWhatsApp(
      payloadEstados([
        { id: 'wamid.A', status: 'sent', timestamp: '1765300000', recipient_id: '51911111111' },
        { id: 'wamid.A', status: 'delivered', timestamp: '1765300005', recipient_id: '51911111111' },
        { id: 'wamid.A', status: 'read', timestamp: '1765300010', recipient_id: '51911111111' },
        {
          id: 'wamid.B',
          status: 'failed',
          timestamp: '1765300020',
          recipient_id: '51911111111',
          errors: [{ code: 131047, title: 'Re-engagement message', message: 'Re-engagement message', error_data: { details: 'Message failed to send because more than 24 hours have passed since the customer last replied to this number.' } }],
        },
        { id: 'wamid.C', status: 'deleted', recipient_id: '51911111111' },
        { status: 'read', recipient_id: '51911111111' },
      ])
    )
    expect(estados.map((e) => [e.wamid, e.estado])).toEqual([
      ['wamid.A', 'enviado'],
      ['wamid.A', 'entregado'],
      ['wamid.A', 'leido'],
      ['wamid.B', 'fallido'],
    ])
    expect(estados[0]).toMatchObject({ phoneNumberId: PHONE_ID, destinatario: '51911111111', en: new Date(1765300000 * 1000).toISOString() })
    expect(estados[3].error).toMatchObject({ codigo: 131047, motivo: expect.stringMatching(/24 horas/), detalleMeta: expect.stringContaining('more than 24 hours') })
  })

  it('un payload sin statuses o mal formado no aporta nada', () => {
    expect(parsearEstadosWhatsApp(null)).toEqual([])
    expect(parsearEstadosWhatsApp({ object: 'page' })).toEqual([])
    expect(parsearEstadosWhatsApp({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [] } }] }] })).toEqual([])
  })
})

describe.skipIf(!hayBaseDeDatosReal)('enviar foto/PDF, estados de entrega y uso de Storage (bloque 2)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let tenantId: string
  let sedeA: string
  let sedeB: string
  const telefonos: string[] = []
  let n = 0

  beforeAll(async () => {
    tenantId = (await pool.query(`select id from tenants where slug = 'bake-brothers'`)).rows[0].id
    sedeA = (await pool.query(`insert into sedes (nombre) values ('TEST envio A') returning id`)).rows[0].id
    sedeB = (await pool.query(`insert into sedes (nombre) values ('TEST envio B') returning id`)).rows[0].id
    await sembrarConexion(pool, { sedeId: sedeA, phoneNumberId: PHONE_ID })
    for (const id of [OPERADOR, OTRA_PERSONA]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id) values ($1, 'operador', $3), ($2, 'admin', null)
       on conflict (id) do update set rol = excluded.rol, sede_id = excluded.sede_id`,
      [OPERADOR, OTRA_PERSONA, sedeA]
    )
    app = await buildApp()
  })
  afterAll(async () => {
    await app.close()
    await pool.query(`delete from conversaciones where external_id = any($1)`, [telefonos])
    await quitarConexion(pool, { sedeId: sedeA, phoneNumberId: PHONE_ID })
    await pool.query(`delete from push_suscripciones where usuario_id = any($1)`, [[OPERADOR, OTRA_PERSONA]])
    await pool.query(`delete from usuarios_dashboard where id = any($1)`, [[OPERADOR, OTRA_PERSONA]])
    await pool.query(`delete from auth.users where id = any($1)`, [[OPERADOR, OTRA_PERSONA]])
    await pool.query(`delete from sedes where id = any($1)`, [[sedeA, sedeB]])
    await pool.end()
  })
  beforeEach(() => {
    subidasMeta.length = 0
    mensajesMeta.length = 0
    subidasStorage.length = 0
    metaSubidaFalla = false
  })

  /** Conversación escalada con un mensaje del cliente de hace `minutos`. */
  async function nuevaConversacion(minutos = 5, estado = 'escalada') {
    const tel = `5199966${String(1000 + n++)}`
    telefonos.push(tel)
    const en = new Date(Date.now() - minutos * 60_000).toISOString()
    const { rows } = await pool.query(
      `insert into conversaciones (tenant_id, canal, external_id, sede_id, estado, historial, whatsapp_phone_number_id)
       values ($1, 'whatsapp', $2, $3, $4, $5, $6) returning id`,
      [tenantId, tel, sedeA, estado, JSON.stringify([{ rol: 'cliente', texto: 'hola', en }]), PHONE_ID]
    )
    return { id: rows[0].id as string, tel }
  }
  const historial = async (id: string) => (await pool.query(`select historial, estado from conversaciones where id = $1`, [id])).rows[0]

  const adjuntar = (id: string, bytes: Buffer, tipo: string, query = 'nombre=carta.jpg', perfiles = 'venta_digital', sede?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/dashboard/conversaciones/${id}/adjunto?${query}`,
      headers: { 'content-type': tipo, 'x-test-perfiles': perfiles, ...(sede ? { 'x-test-sede': sede } : { 'x-test-sede': sedeA }) },
      payload: bytes,
    })

  it('envía una foto con pie: sube a Meta, la manda, guarda copia en el bucket y la anota con su wamid', async () => {
    const c = await nuevaConversacion()
    const r = await adjuntar(c.id, JPG, 'image/jpeg', `nombre=${encodeURIComponent('carta navidad.jpg')}&pie=${encodeURIComponent('Aquí la carta')}`)
    expect(r.statusCode).toBe(200)

    expect(subidasMeta).toEqual([{ tipo: 'image/jpeg', nombre: 'carta navidad.jpg', bytes: JPG.length }])
    expect(mensajesMeta).toHaveLength(1)
    expect(mensajesMeta[0].url).toContain(`/${PHONE_ID}/messages`)
    expect(mensajesMeta[0].cuerpo).toEqual({ messaging_product: 'whatsapp', to: c.tel, type: 'image', image: { id: 'MEDIA_SUBIDA_1', caption: 'Aquí la carta' } })
    expect(subidasStorage).toHaveLength(1)
    expect(subidasStorage[0].ruta.startsWith(`${c.id}/`)).toBe(true)

    const h = await historial(c.id)
    expect(h.estado).toBe('atendida_por_operador')
    const ultimo = h.historial.at(-1)
    const fila = (await pool.query(`select * from mensajes_media where mensaje_id = $1`, [ultimo.wamid])).rows[0]
    expect(fila).toMatchObject({ tipo: 'image', estado: 'guardado', media_id_meta: 'MEDIA_SUBIDA_1', nombre_archivo: 'carta navidad.jpg' })
    expect(ultimo).toMatchObject({
      rol: 'operador',
      texto: '📷 Foto · Aquí la carta',
      tipo: 'image',
      pie: 'Aquí la carta',
      wamid: expect.stringMatching(/^wamid\.ENVIO_/),
      media: { id: fila.id, tipo: 'image', estado: 'guardado', mimeType: 'image/jpeg' },
    })

    // El panel puede pedir su URL firmada igual que un archivo del cliente.
    const url = await app.inject({ method: 'GET', url: `/api/dashboard/conversaciones/${c.id}/media/${fila.id}`, headers: { 'x-test-perfiles': 'venta_digital', 'x-test-sede': sedeA } })
    expect(url.statusCode).toBe(200)
    expect(url.json()).toMatchObject({ tipo: 'image', url: expect.stringContaining(fila.ruta_storage.split('/')[1]) })
  })

  it('envía un PDF como documento, con su nombre', async () => {
    const c = await nuevaConversacion()
    const r = await adjuntar(c.id, PDF, 'application/pdf', 'nombre=Carta%202026.pdf')
    expect(r.statusCode).toBe(200)
    expect(mensajesMeta[0].cuerpo).toEqual({ messaging_product: 'whatsapp', to: c.tel, type: 'document', document: { id: 'MEDIA_SUBIDA_1', filename: 'Carta 2026.pdf' } })
    const ultimo = (await historial(c.id)).historial.at(-1)
    expect(ultimo).toMatchObject({ texto: '📄 Documento: Carta 2026.pdf', tipo: 'document', media: { tipo: 'document', nombreArchivo: 'Carta 2026.pdf' } })
  })

  it('rechaza lo que no es foto/PDF, un PDF falso y una foto de más de 5 MB, sin llamar a Meta', async () => {
    const c = await nuevaConversacion()
    expect((await adjuntar(c.id, Buffer.from('hola'), 'text/plain')).statusCode).toBe(415)
    const falso = await adjuntar(c.id, Buffer.from('no soy un pdf'), 'application/pdf', 'nombre=x.pdf')
    expect(falso.statusCode).toBe(415)
    expect(falso.json().error).toBe('ARCHIVO_NO_COINCIDE')
    const grande = await adjuntar(c.id, Buffer.concat([JPG, Buffer.alloc(5 * 1024 * 1024)]), 'image/jpeg')
    expect(grande.statusCode).toBe(413)
    expect(grande.json().error).toBe('ARCHIVO_MUY_GRANDE')
    expect(subidasMeta).toHaveLength(0)
    expect(mensajesMeta).toHaveLength(0)
    expect((await historial(c.id)).historial).toHaveLength(1)
  })

  it('con la ventana de 24 h cerrada no se envía nada', async () => {
    const c = await nuevaConversacion(25 * 60)
    const r = await adjuntar(c.id, JPG, 'image/jpeg')
    expect(r.statusCode).toBe(409)
    expect(r.json().error).toBe('VENTANA_24H_CERRADA')
    expect(subidasMeta).toHaveLength(0)
  })

  it('permisos: otro local 403, sin perfil de conversaciones 403, sin sesión 401', async () => {
    const c = await nuevaConversacion()
    expect((await adjuntar(c.id, JPG, 'image/jpeg', 'nombre=a.jpg', 'venta_digital', sedeB)).statusCode).toBe(200) // venta digital atiende los dos locales
    expect((await adjuntar(c.id, JPG, 'image/jpeg', 'nombre=a.jpg', 'empleado_temporal', sedeB)).statusCode).toBe(403)
    expect((await adjuntar(c.id, JPG, 'image/jpeg', 'nombre=a.jpg', 'caja')).statusCode).toBe(403)
    const sinSesion = await app.inject({ method: 'POST', url: `/api/dashboard/conversaciones/${c.id}/adjunto`, headers: { 'content-type': 'image/jpeg' }, payload: JPG })
    expect(sinSesion.statusCode).toBe(401)
  })

  it('si Meta rechaza el archivo, no queda nada anotado ni guardado', async () => {
    const c = await nuevaConversacion()
    metaSubidaFalla = true
    const r = await adjuntar(c.id, JPG, 'image/jpeg')
    expect(r.statusCode).toBe(502)
    expect(r.json().error).toBe('ENVIO_FALLIDO')
    expect(subidasStorage).toHaveLength(0)
    expect((await historial(c.id)).historial).toHaveLength(1)
  })

  it('estados de entrega por el webhook: avanzan sin retroceder y el fallido queda con su motivo', async () => {
    const c = await nuevaConversacion()
    const resp = await app.inject({
      method: 'POST',
      url: `/api/dashboard/conversaciones/${c.id}/responder`,
      headers: { 'x-test-perfiles': 'venta_digital', 'x-test-sede': sedeA },
      payload: { texto: 'Hola, ¿en qué te ayudo?' },
    })
    expect(resp.statusCode).toBe(200)
    const wamid = (await historial(c.id)).historial.at(-1).wamid as string
    expect(wamid).toMatch(/^wamid\.ENVIO_/)

    const t = Math.floor(Date.now() / 1000)
    for (const [status, seg] of [['delivered', 2], ['read', 5], ['delivered', 3]] as const) {
      const r = await app.inject({ method: 'POST', url: '/webhook', payload: payloadEstados([{ id: wamid, status, timestamp: String(t + seg), recipient_id: c.tel }]) })
      expect(r.statusCode).toBe(200)
      await esperar(250)
    }
    expect((await historial(c.id)).historial.at(-1).entrega).toMatchObject({ estado: 'leido' })

    // Un segundo mensaje que falla.
    await app.inject({ method: 'POST', url: `/api/dashboard/conversaciones/${c.id}/responder`, headers: { 'x-test-perfiles': 'venta_digital', 'x-test-sede': sedeA }, payload: { texto: 'Otro' } })
    const wamid2 = (await historial(c.id)).historial.at(-1).wamid as string
    await app.inject({
      method: 'POST',
      url: '/webhook',
      payload: payloadEstados([{ id: wamid2, status: 'failed', timestamp: String(t + 9), recipient_id: c.tel, errors: [{ code: 131026, title: 'Message undeliverable' }] }]),
    })
    await esperar(250)
    const h = (await historial(c.id)).historial
    expect(h.at(-1).entrega).toMatchObject({ estado: 'fallido', error: { codigo: 131026, motivo: expect.stringMatching(/no tener WhatsApp/), detalleMeta: 'Message undeliverable' } })
    // El primero sigue leído.
    expect(h.find((m: { wamid?: string }) => m.wamid === wamid).entrega.estado).toBe('leido')
  })

  it('un mensaje FALLIDO avisa por push solo a quien lo envió, una sola vez; uno del bot avisa al equipo', async () => {
    process.env.VAPID_PUBLIC_KEY = 'clave-publica-de-prueba'
    process.env.VAPID_PRIVATE_KEY = 'clave-privada-de-prueba'
    mockSend.mockReset().mockResolvedValue({ statusCode: 201 })
    await pool.query(`delete from push_suscripciones where usuario_id = any($1)`, [[OPERADOR, OTRA_PERSONA]])
    await pool.query(
      `insert into push_suscripciones (usuario_id, endpoint, p256dh, auth) values
         ($1, 'https://push.prueba/celular-de-quien-envio', 'p', 'a'), ($2, 'https://push.prueba/celular-de-otra-persona', 'p', 'a')`,
      [OPERADOR, OTRA_PERSONA]
    )
    try {
      const c = await nuevaConversacion()
      await app.inject({ method: 'POST', url: `/api/dashboard/conversaciones/${c.id}/responder`, headers: { 'x-test-perfiles': 'venta_digital', 'x-test-sede': sedeA }, payload: { texto: 'Tu pedido está listo' } })
      const ultimo = (await historial(c.id)).historial.at(-1)
      expect(ultimo.autorId).toBe(OPERADOR)

      const t = Math.floor(Date.now() / 1000)
      const fallo = (seg: number) =>
        app.inject({ method: 'POST', url: '/webhook', payload: payloadEstados([{ id: ultimo.wamid, status: 'failed', timestamp: String(t + seg), recipient_id: c.tel, errors: [{ code: 131026 }] }]) })
      await fallo(5)
      await esperar(300)
      expect(mockSend).toHaveBeenCalledTimes(1)
      const [sub, cuerpo] = mockSend.mock.calls[0] as [{ endpoint: string }, string]
      expect(sub.endpoint).toBe('https://push.prueba/celular-de-quien-envio')
      expect(JSON.parse(cuerpo)).toMatchObject({
        titulo: 'Tu mensaje no llegó al cliente',
        cuerpo: expect.stringMatching(/^«Tu pedido está listo» · No se pudo entregar/),
        url: `/#/conversaciones?c=${c.id}`,
        tipo: 'entrega_fallida',
      })

      // Meta repite el fallido: no se vuelve a avisar.
      await fallo(8)
      await esperar(300)
      expect(mockSend).toHaveBeenCalledTimes(1)

      // Un mensaje del bot (sin autor) que falla: avisa a quien atiende conversaciones de ese local (la otra persona
      // es Administración).
      mockSend.mockClear()
      await pool.query(`update conversaciones set historial = historial || $2::jsonb where id = $1`, [c.id, JSON.stringify([{ rol: 'bot', texto: 'Respuesta del bot', en: new Date().toISOString(), wamid: 'wamid.BOT_FALLA' }])])
      await app.inject({ method: 'POST', url: '/webhook', payload: payloadEstados([{ id: 'wamid.BOT_FALLA', status: 'failed', timestamp: String(t + 9), recipient_id: c.tel, errors: [{ code: 131047 }] }]) })
      await esperar(300)
      const avisados = mockSend.mock.calls.map(([s]) => (s as { endpoint: string }).endpoint)
      expect(avisados).toContain('https://push.prueba/celular-de-otra-persona')
      expect(JSON.parse(mockSend.mock.calls[0][1] as string).titulo).toBe('Un mensaje del bot no llegó al cliente')
    } finally {
      delete process.env.VAPID_PUBLIC_KEY
      delete process.env.VAPID_PRIVATE_KEY
    }
  })

  it('un estado que llega antes de que el mensaje esté anotado se reintenta', async () => {
    const c = await nuevaConversacion()
    const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never
    const proceso = procesarEstadosWhatsApp(
      logger,
      tenantId,
      [{ phoneNumberId: PHONE_ID, wamid: 'wamid.TARDE', destinatario: c.tel, estado: 'entregado', en: new Date().toISOString() }],
      [150, 150]
    )
    await esperar(60)
    await pool.query(`update conversaciones set historial = historial || $2::jsonb where id = $1`, [c.id, JSON.stringify([{ rol: 'bot', texto: 'Respuesta del bot', en: new Date().toISOString() }])])
    await anotarWamidSalida(pool, c.id, 'Respuesta del bot', 'wamid.TARDE')
    await proceso
    expect((await historial(c.id)).historial.at(-1)).toMatchObject({ wamid: 'wamid.TARDE', entrega: { estado: 'entregado' } })
  })

  it('anotarWamidSalida enlaza la última respuesta con ese texto que todavía no tiene wamid', async () => {
    const c = await nuevaConversacion()
    const ahora = new Date().toISOString()
    await pool.query(`update conversaciones set historial = historial || $2::jsonb where id = $1`, [
      c.id,
      JSON.stringify([
        { rol: 'bot', texto: 'Igual', en: ahora, wamid: 'wamid.VIEJO' },
        { rol: 'cliente', texto: 'Igual', en: ahora },
        { rol: 'bot', texto: 'Igual', en: ahora },
      ]),
    ])
    await anotarWamidSalida(pool, c.id, 'Igual', 'wamid.NUEVO')
    const h = (await historial(c.id)).historial
    expect(h.map((m: { wamid?: string }) => m.wamid ?? null)).toEqual([null, 'wamid.VIEJO', null, 'wamid.NUEVO'])
  })

  it('uso de Storage: suma los archivos de WhatsApp, lista los demás buckets y la base; solo Administración', async () => {
    olvidarUsoAlmacenamiento()
    expect((await app.inject({ method: 'GET', url: '/api/dashboard/almacenamiento', headers: { 'x-test-perfiles': 'venta_digital' } })).statusCode).toBe(403)
    const r = await app.inject({ method: 'GET', url: '/api/dashboard/almacenamiento', headers: { 'x-test-perfiles': 'administracion' } })
    expect(r.statusCode).toBe(200)
    const d = r.json()
    const enLaBase = Number((await pool.query(`select coalesce(sum(tamano_bytes),0) as b from mensajes_media where estado = 'guardado'`)).rows[0].b)
    expect(d.plan).toBe('Free')
    expect(d.archivos.limiteBytes).toBe(1024 * 1024 * 1024)
    expect(d.base.limiteBytes).toBe(500 * 1024 * 1024)
    expect(d.archivos.buckets).toEqual(
      expect.arrayContaining([
        { id: 'catalogo', bytes: 4000, archivos: 3, completo: true },
        expect.objectContaining({ id: 'whatsapp-media', bytes: enLaBase }),
      ])
    )
    expect(d.archivos.bytes).toBe(enLaBase + 4000)
    expect(d.base.bytes).toBeGreaterThan(0)
    expect(d.avisos).toEqual([])
  })

  it('uso de Storage: avisa desde el 70 % del límite', async () => {
    olvidarUsoAlmacenamiento()
    process.env.SUPABASE_LIMITE_BASE_MB = '0.0001'
    try {
      const d = (await app.inject({ method: 'GET', url: '/api/dashboard/almacenamiento', headers: { 'x-test-perfiles': 'administracion' } })).json()
      expect(d.base.nivel).toBe('lleno')
    } finally {
      delete process.env.SUPABASE_LIMITE_BASE_MB
      olvidarUsoAlmacenamiento()
    }
  })
})
