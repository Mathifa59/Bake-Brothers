#!/usr/bin/env node
/**
 * Copia de seguridad de la base real, y prueba de que se puede restaurar.
 *
 *   node scripts/respaldo-base.mjs                       hace la copia y la prueba
 *   node scripts/respaldo-base.mjs --solo-probar <dump>  solo prueba una copia que ya existe
 *
 * Necesita Docker encendido y la conexión en BakeBrothers-datos-privados/respaldo.env (fuera del repo), una línea:
 *   DATABASE_URL_RESPALDO=postgresql://postgres.<ref>:<contraseña>@<host del Session pooler>:5432/postgres
 * (Supabase → Connect → Session pooler). La contraseña no sale en pantalla ni queda guardada en Docker.
 *
 * La base real solo se LEE. La prueba restaura en el Postgres del contenedor «bb-respaldo-…», que no abre puertos y
 * guarda sus datos en memoria: al apagarse (siempre, al terminar) no queda nada. La copia trae datos de clientes y
 * los accesos del equipo: no sale de la carpeta privada.
 * No incluye los archivos de Supabase Storage (fotos del catálogo y adjuntos de WhatsApp).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const IMAGEN = 'pgvector/pgvector:pg17' // el mismo Postgres que Supabase (17), con la extensión vector
const ESQUEMAS = ['public', 'auth', 'supabase_migrations']
const VAR = 'DATABASE_URL_RESPALDO'
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const privada = process.env.BB_CARPETA_PRIVADA ?? path.resolve(repo, '..', 'BakeBrothers-datos-privados')
const archivoEnv = path.join(privada, 'respaldo.env')
const respaldos = path.join(privada, 'respaldos')
// El contenedor queda unido a una carpeta al crearse: uno por carpeta.
const CONTENEDOR = `bb-respaldo-${createHash('sha1').update(respaldos.toLowerCase()).digest('hex').slice(0, 6)}`

const limpiar = (t) => String(t ?? '').replace(/postgres(ql)?:\/\/\S+/g, '[conexión oculta]')

function docker(args, { input, tolerar } = {}) {
  const r = spawnSync('docker', args, { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (r.error) throw new Error('No se pudo usar Docker. ¿Está instalado?')
  if (r.status !== 0 && !tolerar) throw new Error(r.stderr || r.stdout || `docker ${args[0]} falló`)
  return r
}
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const local = ['-h', '127.0.0.1', '-U', 'postgres']
const psql = (sql, tolerar) =>
  docker(['exec', '-i', CONTENEDOR, 'psql', ...local, '-X', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, tolerar })
/** Una orden contra la base real: la conexión entra solo en este proceso, no en la configuración del contenedor. */
const contraLaReal = (orden, input) =>
  docker(['exec', '-i', '--env-file', archivoEnv, '-e', 'PGCONNECT_TIMEOUT=20', CONTENEDOR, 'sh', '-c', orden], { input })

function encender() {
  if (docker(['info'], { tolerar: true }).status !== 0) throw new Error('Docker no responde. Abre Docker Desktop y repite.')
  mkdirSync(respaldos, { recursive: true })
  const existe = docker(['ps', '-a', '--filter', `name=^${CONTENEDOR}$`, '--format', '{{.State}}']).stdout.trim()
  if (existe === 'running') throw new Error(`El contenedor ${CONTENEDOR} ya está encendido: hay otra copia en curso. Si no la hay: docker stop ${CONTENEDOR}`)
  if (existe) docker(['start', CONTENEDOR])
  else
    docker([
      'run', '-d', '--name', CONTENEDOR, '--tmpfs', '/var/lib/postgresql/data', '-v', `${respaldos}:/respaldos`,
      '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGEN, 'postgres', '-c', 'listen_addresses=127.0.0.1',
    ])
  for (let i = 0; psql('select 1', true).status !== 0; i++) {
    if (i > 60) throw new Error('El Postgres de prueba no arrancó.')
    dormir(1000)
  }
}

/** «tabla|filas» de cada tabla de los esquemas copiados, contadas de verdad (no estimadas). */
const SQL_CONTEO = `select format('%I.%I', schemaname, tablename) || '|' ||
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', schemaname, tablename), false, true, '')))[1]::text
  from pg_tables where schemaname in (${ESQUEMAS.map((e) => `'${e}'`).join(',')}) order by 1;`
