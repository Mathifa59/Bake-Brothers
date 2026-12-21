# Bake Brothers — contexto completo y lista de pendientes (actualizado al 2 de diciembre de 2026)

> **Corrección vigente (2026-12-02):** el portafolio de Meta se verifica a nombre de **CORPORACION HERMANOS LOARTE S.A.C. (RUC 20605451005)**, NO de BAKER BROTHERS E.I.R.L. Donde este documento diga «razón social del portafolio» o «marca de BAKER BROTHERS E.I.R.L.», léase Hermanos Loarte. La línea «Bake Brothers es una marca de CORPORACION HERMANOS LOARTE S.A.C.» ya está publicada en el pie de la web y en la política de privacidad. Lo de Baker Brothers E.I.R.L. (cobros, Mifact, Santa Marina) no cambia.

**Para qué sirve este archivo:** que una sesión nueva de Claude (otro chat, otro equipo) tenga TODO el contexto de lo trabajado y sepa exactamente qué falta, sin depender de la conversación anterior. Se lee en este orden:

1. Este archivo (visión completa y pendientes).
2. `CLAUDE.md` (raíz del repo): reglas vigentes y estado actual. El registro detallado de cada decisión y bug está en `docs/historia-del-proyecto.md` (buscar con Grep, no leer entero).
3. `docs/estado-del-proyecto-2026-11-26.md`: resumen del último tramo y cómo seguir desde otro dispositivo.
4. `docs/migracion-numero.md`: plan de la migración del número de WhatsApp (la prioridad siguiente).

**Reglas de la sesión:** responder siempre en **español** (tuteo peruano); los pedidos se nombran «BB-xxxx»; no pegar tokens ni contraseñas en el chat; nunca `git add -A` (hay JPG de WhatsApp, `disenos/` e imágenes sueltas en la raíz que no son código).

---

## 1. Qué es el proyecto

Proyecto **exclusivo** de Bake Brothers (Corporación Hermanos Loarte S.A.C.), pastelería con **2 locales en Chorrillos, Lima: Cedros y Santa Marina**. No se revende (el plan multi-tenant original fue descartado; `plan bb.md` está obsoleto).

Tres piezas, un monorepo:

| Pieza | Carpeta | Dónde corre |
|---|---|---|
| **Landing / sitio** (3 páginas: Inicio, Menú, Locales + Privacidad). Sin carrito, sin checkout, sin formularios: todo empuja a WhatsApp | `apps/web` (React + Vite + Tailwind, JSX sin TypeScript) | Vercel, proyecto `bake-brothers` → `https://www.bakebrothers.pe` |
| **Panel «Bake OS»** (pedidos, producción, stock, catálogo, clientes, conversaciones, métricas, equipo, unidades, avisos push) | `apps/admin` (React + Vite; habla directo con Supabase con RLS y con la API para lo sensible) | Vercel, proyecto `bake-brothers-admin` → `https://dashboard.bakebrothers.pe` |
| **API + bot omnicanal de WhatsApp** (Fastify + zod + pg, TypeScript ESM) | `apps/api` | Coolify (Hetzner) → `https://api.bake-brothers.com` (el webhook `/webhook` y la API **no** cambiaron de dominio) |
| **Reglas de negocio compartidas** | `packages/domain` | librería: precios, anticipación, capacidad, estados de pedido, horarios, cortes, semáforo de catering, comprobantes, alertas, perfiles… |
| **Base de datos** | Supabase real, ref `umyaytrojtbdvdzbrily` (São Paulo) | migraciones en `apps/api/migrations/` |

**Regla que ordena todo:** el cálculo de precios y la anticipación mínima viven **solo** en `packages/domain`; el front, el bot y el panel lo importan. Nunca se duplica.

**Dominios vigentes:** landing `www.bakebrothers.pe` (y `bakebrothers.pe`, `bake-brothers.com`, `www.bake-brothers.com` redirigen ahí con 308); panel `dashboard.bakebrothers.pe` (`dashboard.bake-brothers.com` y `bake-brothers-admin.vercel.app` redirigen con 307); API `api.bake-brothers.com`.

## 2. Estado de producción al 2 de diciembre de 2026 (lo actual está en `CLAUDE.md`, sección 6)

