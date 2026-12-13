// Entrega C — caja por local y turno (0064): abrir, cobros ligados al turno, ingresos/egresos, arqueo con diferencia y
// nota, faltantes de stock del turno, entrega al siguiente, historial y cierre impreso. Permisos: Caja trabaja solo con
// la caja de su local y ve solo su turno; Administración ve todos. Contra Postgres real y las rutas reales; solo se
// mockea la verificación del JWT. Usa un local y cuentas temporales y los borra al terminar.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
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

const CAJERA = '77777777-0000-0000-0000-0000000000c1'
const RELEVO = '77777777-0000-0000-0000-0000000000c2'
const ADMIN = '77777777-0000-0000-0000-0000000000a1'

describe.skipIf(!hayBase)('Caja por local y turno (Entrega C)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let sede: string
  let otraSede: string
  let cupcakes: string

  const caja = (id = CAJERA, s?: string) => ({ 'x-test-perfiles': 'caja', 'x-test-id': id, 'x-test-sede': s ?? sede })
  const admin = { 'x-test-perfiles': 'administracion', 'x-test-id': ADMIN }
  const post = (url: string, headers: Record<string, string>, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> })
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers })
  const vender = (headers: Record<string, string>, medio: string, cantidad = 1) =>
    post('/api/dashboard/orders', headers, {
      cliente: null,
      tipoEntrega: 'tienda',
      seLlevaAhora: true,
      fechaEntrega: '2032-04-12',
      items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad }],
      yaPago: true,
      metodoPago: medio,
      sedeId: sede,
    })

  beforeAll(async () => {
    app = await buildApp()
    sede = (await pool.query(`insert into sedes (nombre) values ('Prueba Caja Turnos') returning id`)).rows[0].id
    otraSede = (await pool.query(`insert into sedes (nombre) values ('Prueba Caja Turnos B') returning id`)).rows[0].id
    for (const id of [CAJERA, RELEVO, ADMIN]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre) values
         ($1, 'operador', $3, array['caja'], 'Cajera Prueba'), ($2, 'operador', $3, array['caja'], 'Relevo Prueba'), ($4, 'admin', null, array['administracion'], 'Admin Prueba')
       on conflict (id) do nothing`,
      [CAJERA, RELEVO, sede, ADMIN]
    )
    cupcakes = (await pool.query(`select id from products where slug = 'cupcakes-artesanal'`)).rows[0].id
  })

  afterAll(async () => {
    await pool.query(`delete from order_items where order_id in (select id from orders where sede_id = any($1::uuid[]))`, [[sede, otraSede]])
    await pool.query(`delete from orders where sede_id = any($1::uuid[])`, [[sede, otraSede]])
    // La caja nunca se borra en cascada (on delete restrict) y sus movimientos son inmutables: para limpiar los datos
    // de prueba se apagan los triggers solo en esta transacción (session_replication_role, base local de pruebas).
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local session_replication_role = replica`)
      const turnos = `select id from caja_turnos where sede_id = any($1::uuid[])`
      await c.query(`delete from caja_movimientos where caja_turno_id in (${turnos})`, [[sede, otraSede]])
      await c.query(`delete from cobros where caja_turno_id in (${turnos})`, [[sede, otraSede]])
      await c.query(`delete from stock_movimientos where sede_id = any($1::uuid[])`, [[sede, otraSede]])
      await c.query(`delete from caja_turnos where sede_id = any($1::uuid[])`, [[sede, otraSede]])
      await c.query('commit')
    } finally {
      c.release()
    }
    await pool.query(`delete from usuarios_dashboard where id = any($1::uuid[])`, [[CAJERA, RELEVO, ADMIN]])
    await pool.query(`delete from sedes where id = any($1::uuid[])`, [[sede, otraSede]])
    await pool.query(`delete from auth.users where id = any($1::uuid[])`, [[CAJERA, RELEVO, ADMIN]])
    await pool.query(`delete from customers where nombre = 'Cliente varios' and id not in (select customer_id from orders)`)
    await app.close()
    await pool.end()
  })

  it('sin caja abierta, Caja no puede cobrar (409) y no se registra nada; Administración sí, avisada', async () => {
    const r = await vender(caja(), 'efectivo')
    expect(r.statusCode).toBe(409)
    expect(r.json().error).toBe('CAJA_CERRADA')
    expect((await pool.query(`select count(*)::int n from orders where sede_id = $1`, [sede])).rows[0].n).toBe(0)
    const a = await vender(admin, 'efectivo')
    expect(a.statusCode).toBe(201)
    expect(a.json().sinTurno).toBe(true)
  })

  let turno1 = ''
  it('abrir: número de turno automático, una sola caja abierta por local; Caja abre la de SU local', async () => {
    const r = await post('/api/dashboard/caja/abrir', caja(CAJERA), { efectivoInicial: 150, sedeId: otraSede })
    expect(r.statusCode).toBe(200)
    expect(r.json().turno).toMatchObject({ numeroTurno: 1, efectivoInicial: 150, sedeId: sede, responsable: { nombre: 'Cajera Prueba' } })
    turno1 = r.json().turno.id
    expect((await post('/api/dashboard/caja/abrir', caja(RELEVO), { efectivoInicial: 10 })).json().error).toBe('CAJA_YA_ABIERTA')
  })

  it('cobros, ingresos y egresos quedan en el turno; el efectivo esperado = inicial + efectivo + ingresos − egresos', async () => {
    await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, 10)`, [sede, cupcakes])
    const v1 = await vender(caja(), 'efectivo', 2)
    expect(v1.statusCode).toBe(201)
    const v2 = await vender(caja(), 'yape', 1)
    expect(v2.statusCode).toBe(201)
    const precio = v2.json().total
    expect((await post('/api/dashboard/caja/movimientos', caja(), { tipo: 'egreso', monto: 5, motivo: 'compra de bolsas' })).statusCode).toBe(200)
    expect((await post('/api/dashboard/caja/movimientos', caja(), { tipo: 'egreso', monto: 5, motivo: '' })).statusCode).toBe(400)
    const m = await post('/api/dashboard/caja/movimientos', caja(), { tipo: 'ingreso', monto: 10, motivo: 'sencillo del banco' })
    const t = m.json().turno
    expect(t.ventas).toBe(2)
    expect(t.porMedio.efectivo).toBeCloseTo(precio * 2)
    expect(t.porMedio.yape).toBeCloseTo(precio)
    expect(t.arqueo.find((l: { medio: string }) => l.medio === 'efectivo').esperado).toBeCloseTo(150 + precio * 2 + 10 - 5)
    const vinculados = await pool.query(`select count(*)::int n from cobros where caja_turno_id = $1`, [turno1])
    expect(vinculados.rows[0].n).toBe(2)
    const movs = await pool.query(`select count(*)::int n from stock_movimientos where caja_turno_id = $1 and tipo = 'venta'`, [turno1])
    expect(movs.rows[0].n).toBe(2)
  })

  it('cerrar: hay que contar cada medio; una diferencia exige nota; entrega al siguiente con el efectivo contado', async () => {
    const t = (await get('/api/dashboard/caja', caja())).json().abierto
    const esperado = (medio: string) => t.arqueo.find((l: { medio: string }) => l.medio === medio).esperado
    expect((await post('/api/dashboard/caja/cerrar', caja(), { contado: { efectivo: esperado('efectivo') } })).json()).toMatchObject({ error: 'FALTA_CONTAR', detalle: { medios: ['yape'] } })
    const corto = esperado('efectivo') - 2
    expect((await post('/api/dashboard/caja/cerrar', caja(), { contado: { efectivo: corto, yape: esperado('yape') } })).json().error).toBe('NOTA_REQUERIDA')
    const r = await post('/api/dashboard/caja/cerrar', caja(), { contado: { efectivo: corto, yape: esperado('yape') }, nota: 'faltó un vuelto', entregadoA: RELEVO })
    expect(r.statusCode).toBe(200)
    const ef = r.json().turno.arqueo.find((l: { medio: string }) => l.medio === 'efectivo')
    expect(ef).toMatchObject({ contado: corto, diferencia: -2 })
    expect(r.json().turno.entregadoA.nombre).toBe('Relevo Prueba')
    // El siguiente abre con el efectivo contado como sugerencia; el número de turno sigue.
    const estado = (await get('/api/dashboard/caja', caja(RELEVO))).json()
    expect(estado.abierto).toBeNull()
    expect(estado.sugerenciaInicial).toBeCloseTo(corto)
    const dos = await post('/api/dashboard/caja/abrir', caja(RELEVO), { efectivoInicial: corto })
    expect(dos.json().turno.numeroTurno).toBe(2)
  })

  it('lo que sale sin stock registrado aparece en el cierre del turno y exige nota aunque cuadre la plata', async () => {
    await pool.query(`update stock set cantidad = 1 where sede_id = $1 and product_id = $2`, [sede, cupcakes])
    expect((await vender(caja(RELEVO), 'efectivo', 3)).statusCode).toBe(201)
    const t = (await get('/api/dashboard/caja', caja(RELEVO))).json().abierto
    expect(t.faltantes).toEqual([{ producto: 'Cupcakes Artesanal', tamano: null, faltante: 2 }])
    const contado = Object.fromEntries(t.arqueo.filter((l: { esperado: number }) => l.esperado > 0).map((l: { medio: string; esperado: number }) => [l.medio, l.esperado]))
    expect((await post('/api/dashboard/caja/cerrar', caja(RELEVO), { contado })).json().error).toBe('NOTA_REQUERIDA')
    const r = await post('/api/dashboard/caja/cerrar', caja(RELEVO), { contado, nota: 'se vendieron 2 sin contar' })
    expect(r.statusCode).toBe(200)
    expect(r.json().turno.faltantes).toHaveLength(1)
  })

  it('Caja ve solo su turno: no ve el historial ni turnos de otro local; Administración ve el historial con diferencias', async () => {
    expect((await get('/api/dashboard/caja/turnos?desde=2000-01-01&hasta=2100-01-01', caja())).statusCode).toBe(403)
    const h = await get(`/api/dashboard/caja/turnos?desde=2000-01-01&hasta=2100-01-01&sedeId=${sede}`, admin)
    expect(h.statusCode).toBe(200)
    expect(h.json().map((x: { numeroTurno: number }) => x.numeroTurno)).toEqual([2, 1])
    expect(h.json().find((x: { numeroTurno: number }) => x.numeroTurno === 1)).toMatchObject({ diferencia: -2, nota: 'faltó un vuelto' })
    expect(h.json().find((x: { numeroTurno: number }) => x.numeroTurno === 2).faltantes).toBe(2)
    // De otro local: 403 para Caja.
    expect((await get(`/api/dashboard/caja/turnos/${turno1}`, caja(CAJERA, otraSede))).statusCode).toBe(403)
    expect((await get(`/api/dashboard/caja/turnos/${turno1}`, caja())).statusCode).toBe(200)
    // Administración sin local: tiene que decir cuál.
    expect((await get('/api/dashboard/caja', admin)).statusCode).toBe(400)
    expect((await get(`/api/dashboard/caja?sedeId=${sede}`, admin)).statusCode).toBe(200)
  })

  it('cierre imprimible (80 mm) y permisos de otros perfiles', async () => {
    const pdf = await get(`/api/dashboard/caja/turnos/${turno1}/cierre.pdf`, caja())
    expect(pdf.statusCode).toBe(200)
    expect(pdf.headers['content-type']).toBe('application/pdf')
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF')
    for (const perfil of ['produccion', 'ordenes', 'venta_digital']) {
      expect((await get('/api/dashboard/caja', { 'x-test-perfiles': perfil, 'x-test-id': CAJERA, 'x-test-sede': sede })).statusCode).toBe(403)
    }
    expect((await get('/api/dashboard/caja', {})).statusCode).toBe(401)
  })

  it('el historial de caja nunca se borra en cascada: un local o un turno con caja no se pueden borrar', async () => {
    const turnos = (await pool.query(`select count(*)::int n from caja_turnos where sede_id = $1`, [sede])).rows[0].n
    expect(turnos).toBeGreaterThan(0)
    await expect(pool.query(`delete from sedes where id = $1`, [sede])).rejects.toMatchObject({ code: '23503' })
    const conMov = (await pool.query(`select caja_turno_id from caja_movimientos m join caja_turnos t on t.id = m.caja_turno_id where t.sede_id = $1 limit 1`, [sede])).rows[0]
    if (conMov) await expect(pool.query(`delete from caja_turnos where id = $1`, [conMov.caja_turno_id])).rejects.toThrow()
    expect((await pool.query(`select count(*)::int n from caja_turnos where sede_id = $1`, [sede])).rows[0].n).toBe(turnos)
  })
})