const aMapa = (t) =>
  Object.fromEntries(t.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('|')).map(([a, n]) => [a, Number(n)]))

function revisarConexion() {
  if (!existsSync(archivoEnv)) throw new Error(`Falta ${archivoEnv} con una línea ${VAR}=… (Supabase → Connect → Session pooler).`)
  if (!new RegExp(`^${VAR}=postgres(ql)?://`, 'm').test(readFileSync(archivoEnv, 'utf8'))) {
    throw new Error(`${archivoEnv} no trae una línea ${VAR}=…`)
  }
}

function copiar() {
  const sello = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const carpeta = path.join(respaldos, sello)
  mkdirSync(carpeta)
  console.log('Copiando la base…')
  contraLaReal(`pg_dump "$${VAR}" -Fc --no-owner ${ESQUEMAS.map((e) => `-n ${e}`).join(' ')} -f /respaldos/${sello}/base.parcial`)
  const conteo = aMapa(contraLaReal(`psql "$${VAR}" -X -At -v ON_ERROR_STOP=1`, SQL_CONTEO).stdout)
  const dump = path.join(carpeta, 'base.dump')
  renameSync(path.join(carpeta, 'base.parcial'), dump) // el nombre final solo si terminó entera
  writeFileSync(path.join(carpeta, 'conteo.json'), JSON.stringify(conteo, null, 2))
  console.log(`Copia: ${dump} (${(statSync(dump).size / 1024 / 1024).toFixed(1)} MB)`)
  return dump
}

function probar(dump) {
  const archivoConteo = path.join(path.dirname(dump), 'conteo.json')
  const relativa = path.relative(respaldos, dump).replaceAll('\\', '/')
  if (relativa.startsWith('..') || path.isAbsolute(relativa)) throw new Error(`La copia tiene que estar dentro de ${respaldos}`)
  if (!existsSync(dump) || !existsSync(archivoConteo)) throw new Error('Falta el archivo de la copia o su conteo.json al lado.')
  const esperado = JSON.parse(readFileSync(archivoConteo, 'utf8'))
  console.log('Probando que se puede restaurar…')
  const roles = ['anon', 'authenticated', 'service_role', 'app_api', 'authenticator', 'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'supabase_realtime_admin', 'dashboard_user']
  psql(`${roles.map((r) => `create role ${r};`).join('\n')}
    create schema extensions;
    create extension pgcrypto schema extensions;
    create extension "uuid-ossp" schema extensions;
    create extension vector schema public;`)
  const r = docker(['exec', CONTENEDOR, 'pg_restore', ...local, '-d', 'postgres', '--no-owner', `/respaldos/${relativa}`], { tolerar: true })
  // Un Postgres nuevo ya trae el esquema public: ese aviso es el único esperado.
  const errores = (r.stderr.match(/^pg_restore: error: .*/gm) ?? []).filter((e) => !/schema "public" already exists/.test(e))
  const obtenido = aMapa(psql(SQL_CONTEO).stdout)
  const distintas = Object.keys(esperado).filter((t) => obtenido[t] !== esperado[t])
  const filas = Object.values(obtenido).reduce((a, b) => a + b, 0)
  console.log(`Restaurado: ${Object.keys(obtenido).length} tablas, ${filas} filas.`)
  for (const t of distintas) console.log(`  · ${t}: la base tenía ${esperado[t]}, la copia ${obtenido[t] ?? 'no la trae'}`)
  for (const e of errores.slice(0, 15)) console.log(`  · ${limpiar(e)}`)
  if (!Object.keys(esperado).length || distintas.length || errores.length) {
    throw new Error('La copia NO quedó comprobada: revisa las líneas de arriba. (Si alguien usó el panel mientras copiaba, repite.)')
  }
  console.log('✓ La copia se restauró entera, con la misma cantidad de filas en cada tabla.')
}

let encendido = false
try {
  const i = process.argv.indexOf('--solo-probar')
  if (i > 0 && !process.argv[i + 1]) throw new Error('Falta la ruta de la copia después de --solo-probar.')
  if (i < 0) revisarConexion()
  encender()
  encendido = true
  probar(i > 0 ? path.resolve(process.argv[i + 1]) : copiar())
} catch (e) {
  console.error(`\n✗ ${limpiar(e.message)}`)
  process.exitCode = 1
} finally {
  if (encendido) docker(['stop', CONTENEDOR], { tolerar: true })
}