- `main` = `f0cad4a`. La API corre **`65f8485`** (`GET https://api.bake-brothers.com/health`); el último commit solo toca un script y documentación, así que no hace falta Redeploy. **No hay nada sin mergear ni sin desplegar.** Excepción a propósito: la rama `feature/respuestas-automaticas-instagram` (migración 0052) sigue sin mergear.
- Supabase real: migraciones **0001→0051 y 0053→0059** aplicadas (0052 es de la rama de Instagram; **0060 en espera**).
- **El bot está APAGADO** (`configuracion_bot.bot_activo = false`): cada mensaje entra a Conversaciones como «Esperando persona» y lo responde el equipo desde el panel.
- **Meta / WhatsApp:** portafolio nuevo «BakeBrothers» a nombre de **CORPORACION HERMANOS LOARTE S.A.C.** (RUC 20605451005), dominio `bakebrothers.pe` verificado, app «Bake OS» (ID `1826576565287208`, API v27.0) y usuario del sistema `bake-os-api` con token permanente (en el gestor de Mathias). Webhook de la app nueva activo: `POST /webhook` sin firma responde **401** (`META_APP_SECRET` cargado) y una verificación con token falso **403** (`META_VERIFY_TOKEN` nuevo) — verificado el 2-dic. **Ensayo de punta a punta hecho con el número de prueba de Meta** (+1 555 641 9674, Phone number ID `1453511447853416`, WABA de prueba `1156863177107385`): mensaje entrante → Conversaciones → respuesta desde el panel llegó al WhatsApp. **La conexión activa en la base es la del número de prueba (uso bot, sin sede). El número real de Bake Brothers todavía NO está migrado.**
- Mifact **en producción**: **BB-2500** (Santa Marina, BAKER BROTHERS E.I.R.L.) aceptada por SUNAT (102) el 27-nov. **BB-2501** (Cedros, Hermanos Loarte, S/ 9.00) sigue «En proceso» (101); Mifact la pasó a su segundo nivel de soporte (1-dic). No se reenvía ni se anula. El código ya no permite pedir la baja de una boleta «En proceso».
- Primer pedido real: BB-2500.
- **`apps/api/.env.alta`** (contraseña de la base, clave de cifrado y token permanente) **nunca entró a git** (revisado en todas las ramas el 2-dic) y lo cubre el `.gitignore` (`.env.*`); vive solo en la otra PC de Mathias y **hay que borrarlo allá**.

## 3. Historia del proyecto en una página

1. **Semana 1 (sep-2026):** poda de la tienda virtual vieja, esquema nuevo (sedes, stock por sede, combos, catering con semáforo, usuarios del dashboard), catálogo real (58 productos, 13 combos, 14 ítems de catering), fotos reales, dominio de precios en `packages/domain`. Se retiró cupones y el cálculo automático de delivery (lo cotiza una persona).
2. **Semana 2 — bot:** webhook de Meta (idempotente, async, firma `X-Hub-Signature-256`), cerebro con tool-use real contra Claude (`bot/cerebro.ts`), RAG con pgvector/Voyage, `crearPedido` real (tienda, combos; catering siempre pasa a una persona), garantías forzadas **por código** (alergias por regex, semáforo amarillo/rojo escala, límite de 6 vueltas, el servidor decide sede/horario/stock/corte, no el modelo).
3. **Semana 3 — dashboard** (luego «Bake OS»): login, pedidos en tiempo real, stock por sede, clientes, atribución («Origen de clientes»), conversaciones con aviso sonoro y push, métricas (funciones SQL con RLS, hora de Lima), «Nuevo pedido», comprobante PDF, cuentas reales del equipo, rediseño mobile-first. Hallazgo de seguridad grave corregido (0012/0013: `anon` tenía todos los permisos).
4. **Landing:** de una sola vista con videos (GSAP/Lenis) a **sitio de 3 páginas** a pedido del cliente tras feedback real (tipografía Fredoka por el logo sans-serif, menú real con el catálogo, locales con mapa). SEO por ruta, 404 reales, GTM + Consent Mode + aviso de cookies.
5. **Lanzamiento (nov-2026):** reglas de lanzamiento (pago, delivery, catering a persona, horarios por tabla `sedes_horarios` como única fuente, corte 11 p. m.), «lo agotado no se vende», atender solo con personas (bot apagable), avisos push, catálogo gestionable con fotos en Supabase Storage, clientes con teléfono E.164 único, 83 mayoristas importados, 6,190 contactos de la agenda como base (sin consentimiento de marketing), Órdenes (flujo del Excel del equipo), Producción, Unidades/porcionado, Equipo y perfiles, Mifact (boletas y facturas electrónicas), dominios nuevos `.pe`.
6. **26-nov (último tramo):** nota y actualización automática de boletas «En proceso», pago «Efectivo» en Nuevo pedido (0059), alerta de boletas sin respuesta, avisos de todo pedido nuevo del bot, CORS limpiado, plan de migración del número reescrito para un portafolio Meta nuevo.

