# CLAUDE.md — Bake Brothers

> ## Regla fija (no se negocia)
> **Nunca usar `DROP DATABASE`, `DROP TABLE` ni `DROP SCHEMA`, ni en bases locales; usar una base nueva o `ALTER`.**
> Vale para migraciones, scripts, pruebas y comandos sueltos (`psql`, `docker exec`…). Para empezar de cero se crea una base
> NUEVA con otro nombre; para cambiar una tabla, `ALTER`. Borrar un trigger, una política o una función sí se permite.
> Se hace cumplir en tres lugares: `scripts/chequeo-sin-drop.mjs` (estático, forma parte de `pnpm test`; las únicas
> excepciones son 3 migraciones históricas ya aplicadas y 2 archivos de prueba, explicados dentro del script),
> `apps/api/test/sinDrop.ts` (en ejecución: las pruebas rechazan cualquier consulta con esos borrados, antes de llegar a la
> base) y `scripts/hook-sin-drop.mjs` (hook PreToolUse de Claude Code, registrado en `.claude/settings.json`: bloquea
> Bash, PowerShell, `execute_sql` y `apply_migration` si el texto trae esos borrados; no cubre texto camuflado ni
> comandos que se corran fuera de Claude Code). Incumplida dos veces (2026-11-24, base local `bb_equipo`): por eso está aquí arriba.

> Aquí van solo las reglas vigentes y el estado actual, porque este archivo se carga entero en cada sesión. **Mantenlo por
> debajo de 250 líneas.** El detalle de cada decisión, bug y verificación está en `docs/historia-del-proyecto.md`:
> **búscalo con Grep por tema, no lo leas entero**. Si algo de allá contradice a este archivo, vale este.
> Al cerrar un trabajo: actualiza aquí lo que cambió (reemplazando, no acumulando) y agrega el detalle al final de la historia.

## 1. Qué es

Proyecto **exclusivo** de Bake Brothers, pastelería con 2 locales en Chorrillos, Lima: **Cedros** y **Santa Marina**. No se
revende (`plan bb.md` está obsoleto). Mathias es quien decide y habla con el cliente (Javier).

| Pieza | Carpeta | Dónde corre |
|---|---|---|
| Sitio web (Inicio, Menú, Locales, Privacidad). Sin carrito ni formularios: todo va a WhatsApp | `apps/web` (React, Vite, Tailwind, JSX) | Vercel `bake-brothers` → `www.bakebrothers.pe`; sale solo con cada push a `main` |
| Panel «Bake OS» | `apps/admin` (React, Vite, HashRouter, JSX) | Vercel `bake-brothers-admin` → `dashboard.bakebrothers.pe`; sale solo con cada push a `main` |
| API + bot de WhatsApp | `apps/api` (Fastify, zod, pg, TypeScript ESM) | Coolify en Hetzner → `api.bake-brothers.com`; **Redeploy manual, lo hace Mathias** |
| Reglas de negocio | `packages/domain` | librería pura que usan los tres |
| Base de datos | `apps/api/migrations/` | Supabase `umyaytrojtbdvdzbrily` (São Paulo, plan Free: **sin copias automáticas**) |

## 2. Reglas de trabajo

- **Responder siempre en español** (tuteo peruano; el código tiene un test que prohíbe el voseo). Los pedidos se nombran «BB-xxxx».
- **Panel y API: rama + OK explícito de Mathias antes de mergear.** La web (`apps/web`) y la documentación van directo a `main`.
- **Toda migración a la base real necesita OK explícito**, se valida antes en local y se aplica **antes** del Redeploy y del
  merge que la usa. Toda tabla nueva nace sin permisos: el `grant` y la RLS van en la misma migración.
- **Nunca `git add -A`**. No se suben: `BAKEBROTHERS.m4a`, `Iconos/`, `docs/plan-flujo-caja-v2/`, `docs/reunion-bakebrothers/`,
  `apps/admin/demo-local`, ni cambios de `.claude/launch.json`. **El repo es público**: ningún token, contraseña, correo del
  equipo ni dato de clientes en git, capturas o chat. Eso vive en `BakeBrothers-datos-privados` (fuera del repo).
- Mathias prueba en la app real después del merge: no mandar links de vista previa de Vercel.
- Tras un Redeploy, comparar `GET https://api.bake-brothers.com/health` (`commit`) con `git rev-parse --short HEAD`.
- Pruebas en producción: con datos `[PRUEBA]`, documento «venta interna», anulando al final. No emitir boletas o facturas
  reales, no encender el bot, no cambiar precios ni productos reales y no crear cuentas sin OK.
