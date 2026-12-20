// Fase 2 · D3 (0072): traslados entre locales y la ruta (ventas en ruta y liquidación).
//  - Traslado: sale del origen, entra al destino con lo que confirma el destino; si llega menos, faltante con nota.
//    No es venta: sin cobros ni pedidos. Anular (antes de recibir) devuelve al origen.
//  - Ruta: ventas al precio de la lista Calle (sin precio no se vende), lo que va en la ruta no se pasa, liquidación con
//    devuelto/perdido/diferencia y efectivo esperado vs entregado, que entra a la caja abierta; sin caja no se liquida.
//    Una ruta liquidada no se toca más.
// Contra Postgres real y las rutas reales; solo se mockea la verificación del JWT. Locales y cuentas temporales.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { fechaLimaISO } from '@bakebrothers/domain'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBase = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

vi.mock('../src/auth/verificarJwtOperador.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/auth/verificarJwtOperador.js')>()),
  verificarJwtOperador: async (
    req: { headers: Record<string, string | undefined>; operador?: unknown },
    reply: { code: (n: number) => { send: (b: unknown) => unknown } }
  ) => {
    const perfiles = req.headers['x-test-perfiles']
    if (!perfiles) return reply.code(401).send({ error: 'NO_AUTORIZADO' })
    const lista = perfiles.split(',')
    req.operador = { id: req.headers['x-test-id'], rol: lista.includes('administracion') ? 'admin' : 'operador', sedeId: req.headers['x-test-sede'] ?? null, perfiles: lista }
  },
}))

const { buildApp } = await import('../src/app.js')

const CAJA_A = '88888888-0000-0000-0000-0000000000d1'
const CAJA_B = '88888888-0000-0000-0000-0000000000d2'
const ADMIN = '88888888-0000-0000-0000-0000000000d3'
const ORDENES = '88888888-0000-0000-0000-0000000000d4'

