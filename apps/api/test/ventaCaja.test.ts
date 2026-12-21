// Entrega B — venta tipo caja: «Se lleva ahora», cliente varios, documento, canje, cobros y salida de stock.
// Contra Postgres real (con 0062 y 0063) y las rutas reales; solo se mockea la verificación del JWT (perfiles por
// cabecera). Sin base se salta. Limpia lo que crea.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { fechaLimaISO } from '@bakebrothers/domain'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBaseDeDatosReal = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

vi.mock('../src/auth/verificarJwtOperador.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/auth/verificarJwtOperador.js')>()),
  verificarJwtOperador: async (
    req: { headers: Record<string, string | undefined>; operador?: unknown },
    reply: { code: (n: number) => { send: (b: unknown) => unknown } }
  ) => {
    const perfiles = req.headers['x-test-perfiles']
    if (!perfiles) return reply.code(401).send({ error: 'NO_AUTORIZADO' })
    const lista = perfiles.split(',')
    req.operador = {
      id: '00000000-0000-0000-0000-00000000ca1a',
      rol: lista.includes('administracion') ? 'admin' : 'operador',
      sedeId: req.headers['x-test-sede'] ?? null,
      perfiles: lista,
    }
  },
}))

const { buildApp } = await import('../src/app.js')

const PREFIJO = 'Prueba Caja'
const FECHA_ENCARGO = '2032-04-12'