## 4. Decisiones del dueño que NO se re-litigan

**Negocio y cobros**
- Dos razones sociales: **BAKER BROTHERS E.I.R.L.** (RUC 20612010880) cobra y factura **Santa Marina y TODO delivery**; **Corporación Hermanos Loarte S.A.C.** (RUC 20605451005) cobra y factura **Cedros**. Regla en `entidadDeCobro` (dominio).
- **Delivery:** siempre pago adelantado; lo cotiza y coordina una persona (el bot NUNCA da un monto); solo a los distritos de `DISTRITOS_DELIVERY`; nace **sin sede** y cualquiera del personal lo toma con «Me lo quedo».
- **Recojo:** se paga en la tienda («Canceló en tienda»); el bot no ofrece pago adelantado (si el cliente lo pide: Santa Marina da `DATOS_PAGO`; Cedros se deriva a una persona). Tarjeta/Izipay: lo genera una persona.
- **Catering: siempre una persona** (el bot consulta el semáforo solo para dejar contexto). **Mayoristas:** el bot no cotiza ni toma pedidos; los deriva al +51 986 639 228. Precios válidos = los de Cedros, iguales en los dos locales; no se usan precios de Mifact.
- **Corte:** pedidos para mañana hasta las **11:00 p. m.** (todos); después, pasado mañana. «Para hoy»: el bot sí crea el pedido si hay stock, la hora cae dentro del horario del local y no es un producto solo por encargo; si no puede validarse, escala a una persona con resumen. Personas atienden WhatsApp: lunes a sábado 8:00 a. m.–8:30 p. m., domingo 10:00 a. m.–8:30 p. m.
- **Horarios** de los locales: única fuente = tabla `sedes_horarios`; la web y el JSON-LD se regeneran con `pnpm --filter @bakebrothers/api horarios:web` (pasos exactos en `docs/historia-del-proyecto.md`, «Cómo cambiar un horario»).
- **Pago en Nuevo pedido:** sin «Pagado» el pedido nace Confirmado y `contraentrega`; con «Pagado» se exige medio (Yape, Plin, transferencia, tarjeta, efectivo).
- **Lo agotado no se vende:** una sola regla en `packages/domain/src/disponibilidadSede.ts`; la venta NO descuenta el conteo; el bot dice «se nos agotó en <local>» y ofrece el otro.
- **Consentimiento de marketing:** el bot lo pide una vez, tras registrar un pedido; solo `acepta_marketing = true` puede recibir envíos masivos (`puedeRecibirEnvioMasivo`). Los 6,190 contactos importados y los 135 «por revisar» están en NULL: ningún envío masivo hasta que acepten. Hoy no existe ningún envío masivo.
- **Facturación Mifact:** el receptor sale siempre del cliente del pedido (nunca datos de ejemplo); correlativo lo genera nuestro sistema; nunca se reutiliza un número que pudo llegar a Mifact; la llamada a Mifact va fuera de transacciones; el token jamás se guarda ni se muestra. Emisión **a mano** (botón «Comprobante», solo Administración); **la emisión automática al confirmar pago NO está construida** (variable reservada `MIFACT_EMISION_AUTOMATICA=false`, nada la lee). El código de ítem del comprobante sale del `slug` del producto, no de `mifact_codigos`.
- **Perfiles del equipo:** administracion, caja, venta_digital, ordenes, produccion (+ `empleado_temporal` para `adminalameda` y `adminsantamaria` hasta probar las cuentas nuevas). Se hace cumplir en menú, API y RLS. Sara = administradora y quien confirma pagos.
- **Panel:** «Control Tower» vive dentro del Resumen; el importador de códigos de Mifact es una pestaña de Catálogo apagada (`VITE_MIFACT_IMPORTADOR`); Simulador y Mifact-menú ocultos.
- **Landing:** sin formulario de contacto (todo a WhatsApp); las tarjetas de producto enteras son enlace a WhatsApp (decidido).