- Lo que está preguntado al cliente no se inventa ni se supone.
- La lógica de precios, fechas y reglas va en `packages/domain`, con test; nunca se duplica en el panel, la API o el bot. El
  navegador nunca manda precios que el servidor crea.
- No migrar el front a TypeScript ni agregar librerías sin necesidad. Nada del negocio escrito a fuego: datos de contacto por variable.
- Diseño: primero celular (375 px), y mirar capturas reales a 375 y 1440 px; medir desbordes no basta. Naranja de marca solo
  decorativo; texto naranja con `acento-oscuro`.

## 3. Decisiones del negocio (no volver a discutir)

**Cobros y documentos**
- **BAKER BROTHERS E.I.R.L.** (RUC 20612010880) cobra y factura Santa Marina y **todo delivery**; **Corporación Hermanos Loarte
  S.A.C.** (RUC 20605451005) cobra y factura Cedros (`entidadDeCobro`). El portafolio de Meta va a nombre de Hermanos Loarte.
- Boletas y facturas (Mifact) se emiten **a mano**, solo Administración o desde la venta. El receptor sale siempre del cliente
  del pedido. El número lo genera nuestro sistema y nunca se reutiliza si pudo llegar a Mifact. Solo se anula una boleta ya aceptada.
- Una venta puede ser venta interna, boleta o factura. **Canje**: total 0, con destino (lista editable) y motivo obligatorio.
- Precios: los de Cedros valen en los dos locales. No se usan los de Mifact.

**Pedidos**
- **Corte: 11:00 p. m.** para pedir para mañana, para todos (`corteOrdenes.ts`). En el panel solo avisa; al bot lo frena el servidor.
- **Delivery**: pago adelantado, lo cotiza una persona (el bot nunca da un monto), solo a `DISTRITOS_DELIVERY`. Nace sin local y
  alguien lo toma con «Me lo quedo». **Recojo**: se paga en la tienda.
- **Catering**: siempre lo confirma una persona. **Mayoristas**: el bot los deriva a `WHATSAPP_MAYORISTAS`.
- **Lo agotado no se vende** por el bot ni por la web (`disponibilidadSede.ts`). En el mostrador el conteo no bloquea: el
  producto está en la mano, y lo que falte queda como faltante.
- Horario de los locales: **solo en la tabla `sedes_horarios`** (por día de la semana; no hay feriados, y Mathias decidió el
  2026-12-21 no agregarlos). Al cambiarlo: `update` de la tabla + `pnpm horarios:web` en `apps/api` (con la base real) + commit
  del JSON generado (pasos en la historia, «Cómo cambiar un horario»). El de las personas que atienden WhatsApp está en `cortesAtencion.ts`.
- Un pedido captado por foto de pago queda «pago reportado»: **solo una persona lo confirma**.

**Stock, caja y producción**
- `stock_movimientos` es el libro inmutable: todo cambio de stock pasa por ahí. La venta descuenta solo donde hay conteo. El
  saldo nunca baja de 0; lo que falte queda en `faltante`.
- Lo producido entra al stock y se **reserva** para encargos y salidas a calle del día; disponible = saldo − reservado.
- Caja: una abierta por local, turnos libres, el número lo pone la base. Una cuenta solo de Caja no cobra sin caja abierta y
  solo ve pedidos de hoy de su local, más los abiertos con algo pendiente. El **turno del equipo** («Hoy») es aparte de la caja.
- «Entregado» solo lo deshace Administración con motivo. Los cobros y las ventas de ruta se anulan, nunca se borran.
- Métricas cuenta ventas reales: sin anulados, canjes, mayoristas ni clientes internos; de un pedido con entrega parcial, solo lo entregado.
- Unidades (Calle, Mayoristas): precios internos sin porcentajes ni sueldos. La hoja del día se imprime en **un solo PDF**.

**Bot**
- Lo que importa lo hace cumplir **el servidor, no el modelo**: precios, stock, horario, corte, local, catering, alergias (por
  regex, antes del modelo) y máximo 6 vueltas de herramientas. Si algo no se puede validar, pasa a una persona.
- No promete stock, hora exacta ni descuentos; no acepta devoluciones ni da garantías sobre alérgenos.
- Se apaga y enciende en Ajustes (`configuracion_bot`). Apagado, cada mensaje espera a una persona. Modelo: `BOT_MODELO`.
- Envíos masivos: solo a quien tenga `acepta_marketing = true` (`puedeRecibirEnvioMasivo`). Hoy no existe ninguno.