describe.skipIf(!hayBase)('Fase 2 · D3: traslados y ruta (0072)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let sedeA = ''
  let sedeB = ''
  let pollo = ''
  let carne = ''
  let calle = ''
  const hoy = fechaLimaISO(new Date())

  const cajaA = { 'x-test-perfiles': 'caja', 'x-test-id': CAJA_A, 'x-test-sede': '' }
  const cajaB = { 'x-test-perfiles': 'caja', 'x-test-id': CAJA_B, 'x-test-sede': '' }
  const admin = { 'x-test-perfiles': 'administracion', 'x-test-id': ADMIN }
  const ordenes = { 'x-test-perfiles': 'ordenes', 'x-test-id': ORDENES }
  const post = (url: string, headers: Record<string, string>, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> })
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers })
  const stock = async (sede: string, producto = pollo) =>
    Number((await pool.query(`select cantidad from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [sede, producto])).rows[0].cantidad)

  beforeAll(async () => {
    app = await buildApp()
    sedeA = (await pool.query(`insert into sedes (nombre) values ('Prueba D3 A') returning id`)).rows[0].id
    sedeB = (await pool.query(`insert into sedes (nombre) values ('Prueba D3 B') returning id`)).rows[0].id
    cajaA['x-test-sede'] = sedeA
    cajaB['x-test-sede'] = sedeB
    for (const id of [CAJA_A, CAJA_B, ADMIN, ORDENES]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre) values
         ($1, 'operador', $5, array['caja'], 'Caja A D3'), ($2, 'operador', $6, array['caja'], 'Caja B D3'),
         ($3, 'admin', null, array['administracion'], 'Admin D3'), ($4, 'operador', null, array['ordenes'], 'Órdenes D3')
       on conflict (id) do nothing`,
      [CAJA_A, CAJA_B, ADMIN, ORDENES, sedeA, sedeB]
    )
    pollo = (await pool.query(`select id from products where slug = 'empanada-pollo'`)).rows[0].id
    carne = (await pool.query(`select id from products where slug = 'empanada-carne'`)).rows[0].id
    calle = (await pool.query(`select id from unidades_negocio where codigo = 'calle'`)).rows[0].id
    for (const [sede, n] of [[sedeA, 60], [sedeB, 5]] as const)
      for (const p of [pollo, carne]) await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, $3)`, [sede, p, n])
    await pool.query(`delete from precios_internos where unidad_id = $1 and product_id = any($2::uuid[])`, [calle, [pollo, carne]])
  })

  afterAll(async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local session_replication_role = replica`)
      const sedes = [sedeA, sedeB]
      await c.query(`delete from ventas_ruta where salida_id in (select id from salidas_unidad where sede_id = any($1::uuid[]))`, [sedes])
      await c.query(`delete from salidas_unidad_items where salida_id in (select id from salidas_unidad where sede_id = any($1::uuid[]))`, [sedes])
      await c.query(`delete from salidas_unidad where sede_id = any($1::uuid[])`, [sedes])
      await c.query(`delete from traslados_items where traslado_id in (select id from traslados where sede_origen_id = any($1::uuid[]))`, [sedes])
      await c.query(`delete from traslados where sede_origen_id = any($1::uuid[])`, [sedes])
      await c.query(`delete from caja_movimientos where caja_turno_id in (select id from caja_turnos where sede_id = any($1::uuid[]))`, [sedes])
      await c.query(`delete from stock_movimientos where sede_id = any($1::uuid[])`, [sedes])
      await c.query(`delete from caja_turnos where sede_id = any($1::uuid[])`, [sedes])
      await c.query(`delete from stock where sede_id = any($1::uuid[])`, [sedes])
      await c.query(`delete from precios_internos where unidad_id = $1 and product_id = any($2::uuid[])`, [calle, [pollo, carne]])
      await c.query('commit')
    } finally {
      c.release()
    }
    await pool.query(`delete from precios_internos_historial where cambiado_por = any($1::uuid[]) or (unidad_id = $2 and product_id = any($3::uuid[]))`, [[ADMIN], calle, [pollo, carne]])
    await pool.query(`delete from usuarios_dashboard where id = any($1::uuid[])`, [[CAJA_A, CAJA_B, ADMIN, ORDENES]])
    await pool.query(`delete from sedes where id = any($1::uuid[])`, [[sedeA, sedeB]])
    await pool.query(`delete from auth.users where id = any($1::uuid[])`, [[CAJA_A, CAJA_B, ADMIN, ORDENES]])
    await app.close()
    await pool.end()
  })

  // ——————————————————————————————————————————————————————————————— traslados ————

  it('traslado: sale del origen al enviar y entra al destino lo que llegó; si falta, pide nota y queda el faltante', async () => {
    const [a0, b0] = [await stock(sedeA), await stock(sedeB)]
    const cobros0 = Number((await pool.query(`select count(*) from cobros`)).rows[0].count)
    const pedidos0 = Number((await pool.query(`select count(*) from orders`)).rows[0].count)

    // Caja A no puede mandar «desde» otro local: el origen es siempre el suyo (aunque pida B, sale de A → A es inválido).
    let r = await post('/api/dashboard/traslados', cajaA, { sedeOrigenId: sedeB, sedeDestinoId: sedeA, items: [{ productId: pollo, cantidad: 10 }] })
    expect(r.json().error).toBe('MISMO_LOCAL')
    expect(await stock(sedeA)).toBe(a0)
    r = await post('/api/dashboard/traslados', cajaA, { sedeDestinoId: sedeB, nota: 'para la tarde', items: [{ productId: pollo, cantidad: 10 }] })
    expect(r.statusCode).toBe(201)
    const id = r.json().id as string
    expect(await stock(sedeA)).toBe(a0 - 10)
    expect(await stock(sedeB)).toBe(b0)

    // El destino lo ve como pendiente; el origen no puede recibirlo.
    const pend = (await get('/api/dashboard/traslados?pendientes=true', cajaB)).json().traslados
    expect(pend.map((t: { id: string }) => t.id)).toContain(id)
    const item = pend.find((t: { id: string }) => t.id === id).lineas[0].id
    expect((await post(`/api/dashboard/traslados/${id}/recibir`, cajaA, { lineas: [{ itemId: item, cantidadRecibida: 10 }] })).statusCode).toBe(403)

    // Llegaron 8: sin nota no se recibe; con nota sí, y entran solo 8.
    r = await post(`/api/dashboard/traslados/${id}/recibir`, cajaB, { lineas: [{ itemId: item, cantidadRecibida: 8 }] })
    expect(r.json().error).toBe('NOTA_REQUERIDA')
    expect(await stock(sedeB)).toBe(b0)
    expect((await post(`/api/dashboard/traslados/${id}/recibir`, cajaB, { lineas: [{ itemId: item, cantidadRecibida: 11 }], nota: 'x' })).statusCode).toBe(400)
    r = await post(`/api/dashboard/traslados/${id}/recibir`, cajaB, { lineas: [{ itemId: item, cantidadRecibida: 8 }], nota: 'dos se aplastaron' })
    expect(r.statusCode).toBe(200)
    expect(r.json().faltante).toBe(2)
    expect(await stock(sedeB)).toBe(b0 + 8)

    const t = (await get('/api/dashboard/traslados', cajaB)).json().traslados.find((x: { id: string }) => x.id === id)
    expect(t).toMatchObject({ estado: 'recibido', faltante: 2, notaRecepcion: 'dos se aplastaron', recibidoPor: 'Caja B D3', enviadoPor: 'Caja A D3' })
    const movs = (await pool.query(`select tipo, cantidad, sede_id from stock_movimientos where referencia_tipo = 'traslado' and referencia_id = $1 order by creado_en`, [id])).rows
    expect(movs).toEqual([
      { tipo: 'traslado_salida', cantidad: -10, sede_id: sedeA },
      { tipo: 'traslado_entrada', cantidad: 8, sede_id: sedeB },
    ])
    // No es venta: ni cobros ni pedidos nuevos.
    expect(Number((await pool.query(`select count(*) from cobros`)).rows[0].count)).toBe(cobros0)
    expect(Number((await pool.query(`select count(*) from orders`)).rows[0].count)).toBe(pedidos0)

    // Recibido no se vuelve a recibir ni se anula.
    expect((await post(`/api/dashboard/traslados/${id}/recibir`, cajaB, { lineas: [{ itemId: item, cantidadRecibida: 8 }], nota: 'otra vez' })).json().error).toBe('TRASLADO_CERRADO')
    expect((await post(`/api/dashboard/traslados/${id}/anular`, admin, { motivo: 'error' })).json().error).toBe('TRASLADO_CERRADO')
  })

  it('anular un traslado (antes de recibirlo) devuelve lo enviado al origen; solo el origen o Administración', async () => {
    const a0 = await stock(sedeA, carne)
    const r = await post('/api/dashboard/traslados', cajaA, { sedeDestinoId: sedeB, items: [{ productId: carne, cantidad: 4 }] })
    const id = r.json().id as string
    expect(await stock(sedeA, carne)).toBe(a0 - 4)
    expect((await post(`/api/dashboard/traslados/${id}/anular`, cajaB, { motivo: 'no era' })).statusCode).toBe(403)
    expect((await post(`/api/dashboard/traslados/${id}/anular`, cajaA, { motivo: 'nos equivocamos de local' })).statusCode).toBe(200)
    expect(await stock(sedeA, carne)).toBe(a0)
  })

  it('la base exige la nota cuando llega menos, aunque se escriba directo', async () => {
    const r = await post('/api/dashboard/traslados', admin, { sedeOrigenId: sedeA, sedeDestinoId: sedeB, items: [{ productId: carne, cantidad: 3 }] })
    const id = r.json().id as string
    await pool.query(`update traslados_items set cantidad_recibida = 1 where traslado_id = $1`, [id])
    await expect(pool.query(`update traslados set estado = 'recibido', recibido_en = now() where id = $1`, [id])).rejects.toThrow(/nota/)
    await expect(pool.query(`update traslados_items set cantidad_enviada = 9 where traslado_id = $1`, [id])).rejects.toThrow()
  })

  // ——————————————————————————————————————————————————————————————— ruta ————

  let ruta = ''
  let lineaPollo = ''
  let lineaCarne = ''

  it('ruta: sale con quién la lleva; sin precio Calle no se vende; con precio vende y no pasa lo que va en la ruta', async () => {
    const a0 = await stock(sedeA)
    let r = await post('/api/dashboard/unidades/salidas', ordenes, {
      unidadId: calle,
      sedeId: sedeA,
      fecha: hoy,
      horaSalida: '9:00 am',
      responsableNombre: 'Pedro',
      vehiculo: 'moto',
      items: [
        { productId: pollo, cantidad: 20 },
        { productId: carne, cantidad: 5 },
      ],
      confirmar: true,
    })
    expect(r.statusCode).toBe(201)
    ruta = r.json().id
    expect(await stock(sedeA)).toBe(a0 - 20)

    const lista = (await get('/api/dashboard/ruta', cajaA)).json()
    const enCurso = lista.enCurso.find((x: { id: string }) => x.id === ruta)
    expect(enCurso).toMatchObject({ responsable: 'Pedro', vehiculo: 'moto' })
    lineaPollo = enCurso.lineas.find((l: { productId: string }) => l.productId === pollo).id
    lineaCarne = enCurso.lineas.find((l: { productId: string }) => l.productId === carne).id

    r = await post(`/api/dashboard/ruta/${ruta}/ventas`, cajaA, { lineas: [{ itemId: lineaPollo, cantidad: 2 }], medio: 'efectivo' })
    expect(r.json().error).toBe('SIN_PRECIO_CALLE')

    await pool.query(`insert into precios_internos (unidad_id, product_id, precio) values ($1, $2, 3), ($1, $3, 3.5)`, [calle, pollo, carne])
    r = await post(`/api/dashboard/ruta/${ruta}/ventas`, cajaA, { lineas: [{ itemId: lineaPollo, cantidad: 5 }, { itemId: lineaCarne, cantidad: 2 }], medio: 'efectivo' })
    expect(r.statusCode).toBe(201)
    expect(r.json().total).toBe(22)
    r = await post(`/api/dashboard/ruta/${ruta}/ventas`, ordenes, { lineas: [{ itemId: lineaPollo, cantidad: 3 }], medio: 'yape' })
    expect(r.json().total).toBe(9)
    // El precio queda congelado: cambiarlo después no cambia lo vendido.
    await pool.query(`update precios_internos set precio = 4 where unidad_id = $1 and product_id = $2`, [calle, pollo])
    r = await post(`/api/dashboard/ruta/${ruta}/ventas`, cajaA, { lineas: [{ itemId: lineaPollo, cantidad: 13 }], medio: 'efectivo' })
    expect(r.json().error).toBe('NO_ALCANZA')
    // Caja de otro local no vende en esta ruta.
    expect((await post(`/api/dashboard/ruta/${ruta}/ventas`, cajaB, { lineas: [{ itemId: lineaPollo, cantidad: 1 }], medio: 'efectivo' })).statusCode).toBe(403)
    // Vender en la ruta no mueve el stock del local.
    expect(await stock(sedeA)).toBe(a0 - 20)

    // Anular una venta (con motivo) la saca de lo vendido.
    const v = await post(`/api/dashboard/ruta/${ruta}/ventas`, cajaA, { lineas: [{ itemId: lineaPollo, cantidad: 1 }], medio: 'efectivo' })
    expect(v.json().total).toBe(4)
    const ventaId = (await pool.query(`select id from ventas_ruta where salida_id = $1 order by creado_en desc limit 1`, [ruta])).rows[0].id
    expect((await post(`/api/dashboard/ruta/ventas/${ventaId}/anular`, cajaA, { motivo: 'se marcó de más' })).statusCode).toBe(200)
    const actual = (await get('/api/dashboard/ruta', cajaA)).json().enCurso.find((x: { id: string }) => x.id === ruta)
    expect(actual.cobrado).toMatchObject({ efectivo: 22, yape: 9 })
    expect(actual.lineas.find((l: { id: string }) => l.id === lineaPollo)).toMatchObject({ cargado: 20, vendido: 8, enRuta: 12 })
  })

  it('liquidar: sin caja abierta no; con diferencias pide nota; el efectivo entra a la caja y la ruta queda congelada', async () => {
    const lineas = [
      { itemId: lineaPollo, devuelto: 10, perdido: 1, motivoPerdida: 'se cayó' },
      { itemId: lineaCarne, devuelto: 3, perdido: 0 },
    ]
    let r = await post(`/api/dashboard/ruta/${ruta}/liquidar`, cajaA, { lineas, efectivoEntregado: 22 })
    expect(r.json().error).toBe('FALTA_NOTA_UNIDADES')
    r = await post(`/api/dashboard/ruta/${ruta}/liquidar`, cajaA, { lineas, efectivoEntregado: 20, notaDiferencia: 'una empanada sin explicar' })
    expect(r.json().error).toBe('FALTA_NOTA_EFECTIVO')
    r = await post(`/api/dashboard/ruta/${ruta}/liquidar`, cajaA, { lineas, efectivoEntregado: 20, notaDiferencia: 'una empanada sin explicar', notaEfectivo: 'vuelto' })
    expect(r.json().error).toBe('CAJA_CERRADA')

    expect((await post('/api/dashboard/caja/abrir', cajaA, { efectivoInicial: 50 })).statusCode).toBe(200)
    const a0 = await stock(sedeA)
    r = await post(`/api/dashboard/ruta/${ruta}/liquidar`, cajaA, { lineas, efectivoEntregado: 20, notaDiferencia: 'una empanada sin explicar', notaEfectivo: 'vuelto' })
    expect(r.statusCode).toBe(200)
    expect(r.json().ruta).toMatchObject({ diferenciaUnidades: 1, efectivoEsperado: 22, efectivoEntregado: 20, notaEfectivo: 'vuelto', liquidadaPor: 'Caja A D3' })
    // Lo devuelto vuelve al stock del local.
    expect(await stock(sedeA)).toBe(a0 + 10)
    // El efectivo entregado entra a la caja abierta como ingreso «liquidación de ruta» (Yape no).
    const mov = (await pool.query(`select m.tipo, m.monto::float as monto, m.motivo from caja_movimientos m join caja_turnos t on t.id = m.caja_turno_id where t.sede_id = $1`, [sedeA])).rows
    expect(mov).toEqual([{ tipo: 'ingreso', monto: 20, motivo: 'Liquidación de ruta · Pedro' }])
    const caja = (await get('/api/dashboard/caja', cajaA)).json()
    expect(caja.abierto.arqueo.find((l: { medio: string }) => l.medio === 'efectivo').esperado).toBe(70)

    // Congelada: ni ventas, ni anotar lo que volvió, ni liquidar otra vez.
    expect((await post(`/api/dashboard/ruta/${ruta}/ventas`, cajaA, { lineas: [{ itemId: lineaPollo, cantidad: 1 }], medio: 'efectivo' })).json().error).toBe('RUTA_LIQUIDADA')
    expect((await post(`/api/dashboard/unidades/salidas/${ruta}/devolucion`, ordenes, { items: [{ itemId: lineaPollo, cantidadDevuelta: 11 }] })).json().error).toBe('RUTA_LIQUIDADA')
    expect((await post(`/api/dashboard/ruta/${ruta}/liquidar`, cajaA, { lineas, efectivoEntregado: 20 })).json().error).toBe('RUTA_LIQUIDADA')
    await expect(pool.query(`update salidas_unidad_items set cantidad_perdida = 0 where id = $1`, [lineaPollo])).rejects.toThrow(/liquidada/)
  })

  it('ticket de la liquidación y el historial (solo Administración, por local y persona)', async () => {
    const pdf = await get(`/api/dashboard/ruta/${ruta}/liquidacion.pdf`, cajaA)
    expect(pdf.statusCode).toBe(200)
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF')
    expect((await get(`/api/dashboard/ruta/${ruta}/liquidacion.pdf`, cajaB)).statusCode).toBe(403)

    expect((await get(`/api/dashboard/ruta/historial?desde=${hoy}&hasta=${hoy}`, cajaA)).statusCode).toBe(403)
    let h = (await get(`/api/dashboard/ruta/historial?desde=${hoy}&hasta=${hoy}&sedeId=${sedeA}&persona=ped`, admin)).json().liquidaciones
    expect(h.map((x: { id: string }) => x.id)).toEqual([ruta])
    h = (await get(`/api/dashboard/ruta/historial?desde=${hoy}&hasta=${hoy}&sedeId=${sedeB}`, admin)).json().liquidaciones
    expect(h).toEqual([])
  })
})