**Reglas de trabajo fijas**
- **Nunca** `DROP DATABASE/TABLE/SCHEMA`, ni en local: usar `ALTER` o una base nueva. Hay chequeo estático, chequeo en los tests y un hook de Claude Code (`scripts/hook-sin-drop.mjs`) que bloquea hasta el texto.
- **Landing (`apps/web`): directo a `main`, sin ramas.** **Panel y API: rama + plan + OK explícito** antes de mergear. **Toda migración a la base real necesita OK explícito** y se registra en el historial de Supabase. Nunca apuntar pruebas al Supabase real.
- Antes de escribir código en un tema nuevo: leer el repo y presentar plan; esperar OK.
- Actualizar `CLAUDE.md` con cada decisión relevante.
- Tras un Redeploy de la API, verificar con `GET /health` (muestra el commit corriendo).
- Medir desbordes y consola NO basta: mirar capturas reales a 375, 1280 y 1440 px.

## 5. PENDIENTES — lista definitiva (acordada con Mathias el 2 de diciembre de 2026)

**Para salir solo hacen falta A.1 → A.2 → A.3 (la migración del número, con las plantillas) y A.4 (las cuentas del equipo).** Todo lo demás va en paralelo o después. Lo que esté hecho se marca `[x]` aquí mismo.

### 0. Urgente
- [ ] Borrar `apps/api/.env.alta` en la otra PC (nunca entró a git; ver sección 2).

### A. Bloquea la salida

**A.1 Antes de la noche de la migración** (paso a paso en `docs/migracion-numero.md`, Paso 12 y sección 4)
- [ ] **Confirmar si el número real estuvo en el portafolio hackeado.** Es lo que más puede trabar la noche: si sigue atado allá, Meta no lo deja agregar (si estuvo y no se libera: caso con soporte de Meta o plan B con número nuevo solo para el bot).
- [ ] **WABA real**:
  - [ ] Zona horaria **América/Lima**.
  - [ ] Divisa **PEN**, elegida *antes* de guardar la tarjeta (después no se cambia).
  - [ ] **Método de pago**.
  - [ ] Usuario del sistema `bake-os-api` con **control total**.
- [ ] **App en modo Live**, con la URL de privacidad `https://www.bakebrothers.pe/privacidad`.
- [ ] **Javier activa la verificación en dos pasos** de su Facebook.
- [ ] **Verificación del negocio**, si Meta la pide: ficha RUC de Hermanos Loarte y un correo `@bakebrothers.pe` (confirmar el domicilio fiscal contra la ficha RUC antes de escribirlo).
- [ ] **Desactivar la conexión del número de prueba** en la base (`update whatsapp_conexiones set estado = 'desconectada' where phone_number_id = '1453511447853416';` — no borra nada; lo aplica Claude con OK).
- [ ] **Elegir la fecha** y quién tiene el celular del número esa noche.

**A.2 La noche de la migración**
- [ ] **Eliminar la cuenta de WhatsApp del celular.** Último paso previo, sin vuelta fácil.
- [ ] **Agregar el número real** en la WABA real, con nombre visible **«Bake Brothers»**, y confirmarlo con el código por SMS o llamada.
- [ ] **Alta en Bake OS** con los IDs **reales** (no los de prueba), esta vez **sin** `--sin-registro`: el número real sí se registra con PIN (`pnpm whatsapp:alta -- --bot --waba <id real> --phone <id real>`).
- [ ] **Prueba desde otro celular:** el mensaje entra a Conversaciones y la respuesta enviada desde el panel llega.
- [ ] **Avisar al equipo** que desde ese momento se responde **solo desde el panel**.

**A.3 Plantillas** — crearlas **apenas exista la WABA real** (incluso esa misma noche): Meta tarda en aprobarlas, y sin plantillas no se le puede escribir a un cliente que lleva más de 24 horas sin escribir. Las de la WABA de prueba no se trasladan.
- [ ] Crear las **9 esenciales** de `docs/plantillas-whatsapp.md` (`pedido_confirmado`, `pago_confirmado`, `pago_pendiente`, `envio_cotizado`, `pedido_listo_para_recoger`, `pedido_en_camino`, `recordatorio_entrega`, `seguimiento_consulta`, `pedido_entregado`). Las 3 opcionales pueden ir después.

**A.4 Cuentas del equipo**
- [ ] **Crear las 6 cuentas desde Equipo:** Sara (Administración, `sara.leon@bakebrothers.pe`, confirma pagos); `caja.santamarina`, `caja.cedros`, `venta.digital`, `empaque.cedros` y `pasteleria.cedros` (usuario y contraseña, sin correo).
- [ ] Marcar **Encargado** a las dos cajas.
- [ ] **Borrar «Prueba Cedros»** (SQL en `docs/historia-del-proyecto.md`, «Cuenta de empleado de PRUEBA») y sacar a `adminalameda` y `adminsantamaria` de `empleado_temporal`.
- [ ] Que **cada persona entre desde su celular, instale el panel y active los avisos.**
- [ ] Quitar `http://localhost:5174/**` de las Redirect URLs de Supabase Auth, si sigue ahí.