**Perfiles**: administracion, caja, venta_digital, ordenes, produccion (+ `empleado_temporal`, transitorio) y la marca
«Encargado». Se suman, y se hacen cumplir en el menú, en la API y en la RLS (`docs/perfiles-equipo.md`).

## 4. Cómo está hecho (lo que no se ve en el código)

- El panel lee directo de Supabase lo que la RLS le permite y pasa por la API para lo sensible. La API entra con el rol
  `app_api`, que **no puede leer `auth.users`**: quién hizo algo sale de `usuarios_dashboard` y viaja en `app.usuario` (`contextoTx`).
- **Nunca responder (`reply`) dentro de `withTenantTx`**: el cliente leería «listo» antes del commit. Las llamadas a Meta y Mifact van fuera de transacciones.
- Toda fecha u hora se calcula en hora de Lima (`zonaLima`), nunca con la del servidor (UTC) ni la del dispositivo. En los tests, fijar la hora.
- Teléfonos en E.164 y únicos, contando el secundario. Los mayoristas pueden no tener.
- Estados: el equipo lee Confirmado / En preparación / Listo / Despachado / Anulado (`estadosEquipo`); el cliente, otros (`estadoLegible`).
- PostgREST corta en 1,000 filas: paginar con `traerTodo`. En `comprobantes` nunca `select *` (trae el PDF).
- Realtime respeta la RLS. `stock` no está en la publicación: se refresca cada 60 s.
- Un índice o trigger de la base es la última palabra (un comprobante vigente por pedido, transiciones de estado, etc.).
- La API está en Alemania y la base en São Paulo: cada consulta de la API cuesta ~270 ms. Agrupar consultas (`consultasALaVez` con el pool).
- El webhook exige la firma de Meta y es idempotente. Sin `SUPABASE_SERVICE_ROLE_KEY` no se guardan adjuntos ni se crean cuentas.

## 5. Correr y probar

- `pnpm` puede no estar: usar `npx tsc`, `npx vitest run`, `npx vite build` dentro de cada paquete. **Compilar el dominio
  primero** (`cd packages/domain && npx tsc -p .`).
- API: contenedor Docker `bb-pg-sim` (puerto 55432) y `DATABASE_URL=postgres://postgres:bbtest_local@localhost:55432/bb_d3`.
  Los archivos van en secuencia; **nunca dos suites a la vez ni contra Supabase real**. En una base local limpia se saltan 0010 y
  0015 (pgvector). Las 84 pruebas saltadas necesitan Claude real, JWT real o el demo de Mifact.
- **Copia de seguridad**: `node scripts/respaldo-base.mjs` copia la base real a la carpeta privada y comprueba que se restaura.
  Necesita Docker y `respaldo.env` (instrucciones en el script). No incluye las fotos ni los adjuntos de Storage.

## 6. Estado al 2026-12-21

- En producción: **Fase 1** (caja, cobros, reservas) y **Fase 2** piloto Cedros (D1 «Hoy», D2 despacho y merma, D3 traslados y
  ruta). API en `0662c34`. Base real con las migraciones **0001→0072, menos la 0052** (rama de Instagram, sin mergear). La próxima es la **0073**.
- **El bot está apagado y el número real de WhatsApp todavía no está migrado.** La conexión activa en la base es la del número
  de prueba de Meta: hay que desconectarla antes de registrar el real.
- Datos de prueba por limpiar antes de salir (con OK, y después de una copia): pedidos BB-2504→BB-2514, los 3 clientes
  `[PRUEBA]`, las 5 cajas, 2 turnos de equipo, 2 traslados, las salidas a calle y el precio Calle de S/ 3.

**Pendiente de otros** (lista completa en `docs/CONTEXTO-Y-PENDIENTES.md`, sección 5)
- *Mathias*: migración del número (`docs/migracion-numero.md`), saldo y clave nueva de Anthropic para probar y encender el bot
  (`docs/encendido-bot.md`), cuentas del equipo y borrar «Prueba Cedros», y dónde poner la API.
- *Javier*: precios internos de Calle y Mayoristas, teléfonos de mayoristas, Excel del catálogo revisado y fotos que faltan.
- *Mifact / SUNAT*: **BB-2501 figura rechazada (104) desde el 2 de diciembre, sin motivo**: preguntarlo antes de volver a emitir;
  anexo de Santa Marina; archivo de productos de Santa Marina (con él se escribe la migración de códigos por empresa).
