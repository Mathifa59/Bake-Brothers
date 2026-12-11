// Fase 1 — migraciones 0062 (movimientos de stock), 0063 (documento, canje y cobros) y 0064 (caja por turnos).
// Reglas que sostiene la BASE, probadas con el rol real de la API (app_api). Todo dentro de una transacción que se
// revierte: no deja datos.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { DATABASE_URL_PLACEHOLDER } from './testEnv.js'

const hayBase = !!process.env.DATABASE_URL && process.env.DATABASE_URL !== DATABASE_URL_PLACEHOLDER

describe.skipIf(!hayBase)('Fase 1: movimientos de stock, canje, cobros y caja', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let c: pg.PoolClient
  let t: string, s: string, p: string, o: string, u: string

  // Cada caso en su savepoint: un error esperado no aborta la transacción.
  async function falla(sql: string, params: unknown[] = []): Promise<string> {
    await c.query('savepoint caso')
    try {
      await c.query(sql, params)
    } catch (err) {
      await c.query('rollback to savepoint caso')
      return (err as Error).message
    }
    await c.query('release savepoint caso')
    throw new Error(`Se esperaba un error y no hubo: ${sql}`)
  }
  const stock = async () =>
    (await c.query(`select cantidad, reservado from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [s, p])).rows[0]
  const mov = (tipo: string, cantidad: number, motivo: string | null = null) =>
    c.query(`insert into stock_movimientos (tenant_id, sede_id, product_id, tipo, cantidad, motivo) values ($1,$2,$3,$4,$5,$6) returning saldo_despues, faltante`, [t, s, p, tipo, cantidad, motivo])

  beforeAll(async () => {
    c = await pool.connect()
    await c.query('begin')
    t = (await c.query(`select id from tenants where slug = 'bake-brothers'`)).rows[0].id
    s = (await c.query(`select id from sedes order by nombre limit 1`)).rows[0].id
    p = (await c.query(`select id from products order by nombre limit 1`)).rows[0].id
    u = (await c.query(`select id from auth.users limit 1`)).rows[0].id
    await c.query(`delete from stock where sede_id = $1 and product_id = $2 and product_size_id is null`, [s, p])
    await c.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, 10)`, [s, p])
    const cliente = (await c.query(`insert into customers (tenant_id, nombre) values ($1, 'Prueba Fase 1') returning id`, [t])).rows[0].id
    o = (
      await c.query(
        `insert into orders (tenant_id, numero, customer_id, canal, estado, tipo_entrega, fecha_entrega, horario_entrega, subtotal, total, metodo_pago, sede_id)
         values ($1, 'BB-F1-PRUEBA', $2, 'presencial', 'confirmed', 'tienda', current_date, '10:00 am', 30, 30, 'efectivo', $3) returning id`,
        [t, cliente, s]
      )
    ).rows[0].id
    await c.query('set role app_api')
  })
  afterAll(async () => {
    await c.query('rollback')
    c.release()
    await pool.end()
  })

  it('0062: cada movimiento mueve el saldo; reserva aparte; lo que no alcanza queda como faltante', async () => {
    expect((await mov('entrada_produccion', 5)).rows[0]).toMatchObject({ saldo_despues: 15, faltante: 0 })
    expect((await mov('reserva', 4)).rows[0].saldo_despues).toBe(4)
    expect(await stock()).toEqual({ cantidad: 15, reservado: 4 })
    // Venta de 20 con 15 en stock: saldo 0, el movimiento guarda los 20 y el faltante de 5.
    const venta = (await mov('venta', -20)).rows[0]
    expect(venta).toMatchObject({ saldo_despues: 0, faltante: 5 })
    expect((await mov('liberacion', -9)).rows[0].saldo_despues).toBe(0)
    expect(await stock()).toEqual({ cantidad: 0, reservado: 0 })
    const f = await c.query(`select faltante from stock_faltantes where sede_id = $1 and product_id = $2 and fecha = (now() at time zone 'America/Lima')::date`, [s, p])
    expect(f.rows[0].faltante).toBe(5)
  })

  it('0062: un cambio directo de stock (pantalla Stock, porcionado…) queda como movimiento, sin duplicar el saldo', async () => {
    await c.query(`update stock set cantidad = 7 where sede_id = $1 and product_id = $2 and product_size_id is null`, [s, p])
    expect((await stock()).cantidad).toBe(7)
    const m = await c.query(
      `select tipo, cantidad, motivo, saldo_despues from stock_movimientos where sede_id = $1 and product_id = $2 and motivo = 'cambio directo en stock'`,
      [s, p]
    )
    expect(m.rows[0]).toEqual({ tipo: 'ajuste', cantidad: 7, motivo: 'cambio directo en stock', saldo_despues: 7 })
    expect((await mov('venta', -2)).rows[0].saldo_despues).toBe(5)
    expect((await stock()).cantidad).toBe(5)
  })

  it('0062: un conteo desde la pantalla Stock (sesión del panel) queda como «conteo manual»', async () => {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: '00000000-0000-4000-8000-0000000000f1', role: 'authenticated' })])
    await c.query(`update stock set cantidad = 12 where sede_id = $1 and product_id = $2 and product_size_id is null`, [s, p])
    await c.query(`select set_config('request.jwt.claims', '', true)`)
    const m = await c.query(
      `select tipo, motivo, saldo_despues from stock_movimientos where sede_id = $1 and product_id = $2 and motivo = 'conteo manual'`,
      [s, p]
    )
    expect(m.rows[0]).toEqual({ tipo: 'ajuste', motivo: 'conteo manual', saldo_despues: 12 })
  })

  it('0062: el signo lo decide el tipo, merma y ajuste exigen motivo, y el historial no se edita', async () => {
    expect(await falla(`insert into stock_movimientos (tenant_id, sede_id, product_id, tipo, cantidad) values ($1,$2,$3,'venta',3)`, [t, s, p])).toMatch(/stock_movimientos_signo/)
    expect(await falla(`insert into stock_movimientos (tenant_id, sede_id, product_id, tipo, cantidad) values ($1,$2,$3,'merma',-1)`, [t, s, p])).toMatch(/ajuste_con_motivo/)
    await mov('ajuste', 2, 'conteo físico')
    expect(await falla(`update stock_movimientos set cantidad = 1`)).toMatch(/permission denied|no se editan/)
    expect(await falla(`delete from stock_movimientos`)).toMatch(/permission denied|no se editan/)
  })

  it('0062: un producto sin conteo no cambia (el movimiento queda anotado con saldo nulo)', async () => {
    await c.query('reset role')
    await c.query(`update stock set cantidad = null where sede_id = $1 and product_id = $2 and product_size_id is null`, [s, p])
    await c.query('set role app_api')
    expect((await mov('venta', -1)).rows[0].saldo_despues).toBeNull()
    expect((await stock()).cantidad).toBeNull()
  })

  it('0063: documento y tipo de pedido por defecto; un canje exige total 0, destino de la lista y motivo; «Otro» pide detalle', async () => {
    expect((await c.query(`select tipo_documento, tipo_pedido from orders where id = $1`, [o])).rows[0]).toEqual({ tipo_documento: 'interna', tipo_pedido: 'venta' })
    const destinos = (await c.query(`select nombre, requiere_detalle from canje_destinos where activo order by orden`)).rows
    expect(destinos.map((d) => d.nombre)).toEqual(['Influencer', 'Cortesía', 'Degustación', 'Reposición a cliente', 'Otro'])
    const influencer = (await c.query(`select id from canje_destinos where nombre = 'Influencer'`)).rows[0].id
    const otro = (await c.query(`select id from canje_destinos where nombre = 'Otro'`)).rows[0].id
    expect(await falla(`update orders set tipo_pedido = 'canje' where id = $1`, [o])).toMatch(/orders_canje_completo/)
    const canje = `update orders set tipo_pedido = 'canje', total = 0, subtotal = 0, metodo_pago = null, canje_destino_id = $2, canje_destino_detalle = $3, canje_motivo = $4 where id = $1`
    expect(await falla(canje, [o, influencer, null, null])).toMatch(/orders_canje_completo/)
    expect(await falla(canje, [o, otro, null, 'feria'])).toMatch(/pide un detalle/)
    await c.query('savepoint canje')
    await c.query(canje, [o, influencer, 'se ignora', 'colaboración de diciembre'])
    expect((await c.query(`select canje_destino_detalle from orders where id = $1`, [o])).rows[0].canje_destino_detalle).toBeNull()
    await c.query(canje, [o, otro, 'feria del colegio', 'degustación en la feria'])
    await c.query('rollback to savepoint canje')
    expect(await falla(`delete from canje_destinos where id = $1`, [otro])).toMatch(/permission denied|no se borra/)
  })

  it('0063: un cobro no se borra ni se edita; se anula una sola vez, con motivo', async () => {
    const id = (await c.query(`insert into cobros (tenant_id, order_id, medio, monto) values ($1,$2,'efectivo',12.5) returning id`, [t, o])).rows[0].id
    expect(await falla(`delete from cobros where id = $1`, [id])).toMatch(/permission denied|no se borra/)
    expect(await falla(`update cobros set monto = 1 where id = $1`, [id])).toMatch(/solo se puede anular/)
    expect(await falla(`update cobros set anulado = true where id = $1`, [id])).toMatch(/anulacion_completa/)
    await c.query(`update cobros set anulado = true, anulado_en = now(), anulado_motivo = 'error de cobro' where id = $1`, [id])
    expect(await falla(`update cobros set anulado_motivo = 'otro' where id = $1`, [id])).toMatch(/solo se puede anular/)
  })

  it('0064: una caja abierta por local; cobros y movimientos solo en turno abierto; un turno cerrado no se edita', async () => {
    const turno = (
      await c.query(
        `insert into caja_turnos (tenant_id, sede_id, numero_turno, fecha, responsable_id, efectivo_inicial) values ($1,$2,1,current_date,$3,150) returning id`,
        [t, s, u]
      )
    ).rows[0].id
    expect(
      await falla(`insert into caja_turnos (tenant_id, sede_id, numero_turno, fecha, responsable_id, efectivo_inicial) values ($1,$2,2,current_date,$3,0)`, [t, s, u])
    ).toMatch(/caja_un_turno_abierto/)
    await c.query(`insert into caja_movimientos (tenant_id, caja_turno_id, tipo, monto, motivo) values ($1,$2,'egreso',20,'compra de bolsas')`, [t, turno])
    await c.query(`insert into cobros (tenant_id, order_id, medio, monto, caja_turno_id) values ($1,$2,'yape',30,$3)`, [t, o, turno])
    expect(await falla(`update caja_turnos set cerrado_en = now() where id = $1`, [turno])).toMatch(/cierre_completo/)
    await c.query(
      `update caja_turnos set cerrado_en = now(), cerrado_por = $2, arqueo = '[{"medio":"efectivo","esperado":130,"contado":128,"diferencia":-2}]' where id = $1`,
      [turno, u]
    )
    expect(await falla(`insert into caja_movimientos (tenant_id, caja_turno_id, tipo, monto, motivo) values ($1,$2,'ingreso',5,'x')`, [t, turno])).toMatch(/cerrado/)
    expect(await falla(`insert into cobros (tenant_id, order_id, medio, monto, caja_turno_id) values ($1,$2,'efectivo',5,$3)`, [t, o, turno])).toMatch(/cerrado/)
    expect(await falla(`update caja_turnos set nota_cierre = 'x' where id = $1`, [turno])).toMatch(/no se edita/)
    expect(await falla(`delete from caja_turnos where id = $1`, [turno])).toMatch(/permission denied|no se borra/)
  })

  it('0064: el número de turno lo pone la base: 1, 2, 3… por local y día de Lima (lo que se mande se ignora)', async () => {
    const cerrar = (id: string) =>
      c.query(`update caja_turnos set cerrado_en = now(), cerrado_por = $2, arqueo = '[]' where id = $1`, [id, u])
    const abrir = async (sede: string, fecha: string, numero: number | null = null) =>
      (
        await c.query(
          `insert into caja_turnos (tenant_id, sede_id, numero_turno, fecha, responsable_id, efectivo_inicial)
           values ($1,$2,$3,$4,$5,0) returning id, numero_turno`,
          [t, sede, numero, fecha, u]
        )
      ).rows[0] as { id: string; numero_turno: number }

    const a = await abrir(s, '2030-01-15')
    expect(a.numero_turno).toBe(1)
    await cerrar(a.id)
    const b = await abrir(s, '2030-01-15', 7) // el 7 se ignora
    expect(b.numero_turno).toBe(2)
    await cerrar(b.id)
    const c3 = await abrir(s, '2030-01-15')
    expect(c3.numero_turno).toBe(3)
    await cerrar(c3.id)
    const d = await abrir(s, '2030-01-16')
    expect(d.numero_turno).toBe(1) // otro día vuelve a empezar
    await cerrar(d.id)

    await c.query('reset role')
    const otra = (await c.query(`insert into sedes (nombre) values ('Local de prueba turnos') returning id`)).rows[0].id
    await c.query('set role app_api')
    expect((await abrir(otra, '2030-01-15')).numero_turno).toBe(1) // cada local cuenta aparte

    // Sin fecha, toma el día de Lima.
    const sinFecha = await c.query(
      `insert into caja_turnos (tenant_id, sede_id, responsable_id, efectivo_inicial) values ($1,$2,$3,0)
       returning fecha = (now() at time zone 'America/Lima')::date as es_lima, numero_turno`,
      [t, s, u]
    )
    expect(sinFecha.rows[0].es_lima).toBe(true)
    expect(sinFecha.rows[0].numero_turno).toBeGreaterThanOrEqual(1)
  })

  it('aunque alguien tenga permisos totales (dueño de la base), los triggers impiden borrar o editar el historial', async () => {
    await c.query('reset role')
    expect(await falla(`delete from stock_movimientos`)).toMatch(/no se editan/)
    expect(await falla(`delete from cobros`)).toMatch(/no se borra/)
    expect(await falla(`delete from caja_turnos`)).toMatch(/no se borra/)
    expect(await falla(`delete from caja_movimientos`)).toMatch(/no se edita/)
    expect(await falla(`delete from canje_destinos`)).toMatch(/no se borra/)
    await c.query('set role app_api')
  })

  it('el panel no tiene ningún permiso sobre las tablas nuevas y Métricas excluye el canje', async () => {
    await c.query('reset role')
    const permisos = await c.query(
      `select count(*)::int as n from information_schema.role_table_grants
        where grantee in ('anon','authenticated') and table_name in ('stock_movimientos','cobros','caja_turnos','caja_movimientos')`
    )
    expect(permisos.rows[0].n).toBe(0)
    const metricas = await c.query(`select count(*)::int as n from pg_proc where proname like 'metricas_%' and prosrc like '%tipo_pedido <> ''canje''%'`)
    expect(metricas.rows[0].n).toBe(4)
    await c.query('set role app_api')
  })
})
