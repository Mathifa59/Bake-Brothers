// Limpieza de archivos de WhatsApp (migración 0061): a los 60 días el archivo se borra del bucket y la fila pasa a
// «vencido»; el historial del chat también queda marcado. Storage simulado con fetch; la base es Postgres real.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBaseDeDatosReal = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_llave-de-prueba-nunca-real'
process.env.SUPABASE_URL = 'https://supabase.prueba.local'

const borrados: string[][] = []
let storageFalla = false
vi.stubGlobal(
  'fetch',
  vi.fn(async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    if (u === 'https://supabase.prueba.local/storage/v1/object/whatsapp-media' && init?.method === 'DELETE') {
      if (storageFalla) return new Response('{"message":"caído"}', { status: 500 })
      borrados.push(JSON.parse(String(init.body)).prefixes)
      return Response.json([])
    }
    throw new Error(`fetch inesperado en el test: ${u}`)
  })
)

const { limpiarArchivosVencidos, diasDeRetencion, limpiezaMediaActiva } = await import('../src/storage/limpiezaMedia.js')
const { urlDeMediaDeConversacion } = await import('../src/services/mediaConversacion.js')

describe('configuración de la limpieza', () => {
  it('60 días por defecto, nunca menos de 7, y se apaga solo con un «no» explícito', () => {
    expect(diasDeRetencion({})).toBe(60)
    expect(diasDeRetencion({ MEDIA_DIAS_RETENCION: '90' })).toBe(90)
    expect(diasDeRetencion({ MEDIA_DIAS_RETENCION: '3' })).toBe(60)
    expect(diasDeRetencion({ MEDIA_DIAS_RETENCION: 'abc' })).toBe(60)
    expect(limpiezaMediaActiva({})).toBe(true)
    expect(limpiezaMediaActiva({ MEDIA_LIMPIEZA_AUTOMATICA: 'false' })).toBe(false)
  })
})

describe.skipIf(!hayBaseDeDatosReal)('limpieza de archivos vencidos', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let tenantId: string
  let conversacionId: string
  const TEL = '51999660777'

  async function archivo(dias: number, ruta: string): Promise<string> {
    const { rows } = await pool.query(
      `insert into mensajes_media (tenant_id, conversacion_id, mensaje_id, tipo, media_id_meta, mime_type, tamano_bytes, ruta_storage, estado, creado_en)
       values ($1, $2, $3, 'image', 'M', 'image/jpeg', 1000, $4, 'guardado', now() - make_interval(days => $5)) returning id`,
      [tenantId, conversacionId, `wamid.LIMPIEZA_${ruta}`, ruta, dias]
    )
    const id = rows[0].id as string
    await pool.query(`update conversaciones set historial = historial || $2::jsonb where id = $1`, [
      conversacionId,
      JSON.stringify([{ rol: 'cliente', texto: '📷 Foto', en: new Date().toISOString(), media: { id, tipo: 'image', estado: 'guardado' } }]),
    ])
    return id
  }
  const fila = async (id: string) => (await pool.query(`select estado, ruta_storage, vencido_en from mensajes_media where id = $1`, [id])).rows[0]
  const historialMedia = async () =>
    ((await pool.query(`select historial from conversaciones where id = $1`, [conversacionId])).rows[0].historial as { media?: { id: string; estado: string } }[])
      .filter((m) => m.media)
      .map((m) => [m.media!.id, m.media!.estado])

  beforeAll(async () => {
    tenantId = (await pool.query(`select id from tenants where slug = 'bake-brothers'`)).rows[0].id
  })
  beforeEach(async () => {
    borrados.length = 0
    storageFalla = false
    await pool.query(`delete from conversaciones where external_id = $1`, [TEL])
    conversacionId = (
      await pool.query(
        `insert into conversaciones (tenant_id, canal, external_id, estado, historial) values ($1, 'whatsapp', $2, 'escalada', '[]') returning id`,
        [tenantId, TEL]
      )
    ).rows[0].id
  })
  afterAll(async () => {
    await pool.query(`delete from conversaciones where external_id = $1`, [TEL])
    await pool.end()
  })

  it('borra del bucket lo de más de 60 días, marca la fila y el historial, y no toca lo reciente', async () => {
    const viejo1 = await archivo(61, 'c/viejo1.jpg')
    const viejo2 = await archivo(90, 'c/viejo2.jpg')
    const reciente = await archivo(59, 'c/reciente.jpg')

    const r = await limpiarArchivosVencidos(pool, tenantId, 60)
    expect(r).toEqual({ borrados: 2, bytesLiberados: 2000 })
    expect(borrados).toHaveLength(1)
    expect([...borrados[0]].sort()).toEqual(['c/viejo1.jpg', 'c/viejo2.jpg'])

    for (const id of [viejo1, viejo2]) expect(await fila(id)).toMatchObject({ estado: 'vencido', ruta_storage: null, vencido_en: expect.any(Date) })
    expect(await fila(reciente)).toMatchObject({ estado: 'guardado', ruta_storage: 'c/reciente.jpg', vencido_en: null })
    expect(new Map(await historialMedia())).toEqual(new Map([[viejo1, 'vencido'], [viejo2, 'vencido'], [reciente, 'guardado']]))

    // Una segunda vuelta no vuelve a pedir nada.
    expect(await limpiarArchivosVencidos(pool, tenantId, 60)).toEqual({ borrados: 0, bytesLiberados: 0 })
    expect(borrados).toHaveLength(1)
  })

  it('si Storage falla, no se marca nada (se reintenta en la próxima vuelta)', async () => {
    const viejo = await archivo(70, 'c/falla.jpg')
    storageFalla = true
    await expect(limpiarArchivosVencidos(pool, tenantId, 60)).rejects.toThrow(/500/)
    expect(await fila(viejo)).toMatchObject({ estado: 'guardado', ruta_storage: 'c/falla.jpg' })
    storageFalla = false
    expect((await limpiarArchivosVencidos(pool, tenantId, 60)).borrados).toBe(1)
  })

  it('el panel recibe ARCHIVO_VENCIDO al pedir un archivo borrado', async () => {
    const viejo = await archivo(65, 'c/pedido.jpg')
    await limpiarArchivosVencidos(pool, tenantId, 60)
    const operador = { id: '00000000-0000-0000-0000-0000000000ad', rol: 'admin', sedeId: null, perfiles: ['administracion'] } as never
    const client = await pool.connect()
    try {
      const r = await urlDeMediaDeConversacion(client, tenantId, operador, conversacionId, viejo, false)
      expect(r).toMatchObject({ ok: false, error: 'ARCHIVO_VENCIDO', detalle: expect.stringMatching(/60 días/) })
    } finally {
      client.release()
    }
  })
})