### B. Bot — no bloquea: se sale con el bot apagado y el equipo responde
Paso a paso en `docs/encendido-bot.md`.
- [ ] **Cargar saldo en Anthropic** (se empieza con poco) y **crear una clave nueva** (revocar la anterior). Poner un **límite de gasto mensual** en la consola de Anthropic.
- [ ] **Cargar la clave en Coolify** (`ANTHROPIC_API_KEY`) y Redeploy.
- [ ] **Correr las 32 conversaciones de prueba con Claude real** antes de encender (`apps/api/test/fixtures/conversaciones/`, `cerebro.test.ts`, `cerebroTamano`, `capturaPagoReal`, `cerebroAgotadoLocal`): el modelo no se probó con los últimos cambios de reglas. Lo hace Claude.
- [ ] **Encender el bot desde Ajustes** y vigilar los primeros días.
- [ ] Más adelante, **evaluar Haiku** (`docs/cambio-a-haiku.md`; `BOT_MODELO`), más barato.

### C. Unidades de negocio — las dos respuestas que faltan (Javier)
- [ ] **Precios internos de Calle:** se sabe empanada S/ 3 y alfajor S/ 8 (sin cargar); falta el precio del resto de productos que salen a la calle.
- [ ] **Precios internos de Mayoristas.**
Se cargan en Unidades → Precios (solo Administración). Mientras falten, el reporte muestra esas líneas como «sin precio»; no se rompe nada.

### D. Mifact — no bloquea
- [ ] **BB-2501: RECHAZADA (104) desde el 2-dic, sin motivo de SUNAT.** Preguntar el motivo a Mifact antes de volver a emitir.
- [ ] **Anexo de Santa Marina:** lo saca el cliente del portal SOL de SUNAT → variable `MIFACT_BAKER_BROTHERS_CODIGO_ANEXO_SANTA_MARINA`.
- [ ] **Plantilla de PDF:** ambas empresas usan la de Hermanos Loarte; verificarlo con el primer PDF de Baker Brothers.
- [ ] **Archivo de productos de Santa Marina** (portal de Mifact) → con él se escribe la **migración 0060** (códigos de Mifact por empresa; necesita OK antes de la base real).
- [ ] **Domicilio fiscal:** confirmarlo contra la ficha RUC.