describe.skipIf(!hayBaseDeDatosReal)('Venta tipo caja (Entrega B)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let cedros: string
  let santaMarina: string
  let cupcakes: string
  let empanada: string
  let influencer: string
  let otro: string
  let stockPrevio: { id: string; disponible: boolean; cantidad: number | null } | null = null
  const numeros: string[] = []
  let turnoDePrueba: string | null = null

  const ponerStock = async (cantidad: number | null) => {
    const { rows } = await pool.query(`select id from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [cedros, cupcakes])
    if (rows[0]) await pool.query(`update stock set cantidad = $2, disponible = true where id = $1`, [rows[0].id, cantidad])
    else await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, $3)`, [cedros, cupcakes, cantidad])
  }
  const stockActual = async () =>
    (await pool.query(`select cantidad from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [cedros, cupcakes])).rows[0]?.cantidad ?? null

  beforeAll(async () => {
    app = await buildApp()
    const sedes = (await pool.query(`select id, nombre from sedes where nombre in ('Cedros', 'Santa Marina')`)).rows
    cedros = sedes.find((s) => s.nombre === 'Cedros').id
    santaMarina = sedes.find((s) => s.nombre === 'Santa Marina').id
    cupcakes = (await pool.query(`select id from products where slug = 'cupcakes-artesanal'`)).rows[0].id
    empanada = (await pool.query(`select p.id from products p join categories c on c.id = p.category_id where c.nombre = 'Empanadas' order by p.nombre limit 1`)).rows[0].id
    const destinos = (await pool.query(`select id, nombre from canje_destinos`)).rows
    influencer = destinos.find((d) => d.nombre === 'Influencer').id
    otro = destinos.find((d) => d.nombre === 'Otro').id
    stockPrevio = (await pool.query(`select id, disponible, cantidad from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [cedros, cupcakes])).rows[0] ?? null
    // Caja cobra con la caja de su local abierta (Entrega C): se abre un turno para estas pruebas y se cierra al final.
    const abierto = (await pool.query(`select id from caja_turnos where sede_id = $1 and cerrado_en is null`, [cedros])).rows[0]
    turnoDePrueba = abierto
      ? null
      : (
          await pool.query(
            `insert into caja_turnos (tenant_id, sede_id, responsable_id, efectivo_inicial)
             select t.id, $1, (select id from auth.users limit 1), 0 from tenants t where t.slug = 'bake-brothers' returning id`,
            [cedros]
          )
        ).rows[0].id
  })

  afterAll(async () => {
    if (turnoDePrueba)
      await pool.query(`update caja_turnos set cerrado_en = now(), cerrado_por = responsable_id, arqueo = '[]'::jsonb, nota_cierre = 'prueba' where id = $1`, [turnoDePrueba])
    if (numeros.length) {
      await pool.query(`delete from order_items where order_id in (select id from orders where numero = any($1))`, [numeros])
      await pool.query(`delete from orders where numero = any($1)`, [numeros])
    }
    await pool.query(`delete from avisos where tipo = 'orden_nueva' and cuerpo like $1`, [`%${PREFIJO}%`])
    await pool.query(`delete from customers where nombre like $1 and id not in (select customer_id from orders)`, [`${PREFIJO}%`])
    if (stockPrevio) await pool.query(`update stock set disponible = $2, cantidad = $3 where id = $1`, [stockPrevio.id, stockPrevio.disponible, stockPrevio.cantidad])
    else await pool.query(`delete from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [cedros, cupcakes])
    await app.close()
    await pool.end()
  })

  const vender = async (perfiles: string, payload: Record<string, unknown>, sede = cedros) => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/dashboard/orders',
      headers: { 'x-test-perfiles': perfiles, 'x-test-sede': sede },
      payload: {
        cliente: null,
        tipoEntrega: 'tienda',
        fechaEntrega: FECHA_ENCARGO,
        items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad: 2 }],
        ...payload,
      },
    })
    if (r.statusCode === 201) numeros.push(r.json().numero)
    return r
  }
  const pedido = async (numero: string) =>
    (
      await pool.query(
        `select o.id, o.estado, o.metodo_pago, o.total::float8 as total, o.subtotal::float8 as subtotal, o.sede_id, o.tipo_pedido, o.tipo_documento,
                o.canje_motivo, o.canje_destino_id, o.fecha_entrega::text as fecha, c.nombre as cliente
           from orders o join customers c on c.id = o.customer_id where o.numero = $1`,
        [numero]
      )
    ).rows[0]
  const cobros = async (orderId: string) =>
    (await pool.query(`select medio, monto::float8 as monto from cobros where order_id = $1 and not anulado order by creado_en`, [orderId])).rows
  const movimientos = async (orderId: string) =>
    (await pool.query(`select tipo, cantidad, faltante, saldo_despues from stock_movimientos where order_id = $1`, [orderId])).rows

  describe('permisos', () => {
    it('Caja puede vender y queda en SU local aunque mande otro', async () => {
      await ponerStock(null)
      const r = await vender('caja', { seLlevaAhora: true, yaPago: true, metodoPago: 'efectivo', sedeId: santaMarina })
      expect(r.statusCode, r.body).toBe(201)
      expect((await pedido(r.json().numero)).sede_id).toBe(cedros)
    })
    it('Producción no puede registrar ventas (403)', async () => {
      const r = await vender('produccion', { seLlevaAhora: true, yaPago: true, metodoPago: 'efectivo' })
      expect(r.statusCode).toBe(403)
    })
  })

  describe('«Se lleva ahora» (mostrador)', () => {
    it('cliente varios, pagado en efectivo: nace entregado hoy, deja su cobro y descuenta el stock con un movimiento «venta»', async () => {
      await ponerStock(10)
      const r = await vender('caja', { seLlevaAhora: true, yaPago: true, metodoPago: 'efectivo' })
      expect(r.statusCode, r.body).toBe(201)
      const body = r.json()
      expect(body).toMatchObject({ estado: 'delivered', tipoPedido: 'venta', tipoDocumento: 'interna', faltantes: [], comprobante: null })
      const p = await pedido(body.numero)
      expect(p).toMatchObject({ estado: 'delivered', metodo_pago: 'efectivo', cliente: 'Cliente varios', fecha: fechaLimaISO(), tipo_pedido: 'venta' })
      expect(await cobros(p.id)).toEqual([{ medio: 'efectivo', monto: p.total }])
      expect(await movimientos(p.id)).toEqual([{ tipo: 'venta', cantidad: -2, faltante: 0, saldo_despues: 8 }])
      expect(await stockActual()).toBe(8)
    })

    it('si el stock no alcanza (o figura agotado) no bloquea: el producto está en la mano; deja 0 y avisa cuánto faltó', async () => {
      await ponerStock(1)
      const r = await vender('caja', { seLlevaAhora: true, yaPago: true, metodoPago: 'yape', items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad: 3 }] })
      expect(r.statusCode, r.body).toBe(201)
      expect(r.json().faltantes).toEqual([{ producto: 'Cupcakes Artesanal', tamano: null, faltante: 2 }])
      expect(await stockActual()).toBe(0)
    })

    it('sin pagar no se lo puede llevar (400)', async () => {
      const r = await vender('caja', { seLlevaAhora: true, yaPago: false })
      expect(r.statusCode).toBe(400)
      expect(r.json().error).toBe('MOSTRADOR_REQUIERE_PAGO')
    })
  })

  describe('canje', () => {
    it('total 0, sin cobro ni documento, con destino y motivo; descuenta el stock con un movimiento «canje»', async () => {
      await ponerStock(5)
      const r = await vender('caja', { seLlevaAhora: true, canje: { destinoId: influencer, motivo: 'Colaboración de diciembre' } })
      expect(r.statusCode, r.body).toBe(201)
      const p = await pedido(r.json().numero)
      expect(p).toMatchObject({ total: 0, tipo_pedido: 'canje', tipo_documento: 'interna', metodo_pago: null, canje_destino_id: influencer, canje_motivo: 'Colaboración de diciembre' })
      expect(p.subtotal).toBeGreaterThan(0) // el valor a precio de lista queda registrado
      expect(await cobros(p.id)).toEqual([])
      expect(await movimientos(p.id)).toEqual([{ tipo: 'canje', cantidad: -2, faltante: 0, saldo_despues: 3 }])
    })
    it('sin motivo → 400; «Otro» sin detalle → 400; con boleta → 400', async () => {
      expect((await vender('caja', { seLlevaAhora: true, canje: { destinoId: influencer, motivo: '' } })).statusCode).toBe(400)
      const sinDetalle = await vender('caja', { seLlevaAhora: true, canje: { destinoId: otro, motivo: 'Prueba' } })
      expect(sinDetalle.statusCode).toBe(400)
      expect(sinDetalle.json().error).toBe('DETALLE_CANJE_REQUERIDO')
      const conBoleta = await vender('caja', { seLlevaAhora: true, tipoDocumento: 'boleta', canje: { destinoId: influencer, motivo: 'x' } })
      expect(conBoleta.statusCode).toBe(400)
    })
  })

  describe('documento', () => {
    it('boleta sin Mifact configurado: 409 y NO se registra la venta', async () => {
      const antes = numeros.length
      const r = await vender('caja', { seLlevaAhora: true, yaPago: true, metodoPago: 'efectivo', tipoDocumento: 'boleta' })
      expect(r.statusCode).toBe(409)
      expect(r.json().error).toBe('MIFACT_NO_CONFIGURADO')
      expect(numeros.length).toBe(antes)
    })
    it('la pantalla pregunta si hay Mifact para el local y para delivery', async () => {
      const r = await app.inject({ method: 'GET', url: '/api/dashboard/caja/documentos', headers: { 'x-test-perfiles': 'caja', 'x-test-sede': cedros } })
      expect(r.statusCode).toBe(200)
      expect(r.json().horarios).toHaveLength(7)
      expect(r.json().horarios).toContainEqual({ dia: 0, abre: 630, cierra: 1230 })
      expect(r.json()).toMatchObject({
        tienda: { ok: false, razonSocial: 'Corporación Hermanos Loarte S.A.C.' },
        delivery: { ok: false, razonSocial: 'Baker Brothers E.I.R.L.' },
      })
    })
    it('ticket de venta interna de 80 mm', async () => {
      await ponerStock(null)
      const v = await vender('caja', { seLlevaAhora: true, yaPago: true, metodoPago: 'efectivo' })
      const r = await app.inject({ method: 'GET', url: `/api/dashboard/orders/${v.json().numero}/comprobante.pdf?formato=ticket`, headers: { 'x-test-perfiles': 'caja', 'x-test-sede': cedros } })
      expect(r.statusCode).toBe(200)
      expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF')
    })
  })

  describe('cobros', () => {
    it('un encargo por cobrar no deja cobro ni mueve stock; al cobrarlo pasa a pagado', async () => {
      const r = await vender('caja', { cliente: { nombre: `${PREFIJO} Encargo` }, horario: '4pm', yaPago: false })
      expect(r.statusCode, r.body).toBe(201)
      const p = await pedido(r.json().numero)
      expect(p).toMatchObject({ estado: 'confirmed', cliente: `${PREFIJO} Encargo` })
      expect(await cobros(p.id)).toEqual([])
      expect(await movimientos(p.id)).toEqual([])
      const c = await app.inject({
        method: 'POST',
        url: `/api/dashboard/orders/${r.json().numero}/cobros`,
        headers: { 'x-test-perfiles': 'caja', 'x-test-sede': cedros },
        payload: { medio: 'yape' },
      })
      expect(c.statusCode, c.body).toBe(200)
      expect(c.json()).toMatchObject({ estado: 'paid', saldo: 0 })
      expect(await cobros(p.id)).toEqual([{ medio: 'yape', monto: p.total }])
      const otraVez = await app.inject({ method: 'POST', url: `/api/dashboard/orders/${r.json().numero}/cobros`, headers: { 'x-test-perfiles': 'caja', 'x-test-sede': cedros }, payload: { medio: 'yape' } })
      expect(otraVez.statusCode).toBe(409)
    })

    it('orden de mayorista: con total a mano y pagada nace con su cobro; sin total se cobra fijando el total', async () => {
      const crear = (extra: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/api/dashboard/ordenes/mayorista',
          headers: { 'x-test-perfiles': 'ordenes', 'x-test-sede': cedros },
          payload: { cliente: { nombre: `${PREFIJO} Mayorista` }, sedeId: cedros, fechaEntrega: FECHA_ENCARGO, hora: '7:30 am', empanadas: [{ productoId: empanada, tamano: 'Grande', cantidad: 10 }], ...extra },
        })
      const pagada = await crear({ total: 45, cobro: { medio: 'transferencia' } })
      expect(pagada.statusCode, pagada.body).toBe(201)
      numeros.push(pagada.json().numero)
      const p1 = await pedido(pagada.json().numero)
      expect(p1).toMatchObject({ estado: 'paid', total: 45 })
      expect(await cobros(p1.id)).toEqual([{ medio: 'transferencia', monto: 45 }])

      const porCotizar = await crear({})
      numeros.push(porCotizar.json().numero)
      const sinTotal = await app.inject({ method: 'POST', url: `/api/dashboard/orders/${porCotizar.json().numero}/cobros`, headers: { 'x-test-perfiles': 'ordenes', 'x-test-sede': cedros }, payload: { medio: 'efectivo' } })
      expect(sinTotal.statusCode).toBe(409)
      expect(sinTotal.json().error).toBe('TOTAL_POR_DEFINIR')
      const conTotal = await app.inject({ method: 'POST', url: `/api/dashboard/orders/${porCotizar.json().numero}/cobros`, headers: { 'x-test-perfiles': 'ordenes', 'x-test-sede': cedros }, payload: { medio: 'efectivo', total: 50 } })
      expect(conTotal.statusCode, conTotal.body).toBe(200)
      expect(conTotal.json()).toMatchObject({ total: 50, cobrado: 50, estado: 'paid' })
    })
  })

  describe('hoja de producción por área', () => {
    it('Producción imprime la hoja de su área; un área que no existe da 400', async () => {
      const h = { 'x-test-perfiles': 'produccion', 'x-test-sede': cedros }
      const r = await app.inject({ method: 'GET', url: `/api/dashboard/produccion/hoja.pdf?fecha=${FECHA_ENCARGO}&area=empanaderia`, headers: h })
      expect(r.statusCode).toBe(200)
      expect(r.headers['content-disposition']).toContain('empanaderia')
      expect((await app.inject({ method: 'GET', url: `/api/dashboard/produccion/hoja.pdf?fecha=${FECHA_ENCARGO}&area=bodega`, headers: h })).statusCode).toBe(400)
      // y la hoja del día completa, sin acceso al resto de Órdenes
      expect((await app.inject({ method: 'GET', url: `/api/dashboard/ordenes/hoja-del-dia.pdf?fecha=${FECHA_ENCARGO}`, headers: h })).statusCode).toBe(200)
      expect((await app.inject({ method: 'POST', url: '/api/dashboard/ordenes/mayorista', headers: h, payload: {} })).statusCode).toBe(403)
    })
  })
})
