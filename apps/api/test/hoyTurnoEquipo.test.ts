// Fase 2, D1 — «Hoy» (0069/0070): turno del equipo (iniciar, líder, puestos, prioridades, pendientes, relevo y recibir),
// el enganche con la caja (un Encargado que abre la caja abre el turno; cerrar la caja no lo cierra), quién puede editar,
// «Qué sale hoy» con destino y hora, las reservas de las salidas a calle y el aviso de faltantes.
// Contra Postgres real y las rutas reales; solo se mockea la verificación del JWT. Local y cuentas temporales.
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
    req.operador = {
      id: req.headers['x-test-id'],
      rol: lista.includes('administracion') ? 'admin' : 'operador',
      sedeId: req.headers['x-test-sede'] ?? null,
      perfiles: lista,
      esEncargado: req.headers['x-test-encargado'] === '1',
    }
  },
}))

const { buildApp } = await import('../src/app.js')

const LIDER = '77777777-0000-0000-0000-0000000000e1'
const CAJERA = '77777777-0000-0000-0000-0000000000e2'
const RELEVO = '77777777-0000-0000-0000-0000000000e3'
const ADMIN = '77777777-0000-0000-0000-0000000000e4'
const LUNES = '2032-04-12'

describe.skipIf(!hayBase)('Hoy: turno del equipo y qué sale (Fase 2, D1)', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  let app: Awaited<ReturnType<typeof buildApp>>
  let sede = ''
  let cupcakes = ''
  let calle = ''
  const hoy = fechaLimaISO(new Date())

  const h = (id: string, perfiles: string, encargado = false): Record<string, string> => ({
    'x-test-perfiles': perfiles,
    'x-test-id': id,
    'x-test-sede': sede,
    ...(encargado ? { 'x-test-encargado': '1' } : {}),
  })
  const lider = () => h(LIDER, 'caja', true)
  const cajera = () => h(CAJERA, 'caja')
  const relevo = () => h(RELEVO, 'caja', true)
  const admin = { 'x-test-perfiles': 'administracion', 'x-test-id': ADMIN }
  const post = (url: string, headers: Record<string, string>, payload: unknown = {}) => app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> })
  const get = (url: string, headers: Record<string, string>) => app.inject({ method: 'GET', url, headers })
  const hoyDe = async (headers: Record<string, string>, extra = '') => (await get(`/api/dashboard/hoy?sedeId=${sede}${extra}`, headers)).json()

  beforeAll(async () => {
    app = await buildApp()
    sede = (await pool.query(`insert into sedes (nombre) values ('Prueba Hoy') returning id`)).rows[0].id
    for (const id of [LIDER, CAJERA, RELEVO, ADMIN]) await pool.query(`insert into auth.users (id) values ($1) on conflict do nothing`, [id])
    await pool.query(
      `insert into usuarios_dashboard (id, rol, sede_id, perfiles, nombre, es_encargado) values
         ($1, 'operador', $5, array['caja'], 'Líder Hoy', true), ($2, 'operador', $5, array['caja'], 'Cajera Hoy', false),
         ($3, 'operador', $5, array['caja'], 'Relevo Hoy', true), ($4, 'admin', null, array['administracion'], 'Admin Hoy', false)
       on conflict (id) do nothing`,
      [LIDER, CAJERA, RELEVO, ADMIN, sede]
    )
    cupcakes = (await pool.query(`select id from products where slug = 'cupcakes-artesanal'`)).rows[0].id
    calle = (await pool.query(`select id from unidades_negocio where codigo = 'calle'`)).rows[0].id
  })

  afterAll(async () => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`set local session_replication_role = replica`)
      const turnos = `select id from turnos_equipo where sede_id = $1`
      await c.query(`delete from turnos_equipo_pendientes where sede_id = $1`, [sede])
      await c.query(`delete from turnos_equipo_prioridades where turno_id in (${turnos})`, [sede])
      await c.query(`delete from turnos_equipo_puestos where turno_id in (${turnos})`, [sede])
      await c.query(`delete from turnos_equipo where sede_id = $1`, [sede])
      await c.query(`delete from caja_movimientos where caja_turno_id in (select id from caja_turnos where sede_id = $1)`, [sede])
      await c.query(`delete from cobros where order_id in (select id from orders where sede_id = $1)`, [sede])
      await c.query(`delete from stock_movimientos where sede_id = $1`, [sede])
      await c.query(`delete from caja_turnos where sede_id = $1`, [sede])
      await c.query(`delete from order_items where order_id in (select id from orders where sede_id = $1)`, [sede])
      await c.query(`delete from orders where sede_id = $1`, [sede])
      await c.query(`delete from salidas_unidad_items where salida_id in (select id from salidas_unidad where sede_id = $1)`, [sede])
      await c.query(`delete from salidas_unidad where sede_id = $1`, [sede])
      await c.query(`delete from produccion_dia where sede_id = $1`, [sede])
      await c.query(`delete from plan_vitrina where sede_id = $1`, [sede])
      await c.query(`delete from stock where sede_id = $1`, [sede])
      await c.query(`delete from puestos_turno where nombre = 'Reparto prueba'`)
      await c.query('commit')
    } finally {
      c.release()
    }
    await pool.query(`delete from usuarios_dashboard where id = any($1::uuid[])`, [[LIDER, CAJERA, RELEVO, ADMIN]])
    await pool.query(`delete from sedes where id = $1`, [sede])
    await pool.query(`delete from auth.users where id = any($1::uuid[])`, [[LIDER, CAJERA, RELEVO, ADMIN]])
    await pool.query(`delete from customers where nombre = 'Cliente varios' and id not in (select customer_id from orders)`)
    await app.close()
    await pool.end()
  })

  describe('turno del equipo', () => {
    it('sin sesión no entra; sin turno, Hoy lo dice y solo un Encargado o Administración puede iniciarlo', async () => {
      expect((await app.inject({ method: 'GET', url: '/api/dashboard/hoy' })).statusCode).toBe(401)
      const vacio = await hoyDe(cajera())
      expect(vacio).toMatchObject({ turno: null, fecha: hoy, sede: { id: sede }, permisos: { editar: false, iniciar: false } })
      expect((await hoyDe(lider())).permisos.iniciar).toBe(true)
      const r = await post('/api/dashboard/hoy/iniciar', cajera())
      expect(r.statusCode).toBe(403)
      expect(r.json().error).toBe('SOLO_ENCARGADO')
    })

    let turno1 = ''
    it('el Encargado inicia el turno 1 y queda de líder; no se abren dos a la vez', async () => {
      const r = await post('/api/dashboard/hoy/iniciar', lider())
      expect(r.statusCode).toBe(200)
      expect(r.json().turno).toMatchObject({ numeroTurno: 1, lider: { id: LIDER, nombre: 'Líder Hoy' }, cerradoEn: null })
      turno1 = r.json().turno.id
      expect((await post('/api/dashboard/hoy/iniciar', relevo())).json().error).toBe('TURNO_YA_ABIERTO')
    })

    it('el líder asigna puestos, prioridades ordenables y pendientes; cada persona ve arriba lo suyo', async () => {
      const datos = await hoyDe(lider())
      expect(datos.permisos.editar).toBe(true)
      const puestoCaja = datos.puestos.find((p: { nombre: string }) => p.nombre === 'Caja')
      expect(datos.puestos.map((p: { nombre: string }) => p.nombre)).toEqual(expect.arrayContaining(['Caja', 'Atención', 'Empanadería', 'Pastelería', 'Empaque', 'Despacho']))
      expect((await post('/api/dashboard/hoy/puestos', lider(), { usuarioId: CAJERA, puestoId: puestoCaja.id })).statusCode).toBe(200)
      for (const texto of ['Cajas mix para las 7:30', 'Revisar vitrina']) expect((await post('/api/dashboard/hoy/prioridades', lider(), { texto })).statusCode).toBe(200)
      const p1 = (await hoyDe(lider())).prioridades[0]
      await post(`/api/dashboard/hoy/prioridades/${p1.id}`, lider(), { mover: 'abajo' })
      expect((await hoyDe(lider())).prioridades.map((p: { texto: string }) => p.texto)).toEqual(['Revisar vitrina', 'Cajas mix para las 7:30'])
      await post('/api/dashboard/hoy/pendientes', lider(), { texto: 'Contar empanadas', responsableId: CAJERA })
      await post('/api/dashboard/hoy/pendientes', lider(), { texto: 'Llamar al proveedor' })

      const mio = (await hoyDe(cajera())).mio
      expect(mio.puestos).toEqual(['Caja'])
      expect(mio.pendientes.map((p: { texto: string }) => p.texto)).toEqual(['Contar empanadas'])
    })

    it('solo el líder y Administración editan; la responsable solo puede marcar su pendiente', async () => {
      expect((await post('/api/dashboard/hoy/prioridades', cajera(), { texto: 'x' })).json().error).toBe('SOLO_LIDER')
      expect((await post('/api/dashboard/hoy/prioridades', relevo(), { texto: 'x' })).json().error).toBe('SOLO_LIDER')
      expect((await post('/api/dashboard/hoy/prioridades', admin, { sedeId: sede, texto: 'Desde administración' })).statusCode).toBe(200)
      const pend = (await hoyDe(cajera())).pendientes
      const suyo = pend.find((p: { texto: string }) => p.texto === 'Contar empanadas')
      const ajeno = pend.find((p: { texto: string }) => p.texto === 'Llamar al proveedor')
      expect((await post(`/api/dashboard/hoy/pendientes/${ajeno.id}`, cajera(), { hecho: true })).json().error).toBe('SOLO_LIDER')
      expect((await post(`/api/dashboard/hoy/pendientes/${suyo.id}`, cajera(), { quitar: true })).json().error).toBe('SOLO_LIDER')
      expect((await post(`/api/dashboard/hoy/pendientes/${suyo.id}`, cajera(), { hecho: true })).statusCode).toBe(200)
      expect((await hoyDe(cajera())).mio.pendientes).toEqual([])
    })

    it('relevo: cerrar pide nota; cerrado ya no se edita', async () => {
      expect((await post('/api/dashboard/hoy/cerrar', lider(), { nota: '  ' })).json().error).toBe('NOTA_REQUERIDA')
      expect((await post('/api/dashboard/hoy/cerrar', lider(), { nota: 'Faltó llamar al proveedor' })).statusCode).toBe(200)
      expect((await post('/api/dashboard/hoy/prioridades', lider(), { texto: 'tarde' })).json().error).toBe('SIN_TURNO_ABIERTO')
      const datos = await hoyDe(cajera())
      expect(datos.turno).toMatchObject({ id: turno1, notaRelevo: 'Faltó llamar al proveedor', cerradoPor: 'Líder Hoy' })
      expect(datos.porRecibir).toMatchObject({ id: turno1 })
    })

    it('un Encargado que abre la caja abre el turno 2; los pendientes sin terminar pasan; recibe el turno; cerrar la caja no lo cierra', async () => {
      const caja = await post('/api/dashboard/caja/abrir', relevo(), { efectivoInicial: 50 })
      expect(caja.statusCode).toBe(200)
      const datos = await hoyDe(relevo())
      expect(datos.turno).toMatchObject({ numeroTurno: 2, lider: { id: RELEVO }, cajaTurnoId: caja.json().turno.id, cerradoEn: null })
      expect(datos.pendientes.map((p: { texto: string; deTurnoAnterior: boolean }) => [p.texto, p.deTurnoAnterior])).toEqual([['Llamar al proveedor', true]])
      expect(datos.permisos.recibir).toBe(true)
      // El líder anterior ya no edita el turno nuevo.
      expect((await post('/api/dashboard/hoy/prioridades', lider(), { texto: 'x' })).json().error).toBe('SOLO_LIDER')

      const r = await post('/api/dashboard/hoy/recibir', relevo())
      expect(r.statusCode).toBe(200)
      expect(r.json().turno).toMatchObject({ id: turno1, recibidoPor: 'Relevo Hoy' })
      expect(r.json().turno.recibidoEn).toBeTruthy()
      expect((await post('/api/dashboard/hoy/recibir', relevo())).json().error).toBe('NADA_POR_RECIBIR')

      const t = (await get('/api/dashboard/caja', relevo())).json().abierto
      const contado = Object.fromEntries(t.arqueo.map((l: { medio: string; esperado: number }) => [l.medio, l.esperado]))
      expect((await post('/api/dashboard/caja/cerrar', relevo(), { contado })).statusCode).toBe(200)
      expect((await hoyDe(relevo())).turno).toMatchObject({ numeroTurno: 2, cerradoEn: null })
      const delDia = (await hoyDe(relevo())).turnosDelDia
      expect(delDia.map((x: { numeroTurno: number }) => x.numeroTurno)).toEqual([1, 2])
    })

    it('un Encargado que abre la caja con un turno del equipo ya abierto no abre otro', async () => {
      const antes = (await pool.query(`select count(*)::int n from turnos_equipo where sede_id = $1`, [sede])).rows[0].n
      expect((await post('/api/dashboard/caja/abrir', lider(), { efectivoInicial: 10 })).statusCode).toBe(200)
      expect((await pool.query(`select count(*)::int n from turnos_equipo where sede_id = $1`, [sede])).rows[0].n).toBe(antes)
    })

    it('una cuenta solo de Caja ve solo el día de hoy; Administración elige la fecha', async () => {
      expect((await hoyDe(cajera(), `&fecha=${LUNES}`)).fecha).toBe(hoy)
      expect((await hoyDe(admin, `&fecha=${LUNES}`)).fecha).toBe(LUNES)
    })

    it('la lista de puestos la edita solo Administración', async () => {
      expect((await post('/api/dashboard/puestos', lider(), { nombre: 'Reparto prueba' })).statusCode).toBe(403)
      const r = await post('/api/dashboard/puestos', admin, { nombre: 'Reparto prueba' })
      expect(r.statusCode).toBe(200)
      expect((await post('/api/dashboard/puestos', admin, { nombre: 'reparto prueba' })).json().error).toBe('PUESTO_REPETIDO')
      expect((await post('/api/dashboard/puestos', admin, { id: r.json().puesto.id, activo: false })).json().puesto.activo).toBe(false)
      // Oculto no se pierde: sigue en la lista completa y escribirlo de nuevo lo vuelve a mostrar (no da «repetido»).
      const todos = (await app.inject({ method: 'GET', url: '/api/dashboard/puestos', headers: admin })).json().puestos
      expect(todos.find((p: { id: string }) => p.id === r.json().puesto.id).activo).toBe(false)
      const otraVez = await post('/api/dashboard/puestos', admin, { nombre: 'REPARTO PRUEBA' })
      expect(otraVez.statusCode).toBe(200)
      expect(otraVez.json().puesto).toEqual(expect.objectContaining({ id: r.json().puesto.id, activo: true }))
    })
  })

  describe('qué sale hoy, reservas por destino y faltantes', () => {
    let salida = ''
    let encargo = ''

    it('cada salida con su destino y su hora, ordenadas; sin hora al final', async () => {
      await pool.query(`insert into plan_vitrina (sede_id, product_id, cantidad, hora_salida) values ($1, $2, 2, '8:40 am')`, [sede, cupcakes])
      const s = await post('/api/dashboard/unidades/salidas', admin, {
        unidadId: calle,
        sedeId: sede,
        fecha: LUNES,
        horaSalida: '9:00 am',
        items: [{ productId: cupcakes, cantidad: 4 }],
      })
      expect(s.statusCode).toBe(201)
      salida = s.json().id
      expect((await post('/api/dashboard/unidades/salidas', admin, { unidadId: calle, sedeId: sede, fecha: LUNES, horaSalida: 'cuando sea', items: [{ productId: cupcakes, cantidad: 1 }] })).statusCode).toBe(400)
      const e = await post('/api/dashboard/orders', admin, {
        cliente: null,
        tipoEntrega: 'tienda',
        fechaEntrega: LUNES,
        horario: '10:00 am',
        items: [{ tipo: 'producto', productoId: 'cupcakes-artesanal', cantidad: 3 }],
        yaPago: false,
        sedeId: sede,
      })
      expect(e.statusCode, e.body).toBe(201)
      encargo = e.json().numero
      // El conteo se empieza en 0 después de tomar el encargo (con 0 la venta lo daría por agotado).
      await pool.query(`insert into stock (sede_id, product_id, disponible, cantidad) values ($1, $2, true, 0)`, [sede, cupcakes])
      const sinHora = await post('/api/dashboard/unidades/salidas', admin, { unidadId: calle, sedeId: sede, fecha: LUNES, items: [{ productId: cupcakes, cantidad: 2 }] })
      expect(sinHora.statusCode).toBe(201)

      const { queSale, faltantes } = await hoyDe(admin, `&fecha=${LUNES}`)
      expect(queSale.filas.map((f: { hora: string | null; destino: string; cantidad: number }) => [f.hora, f.destino, f.cantidad])).toEqual([
        ['8:40 am', 'vitrina', 2],
        ['9:00 am', 'ruta', 4],
        ['10:00 am', 'encargo', 3],
        [null, 'ruta', 2],
      ])
      expect(queSale.stock).toEqual([expect.objectContaining({ productId: cupcakes, producido: null, encargo: 3, ruta: 6, vitrinaPlan: 2, paraTienda: 2 })])
      expect(faltantes).toEqual([])

      const pdf = await get(`/api/dashboard/hoy/que-sale.pdf?sedeId=${sede}&fecha=${LUNES}`, admin)
      expect(pdf.statusCode).toBe(200)
      expect(pdf.headers['content-type']).toContain('application/pdf')
      expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF')
    })

    it('al marcar lo producido se reservan encargos y salidas a calle por hora; si no alcanza, «Faltan N de X para las HH:MM»', async () => {
      const r = await post('/api/dashboard/produccion/producido', admin, { fecha: LUNES, sedeId: sede, productId: cupcakes, tamano: null, cantidadProducida: 6 })
      expect(r.statusCode).toBe(200)
      const ruta = await pool.query(
        `select coalesce(sum(cantidad), 0)::int n from stock_movimientos where referencia_tipo = 'salida_unidad' and referencia_id = $1 and tipo in ('reserva','liberacion')`,
        [salida]
      )
      expect(ruta.rows[0].n).toBe(4)
      const datos = await hoyDe(admin, `&fecha=${LUNES}`)
      // 6 producidos: 4 a la ruta de las 9:00, 2 al encargo de las 10:00 (le falta 1) y 0 a la ruta sin hora (le faltan 2).
      expect(datos.reservas[0]).toMatchObject({ porDestino: { ruta: 4, encargo: 2, mayorista: 0 }, paraVender: 0 })
      expect(datos.faltantes).toEqual([expect.objectContaining({ faltan: 3, hora: '10:00', texto: expect.stringMatching(/^Faltan 3 de .+ para las 10:00 am$/) })])
      expect(datos.queSale.stock[0]).toMatchObject({ producido: 6, paraTienda: 0 })
      expect((await get(`/api/dashboard/produccion/plan?fecha=${LUNES}&sedeId=${sede}`, admin)).json().faltantes).toHaveLength(1)
    })

    it('cuando la salida sale de verdad se libera su reserva (no se descuenta dos veces); anularla también libera', async () => {
      const item = (await pool.query(`select id from salidas_unidad_items where salida_id = $1`, [salida])).rows[0].id
      expect((await post(`/api/dashboard/unidades/salidas/${salida}/salio`, admin, { items: [{ itemId: item, cantidadSalio: 4 }] })).statusCode).toBe(200)
      const st = (await pool.query(`select cantidad, reservado from stock where sede_id = $1 and product_id = $2`, [sede, cupcakes])).rows[0]
      expect(st).toMatchObject({ cantidad: 2, reservado: 2 }) // 6 − 4 que salieron; queda reservado el encargo
      const ruta = await pool.query(
        `select coalesce(sum(cantidad), 0)::int n from stock_movimientos where referencia_tipo = 'salida_unidad' and referencia_id = $1 and tipo in ('reserva','liberacion')`,
        [salida]
      )
      expect(ruta.rows[0].n).toBe(0)

      // La ruta sin hora: se reserva al producir más y se libera al anularla.
      await post('/api/dashboard/produccion/producido', admin, { fecha: LUNES, sedeId: sede, productId: cupcakes, tamano: null, cantidadProducida: 9 })
      const otra = (await pool.query(`select id from salidas_unidad where sede_id = $1 and estado = 'planificada'`, [sede])).rows[0].id
      const reservadaOtra = async () =>
        (
          await pool.query(
            `select coalesce(sum(cantidad), 0)::int n from stock_movimientos where referencia_tipo = 'salida_unidad' and referencia_id = $1 and tipo in ('reserva','liberacion')`,
            [otra]
          )
        ).rows[0].n
      expect(await reservadaOtra()).toBe(2)
      // Editarla después de marcar lo producido (cambiar la hora) no le quita lo apartado: se suelta y se vuelve a apartar.
      const editar = await app.inject({ method: 'PATCH', url: `/api/dashboard/unidades/salidas/${otra}`, headers: admin, payload: { horaSalida: '6:00 pm', items: [{ productId: cupcakes, cantidad: 2 }] } })
      expect(editar.statusCode, editar.body).toBe(200)
      expect(await reservadaOtra()).toBe(2)
      // Una salida nueva planificada después de producir también se aparta en el momento (si alcanza: se produce 1 más).
      await post('/api/dashboard/produccion/producido', admin, { fecha: LUNES, sedeId: sede, productId: cupcakes, tamano: null, cantidadProducida: 10 })
      const nueva = await post('/api/dashboard/unidades/salidas', admin, { unidadId: calle, sedeId: sede, fecha: LUNES, horaSalida: '7:00 pm', items: [{ productId: cupcakes, cantidad: 1 }] })
      expect(nueva.statusCode).toBe(201)
      const reservadaNueva = (
        await pool.query(
          `select coalesce(sum(cantidad), 0)::int n from stock_movimientos where referencia_tipo = 'salida_unidad' and referencia_id = $1 and tipo in ('reserva','liberacion')`,
          [nueva.json().id]
        )
      ).rows[0].n
      expect(reservadaNueva).toBe(1)
      expect((await post(`/api/dashboard/unidades/salidas/${nueva.json().id}/anular`, admin)).statusCode).toBe(200)
      expect((await post(`/api/dashboard/unidades/salidas/${otra}/anular`, admin)).statusCode).toBe(200)
      expect(await reservadaOtra()).toBe(0)
      expect((await hoyDe(admin, `&fecha=${LUNES}`)).reservas[0].porDestino).toMatchObject({ encargo: 3, ruta: 0 })
      expect(encargo).toMatch(/^BB-/)
    })
  })
})