### E. Datos del negocio (Javier) — mejoran el sistema, no bloquean
- [ ] Teléfonos de **74 mayoristas** (las dos «TIENDA» son internas y no lo necesitan).
- [ ] **Excel del catálogo**: 17 productos que faltan, 16 diferencias y la decisión sobre Helados.
- [ ] Fotos de unos **24 productos** y la foto oficial del **Cuchareable de alfajor** (ya lista en `BakeBrothers-datos-privados\fotos-para-subir\`; la sube el dueño desde Catálogo).
- [ ] Precios de Mifact de Santa Marina: corregirlos (valen los de Cedros).
- [ ] **Biografías de Instagram y Facebook** con «marca de CORPORACION HERMANOS LOARTE S.A.C.» (ayudan a que Meta apruebe el nombre visible).
- [ ] Si había una **tarjeta en el portafolio hackeado**, bloquearla con el banco.

### F. Después del lanzamiento
- [ ] Plantillas automáticas por disparador (hoy se envían a mano desde Conversaciones).
- [ ] Instagram con **Instagram Login** + App Review; respuestas automáticas a comentarios (rama `feature/respuestas-automaticas-instagram`, 0052 sin mergear: se escribió para el inicio de sesión de Facebook y hay que revisarla para Instagram Login, porque Meta no documenta las respuestas privadas para esa variante). Mensajes y comentarios de la página de Facebook y anuncios Click-to-WhatsApp: bloqueados hasta recuperar el portafolio viejo.
- [ ] Emisión automática de comprobantes al confirmar el pago.
- [ ] Analítica: activador y etiqueta de `whatsapp_click` en GTM/GA4; revisar el texto de cookies de la política; Search Console (sitemap, «Cambio de dirección», URLs bloqueadas); redirecciones 307 → 308.
- [ ] Cambiar el login `adminbake@bake-brothers.com` por un correo del dominio nuevo (usuario real de Supabase Auth: con cuidado y OK).
- [ ] `GET /api/products` no mira el stock por sede.
- [ ] Pasar el repo a privado y comprobar que Coolify y Vercel siguen con acceso.
- [ ] Decidir el plan de Supabase (el gratuito se pausa y no tiene copias automáticas).
- Deuda menor: `DatePicker.jsx`/`Catering.jsx` de la tienda vieja (no enrutados) usan el huso del dispositivo; columna `sedes.horario` en desuso; registro huérfano `.git/worktrees/bb-main-check`; dos vulnerabilidades moderadas conocidas (`react-router`, `vitest`) que requieren majors.

## 6. Cómo trabajar en esta máquina / otro equipo

- `pnpm` no funciona en el equipo original: usar `npx vitest`, `npx vite build`, `npx tsc`, `npx tsx`. Reconstruir el dominio (`npx tsc -p .` dentro de `packages/domain`) antes de compilar el panel.
- **Pruebas de API:** Docker Desktop → contenedor `bb-pg-sim` (puerto 55432, contraseña local `bbtest_local`), base local `bb_estado_auto` con las migraciones hasta la 0059; `DATABASE_URL=postgres://postgres:bbtest_local@localhost:55432/bb_estado_auto`. En una base local limpia se omiten 0010 y 0015 (necesitan pgvector). Los archivos de test corren **en secuencia** y **nunca dos suites a la vez** (comparten la base). Nunca apuntar a Supabase real.
- **No viaja con git:** claves y variables (viven en Coolify/Vercel; claves generadas en `BakeBrothers-datos-privados\claves-para-coolify.txt`), la carpeta `C:\Users\MathiasVasquez\Desktop\BakeBrothers-datos-privados\` (clientes, hojas impresas, respaldos, Excel de Mifact y SQL de carga — **nunca al repo**), contraseñas (gestor), autorización de los conectores de Supabase y Vercel, y la memoria local de Claude Code (sus 3 reglas ya están arriba).
- Verificar producción antes de tocar nada: `GET https://api.bake-brothers.com/health` vs `git rev-parse --short HEAD`.
- El Browser pane no avanza animaciones salvo que una captura fuerce los fotogramas; en él `document.hidden` y `document.hasFocus()` pueden dar valores raros (no reproducible por un usuario real).

## 7. Errores míos ya corregidos (no repetirlos)

- Dije que los códigos de Mifact viajaban en las líneas de los comprobantes: **falso** (`COD_ITEM` sale del `slug`, truncado a 30 caracteres; dos slugs de sándwiches triples lo exceden).
- Dije que Control Tower servía al personal local: **falso**, era solo de Administración.
- Un arnés de prueba redirigió mal una importación y el Catálogo pegó contra el Supabase real (corregido; arnés borrado).
- Pruebas con la hora del día fallaban pasadas las 8 p. m.: fijar la hora en los tests.
- Usé `drop table` en una base **local** de evidencias (rompe la regla fija): usar siempre `ALTER` o base nueva.
- Afirmé que había pedidos viejos con Yape que no existían (solo había 2 pedidos reales).

## 8. Mapa de documentos del repo

| Archivo | Para qué |
|---|---|
| `CLAUDE.md` | Reglas vigentes y estado actual (corto). |
| `docs/historia-del-proyecto.md` | Registro detallado de todo (decisiones, bugs, verificaciones, SQL de apoyo). Buscar con Grep por tema. |
| `docs/CONTEXTO-Y-PENDIENTES.md` | Este archivo: visión completa + pendientes. |
| `docs/estado-del-proyecto-2026-11-26.md` | Resumen del último tramo y traspaso a otro dispositivo. |
| `docs/migracion-numero.md` | Plan paso a paso de la migración del número de WhatsApp (portafolio nuevo, caso del portafolio hackeado, plan B, vuelta atrás). |
| `docs/salida-produccion.md` | Variables y orden de la salida a producción. |
| `docs/perfiles-equipo.md` | Perfiles, cuentas del equipo y permisos. |
| `docs/cambio-a-haiku.md` | Cómo pasar el bot a Haiku y qué volver a probar. |
| `docs/plantillas-whatsapp.json` / `.md` | Plantillas a crear en Meta. |
| `docs/precios-mifact-vs-catalogo.md` | Comparación de precios con Mifact. |
| `apps/api/.env.example` | Variables de la API (sin valores). |
