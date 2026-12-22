# Historia del proyecto Bake Brothers

> Registro detallado y cronológico de cada decisión, bug y verificación hasta el 2026-12-21. Hasta esa fecha fue el
> `CLAUDE.md`; se copió completo, sin resumir. **Buscar con Grep por tema, no leer entero.** Las reglas y el estado vigentes
> están en `CLAUDE.md` (raíz): si algo de aquí lo contradice, vale aquel. Las referencias «§n» y «ver CLAUDE.md» son a este texto.
> Lo nuevo se agrega al final.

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

> Documento de contexto persistente del proyecto. Léelo completo al inicio de cada sesión.
> Si tomas una decisión relevante o cambias el rumbo, actualiza este archivo.
> `plan bb.md` es el plan original (tienda virtual multi-tenant) y quedó **obsoleto** —
> no lo uses como referencia de alcance. Este documento y `DOCUMENTO-MAESTRO.md` son
> la fuente de verdad actual.

---

## 1. Qué es esto — alcance renegociado (2026-09-16)

Proyecto **exclusivo y personalizado** para Bake Brothers (Corporación Hermanos Loarte
S.A.C.), pastelería con 2+ locales en Chorrillos, Lima. **No se revende a otros negocios** —
el modelo multi-tenant del plan original (`plan bb.md`) fue descartado.

Tres piezas:

1. **Landing institucional** (`apps/web`) — fue una sola vista entre 2026-09-27 y
   2026-09-30; **desde 2026-10-01 es un sitio de 3 páginas con navegación real** (Inicio/
   Menú/Locales, ver §7 "Replanteo a sitio de varias páginas"), a pedido del cliente tras
   feedback real de una usuaria. Enfocada en empujar a WhatsApp, marca, accesos directos a
   WhatsApp/Facebook/Instagram. **Sin carrito, sin checkout, sin pasarela de pagos, sin
   formularios** — eso no cambió con el replanteo. Ver §7 para el detalle completo de
   ambas etapas (la de una sola vista queda documentada igual, como historia real del
   proyecto, aunque ya no sea la versión activa).
2. **Bot omnicanal** (WhatsApp Business, Facebook Messenger, Instagram) sobre un único
   webhook de Meta. RAG sobre catálogo/promos/FAQs + toma de pedidos estructurada.
3. **Dashboard/CRM** — gestión de pedidos e inventario, roles por sede, atribución de
   marketing por canal.

### La regla que sigue ordenando el proyecto

> **El cálculo de precios y la anticipación mínima viven SOLO en `packages/domain`. El
> front, el bot y el dashboard lo importan. Nunca se duplica esta lógica.**
>
> Ya NO viven en domain: cupones/descuentos (retirados) ni cálculo automático de delivery
> (el operador lo cotiza a mano). La capacidad de producción y la máquina de estados de
> pedido siguen vigentes.

## 2. Estado actual: Semana 1 completada (2026-09-16)

Diagnóstico + poda del código obsoleto + diseño del esquema nuevo. **Nada de esto se
desplegó** (ver §8, fuera de alcance esta semana).

```
apps/
├── web/        Landing (React 18 + Vite 6 + Tailwind v4, JSX sin TypeScript)
│   └── src/
│       ├── api/client.js + demoFallback.js   solo lectura de catálogo (sin pedidos)
│       ├── context/CatalogContext.jsx        productos + categorías
│       ├── utils/whatsapp.js                 número y links de WhatsApp (VITE_WHATSAPP_NUMBER)
│       ├── data/mock.js                      catálogo + paquetesCatering + testimonios
│       │                                     + fuente del seed de la API
│       └── pages/                            Home, Catalogo, ProductoDetalle, Ofertas,
│                                              Catering, Nosotros, Contacto
│                                              (Carrito/Checkout/Auth/Cuenta: ELIMINADOS)
│                                              ⚠ Snapshot de Semana 1 (2026-09-16). Desde
│                                              2026-09-27 estas páginas siguen existiendo
│                                              como archivos pero NO están enrutadas — ver
│                                              "Landing de una sola vista" en §7.
├── api/        Fastify + zod + pg (TypeScript, ESM) — SIN desplegar a internet
│   ├── migrations/            0001 esquema+RLS · 0002 seed · 0003 orden ·
│   │                          0004 rediseno_alcance (sedes/stock/combos/reglas_catering/
│   │                          usuarios_dashboard, fin de RLS multi-tenant) ·
│   │                          0005 retira delivery_zones (huérfana) ·
│   │                          0006 catálogo_real (58 productos reales, tamaños con precio
│   │                          absoluto, 13 combos, categorías reales) ·
│   │                          0007 catering_items (tabla propia para el semáforo de
│   │                          catering, reglas_catering repuntada, necesita_ticket) ·
│   │                          0008 fotos_catalogo_real (foto_url de 31 productos y 7
│   │                          combos con imágenes reales)
│   └── src/                   env · db · repositories · routes (orders.ts ajustado:
│                              sin cupón, delivery ya no se calcula solo; tamaño validado
│                              contra `product.tamanos` real, no un enum fijo;
│                              deliveryZonesRepo.ts/routes/deliveryZones.ts ELIMINADOS)
packages/
└── domain/     precioPorTamano, calcularPrecioLinea, calcularSubtotal, anticipación,
                 capacidad, máquina de estados. SIN cupón/delivery automático (retirado).
                 precioPorTamano acepta un precio de tamaño explícito (catálogo real,
                 sin relación de factor) que gana sobre el cálculo por factor legado.
```

**Cómo correr:** `pnpm install` · `pnpm dev` (web :5173, corre en modo demo con catálogo
local — no necesita la API) · `pnpm dev:api` (API :3001, necesita `apps/api/.env` con
`DATABASE_URL`; no hay `.env` local en este entorno) · `pnpm test`.

**Supabase:** proyecto `bake-brothers` (ref `umyaytrojtbdvdzbrily`, São Paulo, plan free)
— **este es el proyecto real, de ahora en adelante.** Hubo un proyecto anterior en Oregon
(`vkkjoxvgrmzbxagppjpv`) que también se migró completo, pero el cliente lo eliminó
(2026-09-17); no queda nada ahí y no debe referenciarse más.
**Las 8 migraciones (0001→0008) ya están aplicadas contra este Supabase real**, vía el
conector MCP, con la misma evidencia (constraints, grants, conteos) que la validación
local en Docker — ver §6. La app (`apps/api`) sigue sin desplegarse a internet.

## 3. Decisiones tomadas (no re-litigar)

| Decisión | Detalle |
|---|---|
| Multi-tenant | **Retirado.** `tenant_id` se conserva en cada tabla y `tenants` sigue existiendo con una sola fila (Bake Brothers) — decisión deliberada para no tocar cada FK/repositorio en cascada. Las políticas RLS `tenant_isolation` se eliminaron (0004): cero aislamiento entre negocios, porque solo hay uno. |
| Sedes | `sedes` (2+ locales), con `whatsapp_phone_number_id` para mapear un mensaje entrante de Meta a la sede correcta. |
| Stock | `stock` por sede y por SKU (producto, o producto+tamaño). `disponible` nunca null; `cantidad` opcional (null = no se lleva conteo exacto). |
| Cupones → combos | `coupons` (código genérico %/monto fijo) se eliminó. `combos` modela paquetes de precio fijo con canal permitido, si acepta cambios y una condición en texto libre. Los 13 combos reales están cargados (0006); `combo_items` solo se pobló para composiciones fijas o con un default nombrado — los 3 combos "sabor sujeto a stock, sin default" (Pack Petitbro, Pack 6/12 empanadas) quedan sin `combo_items`, descritos solo en `condicion_texto`. CRUD desde el dashboard sigue en Semana 3. |
| Delivery | Ya no se calcula automáticamente (`DELIVERY_FEE`/`FREE_DELIVERY_THRESHOLD` retirados de `packages/domain`). Lo cotiza el operador manualmente. `delivery_zones` se eliminó en 0005 (huérfana: nada la consultaba tras retirar el cálculo automático — ver §6). Si Semana 3+ necesita cobertura por zona, se diseña de nuevo con `sede_id`, no se resucita tal cual. |
| Tamaños con precio real | `product_sizes.tamano` dejó de ser un enum fijo (Personal/Mediano/Grande) — el catálogo real usa etiquetas heterogéneas (cm, peso, "caja x_"). `product_sizes.precio` guarda el precio absoluto por tamaño (sin relación de factor); `factor` queda nullable, sin usarse en datos nuevos. `packages/domain.precioPorTamano` acepta ese precio explícito y lo prioriza sobre el cálculo por factor. |
| Catering / semáforo | Los ítems de catering (sección 10 de la fuente real) viven en `catering_items`, tabla propia — **no** en `products` (decisión del cliente, 2026-09-17): casi ningún ítem de catering corresponde 1 a 1 con un producto de tienda. `reglas_catering.catering_item_id` apunta ahí (antes apuntaba a `products`, nunca se pobló por este mismo bloqueo). Los 14 ítems reales ya están cargados, incluyendo `necesita_ticket` (nullable: NULL donde la fuente no da un valor único para el ítem — ver `0007_catering_items.sql`). La función que calcula `orders.estado_catering` sigue en Semana 3. |
| Roles del dashboard | `usuarios_dashboard` (id = `auth.users` de Supabase, rol admin/operador, sede). Las políticas RLS que filtran `orders`/`stock` por sede están redactadas pero **comentadas** — se activan en Semana 3 junto con el login real. |
| Marketing | `orders.campana` y `orders.ctwa_clid` existen en el modelo para Meta Ads (Semana 4), sin usarse todavía. |
| Identificadores | Igual que antes: `id` interno uuid, `slug` es el id público. |
| Front | JSX sin TypeScript, NO migrar. Vitrina informativa — todo CTA de pedido apunta a WhatsApp (`utils/whatsapp.js`), no hay carrito. |
| Precios | El cliente HTTP jamás manda precios. `POST /api/orders` sigue recalculando con `packages/domain`, pero ya no aplica cupón ni delivery automático — esos campos quedan en 0 hasta que el operador los ajuste. |
| Imágenes reales | `imagenes/` (raíz del repo) es el material fuente, trackeado en git. Se wireó el mapeo de **confianza alta** solamente: 31 `products.foto_url` + 7 `combos.foto_url` (0008) + el logo real en `Logo.jsx`. 5 archivos quedaron explícitamente sin asignar (nombres sin señal, o ambigüedad de producto/sabor no resuelta — ver `0008_fotos_catalogo_real.sql`). Productos con 2 fotos candidatas (ej. tamaños/variantes distintos) solo tienen una wireada — `products.foto_url` es un único campo, sin galería. |
| Contacto real | WhatsApp `912944096`, Instagram/Facebook `Bakebrothers.pe` (cuenta única de marca, no por sede) — son los defaults reales en `utils/whatsapp.js` y en `Footer.jsx`/`Contacto.jsx` (antes placeholders), overrideables por `VITE_WHATSAPP_NUMBER`/`VITE_INSTAGRAM_URL`/`VITE_FACEBOOK_URL`. |

## 4. API (puerto 3001) — desplegada en Coolify (ver §9)

Cambios de rutas respecto a antes:
- `POST /api/orders`: ya no acepta `cuponCodigo`; `canal` admite `'web' | 'whatsapp' | 'facebook' | 'instagram'`; la respuesta trae `descuentoCupon: 0, delivery: 0` (se completan manualmente después).
- **`GET /api/delivery-zones` eliminada** (0005) — nada la consumía, ni el front ni el resto de la API.
- El resto (`GET /api/products`, `/api/categories`, `/api/availability`, `GET /api/orders`) sigue igual.
- **`PATCH /api/orders/:numero/status` eliminada** (confirmada huérfana en el barrido de seguridad, ver §10) — la validación de items de `POST /api/orders` se extrajo a `services/pedidosTienda.ts` para que la reuse también `crearPedido` (tool del bot, ver Semana 2 en el roadmap).
- **CORS restringido** (ya no `origin: true`): solo `https://bake-brothers.vercel.app` (+ alias de rama `main`) y `http://localhost:5173`. Verificado con evidencia real: un origen permitido recibe `Access-Control-Allow-Origin`, uno arbitrario no.

## 5. Verificado en Semana 1

- ✅ `pnpm test`: tests de dominio ajustados (se quitaron los de cupón/delivery/totales; quedan tamaños, precio de línea, subtotal, anticipación, capacidad, máquina de estados).
- ✅ `pnpm build`: los tres paquetes (`domain`, `api`, `web`) compilan sin errores tras los cambios de esquema/dominio.
- ✅ Landing revisada página por página: sin referencias a carrito/checkout/cupón/login.
- ✅ Cadena `0001→0008` corrida de punta a punta contra Postgres 16 real en Docker (local) — ver detalle en §6.
- ✅ Cadena `0001→0008` aplicada contra el Supabase real del proyecto (`umyaytrojtbdvdzbrily`, São Paulo) — ver evidencia en §6.

## 6. Qué falta — deuda conocida

- **Cadena 0001→0004 validada localmente (Postgres 16 en Docker) y luego contra Supabase
  real.** Primero se corrió limpia de punta a punta contra un contenedor Postgres 16
  vanilla (no Supabase), con un `auth.users` mínimo creado a mano como fixture de prueba
  (Supabase ya lo provee de fábrica; Postgres vanilla no). Verificado con evidencia real,
  no solo revisando el catálogo: `orders_canal_check` acepta `facebook`/`instagram`
  (insert real), no quedan políticas `tenant_isolation` en `pg_policies` (solo sigue
  `tenants_read`), y los `grant` a `app_api` funcionan de verdad (`SET ROLE app_api` +
  INSERT/SELECT real) en `sedes`, `stock`, `combos`, `combo_items` y `reglas_catering`.
  **`usuarios_dashboard` deniega el acceso a `app_api`** (`permission denied`) — es lo
  esperado, esa tabla la gestiona Supabase Auth/el dashboard, no la API; no tiene grant a
  propósito.
  Al validar se encontró y arregló un bug real preexistente (no introducido en esta
  sesión): `0002_seed_bake_brothers.sql` insertaba usando `products.orden`, columna que
  recién se crea en `0003_products_orden.sql` — la cadena 0001→0002→0003 nunca se había
  corrido en orden estricto contra una BD limpia antes de esta prueba. Se corrigió
  adelantando `alter table products add column if not exists orden...` a 0002 y volviendo
  idempotente el mismo ALTER en 0003.
- **La cadena completa 0001→0008 ya está aplicada contra el Supabase real**
  (`umyaytrojtbdvdzbrily`, São Paulo) — vía el conector MCP, migración por migración, con
  la misma evidencia que en Docker: `orders_canal_check` con los 4 canales, 0 políticas
  `tenant_isolation`, grants de `app_api` confirmados por `information_schema.role_table_grants`
  (el `SET ROLE` directo no tiene permiso desde la conexión del MCP — verificado por
  catálogo en su lugar), y los conteos de catálogo/combos/catering_items idénticos a la
  validación local (58 productos, 13 combos, 25 combo_items, 49 tamaños, 14
  catering_items, 14 reglas_catering, 31 productos con foto, 7 combos con foto).
  El proyecto de branching de Supabase quedó descartado en el camino: el plan free no
  soporta "development branches", así que las migraciones se aplicaron directo contra la
  base principal — viable porque el proyecto estaba vacío (sin datos reales en juego).
  Hubo un proyecto intermedio en Oregon (`vkkjoxvgrmzbxagppjpv`) migrado con el mismo
  procedimiento y luego eliminado por el cliente — ya no existe, no es el real.
- **0005_retira_delivery_zones.sql** también validada de punta a punta (`0001→0005` contra
  contenedor limpio, misma metodología que 0004). `delivery_zones` estaba huérfana: nada
  en `packages/domain` ni en `apps/api` la consultaba ya (el cálculo automático de delivery
  se había retirado en 0004; `tarifaDeZona()` ya estaba muerta). Se eliminó junto con
  `deliveryZonesRepo.ts`, `routes/deliveryZones.ts` y su registro en `app.ts`. `mock.js`
  perdió `distritos` (sin consumidores tras esto) y el generador del seed ya no emite ese
  bloque. `0002_seed_bake_brothers.sql` (ya aplicado/histórico) sigue insertando en
  `delivery_zones` antes de que 0005 la borre — no rompe la cadena, mismo patrón que
  `coupons`.
- **0006_catalogo_real.sql** (58 productos reales, 13 combos, categorías reales) validada
  end-to-end (`0001→0006` contra contenedor limpio) — aplicó limpia a la primera. Forzó
  varios ajustes de esquema: `product_sizes` gana `precio` absoluto y pierde el enum fijo
  de `tamano` (el catálogo real no tiene una relación de factor consistente entre
  tamaños); `products.categoria_negocio` admite `'bebidas'`; `anticipacion_horas`/`texto`
  pasan a nullable (la fuente no da anticipación por producto de tienda); se agregan
  `ingredientes`/`alergenos`/`respuesta_rapida` (insumo del RAG de Semana 2);
  `combo_items` gana `product_size_id` opcional. El extra "Dedicatoria personalizada"
  (S/8) se desactivó — la ficha real dice que es gratis hasta 8 palabras.
- **0007_catering_items.sql**: los ítems de catering (sección 10 de la fuente) viven en
  `catering_items`, no en `products` — decisión del cliente (2026-09-17) tras presentarle
  dos alternativas, ya que casi ningún ítem de catering corresponde 1 a 1 con un producto
  de tienda. `reglas_catering` se recreó apuntando ahí (estaba vacía desde 0004, nunca se
  pobló por este mismo bloqueo) y ya tiene los 14 ítems reales cargados, con
  `necesita_ticket` (nullable — ver el comentario de esa columna en la migración: la
  fuente no da ese dato con la misma granularidad para todos los ítems).
- **0008_fotos_catalogo_real.sql**: 31 `products.foto_url` + 7 `combos.foto_url`
  (columna nueva, combos no tenía) con las fotos reales de `imagenes/` — solo el mapeo de
  confianza alta, sin inventar ningún match dudoso.
- Cadena completa `0001→0008` revalidada end-to-end contra contenedor limpio — aplicó
  limpia a la primera, sin necesidad de arreglar nada.
- **Combos sin CRUD** — el modelo y los 13 combos reales existen (0006); la gestión desde
  el dashboard llega en Semana 3.
- **Semáforo de catering sin calcular** — `reglas_catering` ya tiene los 14 ítems reales
  (0007), la función que escribe `orders.estado_catering` se construye en Semana 3.
- **RLS por sede comentada** — se activa junto con el login real del dashboard (Semana 3).
- **`.env` de `apps/api` no existe en este entorno** — hace falta para correr la API en local.
- Deuda heredada de antes, sin resolver: auth real, `corte_mismo_dia` sin validar.

## 7. Roadmap (4 semanas — reemplaza el roadmap de fases de `plan bb.md`)

- ✅ **Semana 1 — Diagnóstico + poda + esquema**: landing sin carrito/checkout/auth, migración 0004 (sedes, stock, combos, reglas_catering, usuarios_dashboard, fin del multi-tenant), 0005 (retira delivery_zones), 0006 (catálogo real: 58 productos, 13 combos), 0007 (catering_items), 0008 (fotos reales), `packages/domain` sin cupón/delivery. Las 8 migraciones ya están aplicadas contra el Supabase real (`umyaytrojtbdvdzbrily`, São Paulo). `apps/api/Dockerfile` listo para desplegar en Coolify (sin correr migraciones al iniciar). `apps/web` ya salió del modo demo en producción (ver §9).
- 🚧 **Semana 2 — Webhook de Meta + RAG**: base sentada, sin credenciales reales de Meta todavía (ver §9). Hecho: 0009 (`conversaciones`), 0010 (pgvector + `contenido_rag`), `apps/api/src/bot/tools.ts` (4 funciones de solo lectura — precio/disponibilidad/combo/reglas de catering), `GET/POST /webhook` (verificación + log crudo, sin lógica de respuesta). **RAG con embeddings reales ya hecho**: `contenido_rag` poblada con las 29 filas reales de `products.ingredientes/alergenos/respuesta_rapida` (0015 corrigió la columna a `vector(1024)` — Voyage `voyage-3.5`, confirmado contra su API real, no 1536 como se había asumido en 0010), embeddings generados con Voyage, búsqueda semántica en `apps/api/src/bot/rag.ts` (pgvector `<=>`), probada contra datos reales. **Cerebro de conversación: hecho** (`apps/api/src/bot/cerebro.ts`) — `evaluarTurno` corre un loop de tool-use real contra Claude Sonnet (`@anthropic-ai/sdk`, modelo `claude-sonnet-5`) exponiendo `consultarPrecio`/`consultarDisponibilidad`/`consultarCombo`/`consultarReglasCatering`/`evaluarSemaforoCateringPedido` (las tools reales de `bot/tools.ts`) más una tool nueva `escalarAHumano` para que el modelo señale la derivación de forma estructurada, no por texto libre. Dos garantías que NO dependen del modelo: (1) alergias/intolerancias/"libre de" se interceptan por regex ANTES de llamar a Claude, con una respuesta fija — nunca pasa por el LLM ni por el RAG; (2) si `evaluarSemaforoCateringPedido` da amarillo/rojo, el código fuerza `escalada` aunque el modelo no llame a `escalarAHumano`. Loop de tool-use con límite duro de 6 vueltas (si se agota, fuerza una respuesta de espera + escala, nunca deja al cliente sin respuesta ni loopea infinito). `procesarMensajeEntrante` es el único punto que persiste en `conversaciones.historial`/`estado` — si la conversación ya está `escalada`/`atendida_por_operador` no pasa el mensaje por el bot, solo lo loguea. Probado con 8 casos reales (`apps/api/test/cerebro.test.ts`, contra Supabase real vía rol temporal + la API real de Anthropic — no hay mock del modelo): precio, disponibilidad, combo con sustitución, catering verde, catering amarillo por domingo, alergia, reclamo y mensaje ambiguo sin tool — los 8 terminaron en la acción esperada. **Las dos garantías forzadas por código, probadas aparte y de verdad** (`apps/api/test/cerebroForzado.test.ts`, sin depender de que el LLM real se comporte de cierta forma): `decidirEscaladaForzadaPorTool` (la decisión de forzar, extraída como función pura, sin I/O) probada con amarillo/rojo/verde/otra-tool; y dos tests que mockean el SDK de Anthropic (nunca la lógica de negocio, y sin necesitar `ANTHROPIC_API_KEY` real) para controlar exactamente qué "dice" el modelo — uno confirma que, aunque el modelo mockeado responde con un texto de confirmación y NUNCA llama a `escalarAHumano`, el semáforo real (Tequeños + domingo real, contra la DB) igual fuerza `escalada`; el otro mockea el modelo para que pida una tool sin parar y confirma que el loop corta exactamente a las 6 vueltas (`MAX_VUELTAS_TOOL_USE`), con el fallback + escalada esperados, no antes ni indefinido. **Bug encontrado en esa misma revisión, corregido**: cuando el código forzaba la escalada sin que el modelo llamara a `escalarAHumano`, el texto que quedaba registrado seguía siendo la confirmación indebida que el modelo había escrito (el estado decía `escalada` pero el mensaje al cliente decía "confirmado") — `evaluarTurno` ahora distingue "el modelo escaló por su cuenta" de "el código forzó la escalada" y en el segundo caso reemplaza el texto por `RESPUESTA_ESCALADA_FORZADA_FIJA` (nunca confirma, avisa que queda pendiente de revisión); probado con el contenido exacto del mensaje, no solo el estado, más un test de regresión que confirma que el texto propio del modelo SÍ se conserva cuando la escalada fue una decisión suya. **`crearPedido`: hecho** — el bot ya puede registrar un pedido real, no solo consultar. 0019 agrega `order_items.catering_item_id` (nullable, FK a `catering_items`) y vuelve `product_id` nullable, con un check que exige exactamente uno de los dos — decisión tomada junto con el cliente (ver AskUserQuestion): catering_items no tiene ningún precio de catálogo (la fuente dice que el operador siempre cotiza a mano, "Validar → Cotizar → Cobrar"), así que las líneas de catering se insertan con `precio_unitario = 0`, mismo criterio que ya usa `delivery`. `services/pedidosTienda.ts` extrae la validación+precio real de `POST /api/orders` (catálogo, tamaños, extras, anticipación, capacidad) para que `crearPedido` la reuse sin duplicarla; `services/pedidosCatering.ts` re-evalúa el semáforo del lado del servidor SIEMPRE (nunca confía en que el modelo solo haya llamado a `crearPedido` después de ver verde) y rechaza el pedido completo si algún ítem no da verde — ese rechazo además fuerza `escalada` (extensión de `decidirEscaladaForzadaPorTool`), probado con un test real donde el modelo mockeado salta directo a `crearPedido` con un ítem de catering por debajo del mínimo, sin llamar antes al semáforo. Teléfono es obligatorio siempre (incluso en WhatsApp con el remitente ya conocido) y es la clave de `findOrCreateCustomer` — no el canal/external_id de la conversación — así el mismo cliente queda reconocido entre WhatsApp/FB/IG; el canal de `orders.canal` sí sigue saliendo de la conversación real. `sede_id` quedó conectado de punta a punta como parámetro (bug encontrado de paso: ni siquiera `POST /api/orders` lo pasaba nunca a `insertarPedido` pese a que la columna existe desde 0004) — hoy siempre null porque no hay mapeo real de número de WhatsApp → sede, se conecta cuando existan los números reales. Pago: si el cliente dice que va a pagar por adelantado, el pedido nace en `payment_pending`; nunca se procesa ni verifica ningún comprobante — el bot hoy es solo texto, no puede ver imágenes (capturas de pago), queda señalado como pendiente para una tarea futura. **Bug real encontrado con el modelo real, corregido**: `crearPedido` inicialmente esperaba el slug exacto del producto (como manda `apps/web`, que ya conoce el catálogo estructurado) — el bot solo tiene el nombre aproximado que escribió el cliente (mismo criterio que `consultarPrecio`), así que todo intento de pedido fallaba con `PRODUCTO_NO_ENCONTRADO`. Se agregó `productoParaPedidoPorBusqueda` (slug exacto O texto aproximado, el slug exacto sigue priorizando — no cambia nada para `apps/web`). Probado con 2 casos reales completos (`apps/api/test/cerebro.test.ts`, casos 9 y 10) que terminan en un pedido de verdad creado y verificado contra la base (número real, estado, total, cliente, item) y borrado al final: tienda simple → `confirmed`; catering verde con adelanto → `payment_pending`. La conversación real con el modelo a veces pide una confirmación extra antes de crearPedido (variación normal, no un bug) — los tests simulan hasta 4 turnos insistiendo con una confirmación genérica, igual que haría un cliente real. Sin conectar a nada todavía, a propósito (ni webhook ni envío real de mensajes). Pendiente: credenciales reales de Meta.
- 🚧 **Semana 2 (cont.) — `POST /webhook` conectado de verdad a `cerebro.ts`, async + idempotente (2026-09-24)**: antes de esto, `POST /webhook` solo loggeaba el payload crudo y no llamaba a `procesarMensajeEntrante` en ningún lado — confirmado leyendo el código, no asumido. Ahora parsea el payload real de WhatsApp Cloud API (`bot/parsearMensajesWhatsApp.ts` — solo mensajes de texto; otros tipos de mensaje y Messenger/Instagram se ignoran a propósito por ahora, sin payload real de esos dos todavía para construir el parser sin adivinar su forma) y llama al cerebro real. Meta considera fallido cualquier webhook que tarde más de ~3s en responder y reintenta el mismo mensaje — el handler ahora responde `200` apenas termina la única parte síncrona (la marca de idempotencia, ver abajo) y procesa el resto en segundo plano sin esperarlo (`bot/procesarWebhookWhatsApp.ts`, fire-and-forget — válido porque `apps/api` es un proceso persistente en Coolify, no serverless). Idempotencia real: 0024 agrega `mensajes_webhook_procesados` (el `mensaje_id` real de WhatsApp como PK) — un `insert ... on conflict do nothing` síncrono ANTES de responder marca el mensaje; si Meta reintenta el mismo id, el insert no inserta nada y no se vuelve a correr el cerebro ni se duplica un pedido. `conversacionesRepo.ts` (nuevo) resuelve la sede por `whatsapp_phone_number_id` y hace find-or-create de la conversación — tampoco existía antes (`procesarMensajeEntrante` asumía un `conversacionId` ya dado, no lo resolvía). Si el cerebro falla en el background (Meta ya no puede reintentar, ya recibió su 200), se loggea el error real y se fuerza `escalada` en la conversación como red de seguridad — nunca queda un mensaje real sin respuesta y sin que nadie se entere; dos transacciones separadas (no una) para que, si la segunda falla y hace rollback, la conversación de la primera siga existiendo y haya algo que escalar. Probado con evidencia real, no solo revisando el código (`apps/api/test/webhookWhatsApp.test.ts`, SDK de Anthropic mockeado con delays reales de 1.2s por vuelta — no simulados): el POST responde en menos de 2.5s aunque el cerebro tarde ~3.6s reales de fondo, y el mismo mensaje (mismo id real de WhatsApp) mandado dos veces no duplica ni el historial de la conversación ni un pedido — verificado contra la base real, incluido un pedido de tienda real creado vía `crearPedido`. **Pendiente**: `apps/api` todavía no se redesplegó en Coolify con este código (ver §9) — hace falta antes de que esto sirva contra tráfico real de Meta.
- 🚧 **Semana 2 (cont.) — eventos de Messenger/Instagram sin procesar, guardados en crudo (2026-09-24)**: como todavía no hay parser real para esos dos canales, antes un evento de Messenger (`object: "page"`) o Instagram (`object: "instagram"`) que llegara a este mismo webhook se perdía apenas rotaban los logs de Coolify — solo quedaba el `app.log.info` genérico. 0025 agrega `eventos_meta_sin_procesar` (`canal`, `payload` jsonb, `recibido_en`) — `bot/parsearMensajesWhatsApp.ts` gana `detectarCanalNoWhatsApp` (lee el `object` real del payload, nada más) y el handler guarda el **payload crudo completo**, no un resumen, antes de responder. El objetivo es poder construir el parser real de Messenger/Instagram después contra ejemplos que de verdad llegaron, no a ciegas contra la documentación de Meta. Probado con evidencia real (`apps/api/test/webhookEventosNoWhatsApp.test.ts`, payloads reales con la forma real de la Messenger Platform/Instagram Messaging API): un evento de cada canal se guarda con el `canal` correcto y el payload íntegro (comparado campo por campo, no solo que exista una fila), y un payload real de WhatsApp confirmadamente NO cae acá (sin falsos positivos).
- 🚧 **Semana 2 (cont.) — el bot ya responde de verdad por WhatsApp, y un fallo interno escala en vez de perderse (2026-09-24)**: confirmado antes de tocar nada — `procesarMensajeEntrante` (`cerebro.ts`) nunca había llamado a `enviarMensajeMeta`, solo escribía la respuesta del bot en `conversaciones.historial`; y `enviarMensajeMeta` seguía siendo el stub que lanzaba excepción siempre. El bot procesaba todo bien internamente pero jamás le llegaba nada al cliente. Ya está conectado: `bot/meta.ts` implementa el envío real contra la Cloud API de WhatsApp (`POST https://graph.facebook.com/v21.0/{phone_number_id}/messages`), gateado por `META_WHATSAPP_TOKEN` (mismo criterio que `META_APP_SECRET`: se lee directo de `process.env`, no está en `env.ts`, falla visible y nunca en silencio si falta — documentado en `.env.example`, pendiente configurar en Coolify). `bot/procesarWebhookWhatsApp.ts` llama a `enviarMensajeMeta` con el texto real que generó `evaluarTurno`, dentro del mismo try/catch que ya forzaba `escalada` — así un fallo al ENVIAR pesa exactamente igual que un fallo al CALCULAR la respuesta (para el cliente, las dos son silencio). La red de seguridad ahora también deja un motivo real e inspeccionable: `forzarEscaladaDeSeguridad` escribe `contexto.ultimoError.motivo` con el mensaje real del error (no había columna para esto — `contexto` ya estaba documentada como estructura libre para justo este tipo de bookkeeping). Probado con evidencia real: `apps/api/test/meta.test.ts` (fetch mockeado, sin credenciales reales de Meta — no existen todavía) confirma la URL/headers/body exactos de la llamada real y que falla visible sin token; `apps/api/test/webhookWhatsApp.test.ts` se extendió para confirmar que la respuesta del bot SÍ se manda por WhatsApp (fetch llamado una vez, con el texto real) y que un reintento de Meta no la manda dos veces — y un caso nuevo fuerza un error REAL del SDK de Anthropic (`mockCreate.mockRejectedValueOnce`, no un rechazo de negocio) y confirma que la conversación queda `escalada` con el motivo real del error guardado, sin que se intente mandar nada. **Importante para mañana**: hasta que `META_WHATSAPP_TOKEN` se configure de verdad en Coolify, CUALQUIER respuesta que el bot calcule terminará escalada (el envío real siempre va a fallar sin el token) — es el comportamiento correcto y esperado, no un bug, pero significa que un humano va a tener que responder manualmente por WhatsApp hasta que el token esté puesto.
- 🚧 **Semana 3 — Dashboard v1**: `apps/admin` scaffoldeado y probado contra el Supabase real — login, pedidos (lista + cambio de estado + **tiempo real**, 0016: la lista se actualiza sola vía Supabase Realtime, verificado cambiando un estado desde afuera del navegador), stock por sede, **clientes (CRM básico)** con historial de pedidos por cliente (reusa `usePedidos`/`TablaPedidos`, sin duplicar lógica) y columna "Último pedido" en la lista (consulta agregada sobre `orders`, sin cambio de esquema — el máximo `creado_en` por `customer_id`), **atribución por canal** con filtro de fecha, **bandeja de conversaciones** (`/conversaciones` — lista las escaladas por el bot, historial + responder; enviar transiciona `escalada → atendida_por_operador` con el mismo trigger de máquina de estados que orders, 0017; el envío real a Meta era un stub en `apps/api/src/bot/meta.ts` en ese momento — ya no, ver más abajo). RLS activa en `orders`/`stock` (0011), `customers` (0014) y `conversaciones` (0017) — todo verificado con JWT real contra la API REST real, incluidos los triggers de transición de estado (orders y conversaciones). 0012/0013 corrigieron un hallazgo real de seguridad (ver §9). Desplegado en Vercel (`bake-brothers-admin.vercel.app`, ver §9). **Semáforo de catering: hecho** (`evaluarSemaforoCatering` en `packages/domain`, `evaluarSemaforoCateringPedido` como tool del bot en `apps/api/src/bot/tools.ts`) — 0018 agrega `reglas_catering.admite_corte_noche_anterior` (decisión tomada junto con el cliente, no en silencio: `anticipacion_horas` plano no alcanzaba para el corte de las 8:30pm, que no es uniforme entre los 14 ítems). Verificado con datos reales dos veces (réplica local + Supabase real de producción). Sin conectar a nada todavía, a propósito. **"Nuevo pedido": hecho** (`apps/admin/src/pages/NuevoPedido.jsx`) — un operador arma un pedido real a mano, sin pasar por el bot. Puente nuevo `POST /api/dashboard/orders` + `GET /api/dashboard/orders/:numero/comprobante.pdf` en `apps/api`, protegido por JWT real: `auth/verificarJwtOperador.ts` verifica la firma contra el JWKS público de Supabase (ES256, clave asimétrica — sin secreto compartido que manejar) y resuelve rol/sede_id reales consultando `usuarios_dashboard` con la conexión de `app_api`, nunca confiando en lo que mande el navegador — un operador queda forzado a su propia sede aunque mande otra en el body (probado real); un admin puede elegir sede. Reusa `pedidosTienda.ts`/`pedidosCatering.ts` (los del bot) sin duplicar lógica — incluye que el gate "solo verde" de catering aplica igual acá, sin excepción para el operador (decisión deliberada, no se construyó ningún override). **Combos como pedido real: nuevo** (`services/pedidosCombos.ts`, 0020) — `order_items.combo_id` (tercera vía junto a product_id/catering_item_id, exactamente una de las tres), precio = `combos.precio_promo` fijo. Un combo con `canal_permitido='whatsapp'` exclusivo se rechaza desde el dashboard (probado real, creando un combo temporal de prueba porque ningún combo real de hoy es así). Comprobante en PDF con **pdfkit** (JS puro, sin Chromium — la imagen Alpine de Coolify es chica) generado al vuelo desde el estado real del pedido, con el logo real (`apps/api/assets/`, copiado explícito en el Dockerfile porque `pnpm deploy` no lo garantizaba) — verificado visualmente, layout y totales correctos. "¿Ya pagó?" Sí/No mapea limpio a `paid`/`confirmed` (confirmado por el propio comentario de `orderStatus.ts`: "confirmed → in_production existe para el pago contra entrega") — `payment_pending` queda reservado para el adelanto del bot, no participa acá. **Tres bugs reales encontrados recién al probar contra el JWT real** (no en la revisión de código): (1) `app_api` no tenía grant en `usuarios_dashboard` — 0021 lo agrega; (2) esa tabla tiene RLS y solo tenía política de SELECT para `authenticated`, ninguna para `app_api` — el grant solo no alcanzaba, 0022 agrega la política de bypass que sí tienen orders/stock/customers/conversaciones desde que se les activó RLS; (3) CORS no incluía el origen de `apps/admin` (ni local ni producción) — agregado. Probado con 7 casos reales de punta a punta (`apps/api/test/dashboardOrders.test.ts`, JWT real de un operador de prueba vía Supabase Auth, sin mock de la verificación): sin auth, JWT inválido, tienda+combo con sede forzada, catering verde pagado, combo whatsapp-exclusivo rechazado, admin eligiendo sede, y el PDF real (bytes `%PDF`) — el caso de rol admin corre en una invocación de vitest aparte (`TEST_ROL_ADMIN=1`) porque el propio test no puede cambiarle el rol al usuario de prueba (mismo motivo que el bug 2: RLS). **Verificación en navegador: completada después** (se resolvió el bloqueo del rate limit — ver el punto de "cuentas reales de personal" más abajo — y se confirmó la pantalla completa logueado de verdad). **Pendiente**: Kanban por columnas (solo se hizo la parte de tiempo real), combos con CRUD (desde el dashboard — vender un combo ya funciona, administrarlos todavía no), envío real de mensajes a Meta.
- 🚧 **Semana 3 (cont.) — cuentas reales de personal + identidad visual del dashboard**: las 3 cuentas reales de operadores/admin (`«cuenta operador Cedros — ver gestor de contraseñas»` → operador/Cedros, `«cuenta operador Santa Marina — ver gestor de contraseñas»` → operador/Santa Marina, `«cuenta admin — ver gestor de contraseñas»` → admin/sin sede) ya existen en `usuarios_dashboard`, con login real probado (password fuera de este archivo). El signup público (`/auth/v1/signup`) seguía bloqueado por el mismo rate limit de emails de Supabase que ya había frenado la verificación de "Nuevo pedido" — se creó cada cuenta con INSERT directo en `auth.users`/`auth.identities` (password hasheado con pgcrypto `crypt(..., gen_salt('bf'))`, el mismo bcrypt que usa Supabase Auth; `email_confirmed_at` seteado directo, sin depender de que el dominio reciba correo — confirmado con `nslookup`: `bake-brothers.com` no tiene MX, no puede recibir email real hoy). Antes de tocar las 3 cuentas reales se validó el método completo con una cuenta descartable (creada, un login por password real contra `/auth/v1/token` confirmó un `access_token` de verdad, borrada). En esa validación salió un bug real de Postgres/GoTrue: dejar `confirmation_token` (y las demás columnas `*_token`/`email_change*`) en `NULL` en vez de `''` rompe el login con `500 unexpected_failure` — GoTrue las escanea como `string` Go, no como nulables (`sql: Scan error on column ... converting NULL to string is unsupported`, visible en los logs de `auth_logs`). Las 3 cuentas reales ya se crearon con esas columnas en `''` desde el inicio. Saludo nuevo al entrar: `AuthContext.jsx` ahora trae `sedes(nombre)` en el mismo query de `usuarios_dashboard` (mismo patrón que ya usan `usePedidos`/`useConversaciones`); operador ve "Bienvenido/a, Administrador/a de [sede real]", admin ve un saludo general sin sede — verificado con captura real logueado como ambos roles. Identidad visual: `imagenes/logo/` tenía 5 archivos nuevos (logo real sin fondo + 4 variaciones cromáticas); se copió `LogoBakeBrothers-sin-fondo.png` a `apps/admin/public/img/logo-bakebrothers.png` y reemplaza el texto placeholder del header y del login. Se muestreó el color real de `BakeBrothers-caramelo.png` (`#A96E34`) y se agregó como `--color-caramelo`/`--color-caramelo-suave` en `index.css` — antes la interfaz era blanco/negro/gris puro; ahora el nav activo, su hover y el saludo lo usan (las variantes negro/blanco/crema no se usaron: casi idénticas a tokens ya existentes o sin ningún fondo oscuro real donde aplicarlas). **Bug de plataforma encontrado al verificar, corregido**: el logo con solo `h-9 w-auto` (mismo patrón que ya usa `apps/web/src/components/Logo.jsx`) se renderizaba aplastado (17.5px de ancho en vez de ~64px) específicamente en el navegador de previsualización de esta sesión — el motivo exacto no se determinó (no dependía de flexbox anidado, confirmado quitando un wrapper de sobra), pero forzar `width`/`height` explícitos en el `<img>` (además de las clases) lo arregló de forma robusta e independiente del motor de renderizado. Build y los 54+23 tests de siempre en verde.
- 🚧 **Semana 2 (cont.) — confirmado: una conversación escalada/atendida por operador NO recibe respuesta automática del bot (2026-09-24)**: antes de conectar a Meta se pidió confirmar este comportamiento con evidencia real, no solo revisando el código. Resultado: **ya estaba bien construido desde que se escribió `procesarMensajeEntrante`** (`cerebro.ts`) — cuando el estado es `escalada` o `atendida_por_operador`, la función guarda el mensaje del cliente en `historial` (para que el operador lo vea) y devuelve `null` sin llamar a `evaluarTurno` (el loop que habla con Claude); `procesarWebhookWhatsApp.ts` ya interpretaba ese `null` como "no hay nada que mandar" y no llamaba a `enviarMensajeMeta`. No hizo falta ningún cambio de código, solo faltaba la prueba real que lo confirmara. Se agregó (`apps/api/test/webhookWhatsApp.test.ts`, 2 casos nuevos vía `it.each` para `escalada` y `atendida_por_operador`): una conversación de prueba se crea directo en ese estado con historial previo, se le manda un mensaje nuevo por el webhook real, y se confirma que el historial crece en exactamente una entrada (`rol: cliente`), el `estado` no cambia, y — lo más importante — `mockCreate` (el SDK de Anthropic) y `mockFetch` (el envío por WhatsApp) **nunca se llaman**. La única forma de que el bot vuelva a responder solo es que el operador devuelva la conversación a `activa` a mano (ya existe esa transición en `conversationStatus.ts`/`Conversaciones.jsx`). 5/5 tests del archivo en verde contra Supabase real (rol temporal `temp_webhook_escalada_test`, dropeado al terminar).
- 🚧 **Semana 3 (cont.) — la bandeja de Conversaciones ya manda el mensaje real por WhatsApp (2026-09-24)**: hasta ahora "enviar" en `/conversaciones` solo escribía `historial`/`estado` directo en Supabase — el envío real a Meta era el stub que siempre lanzaba (ver bullet de arriba). Nueva ruta `POST /api/dashboard/conversaciones/:id/responder` (`routes/dashboardConversaciones.ts`), protegida por el mismo `verificarJwtOperador` que ya usa "Nuevo pedido": resuelve la conversación real, fuerza que un operador (no admin) solo pueda responder conversaciones de su propia sede (nunca confía en lo que mande el cliente — mismo criterio que `crearPedidoDashboard`), resuelve el `whatsapp_phone_number_id` real de esa sede, y llama a `enviarMensajeMeta` — la MISMA función real que ya usa el bot, no una segunda implementación. **Orden estricto**: solo si el envío tiene éxito se actualiza `historial`/`estado` (`services/responderConversacion.ts`) — un fallo (sin token todavía, error real de Meta, sede sin WhatsApp configurado, sin sede asignada) se devuelve tal cual al operador (`error`/`detalle` reales), nunca un "listo" falso. `apps/admin`: `Conversaciones.jsx`/`useConversaciones.js` ya no escriben directo en Supabase para responder — pasan por `apiClient.js` (mismo patrón que "Nuevo pedido"), y el error se muestra inline en la pantalla (no un `alert()`), con `error.message`/`error.detalle` visibles. Probado con 7 casos reales de punta a punta (`apps/api/test/dashboardConversaciones.test.ts`, JWT real de las 3 cuentas reales de personal — sin mock de la verificación): sin auth, envío exitoso (URL/headers/body de la Cloud API verificados igual que en `meta.test.ts`, y recién ahí `historial`/`estado` se actualizan), envío fallido (historial/estado quedan intactos, el error real llega al caller), operador de otra sede rechazado (403, sin intentar mandar nada), admin puede responder cualquier sede, conversación sin sede asignada (422) y sede sin WhatsApp configurado (422). **Bug real encontrado armando el test, corregido en el test — no en el código**: mockear `fetch` a ciegas para simular el envío a Meta también interceptaba el fetch real que usa `jose` (`createRemoteJWKSet`) para traer el JWKS de Supabase dentro de `verificarJwtOperador` — todo devolvía 401 en silencio hasta que se corrigió el mock para dejar pasar cualquier URL que no sea `graph.facebook.com`. **Verificación en navegador: intentada, bloqueada por el sandbox, no por el código** — logueado de verdad como `«cuenta operador Cedros — ver gestor de contraseñas»` contra un `apps/api` local (rol temporal de Postgres, `.env` local descartado al terminar) se pudo ver la conversación real y mandar el mensaje, pero la llamada del servidor al JWKS de Supabase falló con `SELF_SIGNED_CERT_IN_CHAIN` — un proxy TLS del sandbox de este navegador de previsualización, confirmado con el error real de Node/undici, no algo del código (los tests automatizados corren fuera de ese sandbox y sí llegan a la red real, con los 7 casos ya probados como evidencia). Queda anotado por si vuelve a aparecer en una próxima verificación en navegador de este entorno.
- 🚧 **Semana 3 (cont.) — Panel de Métricas para el dueño/admin (2026-09-24)**: `apps/admin/src/pages/Metricas.jsx`, nueva. Ingresos, pedidos, ticket promedio, productos/combos más vendidos (por cantidad y por ingresos — no se asume que coinciden) y tendencia diaria, con filtro de rango de fechas (presets Hoy/Esta semana/Este mes/Personalizado, mismos `<input type=date>` que ya usa `Atribucion.jsx`) y de sede (admin: selector "todas o una"; operador: bloqueado a la suya, mismo patrón visual que `Stock.jsx` — badge fijo, sin `<select>`). **Se mantiene separada de `Atribucion.jsx`** (decisión evaluada, no en silencio): el alcance pedido no menciona desglose por canal en ningún punto — son dos lentes distintas sobre `orders` (financiero/operativo vs. marketing) y fusionarlas hubiera expandido el alcance sin que se pidiera.

  **Hallazgo real antes de escribir nada**: `order_items` nunca recibió grant a `authenticated` cuando 0012/0013 cerraron el hueco de seguridad (esas migraciones solo re-otorgaron `orders`/`stock`/`sedes`/`products`/`usuarios_dashboard`) — un usuario logueado del dashboard no podía leerla (`permission denied`), bloqueante para "productos más vendidos". 0026 lo corrige: `grant select` a `authenticated`, RLS habilitada (estaba deshabilitada desde 0004) con el mismo criterio que `orders`/`conversaciones` (`app_api` pasa libre, `authenticated` se filtra por sede vía join a `orders`, porque `order_items` no tiene `sede_id` propio).

  **Arquitectura de las consultas**: en vez de traer filas crudas al navegador y sumar en JS (lo que ya hace `Atribucion.jsx`, con el techo de 1000 filas de PostgREST), 0026 agrega 3 funciones SQL agregadas (`metricas_kpis`, `metricas_productos_vendidos`, `metricas_tendencia_diaria`) expuestas como RPC de Supabase, `security invoker` para heredar el RLS de quien llama sin duplicar el filtro de sede adentro de la función. **`GRANT EXECUTE` explícito a `authenticated` en las 3** — 0013 también había revocado el privilegio por defecto que Postgres le da a funciones nuevas, no solo a tablas; sin ese grant la función existe y PostgREST la expone en el schema cache, pero cualquier llamada real devuelve `permission denied` (encontrado por diseño, no por prueba y error — ya se sabía por 0013 antes de escribir la migración). "Ingreso" = todo estado de pedido excepto `cancelled` (`ESTADOS_QUE_CUENTAN_COMO_INGRESO`, nuevo en `packages/domain/src/orderStatus.ts`, con test propio) — la función SQL no puede importar TS, así que la lista se duplica ahí a propósito, mismo criterio que ya existe entre `conversationStatus.ts` y su trigger (0017). Fecha de referencia: `creado_en` (no `fecha_entrega`), igual que `Atribucion.jsx`. `metricas_tendencia_diaria` usa `generate_series` para no saltarse días sin pedidos (un hueco silencioso mentiría sobre si un día tuvo 0 pedidos o no se calculó). `metricas_productos_vendidos` excluye líneas de catering a propósito (`precio_unitario` siempre 0, se cotiza a mano — no aporta nada comparable).

  **Validado en dos capas, como siempre**: cadena `0001→0026` completa contra Postgres 16 limpio en Docker (saltando 0010/0015, que dependen de pgvector — no disponible en la imagen vanilla, sin relación con esta migración), con datos de prueba reales insertados a mano (2 sedes, estados mixtos incluido uno `cancelled`) confirmando con números exactos: operador de una sede solo ve su propia sede (RLS), `cancelled` se excluye de ingresos pero sigue siendo visible en `order_items` (RLS es por sede, no por estado), admin ve todo o filtra por sede, y `anon` sin sesión es rechazado. Aplicada después a Supabase real. **Verificación explícitamente pedida**: las 3 RPC se llamaron por HTTP real con el JWT real de `«cuenta operador Cedros — ver gestor de contraseñas»` (operador, no `postgres`/`service_role`) — primero contra datos vacíos (200 con array vacío, no error), después insertando un pedido real de prueba en Cedros y repitiendo la llamada (200 con los números exactos del pedido insertado), y confirmando que sin `Authorization` la llamada falla con `403`/`permission denied`. Pedido de prueba borrado al terminar. Verificación final en el navegador real, logueada como `adminalameda` (operador: badge de sede fijo, sin selector) y como `adminbake` (admin: selector con "Todas las sedes"/Cedros/Santa Marina) — incluyó insertar un pedido real de prueba con un producto y un combo, recargar, y confirmar que los KPIs/top-productos/filtro-por-sede en pantalla coincidían exactamente con lo insertado (S/ 77.00, 2 und. de un producto, 1 und. de un combo, 0 al filtrar a la sede sin el pedido) — borrado al terminar. Gráfico de tendencia: SVG propio sin dependencia nueva (`apps/admin` no tenía ninguna librería de charts). Build y los 55+27 tests de siempre en verde.

- 🚧 **Semana 3 (cont.) — bug real de timezone en el Panel de Métricas, corregido (2026-09-24)**: pedido de confirmación explícita con evidencia real, no dar el componente por bueno solo porque existe. Dos puntos:

  **(1) Días sin pedidos en la tendencia**: confirmado en el navegador con datos reales — un rango de 5 días con pedidos solo en 2 de ellos (los otros 3 deliberadamente vacíos) muestra los 5 días en el SVG (inspeccionado el DOM real, no solo la captura visual): los 3 días sin pedidos existen como `<rect>` con `height="0"` en la posición correcta del eje, con su `<title>` mostrando "día: S/ 0.00" — no desaparecen del gráfico. `metricas_tendencia_diaria` (0026) ya lo hacía bien desde el diseño (`generate_series` + `left join`), esto solo lo confirma con evidencia real en pantalla.

  **(2) Bug real encontrado en el límite de "Hoy" — corregido (0027)**: `SHOW timezone` en el Supabase real de este proyecto confirma sesión en `UTC` (el default de Supabase). Las 3 funciones de 0026 casteaban `fecha::timestamptz` directo, que Postgres interpreta con el timezone DE LA SESIÓN (UTC), no el del negocio (Lima, UTC-5). Reproducido con un pedido real antes de corregir: un pedido insertado con `creado_en` = hoy 21:00 hora Lima devolvía `pedidos: 0` en `metricas_kpis('hoy','hoy')` — 21:00 Lima cae fuera de la ventana `[hoy 00:00 UTC, mañana 00:00 UTC)` que la función calculaba (esa ventana en realidad cubre Lima 19:00 de AYER a Lima 19:00 de HOY, corrida 5 horas). Cualquier pedido tomado por WhatsApp después de las 7pm hora Lima no contaba como "de hoy" hasta el día siguiente. Fix en 0027: `fecha::timestamp at time zone 'America/Lima'` (medianoche EN LIMA, no en la sesión) en las 3 funciones — timezone hardcodeado a propósito, el negocio opera en un solo lugar. Validado contra Docker limpio con 3 pedidos de prueba a las 10am/7pm/11:59pm hora Lima del mismo día — los 3 quedan agrupados en el día correcto, ninguno se fuga a días adyacentes. Reaplicado a Supabase real y reproducido el mismo caso que antes fallaba: ahora `metricas_kpis('hoy','hoy')` cuenta el pedido de las 9pm — confirmado por RPC con el JWT real de un operador y también clickeando "Hoy" en el navegador real logueado. **De paso, el front también se hizo a prueba de esto**: `rangoHoy`/`rangoEstaSemana`/`rangoEsteMes` (`Metricas.jsx`) calculaban la fecha con `new Date().getDate()` del navegador — funciona si el dispositivo tiene el SO en hora de Lima (es lo esperado para el personal real), pero no lo garantiza. Se cambió a `Intl.DateTimeFormat` con `timeZone: 'America/Lima'` explícito, para no repetir del lado del cliente el mismo tipo de supuesto que ya causó el bug del lado del servidor. Pedidos de prueba borrados al terminar. Build y los 55+27 tests en verde.

- 🚧 **Semana 2 (cont.) — el bot ya puede vender combos, clasificados por datos reales (2026-09-24)**: `crearPedido` gana items `tipo: 'combo'`, reusando `services/pedidosCombos.ts` (ya construido para "Nuevo pedido" del dashboard) — no se duplicó esa lógica, se generalizó. Los 13 combos activos de hoy se leyeron de la base (no de una lista a mano) y clasificaron limpio en 3 grupos, sin ningún caso ambiguo:
  - **Grupo 1** (`combo_items` definidos, `permite_cambios=false`, 5 combos: Combo para ti, Combo Perfecto, Pack Postres de Locura, Pack Tres Delicias, Pie Pack) — el bot cierra directo, sin marca.
  - **Grupo 2** (`combo_items` definidos, `permite_cambios=true`, 5 combos: Combo Horneamos con amor, Combo Ideal, Pack Trio Cheesebake, Pack Trio Imperdible, Tortipack) — el bot cierra igual (nunca hace esperar al cliente "por si acaso"), pero el pedido nace con `orders.requiere_confirmar_combo=true` (0028, boolean simple) para que el equipo lo note en su revisión normal antes de preparar.
  - **Grupo 3** (sin `combo_items`, "sujeto a stock del día", 3 combos: Pack 12 empanadas, Pack 6 empanadas, Pack Petitbro) — el bot no tiene con qué confirmar una composición que no existe, escala a un humano (`decidirEscaladaForzadaPorTool` extendido con `COMBO_SIN_COMPOSICION_DEFINIDA`, mismo criterio que ya existía para catering en amarillo/rojo).

  Para el Grupo 2, la sustitución real que elige el cliente se captura como **datos estructurados** (líneas nuevas en `order_items` con `product_id` real y `precio_unitario=0`, mismo patrón que ya usa catering — el combo cobra su precio fijo una sola vez), no como texto libre — el pedido sigue siendo consultable igual que cualquier otro. `consultarCombo` (ya existente) le da al modelo `items`/`permiteCambios` para decidir el grupo antes de llamar a `crearPedido`; el SYSTEM_PROMPT ganó una regla 6 explicando esto.

  **`pedidosCombos.ts` se generalizó para las dos direcciones** (antes solo rechazaba `canal_permitido='whatsapp'` desde el dashboard) — ahora `comboDisponibleEnCanal` cubre ambos sentidos, y la señal de "esto lo vende un humano, no el bot" es el mismo `canalPedido==='presencial'` que ya usa `orders.canal` (sin un segundo parámetro que diga lo mismo dos veces). Las reglas de Grupo 2/3 solo se activan cuando decide el bot — un operador humano ya confirma todo a mano al vender, no necesita esta red de seguridad (`crearPedidoDashboard.ts` sigue exactamente igual que antes). El error `COMBO_NO_DISPONIBLE_PRESENCIAL` se renombró a `COMBO_NO_DISPONIBLE_EN_ESTE_CANAL` (mismo comportamiento real, nombre genérico ahora que cubre las dos direcciones) — `dashboardOrders.test.ts` actualizado y reverificado contra Supabase real, sin regresión.

  Probado con 4 casos reales contra Supabase real y el modelo real de Anthropic (`apps/api/test/cerebro.test.ts`, casos 11-14, sin mock): Grupo 1 (Pack Tres Delicias) → pedido creado sin flag; Grupo 2 (Tortipack, pidiendo "las dos porciones de carrot cake") → pedido creado con flag, mismo mensaje de confirmación inmediato que el Grupo 1 (se verificó explícitamente que el flag no cambia la respuesta al cliente), y la sustitución quedó guardada como línea de producto real con precio 0; Grupo 3 (Pack 6 empanadas) → el bot escala, cero pedidos creados; combo exclusivo presencial (Combo Ideal) pedido por WhatsApp → rechazado, cero pedidos creados (mismo criterio que ya prueba `dashboardOrders.test.ts` en la dirección contraria). Los 10 casos previos de `cerebro.test.ts` (precio, disponibilidad, catering, pedidos de tienda) siguen pasando sin cambios — 14/14 en verde. Migración 0028 validada contra Docker limpio (`0001→0028`) antes de aplicarse a Supabase real. Build y los 55+27 tests estructurales de siempre en verde.

- 🚧 **Semana 3 (cont.) — Conversaciones en tiempo real, con aviso sonoro (2026-09-25)**: mismo patrón que `orders` (0016) — `useConversaciones.js` se suscribe a `postgres_changes` sobre `conversaciones` (sin filtro server-side, recarga la lista entera en cualquier cambio, igual de robusto que `usePedidos.js`) y ya no hace falta recargar la página para ver una escalada nueva. Migración 0029: agrega `conversaciones` a la publicación `supabase_realtime` (Realtime respeta la RLS de sede de 0017, un operador solo se entera de lo suyo, igual que orders) y le pone `replica identity full` — esto último es la diferencia real con orders: el aviso sonoro solo debe sonar cuando una conversación *pasa* a `escalada` (una transición real), no en cada mensaje nuevo de una que ya lo está (el cliente sigue escribiendo mientras espera, eso solo toca `historial`) ni cuando otro operador la atiende — para distinguir esos casos en el cliente hace falta el `estado` ANTERIOR en el evento de `UPDATE`, que Postgres no manda con el replica identity por defecto (solo la PK).

  Aviso sonoro: `apps/admin/src/utils/sonidoAviso.js`, dos tonos cortos generados con Web Audio API (sin archivo de audio ni librería nueva) — un solo `AudioContext` reusado, nunca rompe la pantalla si el navegador lo bloquea (falla en silencio, `console.warn`). La restricción real de autoplay de los navegadores (el audio necesita una interacción previa del usuario en esa sesión) no hizo falta resolverla con ningún paso extra: **verificado real en el navegador**, no asumido — el login ya cuenta como esa interacción.

  **Verificación real de punta a punta**: dos pestañas logueadas como `adminalameda` (operador, Cedros), ambas en `/conversaciones`. Se instrumentó `AudioContext.prototype.createOscillator` desde la consola del navegador (sin tocar el código de producción) para contar invocaciones reales, sin poder "escuchar" el audio desde acá. Con un INSERT+UPDATE real simulando el flujo del bot (conversación nace `activa`, pasa a `escalada`, mismo patrón que `procesarMensajeEntrante`): la conversación nueva apareció en las dos pestañas sin recargar, y el contador de osciladores subió a 2 en la pestaña que no tuvo ninguna interacción directa después de cargar — confirma que el código real disparó el aviso sonoro por el evento Realtime, no por casualidad. Casos negativos probados aparte, mismo flujo: un `UPDATE` que solo agrega un mensaje al `historial` (conversación sigue `escalada`) actualiza la lista pero el contador se queda en 0 — no vuelve a sonar; un `DELETE` también se refleja al instante en ambas pestañas. Datos de prueba borrados al terminar. Build y los 55+27 tests estructurales de siempre en verde (sin tests automatizados nuevos — el cambio es 100% frontend + Realtime, la evidencia real es la del navegador).

  **Caso negativo real entre sedes — probado aparte, con evidencia real (2026-09-25)**: que la tabla ya tenga RLS por sede no garantiza que el canal de Realtime la respete — son dos mecanismos distintos, no se asumió. **Hallazgo real al intentar armar la prueba con dos pestañas de dos cuentas distintas**: `supabase-js` (v2.117) sincroniza la sesión entre pestañas del mismo origen (mismo `localStorage`) — loguear `adminsantamaria` en una pestaña nueva también cambió la sesión de la pestaña ya logueada como `adminalameda` (confirmado real: ambas terminaron mostrando "Bienvenido/a, Administrador/a de Santa Marina" sin haber tocado esa pestaña) — dos pestañas del mismo navegador **no pueden sostener dos sesiones de operadores distintos simultáneamente** con el cliente actual. Se rediseñó la prueba sin depender de eso: una sola pestaña fija logueada como `adminsantamaria` (Santa Marina), con control negativo y positivo reales. Negativo: se escaló una conversación real de **Cedros** (`sede_id` verificado antes de disparar) — el contador de osciladores se quedó en 0 y la conversación nunca apareció en la lista de Santa Marina, ni siquiera recargando la página completa (recarga incluida a propósito, para reconfirmar también que el fetch inicial vía RLS normal tampoco la filtra mal). Positivo (para descartar un falso negativo por una suscripción simplemente rota/desconectada): se escaló, en la misma pestaña sin volver a loguear, una conversación real de **Santa Marina** — el contador subió a 2 y la conversación apareció en la lista de inmediato. **Conclusión: RLS sí se aplica también a nivel de Realtime, no hay fuga de datos entre sedes** — no hizo falta ningún cambio de código, la migración 0029 ya lo hacía bien (Realtime hereda RLS de la tabla por diseño de Supabase; esto lo confirma con evidencia real en vez de asumirlo). Datos de prueba borrados al terminar.

- **Semana 4 — Inventario + atribución + cierre**: `stock` conectado al flujo real, atribución de marketing (`campana`/`ctwa_clid`), cierre y entrega.

### Landing de una sola vista en `apps/web` (2026-09-27) — reemplaza el sitio multi-página

> ⚠ **Etapa histórica, ya no es la versión activa.** Esta sección documenta la landing de
> una sola vista tal como existió entre 2026-09-27 y 2026-09-30 — se deja completa porque
> es la historia real del proyecto, pero `apps/web` volvió a ser un sitio de varias páginas
> desde 2026-10-01 (ver "Replanteo a sitio de varias páginas" más abajo, al final de esta
> misma sección). No uses esto como referencia de la estructura actual.

Tarea aparte del roadmap del bot/dashboard: `apps/web` pasó de sitio multi-página (Home/
Catálogo/Producto/Ofertas/Catering/Nosotros/Contacto) a **una sola landing**, orientada 100%
a empujar a WhatsApp — sin carrito, sin checkout, sin formularios. Las páginas viejas y su
lógica (`CatalogContext`, `CatalogGate`, etc.) **se comentaron en `App.jsx`, no se
borraron** (queda `AppTiendaAnterior` inerte por si se retoman). Trabajado por etapas con
aprobación explícita del cliente después de cada una (videos → transición → empanadas →
cierre → pulido).

**Estructura** (`src/pages/Landing.jsx`): `VideosHero` → `EmpanadasGallery` → `ClosingFooter`
+ `WhatsAppFloatButton` fijo. `VideosHero` pinea el primer video (Alfajores Mix) y, atado al
mismo scroll (GSAP ScrollTrigger `scrub`), revela el segundo (Alfajores con Manjar Blanco)
mediante un `clip-path: circle()` que se expande — la transición "wow" pedida, sin animar
`top/left/width` (todo por `transform/opacity/clip-path`, 60fps). Reveal de texto por líneas
con `SplitText` (bundled gratis en `gsap` desde 2025, sin licencia Club GreenSock). Scroll
suave con **Lenis**, atado al ticker de GSAP. `EmpanadasGallery` pinea horizontal en desktop
(`gsap.matchMedia`) y usa scroll nativo con snap en mobile/`prefers-reduced-motion` (deliberado,
la propia tarea permitía simplificar ahí). Todo gatea por `usePrefersReducedMotion`.

**Config editable**: `src/config/landing.js` — precios, productos, mensajes de WhatsApp por
producto, locales, redes. El cliente cambia precios ahí, sin tocar componentes. Número de
WhatsApp real (`912944096`) en `utils/whatsapp.js`, ya existente. Cada CTA deja un
`data-whatsapp-click` + `CustomEvent('whatsapp_click')` con el nombre del producto, listo
para conectar analítica después — **no se integró ninguna herramienta de analítica todavía**,
a propósito (pedido explícito de la tarea).

**Librerías nuevas**: `gsap` + `@gsap/react` + `lenis`. Nada más — se evaluó
`@fontsource/fraunces`/`@fontsource/inter` y se descartó: `index.html` ya cargaba
Fraunces + Albert Sans por `<link>` de Google Fonts, agregar el paquete hubiera sido
una dependencia redundante.

**Assets**: originales (2 videos 360°, fotos de empanadas, logos) viven intactos en
`imagenes/` (raíz del repo, ya trackeados). Copias optimizadas generadas con ffmpeg a
`apps/web/public/`: video en H.264 (`.mp4`) + VP9 (`.webm`) sin audio + poster `.webp`
(primer frame); fotos de empanada a `.webp`. Identidad de los 2 videos (ninguno tenía
nombre claro) resuelta comparando el primer frame de cada uno, confirmada con el cliente
antes de continuar.

**Accesibilidad y SEO — barrido real con Lighthouse mobile, no solo revisado a ojo.**
Primera pasada: Accessibility 84, tres fallos reales:
- `SplitText` (GSAP) inyecta automáticamente un `aria-label` con el texto completo en el
  elemento que divide en líneas — un `<p>` no admite nombre accesible por `aria-label`
  según ARIA-in-HTML. Fix: `role="text"` en ese `<p>` (recomendación propia de la
  documentación de GSAP para este caso, no aplicado al `<h2>` del título porque ahí sí
  rompería la semántica de heading).
- **Contraste insuficiente en todos los CTA de WhatsApp**: texto blanco sobre el verde de
  marca `#25D366` da solo 1.98:1 (WCAG exige 4.5:1 en texto normal). Se oscureció el verde
  a `#0F7B3F` (5.35:1, sigue leyéndose claramente como "verde WhatsApp") en los 4 lugares
  de la landing que lo usan (botón flotante, CTA de cada video, badge de cada empanada,
  CTA del cierre) — **las páginas viejas de la tienda no se tocaron** (no están enrutadas,
  no las audita Lighthouse, fuera de alcance).
- El botón flotante no tiene texto visible en mobile (el `<span>` con la frase se oculta
  bajo `sm:`) y no tenía `aria-label` — se agregó soporte de `ariaLabel` en `WhatsAppCTA` y
  se usa en el flotante.
Segunda pasada: **Accessibility 100/100, SEO 100/100** (agregado `robots.txt`, meta
`description`/Open Graph/Twitter Card con la imagen de Alfajores Mix, `<link rel=canonical>`,
`lang="es-PE"`, preload del poster del primer video con `fetchpriority="high"` para el LCP,
`fetchpriority="low"` en el segundo video).

**Hallazgo real de paso, corregido**: las fotos de empanada se habían generado a 1000px de
ancho — sobredimensionadas para su despliegue real (~220-260px de ancho de tarjeta,
`aspect-[3/4]`). Lighthouse lo señaló como "imagen más grande de lo necesario" con datos
reales (82KB desperdiciados en una sola foto). Se regeneraron a 780px (cubre hasta 3x DPR
en el tamaño real de tarjeta) desde los PNG originales — no desde el `.webp` ya comprimido,
para no perder calidad en cascada — bajando el peso ~30% sin pérdida visible.

**Hallazgo de entorno, no del código — igual que el `SELF_SIGNED_CERT_IN_CHAIN` de una
sesión anterior, documentado en vez de perseguido a ciegas**: el antivirus Kaspersky de
esta máquina Windows intercepta a nivel de red TODO el tráfico HTTP de cualquier Chrome
lanzado localmente (incluido `localhost`) e inyecta un script propio
(`gc.kes.v2.scr.kaspersky-labs.com`) — confirmado con 3 combinaciones distintas de flags de
Chrome (`--proxy-server=direct://`, `--host-resolver-rules`, ninguna funcionó: la
intercepción es a nivel de SO, no de la app) y confirmado **ausente** cuando la misma
página se carga en el Browser pane propio de Claude Code (proceso de navegador distinto).
Esto infla cualquier auditoría de Lighthouse corrida con `npx lighthouse` desde esta
máquina: de 49 requests capturados, 32 eran del script inyectado de Kaspersky, y es la
causa exclusiva del único fallo de Best Practices (`is-on-https`, apuntando al script de
Kaspersky, no a nuestro código). **Performance dio 72/100 localmente (meta ≥85) — no es un
número confiable dado lo anterior.** Se aplicaron igual las optimizaciones reales posibles
(preload del poster/LCP, `fetchpriority`, fotos de empanada más livianas, video ya
optimizado desde el Paso 0) y se deja documentado que conviene remedir con PageSpeed
Insights u otra máquina una vez desplegado, en vez de confiar en un Lighthouse local en
este entorno.

Build limpio y los 55+27 tests estructurales de siempre en verde (sin tests nuevos — el
alcance de esta tarea es 100% frontend estático, sin lógica de dominio/servidor nueva).

**Ajuste post-entrega, con feedback real del cliente (2026-09-28)**: la galería de
empanadas pineaba la sección y traducía la fila en horizontal atada al scroll vertical —
funcionaba, pero el cliente reportó que se sentía confusa en la práctica ("hay como para
deslizar horizontal y vertical", con captura real mostrando scrollbar horizontal propio de
la fila conviviendo con el scroll vertical de la página). Reemplazada por una **cinta
continua (marquee)** que se mueve sola, sin pedirle nada al usuario — mercado peruano,
según el cliente, prefiere algo más simple que scroll-jacking. `EmpanadasGallery.jsx` ya
no usa GSAP/ScrollTrigger en absoluto (se sacó `gsap.matchMedia`, el pin y el scrub): la
lista se duplica una vez (`[...empanadas, ...empanadas]`) y una animación CSS
(`.anim-marquee-empanadas` en `index.css`, reutiliza el `@keyframes marquee` que ya
existía para el marquee de testimonios de la tienda vieja) la traslada `-50%` en loop,
pausándose con `:hover`/`:focus-within` para poder pedir sin perseguir la tarjeta. Con
`prefers-reduced-motion` no se anima nada — vuelve a la lista simple con scroll horizontal
nativo de antes (sin duplicar contenido). Sin scrollbar propio en ningún breakpoint
(`overflow-hidden` en la sección) — verificado con `getBoundingClientRect`/
`document.documentElement.scrollWidth`, no solo mirándolo. El video-hero (sección 1-2, la
transición pineada + scrubbed) no se tocó — el feedback apuntaba específicamente a la
galería, no a esa transición.

**Sitemap para Google Search Console**: `apps/web/public/sitemap.xml` (una sola URL, es
una landing de una página) + línea `Sitemap:` agregada a `robots.txt`. La verificación de
propiedad en Search Console (TXT en DNS o archivo) la hace el cliente directamente, fuera
de este repo. **`bake-brothers.com` redirige a `www.bake-brothers.com`** (config existente
de Vercel, ver §9) — el `canonical`/Open Graph/`sitemap.xml`/`robots.txt` se corrigieron
para apuntar todos a la versión `www` (antes apuntaban a la raíz sin `www`, inconsistente
con el redirect real — corregido el mismo día que se detectó, sin haber llegado a
indexarse). Para la propiedad de Search Console se recomendó el tipo "Dominio"
(`bake-brothers.com`, sin `https://` ni `www`) en vez de "Prefijo de URL", porque agrupa
automáticamente todas las variantes (con/sin `www`, http/https) bajo una sola propiedad —
evita este mismo tipo de desalineación a futuro.

**Corrección real de rumbo con feedback del cliente (2026-09-28, mismo día)**: el feedback
anterior ("las animaciones se ven raras, hay como para deslizar horizontal y vertical") en
realidad apuntaba al **video-hero**, no a la galería de empanadas — el cliente lo aclaró
explícitamente después de ver el resultado en producción. Lo que se leía como "horizontal
y vertical" era el propio wipe circular de la transición (un `clip-path: circle()`
expandiéndose crece en todas las direcciones a la vez, no en una sola) — no el scroll de
la página. Además, aclaró que tampoco quería el marquee de empanadas de la iteración
anterior ("no quiero un carrusel... quiero darle un espacio a cada una para que resalten
más"). Dos cambios reales:
- **`VideosHero.jsx`**: el `clip-path` circular se reemplazó por un **cross-fade de
  opacidad** simple entre `layer1` y `layer2` (mismo timeline con scroll-scrub de antes,
  solo cambia qué propiedad anima) — más simple de leer, y de paso más liviano para el
  navegador (animar opacidad es mucho más barato que animar `clip-path` sobre un
  `<video>`). Verificado con evidencia real: opacidades complementarias a mitad de
  transición (`layer1: 0.675`, `layer2: 0.325` en una muestra real), nunca ambas en 0.
- **`EmpanadasGallery.jsx`**: se sacó el marquee por completo (era la iteración anterior,
  ya obsoleta) — ahora es una **grilla estática simple** (`grid grid-cols-2 sm:grid-cols-3
  xl:grid-cols-4`, sin animación, sin GSAP, sin `usePrefersReducedMotion`), cada empanada
  con su propio espacio real, visible con el scroll normal de la página. `EmpanadaCard`
  pasó de ancho fijo (`w-[220px]`, pensado para una fila que se mueve) a `w-full` (llena su
  celda del grid). Es, de las tres versiones probadas de esta sección en el mismo día
  (pin+scroll horizontal → marquee → grilla estática), la más simple de las tres — y la que
  el cliente pidió al final.

**Nota sobre el "hueco en blanco" reportado en producción**: al investigar el reporte
("hay una parte que sale todo en blanco") se reprodujo un frame en blanco tanto en el
Browser pane propio de esta sesión como, aparentemente, en el navegador real del cliente —
pero la inspección del DOM en el momento exacto del "hueco" (`getBoundingClientRect`,
opacidad computada de ambas capas, `video.paused`/`readyState`) mostró siempre el estado
correcto (video1 a opacidad 1 cubriendo toda la pantalla, o el clip-path/opacidad de video2
en el valor esperado) — nunca un estado real "sin nada pintado". Forzar un recompose
(`resize_window` a otro preset y de vuelta) hacía desaparecer el hueco sin cambiar nada del
DOM, igual que el artefacto de compositing de captura ya documentado en una sesión
anterior de este mismo proyecto. Conclusión: es un frame de pintura tardío del navegador
durante una animación GPU-intensiva (`clip-path` sobre `<video>` pineado), no un bug de
datos/lógica — y es exactamente el tipo de costo que el cambio a cross-fade (opacidad,
mucho más barata de componer) reduce de raíz, más allá de la razón estética por la que se
pidió el cambio.

**Corrección real a esa conclusión, con más feedback del cliente (2026-09-28, mismo día)**:
el cliente reportó que el hueco en blanco seguía pasando incluso después del cross-fade,
específicamente "se repite el [video] de los alfajores, eso causa que haya una parte
totalmente en blanco" — dato nuevo que apunta a una causa real y distinta de la que se
había documentado arriba. Los clips duran 8-10s (`alfajores-mix.mp4`: 10s,
`alfajores-manjar.mp4`: 8.17s, medido con `ffprobe`) y ambos usaban el atributo `loop`
nativo del `<video>` — alguien que se queda mirando el hero antes de scrollear (lo normal:
el hero es lo primero que se ve) alcanza a ver el video reiniciar solo, y ese reinicio
nativo puede mostrar un parpadeo en blanco en algunos navegadores. Se reemplazó `loop` por
un reinicio manual (`onTimeUpdate`: `currentTime = 0` un poco ANTES de llegar al final, en
vez de esperar el evento `ended`) en `VideosHero.jsx`. Verificado con evidencia real
—muestreo de `currentTime`/`readyState`/`paused` del video cada 300ms durante 11s
seguidos—: el reinicio ocurre limpio (`9.81 → 0.09` entre dos muestras), `readyState` se
mantiene en `4` (HAVE_ENOUGH_DATA) todo el tiempo, nunca se pausa. La conclusión anterior
("es solo un frame de pintura tardío del navegador, no un bug") queda parcialmente
corregida: puede que ambas causas coexistieran, pero el reinicio del loop nativo era una
causa real y evitable, no solo un artefacto de la herramienta de captura — no alcanzaba con
descartarlo, había que arreglarlo.

**Otros tres ajustes de pulido, mismo día**:
- **Scrollbar del navegador**: tenía el gris por defecto — ahora usa los colores de marca
  (`--color-acento` sobre `--color-crema`) vía `scrollbar-color`/`scrollbar-width` (Firefox
  y Chrome moderno) + `::-webkit-scrollbar-*` (Safari/Chrome/Edge), en `index.css`.
- **Español neutral, no argentino**: se encontró `"elegí tu sabor"` (voseo) en
  `EmpanadasGallery.jsx` — único caso real en todo el copy de la landing (se revisó
  `config/landing.js` completo, sin otro hallazgo). Corregido a `"elige tu sabor"` (tú,
  neutro, consistente con el resto del copy — ej. "Pídelo por WhatsApp" ya usaba esa forma).
- **Footer mejorado**: el brief original pedía Instagram **y** Facebook, pero solo
  Instagram estaba enlazado — se agregaron los dos como íconos (`lucide-react`:
  `Instagram`, `Facebook`) junto al handle compartido `@bakebrothers.pe`, más un ícono
  `MapPin` por local y una línea divisoria sutil (`border-t border-white/10`) separando el
  CTA del bloque de información — mejora la jerarquía visual sin competir con el botón de
  WhatsApp (la regla original del brief para esta sección sigue intacta).

**Bug real encontrado y corregido — "la caja de manjar aparece dos veces" (2026-09-28,
mismo día, con evidencia real de producción)**: no era un problema de diseño, era un
mismatch real de layout. `VideosHero.jsx` tenía la sección exterior en `h-[220vh]`
(arbitraria) mientras el pin de GSAP (`end: '+=100%'`) solo necesita 100vh adicionales de
scroll para la animación. Confirmado inspeccionando el `.pin-spacer` real que arma GSAP en
producción: media 2458px = 1690px (alto natural de la sección, 220vh) + 768px (distancia
del pin, 100vh) — GSAP no toma el máximo entre ambos, los **suma**. Consecuencia real: al
soltar el pin (a los 768px), la sección volvía a flujo normal con ~922px de alto natural
sobrante, y el `<div className="sticky top-0 h-svh">` de adentro — `sticky` nativo de CSS,
totalmente independiente del pin de GSAP — se volvía a pegar arriba del viewport durante
ese sobrante, mostrando la Caja de Alfajores con Manjar Blanco ya transicionada (y
congelada, la animación ya había terminado) por un tramo extra de scroll. Eso se leía como
"aparece dos veces" y el eventual corte al soltar de verdad (con el hueco en blanco que
también se reportó) coincide con el release real de ese doble mecanismo pin+sticky.
**Fix real**: la sección pasó de `h-[220vh]` a `h-svh` (exactamente 1 viewport, ni más) —
así su alto natural coincide exacto con el contenido visible (el div de adentro, también
`h-svh`), sin sobrante donde el `sticky` nativo tenga dónde pegarse de más. Verificado con
los mismos números: `pinSpacerHeight` pasó a 1536px = 768 (natural) + 768 (pin) — exacto
200vh, sin excedente — y recorriendo la página con scroll real se confirmó que apenas
termina el cross-fade (768px de scroll) el contenido de la siguiente sección ya está justo
ahí, sin ningún tramo muerto de por medio.

**Otros tres pedidos del mismo reporte, resueltos**:
- **Favicon real**: el cliente subió un set completo de ícono de marca a
  `imagenes/icono/isotipo/` (favicon.ico, PNGs en 16/32/48/64/192/512, apple-touch-icon) —
  reemplaza el placeholder (un círculo naranja con una "B" genérica en SVG inline) que
  quedó de una iteración muy temprana. Copiados a `apps/web/public/favicon.ico` y
  `apps/web/public/icons/`, referenciados en `index.html`.
- **Dos botones de WhatsApp a la vez en el footer**: el flotante no se ocultaba ahí (solo
  se ocultaba durante el hero) — mismo patrón que ya usa `VideosHero.jsx` aplicado también
  a `ClosingFooter.jsx` (`onVisibilidadCambia` + `IntersectionObserver`), combinado en
  `Landing.jsx` (`oculto={heroEnPantalla || footerEnPantalla}`). Verificado con evidencia
  real: `opacity` del botón flotante en 0 dentro del footer, vuelve a 1 en la sección de
  mapas (donde no hay otro CTA compitiendo).
- **Mapas reales de cada local**: sección nueva `Ubicaciones.jsx`, entre la galería de
  empanadas y el footer — dos embeds de Google Maps (sin API key, el mismo link que da
  "Compartir → Insertar mapa") por cada local de `config/landing.js`. Bug menor encontrado
  al armar la consulta: la dirección de Cedros ya trae "Chorrillos" adentro y la de Santa
  Marina no — agregar el distrito a ciegas duplicaba "Chorrillos, Chorrillos" en la
  consulta de Cedros; corregido para agregarlo solo cuando falta. Verificado cargando el
  mapa real: se ve la cuadra correcta de Chorrillos, con puntos de referencia reales
  (Innova Schools Chorrillos Villa, junto al local de Cedros).

**Footer cortado al llegar al final del scroll — bug real, no "espacio fantasma"
(2026-09-28, mismo día)**: el cliente reportó que se podía "bajar de más" y el footer se
veía cortado arriba. Medido en el navegador real: `scrollY` en el máximo coincidía
EXACTO con `document.documentElement.scrollHeight - window.innerHeight` (sin espacio de
sobra) — no era un bug de Lenis/GSAP dejando scrollear más allá del documento real. La
causa real: el footer con su padding viejo (`pb-32 pt-24` en mobile, `sm:py-32` en
desktop) medía ~789px de alto propio, más que una ventana de 768px (una altura de laptop
común) — al llegar al final real del scroll, esos primeros ~21px del footer (el aire sobre
el logo) quedaban por encima del borde superior de la ventana, imposibles de ver. Ese
padding grande ya no hacía falta: se había puesto para que el botón flotante no tapara la
última dirección, pero el flotante ahora se oculta solo en el footer (fix de más arriba,
mismo día). Reducido a `py-20`/`sm:py-24` (footer bajó a 693px) más los `mt`/`pt` internos
del bloque de redes/locales achicados (`mt-16`→`mt-12`, `mt-8`→`mt-6`, `pt-10`→`pt-8`).
Verificado con el mismo método: al scroll máximo, el footer ahora empieza a 75px del borde
superior (antes -20px) y termina exacto en el borde inferior — entra completo.

**Crédito de desarrollo + decisión consciente sobre las tarjetas de empanada
(2026-09-28, mismo día)**: el cliente preguntó si que cada tarjeta de empanada sea un link
completo a WhatsApp (no solo el botón "Pedir") se siente invasivo — se le dio la opinión
(abre en pestaña nueva, hay un badge visible, el objetivo explícito de la landing es
minimizar fricción hacia WhatsApp, mejor área de toque en mobile) y **decidió dejarlo
como está** — sin cambios de código, solo quedó registrada la decisión por si se
re-evalúa más adelante. Se agregó un crédito de desarrollo al pie del footer
("Desarrollado por DevHorses", link a `https://www.devhorses.com/`, `target="_blank"`) —
texto chico (`text-xs`, `text-white/35`) para no competir visualmente con nada, verificado
que el footer sigue entrando completo en una ventana de 768px con el crédito agregado
(733px, margen de 35px).

**El video-hero deja de depender del scroll — pedido real del cliente (2026-09-28, mismo
día)**: "no que tenga que scrollear para cambiar el video... que se cambien
automáticamente". Se sacó por completo el pin + scroll-scrub de GSAP ScrollTrigger de
`VideosHero.jsx` (ya no se usa `ScrollTrigger` en este archivo, solo `SplitText`) — la
sección ahora es un `h-svh` normal, sin pin, sin `sticky`, el scroll la atraviesa como
cualquier otra sección. El cross-fade entre los dos videos (mismo cross-fade de opacidad
de la iteración anterior) lo dispara un `setInterval` cada 6 segundos
(`SEGUNDOS_POR_VIDEO`), prendido/apagado con el mismo `IntersectionObserver` que ya pausaba
los videos fuera de pantalla (ahorra el timer cuando la sección no se ve, y evita que el
usuario vuelva a mitad de una transición vieja). `prefers-reduced-motion`: sin auto-cambio,
el hero queda quieto en el primer video.

**Bug real de verificación encontrado y documentado — `document.hidden` en el Browser
pane de esta sesión**: al probar el auto-cambio, el video no cambiaba después de 6s en la
pestaña ya abierta de esta sesión. Diagnosticado con evidencia real, no descartado a
ciegas: un `IntersectionObserver` completamente aislado (creado directo por consola, sin
relación con el código del componente) tampoco disparaba su callback nunca, ni siquiera
una vez, en 2 segundos reales de espera — y `document.hidden` devolvía `true` en esa
pestaña incluso después de traerla al frente. Confirmado que el problema es real y no del
código: **una pestaña nueva** (`tabs_create` con `foreground: true`) reportó
`document.hidden = false` de entrada, y ahí el auto-cambio funcionó exactamente como se
esperaba (verificado con opacidades reales: video 1 → video 2 a los ~7s, de vuelta a video
1 a los ~13s, ciclo continuo confirmado). Mismo patrón que otros artefactos de este entorno
ya documentados en este archivo (compositing de capturas, inyección de red de Kaspersky):
específico de la herramienta de pruebas, no del sitio — un usuario real nunca navega con
`document.hidden=true`.

**De paso, dos bugs reales encontrados y corregidos mientras se investigaba lo anterior**
(preexistían desde la iteración del cross-fade, no introducidos ahora — el aviso quedaba
silencioso en consola y nadie lo había notado):
- `[data-hero-cta]` (el selector que la animación de entrada usa para el precio+botón) no
  existía en ningún elemento del JSX — GSAP tiraba `"GSAP target [data-hero-cta] not
  found"` en cada carga y esa parte de la animación de entrada nunca corría (el precio+botón
  igual se veían, por el opacity:1 por default del navegador — no eran invisibles, solo les
  faltaba el fade-in). Se agregó el atributo al div que envuelve precio+botón; verificado
  que el fade-in ahora sí completa (opacity final en 1, sin quedar pegado en 0).
- `fetchPriority` en el `<video>` no es un atributo real de ese elemento (el estándar de
  Priority Hints solo cubre `<img>`/`<link>`/`fetch()`) — React lo advertía en cada render
  y el navegador lo ignoraba. Se sacó del componente (el poster del primer video sigue
  precargándose con prioridad alta, pero eso ya vivía aparte en `index.html`).

**Favicon circular (2026-09-28, mismo día)**: el cliente mandó `BakeBrothers-isotipo-B-
transparente.png` (fondo realmente transparente, confirmado con el valor real del píxel
de esquina vía PIL: `(0,0,0,0)`, a diferencia del favicon que se había usado antes —
generado del "icono maestro", con fondo crema opaco horneado adentro, aunque el archivo
también tuviera canal alfa). Se evaluó usar la versión transparente tal cual: **no se
recomendó** — la "B" es negra sólida, sobre una pestaña de navegador en tema oscuro se
mezclaría con el fondo y solo quedarían visibles los detalles naranjas (ojo/sonrisa),
viéndose incompleta. El cliente pidió una versión circular en su lugar. Generado con
Python/Pillow (no había herramienta de edición de imágenes en el flujo hasta ahora): un
círculo relleno de crema (mismo tono de marca, `--color-crema`/`--color-hueso`) con la "B"
transparente centrada encima, con aire alrededor. Dos variantes reales, no la misma imagen
reescalada dos veces:
- **Esquinas transparentes** (favicon-16/32/48/64.png, favicon.ico multi-resolución) — el
  navegador compone el círculo directo sobre el fondo real de la pestaña.
- **Cuadrado sólido, sin transparencia** (apple-touch-icon.png, icon-192.png,
  icon-512.png) — iOS/Android agregan su propio recorte/máscara, un ícono con
  transparencia ahí puede rellenarse en negro o verse mal recortado.

El máster circular (1024×1024, esquinas transparentes) también se guardó como fuente en
`imagenes/icono/isotipo/BakeBrothers-isotipo-circular.png`, junto a los demás archivos de
marca — no solo las copias optimizadas en `apps/web/public/`.

**El footer se seguía cortando — segunda vuelta, con la causa real esta vez (2026-09-28,
mismo día)**: el ajuste anterior (§ arriba, "footer cortado al llegar al final del
scroll") había apuntado a caber en 768px de alto y se probó ahí — pero el cliente lo vio
cortado de nuevo después de agregar la línea de DevHorses. Medido en una ventana real de
~650px (el tamaño real de su navegador, no un supuesto) contra la producción ya
desplegada: `footerRect.top = -83px` al scroll máximo — se seguía cortando, el ajuste
anterior no alcanzaba para una ventana tan chica. Esta vez, en vez de perseguir "la altura
exacta de la ventana de alguien" (frágil — la próxima ventana más chica rompe lo mismo de
nuevo), se recortó bastante más agresivo con margen real de sobra: logo más chico
(`h-14`→`h-10`, `h-16`→`h-12`), título/subtítulo un escalón menos (`text-4xl`→`text-3xl`,
etc.), y todos los `mt`/`pt` internos reducidos. El footer bajó de 733px a **550px**.
Verificado con evidencia real en dos tamaños de ventana: a 650px de alto (el real del
cliente) el footer entra con 100px de margen; incluso a 600px (más chico que cualquier
ventana real razonable) entra con 50px de margen — ya no depende de acertarle a un alto de
ventana específico.

**`.mcp.json` y `catalogo-real-bake-brothers.md` — commiteados con confirmación explícita
del cliente (2026-09-28)**: quedaban sueltos (sin trackear) desde antes de esta sesión, no
eran parte de ningún cambio de la landing — no se habían tocado por iniciativa propia. El
cliente los vio en su copia local (VS Code, panel de Source Control) y preguntó qué eran;
se le explicó que `.mcp.json` es la configuración local de Claude Code para el MCP de
Supabase de este proyecto (sin credenciales, solo una referencia de proyecto) y que
`catalogo-real-bake-brothers.md` es el catálogo real (precios/ingredientes/alérgenos) que
se usó como fuente para la migración 0006 — documentación útil, sin nada sensible. Pidió
subir ambos.

**Footer rediseñado a dos columnas — "como un footer convencional" (2026-09-28, mismo
día)**: el cliente no quedó conforme con el footer centrado/apilado ("mejor una parte a la
izquierda y esa raya que se para a la derecha"). `ClosingFooter.jsx` pasó de un único
bloque centrado a un layout de dos columnas en desktop (`lg:flex-row`): marca+CTA a la
izquierda, contacto (redes/locales/crédito) a la derecha, separadas por una raya —
horizontal y apilada en mobile/tablet (`border-t`, como antes), **vertical entre las dos
columnas en desktop** (`lg:border-l lg:self-stretch`, un solo `<div>` que cambia de
orientación según el breakpoint en vez de dos elementos separados). Verificado con
geometría real (`getBoundingClientRect`), no solo mirándolo: en desktop la raya mide 1px de
ancho y se estira a la misma altura que las dos columnas (229px, `self-stretch`
funcionando); en mobile vuelve a ser horizontal (1px de alto, ancho completo) y todo
centrado en una sola columna, sin tocar ese comportamiento. Efecto colateral bueno para el
problema de altura de las últimas dos vueltas: al repartir el contenido en horizontal en
vez de apilarlo todo, el footer en desktop bajó de 550px a **357px** — mucho más margen de
sobra todavía.

**Logo del footer: más grande, clicable, y "Desarrollado por" centrado (2026-09-28, mismo
día)**: tres pedidos puntuales sobre el footer de dos columnas recién hecho. Logo de
`h-10 sm:h-12` a `h-16 sm:h-20` (footer sigue midiendo 389px, lejos de cualquier problema
de altura). El logo ahora es un `<button>` que llama a `scrollToTop()` (nuevo, exportado de
`useLenisScroll.js`) — vuelve arriba de la página. La línea "Desarrollado por DevHorses"
quedó centrada explícitamente (`text-center` en el propio `<p>`, pisando el `lg:text-left`
heredado del resto de esa columna, que sigue alineada a la izquierda).

**Bug real encontrado armando `scrollToTop` — `force: true` hacía falta de verdad**:
Lenis no expone su instancia fuera del hook que la crea — se guardó en una variable a nivel
de módulo (`lenisInstance`) para que el botón del logo pueda pedirle un scroll animado sin
pasar por contexto de React. La primera versión (`lenis.scrollTo(0, { duration: 1.2 })`)
no siempre arrancaba — reproducido real varias veces, no descartado a la primera: el
propio código fuente de Lenis (`node_modules/lenis/dist/lenis.mjs`) tiene esta guarda en
`scrollTo`: `if ((this.isStopped || this.isLocked) && !force) return`. Agregar
`force: true` lo resolvió — confirmado con 5/5 intentos reales exitosos (bajando al fondo
con eventos de `wheel` sintéticos y clickeando el botón, no solo mirándolo una vez). Un
`window.scrollTo` nativo directo NO es la alternativa correcta acá: con Lenis activo, su
propio loop de animación lo pisa en el siguiente frame — por eso el fallback (solo para
`prefers-reduced-motion`, donde Lenis ni se crea) sigue usando el scroll nativo, nunca al
mismo tiempo que Lenis.

**Aclarado con el cliente — accesos rápidos a secciones, no botones de contacto
(2026-09-28, mismo día)**: "botones ahí en la parte de la derecha, así como las secciones"
resultó ser pedir enlaces rápidos a las secciones de la página ("la de empanadas o la de
caja de alfajores"), no otro tipo de CTA de contacto — se le preguntó con opciones
concretas en vez de adivinar. `scrollToTop()` se generalizó a `scrollTo(target)` (acepta un
número o un selector CSS — Lenis resuelve el elemento y calcula su posición solo). Se
agregaron `id="alfajores"` a la sección del hero y `id="empanadas"` a la galería, más dos
botones chicos ("Caja de Alfajores", "Empanadas") en la columna derecha del footer, debajo
de los íconos de redes. Como esta app usa `HashRouter` para las rutas, se usó `scrollTo` de
Lenis en vez de links `href="#alfajores"` a propósito — un `#` en la URL choca con cómo
`HashRouter` decide qué ruta mostrar.

**Límite real de verificación en este entorno — encontrado y diagnosticado, no
descartado a ciegas**: probar el scroll animado a una sección (`scrollTo('#empanadas')`,
`duration` con easing) resultó intermitente en el Browser pane de esta sesión — a veces
completaba, a veces se quedaba pegado en el origen para siempre (`onStart` disparaba,
`onComplete` nunca). Investigado a fondo antes de asumir que era un bug propio: el modo
`immediate:true` de Lenis (sin animación, sin depender de ningún ticker) funcionó siempre,
100% de las veces, confirmando que el cableado botón→`scrollTo`→Lenis→resolución del
elemento (`document.getElementById`, cálculo de `rect.top`) está bien. El patrón fallaba
específicamente en el tramo animado por tiempo (`this.animate.advance()`, que depende de
que siga llegando `requestAnimationFrame` vía el ticker de GSAP). Encontrada la señal
real: `document.hasFocus()` daba `false` en las pestañas de esta sesión (incluso con
`document.hidden=false` y una pestaña nueva recién creada) — un tercer eje de
"visibilidad" en el navegador, distinto de `document.hidden`, ya documentado dos veces
antes en este archivo (el `document.hidden` que frenaba el auto-cambio de video, la
inyección de red de Kaspersky) — específico de cómo este entorno automatizado maneja el
foco de ventana, no reproducible por un usuario real mirando su propia pantalla. La
implementación (`scrollTo` con `duration`+`force:true`) es la forma correcta y documentada
de usar la API de Lenis — no se cambió por esto, solo queda anotado por si se repite.

**"Desarrollado por DevHorses" — centrado a todo el ancho del footer, no de la columna
derecha (2026-09-28, mismo día)**: estaba centrado, pero solo dentro del ancho de la
columna derecha (contacto), que en desktop es más angosta que el footer completo — el
cliente lo quería centrado respecto al footer entero, como pie de página independiente.
Se sacó del `<div>` de dos columnas y pasó a ser un `<p>` hermano, fuera del `flex-row`,
dentro del mismo contenedor `max-w-4xl` pero ocupando su ancho completo. Verificado con
geometría real: el centro horizontal del texto coincide exacto con el centro del footer
(507px = 507px en una prueba a 1024px de ancho), y queda por debajo de las dos columnas
(`pRect.top >= rowRect.bottom`), no metido adentro de ninguna.

**Tres hallazgos reales del cliente compartiendo el link en producción, corregidos
(2026-09-28, mismo día)**:

- **Imagen de Open Graph no se veía al compartir el link**: `og:image`/`twitter:image`
  apuntaban al poster `.webp` del primer video — el archivo cargaba bien (200, confirmado
  real contra `www.bake-brothers.com`), pero el formato `.webp` no tiene soporte confiable
  en varios crawlers de mensajería/redes que generan la vista previa del link (WhatsApp en
  particular). Se generó una copia en `.jpg` del mismo poster
  (`apps/web/public/video/alfajores-mix-og.jpg`, mismo tamaño 1280×720, calidad 85) con
  Pillow, y `og:image`/`twitter:image` apuntan ahora a esa copia — el poster `.webp`
  original sigue igual para el video (no se tocó `VideosHero.jsx`).
- **Faltaba el logo en el hero**: la sección 1-2 (videos) no tenía ninguna marca visible
  más allá del texto pequeño "BAKE BROTHERS" — confirmado real navegando la producción, se
  ve la caja de alfajores sin logo en ninguna esquina. Se agregó el logo real
  (`logo-landing-blanco.png`, el mismo que ya usa el footer) fijo en la esquina superior
  izquierda del hero (`absolute left-6 top-6 sm:left-10 sm:top-8`), como hermano de las dos
  capas de video (`layer1Ref`/`layer2Ref`) en vez de dentro de cada una — así no parpadea
  con el cross-fade entre los dos videos.
- **Mapas con un botón "Abrir en Maps" feo encima**: investigado a fondo antes de tocar
  código, no asumido. Se probó primero reemplazar el embed "rápido"
  (`maps?q=...&output=embed`, el que se usaba) por el embed OFICIAL de Google
  (`maps/embed?pb=...`, el que da real "Compartir → Incorporar un mapa" sobre el negocio
  real "BakeBrothers" en Google Maps) — pero el botón seguía apareciendo igual, confirmado
  real probando ambos formatos lado a lado. Investigado más: es un elemento propio del
  iframe de Google (contenido de `google.com`, cross-origin — no editable desde nuestro
  código) que se comprime a un botón chico "Abrir en Maps ↗" cuando el iframe es bajito
  (la altura que usaba esta sección, 256-288px) y se expande a una tarjeta completa
  (nombre, dirección, estrellas) cuando es más alto (probado real: a 288px de alto sale el
  botón feo, a 320-400px sale la tarjeta linda) — pero el punto exacto donde cambia también
  depende del ancho, no es un único número confiable en todos los tamaños de pantalla
  (probado real: 320px de ancho con 340px de alto todavía mostraba el botón feo). Se
  presentaron 3 opciones al cliente (tarjeta estática, agrandar el mapa aceptando el riesgo
  de inconsistencia, o cambiar a OpenStreetMap) y eligió la tarjeta estática. `Ubicaciones.jsx`
  ya no usa ningún `<iframe>` — cada local es una tarjeta con un ícono de pin (mismo
  `--color-acento` de marca) y un botón "Cómo llegar" que abre la ubicación real en Google
  Maps en una pestaña nueva, con el formato oficial y documentado "Maps URLs"
  (`google.com/maps/search/?api=1&query=...`, sin API key) — mismo destino real, sin ningún
  elemento de Google flotando encima de nuestra tarjeta. `config/landing.js`: `locales`
  cambió su campo `mapaSrc` (embed) por `mapsUrl` (link).

**Mapas: vuelta al embed interactivo de Google, con un ejemplo real del cliente
(2026-09-28, mismo día)**: el cliente vio la tarjeta estática del punto anterior y pidió
"algo así" mandando una captura de referencia — el mapa interactivo de Google con su
propia tarjeta de info completa (nombre, dirección, estrellas, botones), no la tarjeta
plana que se había construido. Investigado antes de revertir a ciegas: esa tarjeta
completa de Google (en vez del botón chico "Abrir en Maps") depende del ANCHO del iframe
además del alto, verificado real con varias combinaciones — a 411px de ancho, con 320px
de alto ya alcanza; a ~350px de ancho, ni 340px de alto alcanza. Por eso `Ubicaciones.jsx`
volvió a usar `<iframe>` con el embed oficial `pb=` (guardado de nuevo en
`config/landing.js` como `mapaSrc`), con `h-[420px]` y el grid en `lg:grid-cols-2` (no
`sm:grid-cols-2` como antes) — así la sección es de una sola columna a todo el ancho en
mobile y tablet (donde dos columnas angostas caerían en la zona de ancho insuficiente) y
recién pasa a dos columnas en `lg` (1024px+, columna ~410px+, ya confirmado que alcanza).
Verificado real en los tres rangos: 1024px con dos columnas de 411px → tarjeta completa
con rating; 768px con una sola columna (~672px) → tarjeta completa; **375px (celular, una
sola columna ~327px) → sigue saliendo el botón chico "Abrir en Maps"**, probado incluso
forzando el iframe a 600px de alto sin ningún cambio — a ese ancho es un límite duro de
Google (undocumented, específico de su embed), no resoluble subiendo el alto. Se le explicó
esto al cliente con evidencia real y eligió mantener el mapa interactivo en todos los
tamaños (aceptando que en celular Google muestre su botón chico en vez de la tarjeta
completa) en vez de usar un componente distinto solo para mobile — decisión consciente,
no un descuido: la mayoría del tráfico de este negocio es mobile, así que el botón chico
de Google seguirá viéndose ahí, mientras que tablet/desktop ya calzan con el ejemplo que
pidió el cliente.

**Logo del hero, más grande (mismo día)**: pedido explícito tras ver el logo agregado en
la iteración anterior — pasó de `h-9 sm:h-11` a `h-14 sm:h-20` (mismo tamaño que ya usa el
logo del footer en desktop), sigue fijo en la esquina superior izquierda sobre ambas capas
de video.

**Open Graph: descripción más general, sin nombrar productos puntuales (mismo día)**: el
cliente vio la vista previa real del link (título + descripción + imagen ya se veían bien,
confirmó que la imagen se solucionó) pero pidió no listar "Alfajores Mix, Alfajores con
Manjar Blanco y Empanadas BigBro" en el título/descripción — el catálogo real tiene muchos
más productos (58 productos, no solo esos tres) y anclar el link a esos nombres puntuales
da una idea incompleta del negocio. `<title>`, `og:title`/`twitter:title` pasaron de
"Alfajores y Empanadas Artesanales" a "Pastelería Artesanal en Chorrillos"; `description`,
`og:description`/`twitter:description` pasaron de listar los 3 productos a "Pastelería
artesanal en Chorrillos, Lima — todo hecho a mano. Pide por WhatsApp [y recíbelo en Cedros
o Santa Marina]". `og:image:alt` también se generalizó (ya no dice "Caja de Alfajores Mix
de Bake Brothers"). La imagen (`alfajores-mix-og.jpg`) no se tocó — sigue siendo la misma
foto real de la caja, el pedido fue solo sobre el texto.

**Mapas: precarga anticipada, no recién al llegar (mismo día)**: el cliente reportó que los
dos mapas de `Ubicaciones.jsx` "demoran mucho en cargar" y preguntó si podían "ir cargando
antes de bajar" — con `loading="lazy"` nativo, el navegador recién empezaba a pedir el
iframe (que arma su propio mapa/tiles del lado de Google, no instantáneo) cuando la sección
ya estaba a punto de entrar en pantalla, así que el usuario veía el placeholder en blanco
varios segundos justo al llegar. Se reemplazó `loading="lazy"` por un
`IntersectionObserver` propio con `rootMargin: '1200px'` sobre la sección completa: el
`src` real del iframe (antes ausente, `undefined`) recién se asigna cuando la sección está
a ~1200px de distancia de la pantalla — bastante antes de ser visible, mientras el usuario
todavía está mirando la galería de empanadas más arriba — pero sigue sin cargar nada si el
usuario nunca llega a bajar hasta ahí (no es `eager` a ciegas). Verificado real: al cargar
la página (sección a 2948px de distancia) el `src` de ambos iframes es `null`; scrolleando
a 1400px (sección todavía a 780px de la pantalla, no visible) el `src` real ya está
asignado — el mapa tiene de sobra ~780px de scroll (la distancia que falta) para terminar
de cargar antes de que el usuario lo vea. Build y los 55+27 tests estructurales de siempre
en verde.

**Mapas: precarga desde el inicio, no con margen de scroll (mismo día)**: el cliente
insistió en que igual se veían cargando al llegar — el margen de 1200px del punto anterior
no alcanzaba en la práctica. Se simplificó al máximo: se sacó el `IntersectionObserver` por
completo y el `src` de los dos iframes se asigna directo al renderizar la página (como
cualquier `<img>`/`<iframe>` normal, sin gating de ningún tipo) — mientras el usuario ve el
hero y la galería de empanadas, los mapas ya se arman de fondo, con todo ese scroll como
margen real. Verificado: a `scrollY: 0` (la sección todavía a 2430px de distancia) el `src`
real de ambos iframes ya está asignado. Se evaluó mantener algún tipo de lazy-load para no
cargar los mapas si el usuario nunca llega a esa parte — se descartó a propósito: son solo
2 iframes (livianos comparados con los videos del hero, que ya cargan eager desde
`index.html`) y el pedido explícito del cliente prioriza que se vean listos al llegar por
sobre ese ahorro marginal. Build y los 55+27 tests estructurales de siempre en verde.

**Fondo de la galería de empanadas — al crema de marca, no blanco (mismo día)**: el cliente
dijo que el fondo blanco de esa sección "no lo convence". `EmpanadasGallery.jsx` usaba
`bg-hueso` (`#FBF9F7`, casi blanco puro) — se cambió a `bg-crema` (`#F4F1F1`, el tono cálido
de marca que ya usa `Ubicaciones.jsx` justo debajo). Las tarjetas de empanada no se tocaron
(ya son `bg-tinta` oscuro con foto, no blancas — el fondo blanco que molestaba era el de la
sección, no el de las tarjetas). Verificado visualmente en el navegador con la build real.
Build y los 55+27 tests estructurales de siempre en verde.

### Replanteo a sitio de varias páginas (2026-10-01) — reemplaza la landing de una sola vista

La landing de una sola vista (2026-09-27) se reemplazó por un **sitio de 3 páginas con
navegación real**, a partir de feedback real de una usuaria externa (diseñadora) que probó
el link en producción: *"arriba no hay nada, ni un menú... asumo que no es lo único que
ofrecen"* y *"si su logo es Sans Serif, lo lógico no sería que su landing tmb tenga una
tipografía así? Estás usando Serif"*. El cliente confirmó ambos puntos y pidió el
replanteo completo ("vamos a hacer un sitio web, con pestañas y navegación... solo pocas
secciones") — se le presentó un plan por escrito (estructura de páginas + tipografía) y
se esperó su OK explícito antes de tocar código, como pide la regla de este archivo.

**Diagnóstico antes de proponer nada**: el logo real (`logo-landing.png`/`-blanco.png`) es
un wordmark Sans Serif redondeado/juguetón — confirmado mirando el archivo real, no de
memoria. La landing usaba **Fraunces** (Serif de alto contraste) para todos los títulos,
un choque real de identidad. Por otro lado, el catálogo real (`apps/api/migrations/
0006_catalogo_real.sql`, la misma fuente de la base de datos) tiene mucho más que
alfajores y empanadas — tortas, cheesecakes, pies, cajitas dulces, bebidas, cuchareables —
y la landing de una sola vista solo mostraba 2 de esas categorías, sin ningún nav que
insinuara que había más.

**Estructura nueva**: `Layout.jsx` (nuevo) es el chrome compartido por las 3 rutas reales
(`/`, `/menu`, `/locales`) — header, footer y botón flotante se montan una sola vez ahí
(no por página), así Lenis no se reinicia entre rutas. `Outlet context` pasa
`setHeroEnPantalla` para que `Inicio.jsx` (única página con hero propio) pueda apagar el
flotante mientras su CTA está a la vista, mismo patrón que ya existía en la landing de una
sola vista. Reset de scroll **instantáneo** (no animado) al cambiar de ruta
(`resetScrollInstant`, nuevo en `useLenisScroll.js` — un cambio de página debe aparecer
arriba de inmediato, no con el mismo scroll suave de 1.2s que usa "volver arriba" dentro de
una misma página).

- **`Header.jsx`** (nuevo): sticky, logo + nav (Inicio/Menú/Locales) + botón de WhatsApp +
  menú hamburguesa en mobile. El activo se marca con **texto oscuro + raya inferior**, no
  con el naranja de marca — ver el hallazgo de contraste más abajo.
- **`pages/Inicio.jsx`** (nuevo — **no** `pages/Home.jsx`, ver nota de nombres más abajo):
  el hero de videos (`VideosHero.jsx`, sin tocar su mecánica) + una sección nueva "Hay
  mucho más" con 4 tarjetas-teaser (Alfajores/Cuchareables/Empanadas/Postres y Tortas, con
  fotos reales) que linkean a `/menu` — responde directo al "asumo que no es lo único que
  ofrecen". `VideosHero.jsx` perdió su propio logo fijo en la esquina (quedaba duplicado
  con el del header nuevo) y pasó de `h-svh` a `h-[calc(100svh-4rem)] sm:h-[calc(100svh-5rem)]`
  para no exceder un viewport sumado a la altura real del header (mismo tipo de bug de
  altura que ya se había encontrado y corregido una vez con el pin-spacer, no se quiso
  repetir a ciegas). `h1` real de la página: oculto visualmente (`sr-only`), porque el
  `h2` del hero cambia de texto según el video activo — cada página necesita su propio
  encabezado real para el orden de encabezados.
- **`pages/Menu.jsx`** (nuevo): catálogo real agrupado en 5 pestañas (Alfajores,
  Cuchareables, Empanadas BigBro, Postres y Tortas, Bebidas) — `config/menu.js` trae los
  datos reales (nombres/precios desde `0006_catalogo_real.sql`, no inventados). Bebidas no
  tiene fotos reales disponibles → se muestra como lista simple (nombre + precio), no se
  inventó ninguna imagen (mismo criterio que ya usó 0008 para el catálogo: "sin inventar
  ningún match dudoso").
- **`pages/Locales.jsx`** (nuevo): envuelve `Ubicaciones.jsx` sin cambios de fondo (su
  `h2` pasó a `h1`, es ahora el encabezado real de una página propia en vez de una sección
  a media página).
- **`ProductCard.jsx`** (nuevo, generaliza la antigua `EmpanadaCard.jsx`, eliminada):
  misma tarjeta (foto + nombre + precio + badge de WhatsApp) reusada en las 4 categorías
  con foto. `EmpanadasGallery.jsx` también se eliminó — su contenido (copy + grid) se
  volvió datos dentro de `config/menu.js` en vez de un componente de sección aparte,
  porque ahora es una pestaña entre cinco, no una sección fija de la página.
- **`Landing.jsx`** eliminado — la vista de una sola página queda completamente
  reemplazada (no comentada: a diferencia del scaffold de tienda de Semana 1, esta sí era
  la versión activa hasta ayer, sin motivo real para preservarla aparte del historial de
  git).

**Cuchareables — categoría nueva, pedida por el cliente**: mandó 4 fotos reales
(`imagenes/cuchareable {fresa,lucuma,nutella}.jpeg`, `cuchareble alfajor.jpeg` — nombre de
archivo con la falta de ortografía real del cliente, no corregido en el nombre del
archivo). Precio real S/15.90 confirmado contra `0006_catalogo_real.sql` (slug
`cuchareable`, "Postre en vaso de 16oz"). Optimizadas igual que el resto del catálogo:
resize a 780px de ancho + conversión a `.webp` (Pillow, calidad 82) — mismo criterio ya
establecido para las fotos de empanada.

**Catálogo real con fotos ya existentes, recién usado**: al revisar qué fotos reales había
disponibles se encontró que `apps/web/public/img/catalogo/` y `.../combos/` ya tenían ~31
+ 7 fotos reales optimizadas (de la migración 0008, "mapeo de confianza alta") que nunca
se habían mostrado en ningún lugar de la landing de una sola vista (esa landing solo usaba
2 videos + 10 fotos de empanadas, un subconjunto chico). Se reusaron 25 de esas fotos
(redimensionadas de nuevo a 780px, las originales en `catalogo/` están a 1086×1448/~2.3MB
cada una — muy pesadas para una tarjeta de ~260px) para las categorías "Alfajores" y
"Postres y Tortas" del Menú nuevo, en `apps/web/public/img/menu/`. Los combos/promos
quedaron fuera del alcance de este replanteo a propósito (el cliente pidió "pocas
secciones", no se agregó una sexta pestaña sin que se pidiera).

**Nombres de archivo — colisión real evitada**: `pages/Home.jsx` ya existía en el repo —
es el Home del scaffold de tienda de Semana 1 (comentado en `App.jsx`, preservado "por si
se retoma", con su propio hero/ofertas/categorías atado a `CatalogContext`). La primera
versión de este replanteo escribió la página de inicio nueva directo en `pages/Home.jsx`,
pisando sin querer ese archivo preservado — detectado revisando `git status` antes de
commitear (apareció como `M`, no `??`, señal real de que ya existía). Corregido: se
restauró `pages/Home.jsx` a su contenido original (`git checkout HEAD --`) y la página de
inicio nueva se guardó en `pages/Inicio.jsx` en su lugar — `App.jsx` lo deja documentado
explícitamente para que no se repita.

**Tipografía — Fredoka reemplaza a Fraunces**: `index.html` (Google Fonts,
`Fredoka:wght@500;600;700`) e `index.css` (`--font-display`). Fraunces no queda en ningún
archivo activo del repo (confirmado por grep). El resto del sistema de color/tipografía no
se tocó — `--font-sans` (Albert Sans) sigue igual para texto normal.

**Hallazgo real de contraste, corregido antes de dar por terminado el replanteo**: el
primer diseño del estado "activo" (nav del header, pestañas de categoría del Menú) usaba
`text-acento`/`bg-acento` (el naranja de marca, `#F28C18`) sobre fondos claros — calculado
a mano: `#F28C18` sobre `#F4F1F1` da ~2.3:1, y blanco sobre `#F28C18` da ~2.5:1, ambos muy
por debajo del 4.5:1 que exige WCAG AA para texto normal (el mismo tipo de hallazgo que ya
había obligado a oscurecer el verde de WhatsApp en la landing de una sola vista, documentado
más arriba en este archivo). Corregido sin esperar a una auditoría Lighthouse: el nav
activo pasó a texto bien oscuro (`text-tinta`, contraste máximo) + una raya inferior de
`acento-oscuro` como señal visual extra; las pestañas de categoría del Menú y el link
activo del menú mobile pasaron a fondo `bg-tinta`/texto blanco (contraste garantizado) en
vez de naranja. El naranja de marca se deja donde ya se usaba bien — decorativo (scrollbar,
ícono del pin de mapas), no como color de texto/fondo con texto encima.

**Verificado real con la build de producción, no solo revisado el código**: las 3 rutas
reales navegadas en el navegador (`/`, `/menu` con las 5 pestañas probadas una por una,
`/locales`), el menú mobile (hamburguesa) probado a 375px, el teaser de categorías desde
Inicio linkeando a `/menu`, el footer con los links nuevos ("Ver el menú"/"Nuestros
locales", ya no scroll-anchors), y el reset de scroll instantáneo al cambiar de página
(`window.scrollY === 0` justo después de navegar desde el fondo del footer). **Hallazgo de
entorno, no del código, ya documentado antes en este archivo**: el servidor estático local
(`serve`) deja cachear `index.html` sin hash de contenido — después de reconstruir, el
navegador seguía sirviendo el bundle viejo hasta forzar una recarga con un query param
nuevo (`?v=N`); no es un problema de Vite ni del sitio, es caché de navegador contra un
archivo sin hash, y no aplica a Vercel (que si versiona `index.html` correctamente en cada
deploy). Build y los 55+27 tests estructurales de siempre en verde.

**`HashRouter` → `BrowserRouter`, URLs limpias (mismo día)**: el cliente preguntó por qué
la URL real mostraba `bake-brothers.com/#/` — el `#` venía de `HashRouter`, elegido en la
etapa de landing de una sola vista (ver más arriba, "esta app usa HashRouter para las
rutas") específicamente para que un `scrollTo('#seccion')` no chocara con el router. Esa
razón ya no aplica: el sitio ahora tiene rutas reales (`/`, `/menu`, `/locales`), no anclas
de scroll dentro de una sola vista. `App.jsx` pasó a `BrowserRouter` — mismas `future`
flags, mismas rutas. Para que esto funcione en producción hace falta que Vercel sirva
`index.html` también en `/menu`/`/locales` (si no, una recarga directa o un link compartido
a esas rutas daría 404 — Vercel no sabe que son rutas de cliente, no hay un archivo real
ahí). Se agregó `rewrites: [{ source: "/(.*)", destination: "/index.html" }]` al
`vercel.json` de la raíz (el mismo que ya usa `apps/web`, sin afectar a `apps/admin` que
tiene su propio `vercel.json` que lo pisa). `sitemap.xml` ganó `/menu` y `/locales` como
URLs reales indexables (antes solo tenía la raíz, cuando era una sola vista). Verificado
real contra la build de producción servida con `serve -s` (mismo comportamiento de
fallback a `index.html` que usa Vercel): navegar directo a `localhost:4173/menu` (sin pasar
por `/`, como haría alguien abriendo un link compartido o recargando la página) carga el
Menú completo, con URL limpia sin `#`. Build y los 55+27 tests estructurales en verde.

**Logo del header, más grande (mismo día)**: pedido explícito del cliente — pasó de
`h-9 sm:h-11` a `h-12 sm:h-16` en `Header.jsx`. Verificado con geometría real: 64px de alto
dentro de un header de 81px (desktop), sin tocar los bordes.

**Pestañas del Menú en celular: barra de desliz separada (mismo día)**: con feedback real
(captura desde el celular del cliente), la barra naranja de scroll horizontal de las
pestañas de categoría quedaba pegada a los botones. Es la scrollbar nativa del contenedor
`overflow-x-auto` (estilada con los colores de marca en `index.css`), que se dibuja en el
borde inferior del contenedor — se separó dándole `pb-4` al contenedor solo en mobile
(`sm:pb-0`, en desktop las pestañas hacen `flex-wrap` y no hay barra). Verificado: 16px
entre el botón y el borde del contenedor a 375px de ancho.

### Dashboard → "Bake OS" (2026-10-06; **mergeado a `main` el 2026-10-13**, en producción en `dashboard.bake-brothers.com`)

> **Estado de salida (2026-10-13)**: `feature/bake-os` se fusionó a `main` por fast-forward (a pedido
> del cliente, porque las vistas previas de Vercel exigen login de Vercel). La migración **0031 ya
> está aplicada** en el Supabase real (`adminbake` = "Javier"); la **0030 (WhatsApp) sigue sin
> aplicarse**. Coolify desplegó `apps/api` desde la rama `feature/bake-os` (idéntica a `main`) con
> `ANTHROPIC_API_KEY` cargada: conviene devolver el Branch de esa app a `main`. Lo que sigue más
> abajo se escribió antes del merge; donde diga "sin mergear" o "no está aplicada", léase con este
> estado. Los datos de prueba de la presentación llevan `[PRUEBA]` (clientes `nombre like
> '[PRUEBA]%'`, notas `nota like '[PRUEBA]%'`, conversación `external_id like 'PRUEBA-%'`): borrarlos
> al terminar con `order_items` → `orders` → `customers` → `conversaciones`.

El dashboard (`apps/admin`) evoluciona hacia la visión "Bake OS" del cliente (prototipo en
capturas, carpeta `referencia-bake-os`, fuera del repo). **Es la misma app** (mismo login,
mismos datos, misma URL `HashRouter`): se cambió el diseño y se agregaron secciones; Pedidos,
Clientes, Stock, Métricas, Conversaciones, Atribución y Nuevo pedido se adaptaron y reubicaron,
no se reescribieron (salvo Pedidos/Clientes, que ganaron versión de tarjetas para celular).

- **Diseño** (primero celular): paleta muestreada de las capturas en tokens de `index.css`
  (fondo `#F5F4F0`, tarjetas `#FFFEFA`, hero `#2C2825`, botón `#22211D`, acento `#D86820`). El
  naranja del prototipo da ~3.5:1 sobre el crema, así que **todo texto/contador naranja usa
  `acento-oscuro #B4520F`** (~4.6:1, AA). Menú de secciones horizontal arriba (scroll en
  celular, la activa se centra sola), encabezado "Bake OS" con campana + contador (= alertas
  activas del Control Tower), fecha en hora de Lima, saludo según la hora de Lima.
  "Acción rápida" = Nuevo pedido. Divergencias deliberadas con el prototipo: **sin puntajes
  inventados** (nada de "salud operativa 86/100" ni "producción 82%") y sin cifras de ejemplo.
- **Nombre en el saludo — migración 0031** (`usuarios_dashboard.nombre`, nullable;
  `la cuenta admin` = "Javier"; las cuentas de sede quedan sin nombre → "Equipo Cedros"/"Equipo
  Santa Marina"). **0031 va junto con la 0030 (rama `feature/coexistencia`) en el deploy final,
  en orden 0030 → 0031; NO está aplicada al Supabase real.** `AuthContext` reintenta sin la
  columna si no existe, para que el panel no deje a nadie sin acceso si se despliega antes.
- **Lógica nueva, pura y con tests, en `packages/domain`** (`zonaLima`, `resumenDia`, `atencion`,
  `segmentosClientes`, `tableroProduccion`, `alertas`; 25 tests en `bakeOs.test.ts`). Hora de
  Lima con offset fijo -05:00 (sin horario de verano), nunca la del dispositivo.
- **Resumen**: KPIs del día desde `metricas_kpis` (existente). **Comparación contra el mismo día
  de la semana anterior HASTA LA MISMA HORA de Lima, no contra el día completo** —
  `metricas_kpis` corta por día, no por hora. En vez de duplicar la lógica de ingreso en otra
  función SQL, ambos cortes (hoy hasta ahora / semana anterior hasta la misma hora) se suman en
  el dominio con `cuentaComoIngreso`, la misma definición (todo menos `cancelled`) que ya
  replica `metricas_kpis`, sobre los pedidos de esas dos ventanas. El texto en pantalla lo dice
  ("vs. martes anterior hasta las 8:30 p. m." + nota al pie). Ventas por hora: pedidos de hoy
  agrupados por hora de Lima (sin migración). Prioridades del día = las alertas reales.
- **Producción**: tablero Por iniciar (`confirmed`+`paid`) / En producción / Listo
  (`out_for_delivery`), con botones que solo ofrecen transiciones válidas del dominio y el
  trigger de la base; **`payment_pending` es un contador aparte** (la máquina no permite
  producirlo sin pagar). Realtime sobre `orders`.
- **Control Tower**: solo alertas reales — productos agotados (`stock.disponible=false`),
  combos por revisar (`requiere_confirmar_combo` en pedidos que aún no entran a producción: ese
  flag no tiene "ya revisado", se da por revisado al pasar a producción), conversaciones
  `escalada` sin atender y pedidos `paid` sin empezar. Pedidos/conversaciones por Realtime;
  `stock` no está en la publicación de Realtime → refresco cada 60 s y al volver a la pestaña.
- **Clientes**: segmentos (2+ compras no canceladas / última compra hace más de 30 días / nuevos
  del mes en Lima) con los datos existentes. De paso se corrigió el tope silencioso de 1000 filas
  de PostgREST con paginación (`traerTodo`).
- **Atención**: tiempo de primera respuesta del bot y humana desde `conversaciones.historial`
  (función pura en el dominio; humana = desde que el bot derivó hasta la primera respuesta de una
  persona). **Aviso en pantalla: la métrica humana aún no cuenta las respuestas desde el celular**
  (hasta que los echoes de Coexistence existan, solo cuentan las dadas desde el panel).
- **"Próximamente" — QUITADO (2026-10-13, decisión del cliente)**: las 9 secciones marcadas "Pronto"
  (Manifiesto, Modo Equipo, Inventario, Marketing, Contenido, Academia, Resultados, Equipo y
  Conexiones) ya no aparecen en el menú ni tienen ruta (se borró la pantalla `Proximamente`); la URL
  vieja cae en Resumen. `config/secciones.js` conserva la lista como `SECCIONES_PENDIENTES`
  (documenta qué falta del cliente para cada una) pero no se muestra. La conexión de WhatsApp de
  `feature/coexistencia` tendrá que agregar su propia pantalla cuando llegue.
- **Verificación**: capturas en vista de celular (375×812) contra un entorno local con **RLS
  real** (Postgres embebido + PostgREST con JWT firmado; Docker Desktop no arrancaba y el MCP de
  Supabase daba timeout): admin ve 15 pedidos, operador Cedros 13, Santa Marina 2; las cifras de
  pantalla coinciden con los datos sembrados (ventas S/ 541, +116.4% vs. S/ 250 de la semana
  anterior hasta la misma hora, 8 alertas = 3 en Cedros por RLS, etc.). No se probó contra el
  Supabase real ni con Realtime (el entorno local no tiene websocket).
- **Hallazgos al preparar la salida (2026-10-07)**: (1) el **proyecto de Supabase real parece
  estar PAUSADO** (plan free, 7 días sin actividad): `umyaytrojtbdvdzbrily.supabase.co` da
  NXDOMAIN en DNS públicos (8.8.8.8 y 1.1.1.1), y el MCP da timeouts de conexión a la base — no es
  un problema de autenticación. Hay que restaurarlo desde el dashboard de Supabase antes de probar
  con datos reales; la landing ya no consulta la API, así que nada lo mantiene despierto. (2) El
  **API desplegado en Coolify está desactualizado**: `POST /api/dashboard/orders` da 404 y el CORS
  no devuelve `Allow-Origin` ni para `bake-brothers-admin.vercel.app` → "Nuevo pedido" y responder
  conversaciones no funcionan en producción hasta redesplegar `apps/api`. (3)
  `dashboard.bake-brothers.com` nunca estuvo en `ORIGENES_PERMITIDOS` (corregido en esta rama, con
  test). (4) Vista previa de la rama: Vercel la despliega sola; el cliente trae la URL y la anon
  key reales como valor por defecto, así que no necesita variables en Preview.

- **Simulador del bot (2026-10-13, rama `feature/bake-os`, para la presentación al cliente)**:
  pantalla **"Simulador"** (solo admin; el menú no la muestra a operadores y `/simulador` los
  redirige a Resumen) donde el admin escribe como si fuera un cliente y ve la respuesta del
  **cerebro real** (`bot/cerebro.ts`, Claude + tools + catálogo/precios reales), turno a turno, con
  las herramientas que usó, el motivo si derivó a una persona y una tarjeta por cada pedido creado
  (link a Producción). Ruta nueva `POST /api/dashboard/simulador/mensaje`
  (`routes/dashboardSimulador.ts` + `services/simuladorBot.ts`), protegida con
  `verificarJwtOperador` + rol `admin` (403 `SOLO_ADMIN` si no), límite 30/min. **No envía nada
  por WhatsApp y no toca `conversaciones`**: la conversación vive en el navegador (se reenvía el
  historial en cada turno; `sessionStorage` la conserva al ir a Producción y volver), así una prueba
  nunca ensucia la bandeja real ni las alertas. Reglas que replica de producción: una conversación
  `escalada` ya no pasa por el bot. **Los pedidos que cree son reales** (misma validación y precio)
  pero van **marcados `[PRUEBA]`** en el nombre del cliente y en la nota (`MARCA_PRUEBA` en
  `services/crearPedido.ts`, opción `esPrueba` de `evaluarTurno`) y quedan en la **sede elegida**
  (selector en la pantalla), así también los ve el operador de esa sede y salen en Producción en
  vivo (Realtime). Sin `ANTHROPIC_API_KEY` en el servidor responde 503 `SIMULADOR_NO_CONFIGURADO`
  (mensaje claro en pantalla); un fallo del modelo → 502 `MODELO_NO_DISPONIBLE`, con rollback (nada
  a medias). Para borrar los pedidos de prueba: clientes con `nombre like '[PRUEBA]%'`.
  **Bug real corregido de paso en el cerebro**: el prompt del modelo no incluía la fecha, así que
  "para hoy"/"mañana" lo obligaban a adivinar `fechaEntregaISO` — ahora cada turno recibe la fecha
  y hora de Lima (`contextoFechaActual`). También: CORS acepta las vistas previas de Vercel de
  `bake-brothers-admin` (patrón acotado al equipo, el host exacto cambia por deploy y Vercel trunca
  nombres largos), y `apps/admin/src/lib/apiClient.js` ya no cae a `localhost` en un build de
  producción/vista previa sin `VITE_API_URL` (usa `https://api.bake-brothers.com`).
  Probado: 9 tests nuevos (`dashboardSimulador.test.ts`: 401/403/400/404/503/502, precio real,
  pedido marcado y en la sede elegida, conversación escalada, sin fetch externo ni filas nuevas en
  `conversaciones`) + 5 de CORS, más los 63 de regresión del cerebro/webhook (SDK mockeado) contra
  Postgres local; pantalla verificada en celular (375×812) contra una API falsa local con
  respuestas enlatadas (la prueba contra Claude real se hace en la API desplegada). **Para que
  funcione en producción hace falta**: redesplegar `apps/api` en Coolify con este código (rama
  `feature/bake-os`, sin mergear a `main`) y cargar `ANTHROPIC_API_KEY` en sus variables.
  **Bug real de producción encontrado al preparar la prueba de "recoger hoy" (y corregido)**: la regla de
  anticipación (`cumpleAnticipacionMinima`, dominio) mide desde *ahora* hasta las **00:00 del día
  de entrega**, así que **cualquier pedido "para hoy" daba negativo y se rechazaba siempre**
  (`ANTICIPACION_INSUFICIENTE` con `horasMinimas: 0`) — también en `POST /api/orders` y "Nuevo
  pedido" del dashboard, incluso para productos sin ningún mínimo (el catálogo real de tienda tiene
  `anticipacion_horas` null). Arreglo en `services/pedidosTienda.ts`: sin mínimo (null/0) vale hoy
  (fecha de Lima) y cualquier día futuro, nunca el pasado ni una fecha que no sea `YYYY-MM-DD`; con
  un mínimo real (>0) la regla de dominio no cambió. Test: `pedidosTiendaAnticipacion.test.ts`
  (transacción con rollback). Catering tiene su propio semáforo y no se tocó.
  **Tercer bug real, encontrado en la primera prueba con Claude real en producción
  (2026-10-13)**: el bot respondió que no existía "caja de alfajores mix" porque la búsqueda era
  `nombre ilike '%<frase completa>%'` — la frase entera tenía que estar dentro del nombre, así que
  plural ("alfajores"), "caja de" o una cantidad ("1") la rompían ("Alfajor Mix" no matcheaba).
  Nuevo `repositories/busquedaTexto.ts`: parte el texto en palabras y exige TODAS dentro del nombre
  (sin tildes/mayúsculas, singularizadas, sin relleno como "de/la/por favor"), con un segundo juego
  sin cantidades ni "caja" para cuando el cliente las agrega; las coincidencias que incluyen todo
  salen primero ("Pack 12 empanadas" no se confunde con "Pack 6"). Es un superconjunto de la búsqueda
  anterior. Aplicado a productos (`consultarPrecio`, `consultarDisponibilidad`,
  `productoParaPedidoPorBusqueda` → también los pedidos), combos y catering. Test:
  `busquedaTexto.test.ts`.
  **Pedidos genéricos / "qué hay" (2026-10-13)**: `consultarPrecio` devuelve UN producto, así que
  "quiero alfajores" elegía uno por el cliente y "¿qué empanadas hay?" no tenía respuesta. Nueva tool
  del bot `listarCatalogo` (`bot/tools.ts`): lista los productos disponibles cuyo nombre, categoría
  o rubro (dulces/salados/bebidas) coinciden con todas las palabras ("un postre dulce" → los
  postres; "empanadas" → las 10), con precio "desde" y aviso de varios tamaños, agrupados por
  categoría, tope de 24 (avisa `truncado`); sin texto o sin coincidencias devuelve las categorías que
  existen. Regla 7 en el prompt: ante un pedido genérico llama a `listarCatalogo`, muestra opciones
  y pregunta cuál; nunca elige por el cliente. La búsqueda ignora además palabras de pregunta
  ("qué", "tipo", "tienen", "sabores"…).
  **Tamaño dentro de la frase (2026-10-23, rama `fix/busqueda-por-tamano`, sin mergear)**: en producción
  "carrot cake individual" respondía que el producto no existía — la búsqueda exigía todas las palabras dentro
  del nombre y el tamaño ("Individual", "Mini 16cm", "Familiar 24cm", "200g", "Caja x18") vive en
  `product_sizes`, no en el nombre. `busquedaTexto.ts` gana `extraerTamano` (separa clase individual/porción/
  personal, mini, familiar; medidas "24cm", "de 18", "x10"; pesos "500g", "un kilo"; una cantidad suelta
  como "2 carrot cake" NO es tamaño), `resolverTamano`/`resolverTamanoTexto` (elige entre los tamaños REALES
  del producto; null si ninguno calza o calzan varios, nunca adivina) y `productsRepo.buscarProductosPorTexto`
  (busca el producto con el resto de la frase; orden: slug exacto > el nombre ya contiene lo dicho —"Pionono
  Familiar", "Empanada 3 Quesos"— > tiene el tamaño pedido —"torta de chocolate familiar" gana la que viene en
  familiar— > calza todas las palabras). `consultarPrecio` devuelve `tamanoSolicitado` (encontrado, o
  `tamanosDisponibles` si el producto no viene en ese tamaño: nunca "no existe") y `otrasCoincidencias` cuando
  varios productos calzan igual ("alfajores x10" → 5 sabores: el bot pregunta cuál). `validarYValorizarItemsTienda`
  y las selecciones de combo resuelven el tamaño tolerante, guardan la etiqueta real y devuelven
  `TAMANO_NO_DISPONIBLE`/`TAMANO_INVALIDO` con `tamanosDisponibles`; apps/web y el dashboard mandan slug +
  etiqueta exacta y no cambian. Regla 8 del prompt. Tests: `busquedaTamano.test.ts` (46, 11 fallan con el
  código viejo) y `cerebroTamano.test.ts` (Claude real, se salta sin `ANTHROPIC_API_KEY`).
  **Tuteo peruano (2026-10-13)**: el prompt del bot estaba escrito con voseo argentino ("Sos", "podés",
  "llamá"…) y el modelo lo imitaba con el cliente ("pagás", "podés"). Todo el prompt y las descripciones
  de herramientas pasaron a "tú", se agregó la instrucción explícita de tutear y la regla de formato de
  WhatsApp (un solo asterisco para resaltar, nunca `**doble**`), y se corrigieron los textos del
  dashboard ("Elige una conversación", "Escribe una respuesta", "No tienes permiso…"). Test
  `tuteo.test.ts`: recorre `apps/api/src` y `apps/admin/src` y falla si reaparece una forma voseante
  (ojo: en JS `` no entiende tildes — usa lookarounds de letras).
  Docker local: el puerto 54329 del contenedor `bb-pg-test` quedó en un rango reservado por
  Windows y no arranca; se usa `bb-pg-sim` (mismo volumen de datos) en el puerto 55432.

### WhatsApp: número nuevo solo para el bot + lote de catálogo/Mifact (2026-10-21/22)

> **Estado de ramas (actualizado 2026-10-22).** `feature/lote-catalogo-campanas` YA está mergeada en `main`
> (`fa6700c`): campañas, importador de Mifact, 0032 y 0033. La **0033 está aplicada en el Supabase real** y el
> historial de migraciones de Supabase quedó 0001→0029, 0031, 0032, 0033 (la 0031 y la 0032 se registraron a
> mano, sin reejecutarlas, con versiones sintéticas `20260925051615/16`). `main` y la base real coinciden;
> **solo falta la 0030, que vive en esta rama** (`feature/coexistencia`, ya actualizada con `main`) y va con el
> despliegue de WhatsApp. Verificado en producción tras el Deploy: catálogo en Stock y Nuevo pedido,
> importador de Mifact abriendo, y la atribución de punta a punta (simulador con `(ref: tt-verificacion)` →
> `orders.campana`, visible en Atribución; el pedido `[PRUEBA]` se borró, quedó el cliente `[PRUEBA] Prueba
> Verificacion`). Hallazgo abierto: `consultarPrecio` busca solo por nombre, así que "carrot cake individual"
> no calza (el tamaño no está en el nombre) y el bot responde que no existe hasta que el cliente dice solo
> "carrot cake".

**Plan de WhatsApp vigente (cambió el 2026-10-21).** Un **número NUEVO solo para el bot**, conectado
**directo a la API de Meta** en una app del portafolio de Bake Brothers, con **token de usuario del
sistema** (no vence). Los números de los locales no se tocan. Ya no se usa Embedded Signup (ver abajo).

- **Registro manual del número del bot** (ya funciona, sin depender del Embedded Signup):
  `WHATSAPP_TOKEN_A_REGISTRAR=<token> pnpm whatsapp:registrar -- --bot --waba <waba_id> --phone <phone_number_id> --tipo sistema`
  (desde `apps/api`, con `DATABASE_URL` y `WHATSAPP_TOKEN_ENCRYPTION_KEY`). El token va por variable de
  entorno, no por argumento. También existe `POST /api/dashboard/whatsapp/conexiones/manual` (solo admin).
  Los números de un local siguen con `--sede <uuid|nombre>`.
- **0030 editada EN SU LUGAR** (no estaba aplicada en ningún Supabase real, así que no hizo falta una 0034):
  `whatsapp_conexiones.sede_id` ahora admite null; columna `uso` (`'sede'` | `'bot'`) con el constraint
  `whatsapp_conexiones_uso_sede` (`uso='bot'` ⇔ `sede_id is null`, sostenido por la base y no solo por el
  código); `tipo_token` admite `'sistema'`; `conversaciones.whatsapp_phone_number_id` (el número por el que
  escribió el cliente — desde ese mismo se le responde); y la RLS de `conversaciones` deja que **cualquier
  persona del panel vea y atienda las conversaciones sin sede** (las que tienen sede siguen siendo del
  admin y del operador de esa sede). Validada desde cero (cadena completa 0001→0031 en una base limpia) y con
  tests de constraints y de RLS (`rlsConversacionesSinSede.test.ts`; necesita un rol que pueda hacer
  `set role authenticated`, si no se salta).
- **El bot pregunta el local.** El número del bot no pertenece a ninguna sede, así que la conversación nace
  sin sede. La regla vive en el **servidor**, no en el modelo: `crearPedido` llama a
  `resolverSedeDelPedido` (`packages/domain/src/sedeDelPedido.ts`, lógica pura, 20 tests) **antes** de
  tocar nada: con número de local manda la sede de la conversación; con el del bot, recojo sin local →
  `SEDE_REQUERIDA`, local desconocido → `SEDE_NO_VALIDA` (ambos devuelven `sedesDisponibles` y no dejan
  cliente ni pedido); el local se reconoce sin importar mayúsculas ni "en el local de…". En `cerebro.ts` la
  herramienta `crearPedido` tiene `sedeRecojo`, la regla 5 del prompt explica qué hacer ante esos dos
  errores, y el prompt recibe el bloque `SEDE:` (`textoContextoSede`) **solo** cuando la conversación no
  tiene sede.
- **(Reemplazado el 2026-10-30: `SEDE_DELIVERY` ya no existe; ver "Delivery" en las reglas de lanzamiento.)**
  **Decisión que había quedado pendiente — delivery.** Un delivery no tiene "local de recojo". Se resolvió con la
  variable **`SEDE_DELIVERY`** (nombre de la sede que despacha): si está, el pedido va a esa sede; si no, el
  pedido queda **sin sede** (solo lo ve el admin hasta que alguien lo asigne). Hay que decidir cuál es.
- **Webhook, firma y envío listos para conectar.** `POST /webhook` ahora exige la firma de Meta en
  producción: sin `META_APP_SECRET` responde **503 `FIRMA_NO_CONFIGURADA`** (con la variable, firma mala →
  401). Fuera de producción sin secreto sigue aceptando (desarrollo y tests). El envío usa el token cifrado
  de la conexión del número que recibió el mensaje. **Cuando lleguen las credenciales basta con:** registrar
  el número (`--bot`), cargar `META_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY`, `META_VERIFY_TOKEN` y
  `SEDE_DELIVERY` en Coolify, y apuntar el webhook de la app de Meta a
  `https://api.bake-brothers.com/webhook`. Hasta entonces el webhook de producción responde 503 (no hay nada
  apuntando, no se pierde nada).
- **Embedded Signup: nunca se construyó en esta rama** (solo existen el registro manual y el esquema).
  `WHATSAPP_EMBEDDED_SIGNUP` (default `false`) queda **reservado y apagado**: ninguna ruta lo lee.
- **Responder desde el panel** una conversación sin sede funciona: sale por el número por el que escribió el
  cliente (`conversaciones.whatsapp_phone_number_id`) y cualquier persona del personal puede hacerlo; solo si
  la conversación no lo trae se cae al número de la sede.
- **Simulador:** el selector tiene "Número del bot (pregunta el local)" (valor por defecto, `sedeId: null`) y
  uno por local; así se ve el flujo real de preguntar la sede.
- **Tests nuevos:** `numeroDelBot.test.ts` (14: sede en `crearPedido`, delivery con y sin `SEDE_DELIVERY`,
  contexto de sede en el prompt, el flujo completo por `POST /webhook` con una conexión `uso='bot'` y el SDK
  mockeado —el bot pregunta, el cliente responde, el pedido nace con esa sede, la conversación sigue sin
  sede, el envío sale por el número y token del bot—, responder sin sede, y la firma en producción),
  `rlsConversacionesSinSede.test.ts` y los casos del número del bot en `whatsappConexiones.test.ts`. Suite de
  la API: 162 pasan, 30 saltados (los que necesitan Anthropic o JWT reales). Nota: `dashboardSimulador`
  cuenta filas de `conversaciones` globalmente y puede dar un falso fallo si corre a la vez que los tests de
  webhook (pasa solo); su mock de `verificarJwtOperador` ahora usa `importOriginal` para no perder
  `exigirAdmin`.
- **Mantener la rama al día con `main`:** se hizo `merge origin/main` en `feature/coexistencia` (conflictos
  solo en `app.ts` —conviven `dashboardWhatsAppRoutes` y `dashboardSimuladorRoutes`— y en los imports de
  `cerebro.ts`). Cuando se mergee `feature/lote-catalogo-campanas` habrá conflictos previsibles en
  `simuladorBot.ts`, `dashboardSimulador.ts` y su test (campañas vs. número del bot) y en este archivo;
  conviene aplicar el mismo arreglo del mock (`importOriginal`) en la rama del lote.
- **Orden de migraciones:** 0031, 0032 y 0033 ya están aplicadas en el real y en `main`; **solo falta la 0030**
  (esta rama), que se aplica a la real con el despliegue de WhatsApp y solo con OK.

**Plantillas de WhatsApp** (`docs/plantillas-whatsapp.md`): siete plantillas UTILITY en español, con tuteo,
listas para enviar a Meta (confirmación de pedido, confirmación de pago, recordatorio de entrega, pedido en
preparación, pedido listo/en camino, pedido entregado, solicitud de reseña), con variables, ejemplos y las
reglas de Meta que cumplen. **El código todavía no envía plantillas** (`bot/meta.ts` solo manda texto libre,
válido dentro de las 24 h): falta construirlo cuando Meta las apruebe y se definan los disparadores.

**Campañas y lote de catálogo** (rama `feature/lote-catalogo-campanas`, sin mergear):
- *Atribución de campañas:* `?utm_…` en la web → "(ref: tt-halloween)" en el mensaje de WhatsApp → el bot lo
  lee y lo guarda en `orders.campana`.
- *Importador de catálogo de Mifact* (pantalla admin **Mifact**, solo admin, ruta `/mifact`): se sube el
  Excel de productos exportado de Mifact y se comparan sus códigos con nuestro catálogo; **el Excel no se
  guarda en el repo** (vive en `Descargas`; el Excel de clientes `CLIENTES_MIFACT_20612010880.xlsx` está
  aparte, para más adelante). **Hallazgos del archivo real (347 filas, 22 columnas):** hay **una fila por
  producto y por almacén** (CENTRAL, santa marina, TODOS) con códigos distintos y a veces precios distintos
  (212 nombres, 347 códigos únicos); el precio que se compara es `PRECIO UNITARIO` (con IGV 18 %), no
  `VALOR UNITARIO`. Por eso el rediseño: `packages/domain/src/mifact.ts` no junta por nombre; compara con
  sinónimos (porción→individual, ignora caja, ud. y relleno) y clasifica en exacta / probable (Jaccard ≥
  0.75) / sugerencia (≥ 0.5); los ítems "(catering)" nunca se cruzan. Resultado con el archivo real: 39
  exactas, 22 probables (todos los pares correctos), 0 ambiguas, 20 con precio distinto, 52 con nombre
  distinto, 151 solo en Mifact, 25 solo nuestras, 63 códigos por guardar.
- *Migración 0033 `mifact_codigos`:* tabla (producto o tamaño → almacén → código, código de barras), único
  por código y por (ítem, almacén); RLS: `app_api` todo, personal solo lectura. Se guarda con
  `POST /api/dashboard/mifact/codigos` (solo admin, nuevo `auth/soloAdmin.ts`); **nunca pisa un código
  existente** (devuelve `item_con_otro_codigo` o `codigo_en_uso`). **Sin aplicar a Supabase.**
- *Pendiente de lo grande ("Bake OS única fuente de verdad": clientes completos, pedidos al por menor,
  mayoristas, resumen de producción, Rappi, comprobantes Mifact, importaciones):* solo hay un plan escrito
  con dudas; **no se empezó**, se espera lo que respondan el cliente y Mifact. Vocabulario acordado para
  cuando se construya: estados Confirmado / En preparación / Listo / Despachado / Anulado; modalidades
  Delivery / Recojo en tienda; medios de pago Yape, Link Izipay, Trx. BCP, Trx. IBK, Canceló en tienda,
  Canje, Cortesía.
- *Otros pendientes:* devolver el Branch de la app de Coolify a `main` (hoy despliega `feature/bake-os`, que
  es idéntica a `main`); los datos `[PRUEBA]` no se borran hasta que el cliente lo diga; los `WhatsApp Image
  …jpeg` y `disenos/` sueltos en la raíz no son del código (nunca `git add -A`).

### Reglas de lanzamiento (2026-10-29) — rama `release/lanzamiento-v1`

El negocio decidió un documento corto de 10 decisiones para salir; para todo lo demás se avanza con estos
supuestos (se ajustan después). Las reglas las hace cumplir el **servidor**, no la memoria del modelo.

- **Horarios** (los de la ficha): Cedros lun–vie 7:30 a. m.–8:30 p. m., domingo 10:00 a. m.–8:30 p. m.;
  Santa Marina todos los días 12:00 p. m.–10:00 p. m. **Sábado de Cedros: pendiente** (queda "por confirmar" y
  el bot no promete hora ese día). Viven en `sedes.horario` (migración **0034**, texto libre) y el bot los recibe
  en cada conversación junto con la dirección de cada local (`textoContextoLocales`). No hay validación de hora
  del lado del servidor: `orders.horario` sigue siendo texto libre y el modelo respeta el horario del prompt.
- **Pago (revisado 2026-10-30; antes era 100 % adelantado siempre).** **Delivery: SIEMPRE adelantado**
  (`contraentrega` en delivery → `PAGO_ADELANTADO_REQUERIDO`). **Recojo: el cliente elige** pagar antes (el pedido
  nace `payment_pending`) o al recoger ("Canceló en tienda": nace `confirmed` y se registra con
  `metodo_pago = 'contraentrega'`); la herramienta del bot usa `pagoPorAdelantado` true/false para eso y "link de
  pago" se registra como `tarjeta`. **Datos de pago**: variable `DATOS_PAGO` (texto libre). Si está, el bot se los
  da al cliente de recojo que paga antes; si no está, el pedido queda registrado, el bot avisa que una persona le
  escribe con los datos y la conversación pasa a `escalada`. **Hoy no está configurada.**
- **Captura de pago → "pago reportado" → una persona lo confirma (0036).** Si el cliente manda una imagen
  (`parsearMensajesWhatsApp` ahora la entrega con `imagen`), `bot/procesarCapturaPago.ts` — un camino APARTE del
  cerebro, que también corre con la conversación escalada — la descarga (`descargarMediaWhatsApp`, tope 5 MB, solo
  jpeg/png/webp), la lee con visión (`bot/capturaPago.ts`: esquema forzado por `tool_choice`, `normalizarLectura`
  descarta lo inválido, el texto dentro de la imagen es dato y no instrucción) y deja el pedido pendiente de pago
  como **pago reportado**: `orders.pago_reportado` (monto, fecha, n.° de operación, medio, `coincideTotal`,
  `requiereRevision`, `motivos`) + `pago_reportado_en`. **El bot NUNCA cambia el estado ni lo marca pagado.** La
  asociación captura→pedido es por `orders.conversacion_id` (lo pone `crearPedido`); con varios pendientes gana el
  que calza con el monto. Regla pura `evaluarPagoReportado` (dominio, tolerancia en céntimos enteros): marca
  "Revisar" si el monto no coincide con el total, falta la operación o la fecha, la fecha es futura o de hace más de
  3 días, no es soles, la imagen no es un comprobante / no se lee, o el n.° de operación ya aparece en otro pedido.
  En el panel (Pedidos y el historial del cliente): **Confirmar pago** (→ `paid`) / **Rechazar** (sigue pendiente;
  una captura nueva reabre la revisión) con un toque; el trigger de 0036 registra QUIÉN revisó con `auth.uid()` y
  un CHECK impide resolver un pago que nadie reportó. Alerta nueva "Pago por confirmar" en el Control Tower. Si la
  imagen no es un comprobante o no hay pedido pendiente, la conversación pasa a una persona. **Sin probar con el
  modelo real ni con capturas reales de Yape** (hace falta una clave de Anthropic y ejemplos reales del cliente);
  la imagen no se guarda, solo los datos leídos y el `mediaId`.
- **Catering: siempre una persona.** `crearPedido` rechaza cualquier ítem de catering
  (`CATERING_REQUIERE_PERSONA`, también con semáforo en verde) y fuerza la escalada. El bot sigue consultando el
  semáforo solo para dejarle contexto a la persona. Cambia lo anterior (antes un catering en verde se registraba).
- **Delivery: lo cotiza y coordina una persona; AMBAS sedes despachan (2026-10-30).** Solo a los distritos de
  `DISTRITOS_DELIVERY` (por defecto la lista de la ficha: Chorrillos, Surco, Miraflores, San Isidro, Villa el
  Salvador, San Juan de Miraflores, La Victoria, Jesús María, Lince; regla pura `distritoTieneCobertura` en el
  dominio, igualdad exacta sin tildes: "Miraflores" no calza con "San Juan de Miraflores"). Fuera de cobertura →
  `DISTRITO_SIN_COBERTURA` y el bot ofrece recojo. Un delivery válido se registra y la conversación pasa a una
  persona (cotizar el envío y coordinar); no se dan datos de pago hasta tener el total final. **`SEDE_DELIVERY` se
  eliminó**: el delivery del bot nace **sin sede** y, desde la migración **0035**, **todo el personal lo ve** en
  Pedidos (con su cliente y sus líneas) y puede **tomarlo** con el botón **"Me lo quedo"**, que le asigna el pedido a
  la sede de quien lo toma (un UPDATE `where sede_id is null`: si dos lo toman a la vez gana el primero). La RLS solo
  deja ese movimiento: sin tomarlo un operador no puede cambiarle el estado ni confirmar su pago, no puede asignarlo a
  otra sede, ni soltar uno que ya tiene sede; los pedidos que ya tienen sede no cambian. **Métricas (2026-10-30): un pedido sin
  sede NO se suma a ninguna sede** — cada sede cuenta solo lo suyo, y los sin sede salen aparte como «Sin
  asignar» (`metricas_sin_asignar`, parte de la 0035; en Métricas y filtrado fuera del Resumen de un operador); el
  total del administrador («Todas las sedes») los incluye una sola vez. `rlsPedidosSinSede.test.ts` (6, roles reales).
- **El bot confirma solo los pedidos normales** (productos de tienda y combos con composición); catering, tortas
  personalizadas con foto, alergias y reclamos pasan a una persona (ya era así salvo catering).
- **Facturación**: al inicio se sigue en Mifact; no bloquea la salida. **Equipo**: arrancan con las 3 cuentas
  actuales. **Datos `[PRUEBA]`**: se borran antes de salir (el cliente avisa cuándo).
- **Emisores de Mifact por sede (0037, para cuando llegue la facturación).** Cedros = Corporación Hermanos Loarte
  S.A.C. (RUC pendiente); Santa Marina = **BAKER BROTHERS E.I.R.L.**, RUC `20612010880` (tal como figura en
  Mifact; confirmado por el cliente). Tabla `emisores_mifact` (sede → razón social, RUC, serie de boleta B###,
  serie de factura F###, token cifrado con la misma clave AES que los de WhatsApp); **series y token vacíos hasta
  que el cliente los entregue** (y el RUC de Cedros). Sin ningún permiso para `anon`/`authenticated` (tiene un token): solo la API. Se cargan con
  `MIFACT_TOKEN_A_REGISTRAR=<token> pnpm mifact:emisor -- --sede Cedros --ruc ... --serie-boleta B001 ...`.
  Todavía no se emite ningún comprobante.
- **Precios de Mifact (2026-10-30): NO se actualizó ninguno — decisión del cliente: nada antes de la salida.**
  Nuestro catálogo coincide con CENTRAL en 18 de 20 y los otros dos no son el mismo producto; se le pregunta al
  cliente si Santa Marina tiene precios distintos (si sí, el precio por sede va después). Análisis original: `docs/precios-mifact-vs-catalogo.md` lista los 20
  productos con precio distinto. Hallazgo: Mifact tiene precios distintos para el mismo producto según el almacén
  (CENTRAL / santa marina / TODOS); en 18 de 20 el de CENTRAL ya es el nuestro, y la diferencia viene de santa
  marina o TODOS. Con un solo precio por producto en el sistema, "usar el de Mifact" depende de qué almacén es la
  referencia (y si Santa Marina vende de verdad más barato haría falta precio por sede). Esperando respuesta.
- **Número del bot (2026-10-30):** el cliente quiere pasar uno de sus números actuales en vez de un chip nuevo;
  todavía no se sabe cuál. No se cambió nada (el registro `--bot` ya soporta cualquier número conectado a la API de
  Meta; habrá que ver si ese número hoy usa la app de WhatsApp Business, porque un número en la API de Cloud no
  puede estar a la vez en la app del celular salvo con Coexistence).
- **Siguiente etapa** (no empezada): la sección L del documento de preguntas — mayoristas, Rappi, resumen de
  producción, vocabulario de estados y pagos, roles. Es el "prompt grande" de Bake OS.
- **Qué incluye la rama**: `feature/coexistencia` (WhatsApp, número del bot, 0030) + `fix/busqueda-por-tamano` +
  estas reglas + 0034. **Nada de esto está en `main` ni aplicado al Supabase real** (0030 y 0034 pendientes).
  Orden de despliegue propuesto: aplicar **0030, 0034, 0035, 0036 y 0037** (en ese orden) → mergear a `main` (con
  OK) → variables en Coolify (`META_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY` —obligatoria en producción—,
  `META_VERIFY_TOKEN`, `DATOS_PAGO`) → registrar el número del bot (`pnpm whatsapp:registrar -- --bot ...`) →
  apuntar el webhook de Meta. Ya no existe `SEDE_DELIVERY`.
- **Lectura de capturas con el modelo real** (`capturaPagoReal.test.ts` + `test/fixtures/*.png`, imágenes sintéticas
  armadas con Pillow, ninguna es de un cliente): clara, no-comprobante (una torta), borrosa y con una instrucción
  escrita adentro. Se salta sin `ANTHROPIC_API_KEY`.
- **Tests**: `reglasLanzamiento.test.ts` (18, 15 fallan con el código anterior) y `coberturaDelivery.test.ts`
  (dominio). `campanaAtribucion.test.ts` ya siembra su propio número conectado (antes dependía de que otro
  archivo lo sembrara y fallaba suelto). `cerebro.test.ts` (modelo real, no corrido aquí) se actualizó: pago
  adelantado, y el caso 10 ahora espera que el catering escale sin crear pedido.

### Lote previo a la migración del número (2026-11-05) — rama `release/lanzamiento-v1`

Un solo número de WhatsApp para los dos locales, atendido solo desde Bake OS; el panel se usa sobre todo desde el celular (se diseña y se prueba primero a 375 px).

- **Un solo número, de punta a punta:** la conversación nace sin local; con el número del bot (`uso='bot'`) el bot SIEMPRE vuelve a preguntar el local de recojo (aunque la conversación ya tenga uno); al crear un pedido de recojo la conversación queda en el local elegido; un delivery nace sin local y se toma con «Me lo quedo». Tomar o responder una conversación sin local la deja en el local de quien contesta. El motivo de la derivación se guarda en `contexto.ultimaEscalacion`.
- **Rol «empleado» (0038, temporal):** en la base sigue siendo `rol='operador'`. Ve solo Pedidos (con Nuevo pedido), Producción («Órdenes»), Conversaciones y Stock, de su sede (`packages/domain/permisosPanel.ts`, usado por el menú, las rutas y la redirección de inicio). Bloqueado también en datos: las 4 funciones de métricas exigen admin (`42501`) y `mifact_codigos` solo la lee el admin; Mifact, Simulador y WhatsApp ya eran solo-admin en la API. Clientes/Atribución/Resumen no se pueden cerrar a nivel de datos sin romper Pedidos (usan los mismos pedidos/clientes de su sede, ya filtrados por RLS): ahí el bloqueo es de menú y rutas. Tests: `rlsRolEmpleado.test.ts` (roles reales + claims).
- **Bandeja de Conversaciones rediseñada** (`pages/Conversaciones.jsx` + `components/conversaciones/`): lista y chat en vistas separadas en celular; burbujas estilo WhatsApp (cliente blanco a la izquierda, bot lila y equipo verde a la derecha con el nombre de quien contestó), horas cortas y separadores Hoy/Ayer/fecha; encabezado con nombre (cliente registrado) o teléfono con formato, local, estado y motivo; acciones Tomar / Devolver al bot / Cerrar / Crear pedido (abre Nuevo pedido con el cliente cargado); panel de contexto (pedidos del cliente y el pedido de la conversación, «Pago por revisar»); filtros Esperando persona / Atendiendo / Todas, por local y buscador, lo que espera a una persona primero; no leídos = mensajes del cliente sin responder; ventana de 24 h de WhatsApp (el servidor rechaza el texto libre pasado ese tiempo: `VENTANA_24H_CERRADA`); respuestas rápidas (tabla `respuestas_rapidas`, editables solo por el admin) y Enter para enviar. API: `POST /api/dashboard/conversaciones/:id/{tomar,devolver,cerrar}` y `/sede` (solo admin). Verificado en celular (375×812) contra una base local con RLS real.
- **Política de privacidad:** `bake-brothers.com/privacidad` (enlace en el pie, en el sitemap). **Alta del número en Meta:** `pnpm whatsapp:alta -- --bot --waba <id> --phone <id>` (register + subscribed_apps + registro en Bake OS; token y PIN por terminal; `--simular` y `--solo-meta`). **Checklist de la noche + cómo volver atrás:** `docs/migracion-numero.md`.
- **Migraciones aplicadas al Supabase real el 2026-11-05** (con OK del cliente): 0030, 0034, 0035, 0036, 0037 y 0038, en ese orden, vía MCP; quedaron registradas en el historial (versiones `20261105233532…615`). Verificado después: tablas/columnas nuevas, horarios y emisores cargados, 5 respuestas rápidas, políticas de `orders`/`conversaciones`/`mifact_codigos`, y las 4 funciones de métricas con `execute` solo para `authenticated` (no `anon`). **No se probó aún con un JWT real de empleado/admin.** `main` sigue sin esta rama: el merge espera el OK del cliente, y la app de Coolify debe volver a Branch `main` antes del Deploy.
- **Pruebas con Claude real (2026-11-05, contra base local):** `capturaPagoReal` 4/4, `cerebro` 14/14, `cerebroTamano` 7/7. Suites: API 340 pasan / 41 saltadas, dominio 186.

### Lo agotado no se vende (2026-11-06) — rama `fix/agotados`, sin migraciones

Hasta hoy, marcar «Agotado» en Stock (tabla `stock`, por sede y por producto/tamaño) era solo informativo: `pedidosTienda.ts` miraba únicamente el flag global `products.disponible`, así que el bot, «Nuevo pedido» y `POST /api/orders` seguían vendiendo lo agotado. Ahora hay **una sola regla** en `packages/domain/src/disponibilidadSede.ts` (`productoDisponibleEnSede`, pura, 15 tests):
- Sin fila de stock para esa sede y ese SKU (producto + tamaño) → **disponible** (como siempre en Stock.jsx). `disponible=false` → agotado. Conteo exacto (`cantidad` no null) menor a lo pedido → no alcanza; `cantidad=null` nunca bloquea por cantidad. **La venta NO descuenta el conteo** (decisión del cliente por ahora).
- Con sede conocida (Nuevo pedido; el bot con local elegido o número de un local) se mira esa sede. **Sin sede** (la web, un delivery del bot) se acepta si **alguna sede activa** lo tiene, porque después lo toma («Me lo quedo») la sede que pueda cumplirlo.
- Aplicada en: `validarYValorizarItemsTienda` (nuevo parámetro `sedeId`, error `PRODUCTO_AGOTADO` 409 con `detalle.productos[{producto,tamano,motivo,cantidadDisponible?,disponibleEn[]}]`), `validarItemsCombo` (verifica lo que el pedido realmente entrega: la composición fija, o la **selección** del cliente si el combo permite cambios; un combo con cambios sin selección —venta de un operador— no tiene qué verificar), `consultarPrecio` (`disponible`, `tamanos[].agotado`, `agotadoEn[]`) y `listarCatalogo` (omite lo agotado y lo avisa en `agotadosOmitidos`). `crearPedido` ahora resuelve la sede **antes** de validar los productos. El prompt del bot ganó la regla 9 (agotados). Lectura de stock: `repositories/stockRepo.ts`; `productsRepo` devuelve el id de cada tamaño.
- **Fila del producto entero (2026-11-06, rama `fix/stock-producto-entero`)**: una fila de `stock` sin tamaño en un producto que se vende por tamaños **cubre todos sus tamaños** — si está agotada, ningún tamaño se vende en esa sede, aunque un tamaño tenga fila propia que diga disponible; un tamaño sin fila propia hereda también el conteo del producto. Se encontró en producción (pedido de prueba `BB-2491` en Cedros con la fila agotada del producto entero): la regla comparaba el tamaño exacto y esa fila no bloqueaba nada, mientras el bot sí la leía como agotada, así que los dos caminos decían cosas distintas. **La pantalla Stock nunca escribe esa fila** (siempre guarda una por tamaño, y no la muestra), así que solo aparece con datos cargados a mano o por una importación; si se cargara una agotada por error, el panel no tendría cómo levantarla (habría que borrarla en la base). Al revés no aplica: la fila de un tamaño no cuenta para el producto sin tamaño.
- **Pendiente para después de la salida**: que la pantalla Stock muestre y permita levantar una fila de producto entero agotada (hoy solo se borra en la base).
- **Cómo se comparó contra `main` (2026-11-07)**: base local nueva desde cero (0001→0038 sin 0010/0015 —sin pgvector— y sin 0039), la misma plantilla copiada para cada rama. Suite completa de la API en secuencia (`vitest run --no-file-parallelism`): `main` 362 pasan / 0 fallan; esta rama 366 / 0 (las 4 nuevas). **En paralelo la suite es intermitente en las dos ramas** (`main` falló 2 en `agotados`; esta rama 0 en una corrida y 3 en otra, incluido un test de tiempos del webhook): otros archivos crean sedes activas temporales mientras `agotados.test.ts` arma «agotado en todas», y los tests de tiempo dependen de la carga. Para comparar ramas, usar la corrida en secuencia.
- **El agotado se dice por local (2026-11-07, rama `fix/frase-agotado-local`)**: en producción el bot decía «agotado» a secas o «agotado en todos los tamaños» sin aclarar que era solo de un local. `consultarPrecio` ahora devuelve `localDeLaConversacion` (el local de ese cliente), `disponibleEn` (los OTROS locales donde sí hay el producto, cada uno con su dirección; solo viene si el problema es en el local de la conversación —o, sin local, si hay algo agotado en alguno— y existe otro con stock) y, por cada tamaño agotado, `disponibleEn` con los nombres de los locales donde ese tamaño sí hay. La regla 9 del prompt manda decir «se nos agotó en <local>» (nunca «agotado» a secas), ofrecer el otro local con la dirección copiada de `disponibleEn` y otros productos, y no inventar un local cuando `disponibleEn` no viene. Test con Claude real: `cerebroAgotadoLocal.test.ts` (4; con el código anterior fallan 3; `VER_RESPUESTAS=1` imprime las respuestas) y un test determinista en `agotados.test.ts`.
- **Responder después del commit (2026-11-07, rama `fix/responder-despues-del-commit`)**: `POST /api/orders` mandaba el 201 con `reply.send` DENTRO de `withTenantTx`, antes del `commit`: el cliente podía leer «listo» con el pedido sin guardar, y si el commit fallaba le habíamos dicho que sí a un pedido que no existía (además de provocar el choque de limpieza que hacía intermitente a `agotados.test.ts`). Ahora la transacción solo decide la respuesta y `reply` se usa al volver; igual en `GET /api/availability` (404 dentro de la transacción). Revisados el resto de endpoints: ninguno más respondía desde adentro (el webhook marca el mensaje con `pool` —autocommit— antes de su 200, y el bot manda a Meta después de cerrar la transacción). **Regla para rutas nuevas: nada de `reply` dentro del callback de `withTenantTx`.** Test determinista `respuestaDespuesDelCommit.test.ts` (commit lento: el 201 llega con el pedido ya visible desde otra conexión; commit que falla: 500 y nada guardado; con el código anterior fallan). Suite completa sobre base nueva: `main` en secuencia 365 / 2 fallos (el choque de limpieza); esta rama 371 / 0 en secuencia y 371 / 0 en dos corridas en paralelo.
- **Pendiente a propósito**: el catálogo público de la web (`GET /api/products`) sigue mostrando `products.disponible` y no mira el stock por sede.
- Tests: `apps/api/test/agotados.test.ts` (22 + 4 de la fila del producto entero: bot —`crearPedido`, combos, `consultarPrecio`/`listarCatalogo` y un turno del cerebro con el modelo mockeado—, «Nuevo pedido» por HTTP y `POST /api/orders` por HTTP), de los cuales 17 fallan con el código anterior (los otros 5 son controles «lo no agotado se vende igual»). La parte HTTP confirma stock en la base de pruebas, por eso usa «Pie de Manzana» (ningún otro test lo pide) y lo restaura al terminar; otros archivos crean sedes temporales en paralelo, así que «agotado en todas» se arma con las sedes activas del momento. Con Claude real: `cerebro` 14/14 y `cerebroTamano` 7/7 siguen en verde.

### Atender solo con personas: interruptor «Bot activo / apagado» (2026-11-07) — rama `feature/bot-apagable`

Sin saldo de Anthropic (y quizá tampoco para el lanzamiento del miércoles) el número tiene que poder atenderse **solo por personas desde el panel**. Migración **0040** `configuracion_bot` (una fila: `bot_activo`, `bienvenida_activa`, `mensaje_bienvenida`, quién y cuándo): **arranca APAGADO**. Lectura para todo el personal; escritura solo del admin por RLS (el panel habla directo con Supabase), así que cambiarlo **no necesita redeploy** — la API lo lee en cada mensaje. Sin la fila o sin la tabla (API desplegada antes que la migración) se trata como apagado; si la lectura falla, también (nunca se llama al modelo «por las dudas»).
- **Apagado** (`bot/atencionSinBot.ts`, enganchado en `procesarWebhookWhatsApp.ts` antes de cualquier llamada al modelo): el mensaje se anota en el historial y la conversación pasa a `escalada` («esperando persona»; una cerrada se reabre primero: `cerrada → activa → escalada`), con `contexto.ultimaEscalacion.motivo` = «El bot está apagado…». **No llama a Claude, no deja `ultimoError` ni escribe `error` en el log** (no es una falla). Una **imagen** (captura de pago) tampoco se descarga ni se lee con el modelo: queda como «[Imagen recibida] · pie de foto» para que la vea una persona (el flujo de «pago reportado» solo corre con el bot encendido). La referencia de campaña «(ref: …)» se guarda aparte y no se le muestra al equipo.
- **Bienvenida automática** (opcional, texto fijo sin IA, editable por el admin): se manda una vez por «sesión» —solo si la conversación estaba sin atender (activa/cerrada), no se mandó otra en las últimas 12 h y no escribió una persona en ese lapso— y se anota en el historial (`rol: 'bot'`, `automatico: true`) **solo si salió** de verdad; si el envío falla, la conversación igual queda esperando persona y solo se loggea un aviso.
- **Panel**: nueva pantalla **Ajustes** (`/ajustes`, la ve todo el personal; `RUTAS_DE_EMPLEADO` ganó `ajustes`): interruptor (confirma antes de **encender**), mensaje de bienvenida y su texto; el empleado ve el estado pero no lo cambia. En Conversaciones, una franja «Bot apagado: cada mensaje lo responde una persona» (con enlace a Ajustes para el admin).
- **Tests sin Claude real** (`botApagado.test.ts`, 16): webhook completo con el SDK y el envío mockeados —apagado no llama al modelo ni deja error, acumula mensajes, imagen, bienvenida una sola vez / no si el envío falla / no si ya hay una persona, conversación cerrada, lectura de configuración caída, encendido sigue funcionando— y la tabla con RLS real (el empleado lee pero no cambia; el admin sí y la base sella quién; columnas de control protegidas). La configuración en esos tests se controla con un mock del repositorio (no se toca la fila real).
- **Infra de tests (cambio que conviene saber)**: la base de pruebas arranca con el bot apagado como la real, así que `test/setupBotEncendido.ts` (setupFiles de vitest) lo enciende antes de cada archivo para los tests que sí prueban al bot; y `vitest.config.ts` ahora corre los archivos **en secuencia** (`fileParallelism: false`, ~65 s): compartían una sola base (sedes temporales, conversaciones, el interruptor) y se pisaban, dando los fallos intermitentes de `agotados`/`dashboardSimulador`/webhook. Suite completa sobre base nueva: 387 pasan / 0 fallan.
- **Para salir**: aplicar 0040 **antes** del Redeploy no es obligatorio (sin la tabla la API ya atiende como apagado), pero el interruptor del panel necesita la tabla.

### Avisos al equipo: panel instalable, push y centro de avisos (2026-11-07) — rama `feature/avisos-push` (sobre `feature/bot-apagable`)

Sin bot, cada mensaje lo responde una persona y tiene que enterarse con el celular bloqueado. Migración **0041**: `avisos` (la campana; Realtime; RLS: dirección todo, un empleado lo de su local **y lo que no tiene local**), `avisos_cursor` (hasta cuándo vio avisos cada persona, para el contador «sin ver»; cada uno solo el suyo) y `push_suscripciones` (las llaves de cada celular; **ningún permiso para el panel**, solo la API).
- **Qué dispara un aviso** (`bot/avisarMensajeEntrante.ts`, desde `procesarWebhookWhatsApp.ts`): `esperando_persona` cuando una conversación pasa a «esperando persona» con ese mensaje (bot apagado, o el bot la derivó, o el bot falló y se forzó la escalada) y `mensaje_nuevo` cuando el cliente escribe en una que ya espera o la tiene alguien. Con el bot encendido y respondiendo normal no hay aviso. Título con el nombre del cliente registrado (o el teléfono legible), cuerpo con el texto recortado a 140 caracteres.
- **A quién llega** (`services/avisos.ts`): dirección siempre; un empleado solo si el aviso es de su local o no tiene local (el número único aún no sabe el local, así que al principio llega a todo el personal). `avisarAlEquipo` **nunca lanza**: el aviso de la campana se guarda aunque el push falle o no esté configurado. Un 404/410 del servicio de push borra la suscripción muerta; otro error se loggea (warn) y no corta a los demás dispositivos. Push urgente con vigencia de 1 h (`TTL`); una notificación por conversación (`tag`, `renotify`); «esperando persona» no se descarta sola.
- **Web Push con VAPID** (librería `web-push`, ya instalada): variables `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y opcional `VAPID_SUBJECT` en Coolify. **Hay que generarlas UNA vez**: `pnpm --filter @bakebrothers/api vapid:generar` (no se guardan en el repo ni se mandan por chat). Se leen al usarlas: sin ellas el panel y la campana funcionan igual, solo no llegan notificaciones al celular (`GET /api/dashboard/push/clave` → 503). Si se regeneran, cada celular tiene que volver a activar los avisos. Rutas (JWT del panel): `GET /api/dashboard/push/clave`, `POST .../suscribir` (un dispositivo es de quien lo activó último), `POST .../desuscribir` (solo el propio) y `POST .../probar` (un aviso de prueba a los dispositivos de quien lo pide).
- **Panel**: instalable como app (`manifest.webmanifest`, íconos 192/512, `sw.js` en `apps/admin/public`, registrado solo en producción; `vercel.json` sirve `sw.js` sin caché). El service worker **solo** maneja push y el clic en la notificación (no guarda nada en caché: siempre carga la versión publicada); tocar una notificación abre el panel en esa conversación (`/#/conversaciones?c=<id>`, que ahora abre `Conversaciones` en ese chat). La **campana** abre el **centro de avisos** (`/avisos`, para todo el personal; el contador es «sin ver» y también va al ícono de la app instalada con `setAppBadge`); lo nuevo se resalta; admin ve ahí también las alertas del Control Tower (que sigue en el menú). **Ajustes** ganó «Avisos en este celular» (activar, aviso de prueba, desactivar, estados: bloqueado, no soportado, **iPhone: solo con el panel instalado en la pantalla de inicio**) e «Instalar el panel» (botón en Android/Chrome; pasos de Safari en iPhone).
- **Tests sin servicios externos** (`avisosPush.test.ts`, 17, y `serviceWorkerPush.test.ts`, 5): `web-push` mockeado (a quién, qué dice, 410/500, sin VAPID), webhook completo con el bot apagado (primer mensaje → esperando persona a todo el personal, siguientes → mensaje nuevo, con local → solo ese local), las rutas, la RLS real (cada empleado ve lo suyo; las suscripciones no se leen; cada uno su cursor) y el `sw.js` ejecutado con eventos simulados (push, clic con el panel abierto y cerrado). **No verificado en un celular real**: la entrega por FCM/APNs con el teléfono bloqueado necesita VAPID reales y un dispositivo; se prueba con «Enviar aviso de prueba» en Ajustes.
- **Para salir**: aplicar 0040 y 0041 → mergear → cargar `VAPID_*` en Coolify y Redeploy → cada persona abre el panel en su celular, lo instala, activa los avisos y toca «Enviar aviso de prueba» (con el celular bloqueado). Suite completa sobre base nueva con 0040+0041: 409 pasan / 0 fallan.

### Stock rediseñado para celular, con las filas del producto entero visibles y levantables (2026-11-09) — rama `feature/stock-producto-entero-visible`

**Solo frontend** (`apps/admin/src/pages/Stock.jsx`, sin migración). La pantalla era una tabla (Categoría · Producto · Disponible · Cantidad) con scroll horizontal en el celular; ahora es una **lista de tarjetas**: secciones por familia de producto (`products.tipo`: Tortas y Kekes, Postres, Postres en Caja, Alfajores, Empanadas, Sándwiches, Cajitas Dulces, Bebidas; `categories` no es legible desde el panel, 0013) con el título de la sección en vez de repetir la categoría en cada fila; cada producto con su nombre en una línea y debajo sus tamaños, cada uno con un **interruptor grande Disponible/Agotado** (44 px, `role="switch"`) y un campo de **cantidad** chico y opcional (se guarda al salir de la casilla, como antes; solo escribe si cambió). Un producto sin tamaños tiene una sola fila sin etiqueta. **Buscador** arriba (nombre, familia o tamaño; sin tildes ni mayúsculas) y filtro **«Solo agotados (N)»** (muestra solo las filas agotadas o «sin unidades (0)»). Sin tabla y **sin scroll horizontal a 375 px** (verificado: ancho de página = ancho de ventana); en pantalla ancha, dos columnas de tarjetas. Los errores salen en pantalla (`role="alert"`), ya no con `alert()`.
- **Fila del producto entero** (la que cubre todos los tamaños de un producto que se vende por tamaños, ver «Fila del producto entero» más arriba): si existe en la sede elegida, aparece **primero**, como «Todos los tamaños — Cubre todos los tamaños», con el mismo interruptor, y una nota arriba cuando hay alguna agotada. **Levantarla** = tocar «Agotado» (queda «Disponible»; para la regla es lo mismo que no tener fila). La pantalla no crea filas de producto entero: solo muestra y levanta las que existen. Antes esa fila era invisible y solo se borraba en la base.
- **Tamaños bloqueados**: cuando «Todos los tamaños» está agotado (o en 0 unidades, para los tamaños que no tienen fila propia), cada tamaño del producto se muestra **atenuado con «Bloqueado por Todos los tamaños»**, sin cambiar lo que tiene guardado (en caja no se confunde un verde «Disponible» que en realidad no se vende).
- **«Sin unidades»**: una fila `disponible = true` con **cantidad 0 NO se vende** (la regla de disponibilidad la trata como `cantidad_insuficiente`: el bot, Nuevo pedido y `POST /api/orders` la rechazan igual que a un agotado, y `consultarPrecio` la marca agotada). La pantalla lo muestra como «Sin unidades» (ámbar) con la explicación («no se vende hasta poner unidades o borrar la cantidad»), y también cuenta en «Solo agotados».
- **Cantidad con Enter / «Ir»** del teclado del celular además de al salir de la casilla (`enterKeyHint="done"`); un registro evita escribir dos veces lo mismo cuando Enter y la salida de la casilla coinciden.
- Los productos sin tamaños **no llevan etiqueta** (versión final; «Único» fue una iteración descartada).
- Verificado a 375 px con datos de ejemplo (agotar un tamaño, levantar la fila entera, guardar una cantidad, buscar con y sin tildes, filtro, Enter guarda una sola vez). **Hallazgo de entorno, no del código**: en el navegador de pruebas `document.hasFocus()` es `false`, así que un `blur()` programático no dispara `onBlur`; el guardado de la cantidad se verificó disparando el `focusout` real.

### Vocabulario del equipo también en Pedidos (2026-11-09) — rama `feature/vocabulario-equipo-pedidos`

El equipo nombra los estados como **Confirmado, En preparación, Listo, Despachado, Anulado** (y «Por pagar» mientras espera el pago). Ya estaba en Órdenes y Producción (rama del ciclo); ahora también en **Pedidos** (el selector de estado de cada pedido y sus transiciones «→ …»), en el panel de contexto de **Conversaciones** y en el Simulador. La máquina de estados no cambia (`estadoEquipo` en `packages/domain/src/estadosEquipo.ts` solo decide la palabra; **el archivo es idéntico al de la rama del ciclo** para que el merge no choque). **Un pedido ya pagado se distingue de uno que paga al recoger**: en Pedidos `paid` se muestra «Confirmado · pagado» (`utils/estadosPedido.js`) porque con una sola palabra se perdería esa diferencia; el resto usa la palabra del equipo tal cual (confirmed → Confirmado, in_production → En preparación, out_for_delivery → Listo, delivered → Despachado, cancelled → Anulado). Lo que ve el **cliente** no cambia (`estadoLegible`: «En camino», «Listo para recoger», «Entregado»…). Quedan sin tocar a propósito Producción (su vocabulario viene en la rama del ciclo), «Pagado» en Nuevo pedido y en el Control Tower (ahí es un hecho del pago, no un estado). Test: `packages/domain/test/estadosEquipo.test.ts`. Verificado a 375 px con datos de ejemplo.

### Modelo del bot configurable, listo para pasar a Haiku (2026-11-09) — rama `feature/modelo-bot-configurable`

El modelo estaba escrito a fuego (`claude-sonnet-5`) en `cerebro.ts` y `capturaPago.ts`. Ahora sale de variables de entorno (`apps/api/src/bot/modelos.ts`, `resolverModelo`): **`BOT_MODELO`** (la conversación) y **`BOT_MODELO_CAPTURAS`** (la lectura de capturas de pago, aparte a propósito: es dinero y se queda en Sonnet aunque la conversación pase a Haiku). **Vacías = Sonnet, lo probado: sin variable nada cambia.** Para Haiku: `BOT_MODELO=claude-haiku-5-5` en Coolify y reiniciar; el modelo en uso queda en el log de arranque. No se valida el nombre contra una lista (cambian): un error de tipeo hace que la llamada falle y la conversación pase a una persona. El Simulador usa el mismo modelo. **Sin correr nada con Claude real**: `test/modelosBot.test.ts` (5, SDK mockeado) comprueba qué modelo se le pide al SDK en cada caso. Guía de cambio, qué volver a probar con saldo y cómo volver atrás: `docs/cambio-a-haiku.md`.

### Salida a producción — rama `release/produccion` (iniciada 2026-11-12)

Plan por etapas, cada una con OK explícito antes de seguir: 0 inventario · 1 limpieza · 2 conversaciones · 3 productos y stock · 4 clientes · 5 Órdenes (merge del ciclo) · 6 dominio/SEO/contacto (`bakebrothers.pe`) · 7 bot listo para vender (sin llamadas reales a Claude: no hay saldo) · 8 revisión final y merge. **Prioridad absoluta: la migración del número de WhatsApp; nada de esto toca el webhook ni la conexión con Meta.** Nada a `main` ni a Supabase real sin OK.

**Etapa 0 — inventario (2026-11-12), datos del Supabase real (solo conteos, sin datos personales):** `products` 58 (31 con foto), `product_sizes` 49, `categories` 8, `extras` 5, `combos` 13 (7 con foto), `combo_items` 25, `catering_items` 14, `reglas_catering` 14, `contenido_rag` 29, `sedes` 2, `stock` 4, `customers` 12 (**los 12 son `[PRUEBA]`**), `orders` 20 (**los 20 son `[PRUEBA]`**: BB-2479→BB-2487 y BB-2489→BB-2499), `order_items` 24, `conversaciones` 1 (`PRUEBA-51999000101`), `usuarios_dashboard` 5, `respuestas_rapidas` 5, `emisores_mifact` 2 (sin series ni token), `mifact_codigos` 0, `whatsapp_conexiones` 0, `avisos` 0. **Clientes reales importados: 0. Mayoristas: 0.** Historial de migraciones de Supabase: hasta la 0038; **0040 y 0041 existen en la base (se corrieron a mano) pero no figuran en el historial**; la 0039 (ciclo) no está aplicada. `products` no tiene columnas de área/familia/sabor (la clasificación `modo_produccion`/`area_produccion` llega con la 0039).

**Agregados a las etapas (2026-11-12):**
- *Etapa 2 (Conversaciones):* (a) ventana de 24 h de WhatsApp: mostrar cuánto tiempo queda para responder libre; pasadas las 24 h, en vez de bloquear el cuadro, ofrecer elegir una **plantilla aprobada** (con sus variables) y enviarla — las plantillas se **leen desde Meta**, no se escriben a mano. (b) Revisar por qué al tomar una conversación («atendiendo») no deja escribir: separar si es la regla de 24 h (`VENTANA_24H_CERRADA`) o un error del panel.
- *Etapa 7 (Bot):* (a) el bot atiende 24 h; **después del corte (8:00 p. m. clientes, 11:00 p. m. mayoristas) no ofrece entrega para ese día**: toma el pedido para el día siguiente; lo que pase a una persona fuera de horario se responde «te escribimos a primera hora». (b) Entregar la **lista de plantillas** que el sistema necesita (texto sugerido, categoría y variables) para crearlas en Meta la noche de la migración (partir de `docs/plantillas-whatsapp.md`, que hoy tiene 7 de utilidad).

**Fotos de productos (hallazgo, para la Etapa 3):** `products.foto_url` guarda rutas relativas (`/img/catalogo/x.png`) que solo existen en `apps/web`; el panel las pide a su propio dominio y da **404** (verificado: `dashboard…/img/catalogo/alfajor-mix.png` → 404; en la web → 200). Por eso salen rotas **las 31 fotos en el panel**, no solo alfajores y brownie. Además pesan ~2 MB cada una. Arreglo previsto: subirlas a Supabase Storage (≤ 1 MB) y guardar la URL completa. 27 productos no tienen foto (ver lista enviada a Javier).

**Etapa 1 — limpieza (cerrada, 2026-11-12):**
- *Hecho en la rama:* **Simulador** fuera del menú y de las rutas del panel (el archivo `pages/Simulador.jsx` y la ruta de la API `POST /api/dashboard/simulador/mensaje` se dejan: la API es solo-admin y servirá a las pruebas de la Etapa 7); **Mifact** oculto detrás de `VITE_MIFACT_ACTIVO=true` (`apps/admin/src/config/funciones.js`; sin la variable no hay menú ni ruta; el código no se borró); **«Atribución» → «Origen de clientes»** con la línea «De qué canal o campaña llegó cada cliente o pedido» y estado vacío que dice que se activa con los links de campaña de Instagram y Facebook (la ruta interna sigue siendo `/atribucion`).
- *Historial de Supabase:* **0040 y 0041 registradas sin ejecutarlas** (versiones `20261107120040` y `20261107120041`, `created_by = 'claude-code (registro manual)'`, mismo método que la 0031 y la 0032; antes se verificó que sus tablas, políticas, trigger y publicación Realtime existen). Cuando se aplique la 0039 saldrá con una versión posterior a la 0041: es solo el orden en el historial, no importa para el esquema.
- *Datos `[PRUEBA]` borrados (OK explícito, 2026-11-12):* 24 líneas, 20 pedidos (BB-2479→2487 y BB-2489→2499), 12 clientes, la conversación `PRUEBA-51999000101` y las 4 filas de stock (Agua mineral, Café americano, Pie de Manzana Individual, Carrot Cake Individual; todas Cedros). Verificado después: `orders`, `order_items`, `customers`, `conversaciones` y `stock` en 0, sin rastro de `[PRUEBA]`. **El contador de pedidos se deja en 2499: el primer pedido real será BB-2500.**
- *Capturas* (375 px y 1280 px) del menú y de «Origen de clientes»: enviadas; el menú ya no trae Simulador ni Mifact.
- *Catálogo para el cliente:* Excel generado (`Catalogo_Bake_Brothers_para_revision.xlsx`: producto, familia, tamaño, precio, «¿Se vende hoy? (Sí/No)» y «Precio actual si cambió», sin IDs; hojas Productos y Combos). Con lo que marque: se oculta lo que no se vende, se crea la familia «Helados» si siguen (hoy están en «Bebidas», tal como los lista la carta interna) y la lista de fotos se reduce a los productos activos. **«Tres Leches de Chocolate»: confirmado por el cliente (2026-11-12), se usa `imagenes/tres leches chocolate.png` en la Etapa 3.** Decisión: los originales de `imagenes/` no se suben a git nuevos; solo se publican las copias comprimidas (< 1 MB) en Supabase Storage. El repo pasará a privado (decisión de Mathias, 2026-11-12).

**Etapa 2 — Conversaciones (hecha, falta el OK; 2026-11-12):**
- *Diagnóstico de «atendiendo» que no deja escribir:* eran **dos causas**, ninguna era un error de datos. (1) **La regla de 24 h** (`estadoVentana24h`): con la ventana cerrada el cuadro se deshabilitaba y decía solo «No se puede escribir ahora», igual que en cualquier otro bloqueo, así que parecía una falla. (2) **Un fallo real del panel**: una conversación `cerrada` no mostraba el botón «Tomar» (solo «Devolver al bot»), aunque la máquina de estados permite `cerrada → atendida_por_operador`, y el texto decía «Tómala».
- *Cuadro de respuesta y botones cortados:* los botones llevaban `whitespace-nowrap` con `flex-1` (a 375 px el texto se salía) y el chat era una columna larga de la página con el cuadro pegado abajo con `sticky`, fuera de la pantalla si el encabezado era alto. Ahora `ChatConversacion` ocupa **exactamente la pantalla visible** (`visualViewport`, que se achica con el teclado): los mensajes se desplazan dentro de su caja y la zona de respuesta queda siempre a la vista, con el área segura de abajo; el encabezado se reduce a una línea cuando el espacio es menor a 520 px (teclado abierto). Además `scrollIntoView` del último mensaje movía **toda la página**: ahora solo baja la caja de mensajes.
- *Tres estados con su propia explicación y acción* (antes uno solo): no tomada → botón «Tomar conversación»; tomada con la ventana cerrada → «Elegir una plantilla»; tomada y abierta → cuadro de texto. Franja de la ventana siempre visible: «Quedan 3 h 20 min para responder con texto libre» (ámbar con menos de 2 h; roja y «solo puedes enviar una plantilla» al cerrar).
- *Plantillas (lectura desde Meta, nada escrito a mano):* dominio `plantillasWhatsApp.ts` (normaliza lo que devuelve `GET /{waba_id}/message_templates`, variables posicionales y con nombre, `completarPlantilla` arma el texto y los `components`; soporta encabezado de texto, cuerpo, pie y botones; las de imagen/video/documento, carrusel o autenticación se marcan no soportadas y no se ofrecen). API: `bot/meta.ts` (`listarPlantillasMeta`, sigue paginación; `enviarPlantillaMeta`, `type: template`), `services/plantillasConversacion.ts` y rutas `GET /api/dashboard/conversaciones/:id/plantillas` y `POST …/:id/plantilla` (mismas reglas de acceso por local que responder; el servidor vuelve a leer la lista de Meta y valida nombre, idioma y variables; **solo si Meta acepta el envío** se escribe el historial, con el texto armado y `plantilla: <nombre>`; hay que tomar la conversación antes: 409 `CONVERSACION_NO_TOMADA`). Panel: `SelectorPlantilla.jsx` (hoja desde abajo en celular, buscador, variables con vista previa en vivo, errores dentro de la hoja).
- *Bot apagado → nada se pierde:* ya cubierto por `botApagado.test.ts` (16) y `avisosPush.test.ts`: el mensaje entra a Conversaciones como «esperando persona», sin llamar a Claude ni dejar error, y genera el aviso (campana y push).
- *Tests:* dominio 217 (8 nuevos de plantillas); API **424 pasan, 45 saltados** (necesitan Anthropic o JWT reales) y 0 fallan, con 10 nuevos (`plantillasConversacion.test.ts`: lista solo aprobadas, token y WABA de la conexión, Meta caído, envío con ventana cerrada y su payload exacto, variables faltantes, rechazada/inexistente, con imagen, Meta rechaza el envío sin tocar el historial, conversación no tomada, acceso por local). Verificado a 375 px, 375×480 (teclado) y 1280 px con un arnés temporal (ya borrado) y datos de ejemplo; **no probado contra Meta real**: no hay token ni WABA de producción hasta la migración (el primer envío real de una plantilla se prueba esa noche).
- *Pendiente de esta etapa:* las capturas del cliente de «elevar caso» no llegaron; lo que se reprodujo y corrigió está arriba. Las plantillas que el sistema necesita (texto, categoría y variables) se entregan en la Etapa 7.

**Etapa 3 — catálogo (en curso, 2026-11-12): emparejado con la plantilla hecho, esperando OK antes de cargar nada.** La hoja DATOS de la plantilla trae 146 ítems (PRODUCTO, ÁREA, FAMILIA PROD., SABOR PROD.): un ítem por cada tamaño (porción, mini, familiar, caja x10…), mientras la base agrupa por producto con tamaños; 125 sin sabor (el sabor solo existe en las empanadas, para el resumen de producción). Resultado (revisado a mano, `emparejado_plantilla_catalogo.csv` en la carpeta privada): **113 emparejan** (67 productos + 46 de catering; los 47 ítems de catering de la plantilla caen en los 14 grupos de `catering_items`), **16 con diferencia** (p. ej. caja de alfajor de 8 vs 10, jugos por sabor vs un solo «Jugo», tartaletas y cupcakes, tamaño familiar que falta en Torta de Alfajor y Tres Leches Chocolate) y **17 no existen en el catálogo** (Keke de zanahoria ×3, Mini Soufflé, Mini tiramisú, Super alfajor, Milhojas con crema pastelera, Porción torta de vainilla, Torta helada/golosinas/temática, tortas «personalizadas», Coca-Cola y Inka Kola zero, Mix Dulce Plus, Caprese en pan arabito de catering). **Del catálogo, 11 productos no tienen fila en la plantilla** (Cuchareable, Alfajor con Lúcuma, Triple de palta tomate y huevo, Croissant mixto, Mixto de jamón y queso, Refresher, Frappé, Frappé de Oreo, Kero 300 ml, Helado 1 y 2 bolas). La plantilla no trae precios: crear los que faltan exige que el cliente los dé. **No se cargó nada.** Aprendizaje: las áreas de la plantilla (pastelería, empanadería, cocina, empaque) son exactamente las de `products.area_produccion` de la migración 0039 (rama del ciclo): conviene adelantar la 0039 en vez de duplicar columnas.
- *Limpieza de datos en el repo (2026-11-12):* se sacaron de `CLAUDE.md` el Gmail personal y los correos de las cuentas del equipo («ver gestor de contraseñas»). Los testimonios de `apps/web/src/data/mock.js` **no se muestran** en la web publicada (el bundle de producción no contiene esos nombres: `Home.jsx` no está enrutada); siguen en el archivo como código muerto, sin reemplazar por otros inventados.

**Archivos del cliente (fuera de git, en `C:\Users\MathiasVasquez\Desktop\BakeBrothers-datos-privados\`; tienen nombres de clientes: NUNCA al repo):** `Plantilla_Maestra_Pedidos_Diarios_Bake_v4.2_LISTAS_CORREGIDAS.xlsx` (hojas MAYORISTA, PEDIDOS X MENOR, RESUMEN PRODUCCION, DATOS). `31 OCTUBRE 2026.xlsx` (un día real; mismas 4 hojas que la plantilla; recibido el 2026-11-12). Ambos son la fuente de la Etapa 3 (área, familia, sabor) y de la Etapa 5 (hojas y cálculos de Órdenes). También allí: `para-enviar\` (Excel del catálogo para el cliente) y `rappi-2026-11-12-repetidas\` (51 fotos que ya estaban en `imagenes/`).
**Fotos de «Productos para Rappi» (2026-11-12):** el cliente mandó la carpeta completa (59 imágenes, 107 MB). 51 eran idénticas (por contenido) a las que ya había en `imagenes/`; se apartaron fuera del repo. Entraron a `imagenes/` solo **8**: `Carrot cake.jpg`, `Crema volteada.jpg`, `Milhojas con crema pastelera.png`, `Pie de limon.jpg`, `Pie de manzana.jpg`, `Red velvet.jpg`, `Torta de chocolate.jpg` y `Tartaleta de fresa (version 12-nov).png` (mismo nombre que otra ya existente pero contenido distinto: se conservaron las dos). **Quedan sin `git add` a propósito** (el repo es público y son originales pesados; lo que se publica son copias < 1 MB en Supabase Storage, Etapa 3). Hallazgo (corregido tras verlo): `imagenes/cuchareable fresa.jpeg` y «cuchareable de manjar.jpeg» de Rappi son **el mismo archivo byte a byte y la foto muestra FRESAS con chocolate**: la foto «fresa» está bien; **el que está mal nombrado es el archivo de Rappi («de manjar»)**. Por tanto **no tenemos foto del Cuchareable de manjar**: pedírsela al cliente (confirmar con él si el sabor existe). Además `D9CA644E-…png` es «Carrot cake familiar» y `358FB86B-…png` sigue sin nombre identificado.

**Plan ampliado (2026-11-12; el orden de las etapas no cambia):**
- *Etapa 3 — gestión completa del catálogo (reemplaza «crear y editar productos»), solo Administración, celular y escritorio:* crear, editar y duplicar productos (nombre, familia, área de producción, sabor, descripción, tamaños con precio cada uno); **activo/oculto** por producto (oculto = fuera del bot, del buscador de pedidos y de Stock, sin borrar; filtro «Ver ocultos»); disponibilidad por sede; **fotos** desde cámara o galería, varias por producto con una principal, comprimidas a menos de 1 MB en Supabase Storage, cambiables y quitables; orden dentro de su familia; lo mismo (activo/oculto, precio, foto) para combos y catering; el bot lee siempre lo activo. **Antes de cargar, mostrar cómo empareja los nombres de la plantilla con los del catálogo y qué no pudo emparejar** (área, familia y sabor salen de la plantilla).
- *Etapa 5 — Órdenes = su Excel, automatizado* (no cambiar su forma de trabajar ni darles más trabajo): tabla «columna del Excel → dónde queda en Bake OS» de MAYORISTA, PEDIDOS X MENOR, RESUMEN PRODUCCION y DATOS (ninguna columna se pierde); mismo vocabulario, estados, columnas y orden; grilla de mayoristas igual a la suya (tamaño habitual y cantidades por los 10 sabores, más postres) con «repetir pedido anterior»; se calculan solos totales, prioridad alta, producción de madrugada (salida antes de las 8:00 a. m.), cortes de 8:00 p. m. y 11:00 p. m. y el resumen por área y sabor; el PDF imprimible debe parecerse a su hoja actual; mayoristas importados de la hoja DATOS con su tamaño habitual (sin teléfono por ahora). **Antes de construir: mostrar la tabla de equivalencias y una captura de la grilla de mayoristas, y esperar OK.**

**Pedido de archivos / decisiones pendientes (se quitan de aquí cuando estén resueltas):**
1. ~~Plantilla de operaciones~~ **Recibida** (`Plantilla_Maestra_Pedidos_Diarios_Bake_v4.2…`, ver «Archivos del cliente»). Pendiente solo el **Excel del día real de octubre**.
2. **Lista de mayoristas con teléfono** (la pide Mathias al cliente; cuando llegue se importa). `CLIENTES_MIFACT_20612010880.xlsx` (Descargas) trae 455 clientes de facturación (244 RUC, 210 DNI, 1 otro) pero solo 2 con teléfono y 0 con correo: **no sirve para enlazar conversaciones de WhatsApp**. Los clientes normales se crean al escribir por WhatsApp; los mayoristas se importan de la hoja DATOS de la plantilla, sin teléfono por ahora.
3. ~~Filas de stock de prueba~~ **Resuelto**: las 4 se borraron el 2026-11-12.
4. Precios: empanada mediana, mayoristas y si Santa Marina tiene precios distintos (esperan a Javier). Clasificación por pedido/vitrina (esperando a Javier).

### Ciclo Órdenes → Producción → Stock (2026-11-06) — rama `feature/ciclo-ordenes-produccion-stock`, SIN mergear

Lo que se pide define lo que se produce, lo que se produce define el stock. **No está en `main` ni aplicado al Supabase real** (se espera el OK del cliente tras la migración del número). Migración **0039** (aplicada solo a la base local de pruebas):
- **Clasificación** por producto (`products.modo_produccion`: `por_pedido` / `vitrina` / `ambos` / `no_produce`, y `area_produccion`: pastelería, empanadería, cocina, empaque), con override por tamaño (`product_sizes.modo_produccion`) y por ítem de catering (`area_produccion`). **Es una PROPUESTA hasta que el cliente la confirme** (columnas normales, se corrigen con un UPDATE): empanadas y cajas de alfajores = `ambos`; sándwiches, cupcakes, tartaleta, cuchareable y el tamaño individual de tortas/postres = `vitrina`; el resto de tortas/postres/cajas = `por_pedido`; bebidas = `no_produce`. Falta una pantalla para editarla (hoy es SQL).
- **Empanada MEDIANA** = tamaño oculto `Mediana` en los 10 sabores (`product_sizes.visible_publico = false`, sin precio hasta que lo confirme el cliente); la web y el bot no la ven (filtros `visible_publico` en `productsRepo` y `listarCatalogo`). «Grande» = la empanada sin tamaño. La **mini** es el ítem de catering ya existente «Mini empanadas (todos los sabores)» (`order_items.sabor` guarda el sabor).
- **Órdenes** (`/ordenes`, también para el empleado): mayoristas (cantidad por sabor y tamaño, postres, hora, «repetir el anterior»; cliente con `es_mayorista`/`tamano_habitual`/`hora_habitual`; total **por cotizar**, `orders.total_pendiente`), Rappi (`orders.referencia_externa` único por canal, total tal cual la tablet, líneas sin precio) y encargos (siguen por Nuevo pedido, listados ahí). `orders.canal` gana `mayorista` y `rappi`; nacen `confirmed`. **Corte 11:00 p. m.** (hora de Lima; confirmado por el cliente el 2026-11-14, antes estaba en 10:30): avisa y marca `orders.fuera_de_corte`, nunca bloquea.
- **Producción**: arriba el **plan del día** (por pedido —órdenes, encargos, Rappi, catering, tienda y combos de composición fija expandidos— + `plan_vitrina` fijo por sede, con cantidad distinta para el domingo, editable solo por el admin en `/plan-vitrina` por RLS), abajo el tablero, ahora con el vocabulario del equipo (Confirmado, En preparación, Listo, Despachado, Anulado; `estadoEquipo`). El plan cuenta `confirmed/paid/in_production/out_for_delivery/delivered`; `payment_pending` y los pedidos sin sede se avisan aparte; las bebidas no se producen.
- **Producido → stock** (`POST /api/dashboard/produccion/producido`): si el producto tiene vitrina ese día, el stock de la sede queda **disponible** y, si esa fila lleva conteo, se suma lo hecho para vitrina (producido − lo comprometido por pedido); marcar dos veces no duplica (`produccion_dia.cantidad_a_stock`). El conteo sigue siendo opcional y la venta no lo descuenta.
- **Hojas A4** con pdfkit (`GET /api/dashboard/produccion/hoja.pdf` y `/ordenes/empaque-mayorista.pdf`, botón «Imprimir»): producción = primero lo que sale antes de las 8:00 a. m., luego empanadas por sabor (medianas, grandes, mini, total), luego catering y otros por área; empaque mayorista = fecha, responsables de carga y empaque en líneas en blanco, corte, despacho 7:30–8:00 y un bloque por cliente (a un cliente «Mixto» se le dice cuántas medianas y grandes de cada sabor).
- Lógica pura en `packages/domain` (`corteOrdenes`, `horaPedido`, `estadosEquipo`, `planProduccion`; 46 tests nuevos). API: `cicloProduccion.test.ts` (30 tests: órdenes, corte, Rappi duplicada, Mediana oculta, plan, aislamiento por sede, producido → stock, PDF). Suites: dominio 232, API 370 pasan.
- **Ajustes de Órdenes pedidos tras ver las capturas (2026-11-09)**: la primera pestaña de `/ordenes` se llama **«Del día»** (solo el nombre); la **hora** de Mayorista y Rappi es un **selector de 15 en 15 minutos** (de 6:00 a. m. a 9:30 p. m.; `SelectorHora`, `utils/ordenes.js`) que guarda «7:30 am»/«1:30 pm» (formato que entiende `minutosDelDia`) — la hora habitual de un cliente o de su orden anterior se normaliza a ese formato y, si cayera fuera de la rejilla, se muestra como una opción más; el **tamaño habitual del cliente se precarga y se puede cambiar** (con una pista «Habitual de X» / «Lo habitual de X es grande»); y el botón **Registrar queda fijo abajo** (`BarraRegistrar`, pegado al borde inferior con el área segura del celular) con un resumen de lo que se va a registrar. Verificado a 375 px con datos de ejemplo (sin scroll horizontal; el envío manda `hora: "7:45 am"` y el tamaño elegido).
- **Pendiente / no verificado**: capturas a 375 px (el panel de vista previa estaba oculto y no dibujaba; se verificó por DOM con un arnés temporal ya borrado: orden de sabores, repetir el anterior, orden mixta, Rappi, plan, marcar producido, vista de admin, sin scroll horizontal); precio de la Mediana y de los mayoristas (esperan al cliente); «lo agotado no se vende» vive en `fix/agotados` (el plan/producido ya deja el stock listo para ese bloqueo) y los postres de un mayorista todavía no pasan por él; el menú de Pedidos conserva las palabras de cliente (`estadoLegible`), el vocabulario del equipo solo está en Órdenes y Producción.

## 8. Reglas de trabajo

- Antes de escribir código, lee el repo y presenta un plan. Espera OK.
- Una semana por sesión. No adelantes trabajo de semanas siguientes (Semana 1 NO tocó
  webhook de Meta, RAG, `apps/admin` ni ningún despliegue).
- No agregar librerías innecesarias. No migrar el front a TypeScript.
- Nada de lógica de precios/reglas fuera de `packages/domain`.
- Nada específico de Bake Brothers hardcodeado en código — datos de contacto (WhatsApp,
  Instagram, Facebook) van en variables de entorno (`apps/web/.env.example`).
- El seed 0002 se REGENERA con `pnpm --filter @bakebrothers/api seed:generate`, nunca se
  edita a mano. 0002 sigue insertando en tablas que 0004 no toca (productos, categorías,
  tamaños, extras, zonas de delivery) — el generador ya no emite el insert de cupones.
- Al terminar una semana, actualizar este archivo.

## 9. Despliegue — estado real

- **`apps/api`**: en Coolify, servidor Hetzner (`2.28.233.230`), dominio propio
  `https://api.bake-brothers.com` (DNS ya apuntaba al servidor; se movió el `fqdn` de la
  app desde el sslip.io temporal y se redesplegó para que Coolify emitiera el certificado
  Let's Encrypt nuevo — verificado con curl real, sin `-k`, contra el dominio nuevo).
  Healthcheck activo contra `/health`. `DATABASE_URL` usa el rol `app_api` (no `postgres`)
  contra el Supabase de São Paulo (`umyaytrojtbdvdzbrily`). CORS restringido a
  `bake-brothers.com` + `www.bake-brothers.com` + `bake-brothers.vercel.app` + localhost
  — el `www` hizo falta aparte porque el dominio raíz redirige a la versión con "www" como
  oficial en Vercel, y CORS no trata un dominio y su `www` como el mismo origen (encontrado
  en producción, no en pruebas — el navegador manda `Origin: https://www.bake-brothers.com`).
  Los dos dominios propios conviven con el de Vercel todavía (se limpia después de confirmar que todo
  funciona con el dominio nuevo). Redeploy: `POST /api/v1/deploy?uuid=02dnxpcluu0mo2jlminx9lhu`
  vía la API de Coolify (token guardado fuera del repo, no en este archivo).
- **`apps/web`**: en Vercel, proyecto `bake-brothers` (team `mathias-projects-eaced134`),
  dominio real `bake-brothers.vercel.app` — auto-deploy en cada push a `main` (integración
  de GitHub, sin acción manual). `VITE_API_URL` ya está configurada en el dashboard de
  Vercel — **fuera de modo demo**, catálogo real (Carrot Cake, Red Velvet, etc.) servido
  desde el Supabase real. Un slug hardcodeado en `Home.jsx` (remanente del mock viejo)
  rompía el render al conectar la API real; corregido y verificado en vivo.
- Datos de contacto reales (WhatsApp `912944096`, Instagram/Facebook `Bakebrothers.pe`) ya
  están en producción — verificado cargando `bake-brothers.vercel.app` de verdad, no solo
  revisando el código.
- **Base del bot (Semana 2, sin credenciales de Meta todavía)**: `conversaciones` y
  `contenido_rag` (0009/0010) ya están en el Supabase real, con pgvector habilitado. El
  código de `GET/POST /webhook` (ya con el parser real de WhatsApp + arquitectura async +
  idempotencia, ver §7) y `apps/api/src/bot/tools.ts` está en `main` pero **no se
  redesplegó en Coolify todavía** (no había motivo — nada en producción lo necesita hasta
  que exista una app de Meta real). `META_VERIFY_TOKEN` se generó (aleatorio, guardado
  fuera del repo) pero tampoco está configurado en Coolify aún — se hace junto con el
  redeploy, cuando haya una app de Meta real para probar el webhook de punta a punta.
- **`apps/admin` (Semana 3)**: corre local (`pnpm dev:admin`, puerto 5174). Habla directo
  contra Supabase (`supabase-js`, anon key pública — la seguridad la hace RLS/grants, no la
  key) en vez de pasar por `apps/api`: es lo que permite que las políticas RLS filtren
  solo, sin reimplementar el filtro por sede en la app. Cuenta de prueba para desarrollo:
  `«cuenta de prueba de desarrollo — ver gestor de contraseñas»` (creada vía el signup real de Supabase Auth, no una
  fila fabricada a mano), guardada como `admin` en `usuarios_dashboard` — password fuera
  del repo. **Cuentas reales de personal ya creadas** (ver §7, Semana 3):
  `«cuenta operador Cedros — ver gestor de contraseñas»`/`«cuenta operador Santa Marina — ver gestor de contraseñas»` (operador, Cedros/
  Santa Marina) y `«cuenta admin — ver gestor de contraseñas»` (admin) — creadas por INSERT directo en
  `auth.users`/`auth.identities` con pgcrypto (el signup público seguía bloqueado por el
  rate limit de emails), login real verificado. La cuenta de prueba de gmail se conserva,
  no se borró.
- **`apps/admin` en Vercel — desplegado**: proyecto `bake-brothers-admin` (mismo team),
  creado a mano por el cliente desde el dashboard (el MCP de Vercel no tiene permiso para
  crear proyectos nuevos vía API — solo lectura). Dominio real
  `bake-brothers-admin.vercel.app`, **más el dominio propio `dashboard.bake-brothers.com`**
  (Cloudflare → Vercel, no documentado hasta ahora — encontrado al verificar un deploy),
  auto-deploy en cada push a `main`. Causa real de un
  primer deploy fallido (construía `apps/web` en vez de `apps/admin`): el `vercel.json` de
  la raíz del repo tiene el build de `apps/web` hardcodeado y **no está scopeado a ningún
  proyecto** — Vercel lo aplica a cualquier proyecto conectado al repo. Fix:
  `apps/admin/vercel.json` propio (más específico, Vercel lo prefiere para ese proyecto);
  el `vercel.json` raíz no se tocó — `apps/web` sigue dependiendo de él por completo.
  Confirmado con el log real del segundo deploy: corrió `@bakebrothers/admin build`, quedó
  `READY`, y la URL real sirve el login de `apps/admin` ("Bake Brothers · Panel"), no la
  landing.
- **Hallazgo de seguridad real, no buscado (0012 + 0013)**: al verificar los grants de
  0011, `anon` y `authenticated` tenían privilegios totales (`SELECT/INSERT/UPDATE/DELETE`)
  sobre TODAS las tablas de `public` — incluida `customers` (PII) — desde 0001/0004/etc.,
  sin ningún RLS que lo frenara. No era explotable en la práctica porque la anon key nunca
  había viajado a ningún cliente público (`apps/web` nunca tocó Supabase directo) — dejó de
  ser un riesgo latente recién cuando `apps/admin` empezó a embeber esa misma key en su
  bundle, y el dev server de `apps/admin` no llegó a correr (ni siquiera en localhost) hasta
  después de que 0012 ya estaba aplicado — nunca hubo ventana de exposición real, ni
  siquiera local (sin túnel, sin IP pública, nunca desplegado).
  0012 revocó los grants existentes, pero **no** la causa raíz: confirmado vía
  `pg_default_acl` que el proyecto tenía `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN
  SCHEMA public` otorgando todo (tablas, secuencias, funciones) a anon/authenticated en
  cada objeto nuevo — y `postgres` es el rol con el que corren todas las migraciones de
  este proyecto. Sin tocar esa regla, cualquier `create table` futuro iba a reabrir el
  mismo hueco en silencio (es justo lo que ya le había pasado, sin que nadie lo notara, a
  `conversaciones`/`contenido_rag` de 0009/0010 hasta que 0012 las alcanzó por estar
  dentro del "all tables" de ese momento). **0013 revoca esa regla por defecto** —
  probado de verdad: una tabla creada después de 0013 nace sin ningún grant para
  anon/authenticated (confirmado por SQL y por la API REST real). De acá en adelante,
  toda tabla nueva que el dashboard necesite requiere su propio `grant` explícito en la
  migración que la crea, igual que ya hace 0011 — nada queda abierto por defecto.
  Pendiente, menor: la Data API del proyecto también estaba deshabilitada a nivel de
  Project Settings (ajeno a las migraciones, nadie lo había notado porque nada la usaba
  hasta `apps/admin`) — ya se reactivó a mano desde el dashboard de Supabase.

## 10. Seguridad — barrido pre-tráfico-real (2026-09-24)

Barrido completo antes de conectar el cerebro del bot (§ arriba) a tráfico real. Cada
punto se verificó con evidencia real (JWT real, requests HTTP reales, tablas de prueba
reales), no revisando solo el código.

- **Escalación de privilegios en `usuarios_dashboard` — probado, NO vulnerable.** Se creó
  un usuario real de prueba (`operador`, vía signup real de Supabase Auth + confirmación
  manual del email por SQL, JWT real de sesión) y se intentó, vía la API REST real, que se
  cambiara su propio `rol` a `admin` y su propio `sede_id` — ambos intentos devolvieron
  `403 permission denied for table usuarios_dashboard` (código `42501`): `authenticated`
  solo tiene `SELECT` en esa tabla desde 0011/0012, nunca tuvo `UPDATE`. Un `SELECT` de su
  propia fila sí funcionó (confirma que el JWT/setup era válido, no un bloqueo total).
  Usuario de prueba borrado al terminar.
- **RLS/grants por defecto en tablas de 0009+ — reconfirmado con una tabla nueva de
  verdad.** `conversaciones` (RLS activa, políticas correctas por sede) y
  `contenido_rag`/`catering_items`/`reglas_catering` (sin RLS, pero sin ningún grant a
  `anon`/`authenticated` tampoco — cerradas por ausencia de privilegio, que es lo
  esperado, esas tablas las lee `app_api` por conexión directa, no por REST). Como ninguna
  migración desde 0013 había creado una tabla nueva todavía, se creó una tabla de prueba
  real (`_test_default_privileges_0013`) como `postgres` (mismo rol que corre las
  migraciones) — nació sin ningún grant para `anon`/`authenticated`, confirmado por
  `information_schema.role_table_grants` Y por un `SELECT` real como `anon` contra la API
  REST (`403`, `permission denied`). Tabla de prueba borrada al terminar.
- **CORS**: `bake-brothers.vercel.app` retirado de `ORIGENES_PERMITIDOS`
  ([app.ts](apps/api/src/app.ts)) — quedan el dominio real (con y sin `www`), el alias de
  rama de Vercel (no se pidió retirarlo) y localhost.
- **`PATCH /api/orders/:numero/status` — huérfana, confirmado y retirada.** Ningún archivo
  del repo la llamaba (ni `apps/admin`, que habla directo con Supabase, ni `apps/web`, ni
  nada más) — se reportó para decidir en conjunto y el cliente pidió retirarla. Se quitó la
  ruta, la validación de `X-Admin-Key` y `ADMIN_KEY` de `env.ts`/`.env.example`/`Dockerfile`.
  `estadoActual`/`actualizarEstado` quedaron sin uso en `ordersRepo.ts` — no se tocaron,
  fuera del alcance pedido.
- **Rate limiting**: `@fastify/rate-limit` global, 100 req/min por IP
  ([app.ts](apps/api/src/app.ts)). Al escribir el test se encontró un bug real (no
  buscado): el `setErrorHandler` propio de la app convertía CUALQUIER error no-Zod en
  `500` — incluido el `429` que ya arma el plugin de rate-limit — así que el límite
  "andaba" pero el cliente nunca veía el código correcto. Corregido: ahora respeta el
  `statusCode` 4xx de errores de plugins de confianza (rate-limit, body JSON malformado,
  etc.) y solo cae a `500` genérico para lo que de verdad no se esperaba. Probado de
  verdad: 101 requests reales contra `/health` en la misma prueba, la 101 vuelve `429`
  con `Retry-After`.
- **Headers de seguridad**: `@fastify/helmet` global (HSTS, `X-Content-Type-Options`,
  etc.), con `crossOriginResourcePolicy: 'cross-origin'` explícito — el default de helmet
  (`same-origin`) hubiera bloqueado en el navegador las respuestas que `apps/web` ya
  consume desde otro origen, aunque CORS las permitiera (son dos mecanismos
  independientes del browser). Probado con un request real verificando los headers.
- **`pnpm audit` — corrido de verdad, con antes/después real.** Encontró 27
  vulnerabilidades (18 high, 9 moderate), casi todas por versiones resueltas
  desactualizadas dentro de los rangos ya declarados en cada `package.json` — no hacía
  falta cambiar ningún rango, solo `pnpm update -r`: bajó a 4 (todas moderate). Lo más
  relevante para mañana (`fastify` 5.10.0→5.12.5 y su cadena `find-my-way`/`fast-uri`,
  expuestos directo a internet) quedó resuelto. Quedan 4 moderate que **no se tocaron a
  propósito**, porque arreglarlas de verdad implica un major (no algo para decidir solo
  en un barrido de seguridad):
  - `react-router`/`react-router-dom` (open redirect, deserialización insegura en SSR) —
    necesita React Router 7.x. Riesgo real revisado: `apps/web`/`apps/admin` no usan
    Router en modo SSR, y todo `<Navigate>`/`<Link to=...>` del repo apunta a rutas
    internas fijas (`/login`, `/pedidos`, slugs del catálogo), nunca a una URL derivada de
    input del usuario — sin superficie explotable hoy, pero la deuda queda anotada.
  - `vitest`/`@vitest/mocker` (path traversal) — necesita Vitest 4.x (major, tests
    pinneados en `^3.x` en todo el monorepo). Herramienta de desarrollo/test, nunca corre
    contra tráfico real — riesgo práctico nulo hoy.
- **Firma `X-Hub-Signature-256` del webhook — preparada, sin activar (a propósito, falta
  `META_APP_SECRET` real hasta mañana).** `verificarFirmaWebhook`
  ([meta.ts](apps/api/src/bot/meta.ts)): HMAC-SHA256 sobre el body crudo, comparación en
  tiempo constante (`timingSafeEqual`). `POST /webhook` ahora captura el body sin parsear
  (content-type parser propio, encapsulado solo en ese router — no afecta el resto de
  rutas JSON) y, **solo si `process.env.META_APP_SECRET` existe**, exige la firma; si no
  existe, el comportamiento es idéntico al de antes. Probado de punta a punta: sin la
  variable, acepta sin firma (comportamiento actual intacto); con la variable seteada,
  rechaza sin firma, rechaza firma inválida, y acepta con la firma real calculada — la
  activación de mañana no va a necesitar ningún cambio de código, solo setear la variable
  en Coolify.
- Verificado con datos reales tras el barrido: `pnpm build` limpio, `pnpm test` en verde
  (54 tests de dominio + 23 de api sin credenciales, más los que necesitan DB/Anthropic
  reales re-corridos con un rol temporal de solo lectura — borrado al terminar, como
  siempre).

**Etapa 3 — catalogo (construida en local, 2026-11-12; SIN aplicar a Supabase real, espera OK):** migraciones `0039` (copiada tal cual de la rama del ciclo), `0042_catalogo_gestion` (activo=products.disponible, product_sizes.activo/orden/clase tamano|sabor, familia_operativa, sabor, product_photos con triggers, bucket publico `catalogo` 1 MB, RLS solo admin escribe; products/combos/catering no se borran) y `0043_catalogo_clasificacion` (area/familia/sabor de 47 productos desde la plantilla). Probadas en un Postgres local (rlsCatalogo 34 tests, catalogoOculto 2). API: lo oculto y los tamanos inactivos no los ve el bot ni los pedidos. Panel: pantalla `/catalogo` (solo admin) con lista por familia, Ver ocultos, orden, editor con tamanos/sabores, duplicar, fotos (camara/galeria, compresion a <1 MB probada: 39 MB -> 507 KB), combos y catering; Stock y Nuevo pedido muestran foto con icono de respaldo y respetan lo oculto. PENDIENTE: OK para aplicar 0039/0042/0043 al Supabase real; probar catalogoApi.js contra Supabase real (no se pudo localmente); cargar los 17+16 productos cuando Javier responda; tests de dominio/API completos tras los cambios.

**Estado al 2026-11-12 (tarde) — migraciones del catalogo:** respaldo logico del Supabase real guardado FUERA de git en `BakeBrothers-datos-privados\respaldo-supabase-2026-11-12\` (`datos.json` 118 KB y `esquema.json` 306 KB; no se pudo hacer `pg_dump` porque no hay `DATABASE_URL` en este entorno y el servidor es PG 17.11 frente al cliente 16 local; todas las tablas operativas estaban vacias). Compatibilidad con `main`: la suite de la API de `main` contra una base con 0039+0042+0043 da 407 pasan / 7 fallan: 6 son la prueba de permisos antigua de `rlsCatalogo` (esperado: ahora el admin escribe el catalogo) y 1 es el codigo de error al pedirle un tamano a una empanada (la `Mediana` oculta de 0039 hace que ahora devuelva `TAMANO_INVALIDO` en vez de `TAMANO_NO_APLICA`; el pedido de empanadas sin tamano sigue funcionando). Nada de lo que hoy escribe (API con `app_api`, panel en `stock`/`orders`) pierde permisos: las migraciones solo agregan. En la rama nueva el bot y los pedidos ignoran los tamanos con `visible_publico = false` y el editor del catalogo no los muestra. **Aplicada al Supabase real: 0039** (version registrada por el conector). **0042 fue RECHAZADA en la aprobacion del conector y NO esta aplicada; 0043 depende de ella y tampoco.** Orden nuevo de las etapas restantes: 7 (bot + lista de plantillas para Meta, urgente para la noche de la migracion), 6 (dominio y CORS), 4 (clientes), 8 (revision final y merge) y al final la 5 (Ordenes, puede salir unos dias despues del lanzamiento).

**Estado al 2026-11-12 (noche) — catalogo aplicado y verificado en el Supabase real:** 0039 (aplicada con el conector), **0042 y 0043 aplicadas a mano en el SQL Editor** (el conector las rechazo sin mostrar nada al usuario; no se forzo por otra via) y registradas en el historial (`20261112203042/43`). Verificado en la base real: columnas, `product_photos` con 2 triggers, solo politicas `admin_escribe_*` para escribir (0 de escritura para otros perfiles), bucket `catalogo` publico de 1 MB con una unica politica de escritura (admin), clasificacion (47 con familia, 52 con area, 10 con sabor). **`catalogoApi.js` probado contra la base real con la sesion del admin** (producto [PRUEBA] con 2 sabores, duplicar, orden, 2 fotos de 20 MB de entrada -> webp 451 KB, principal y espejo `foto_url`, hacerPrincipal, quitar fotos, y borrar productos/combos denegado). Hallazgo: tras borrar una foto de Storage la URL publica sigue sirviendo el archivo un tiempo por la cache del CDN (las fotos se suben con `cacheControl` de un ano); la fila y el archivo si se borran. Los 2 productos [PRUEBA] se borraron por SQL (58 productos, 0 de prueba). **Fotos subidas desde el panel: 42 de 34 productos (31 actuales + 5 adicionales de Rappi + Crema Volteada, Tres Leches de Chocolate y 4 del Cuchareable) y 7 de combos = 49 archivos, 5.2 MB, el mayor 162 KB; 0 rutas relativas** (el panel ya no depende de la web publica). Quedan 24 productos sin foto (ver lista al cliente) y sin subir: Milhojas con crema pastelera (no tiene producto) y la Tartaleta de fresa nueva (no se sabe si corresponde). Suites: dominio 217, API 426 pasan / 45 saltados / 0 fallos. Archivos temporales de subida borrados.

**Etapa 7 — bot listo para vender (hecha en codigo, 2026-11-12/13; sin llamadas reales a Claude):** (1) **Plantillas para Meta**: `docs/plantillas-whatsapp.json` (fuente unica) y `docs/plantillas-whatsapp.md` (generado) con 9 esenciales (pedido_confirmado, pago_confirmado, pago_pendiente, envio_cotizado, pedido_listo_para_recoger, pedido_en_camino, recordatorio_entrega, seguimiento_consulta, pedido_entregado) y 3 opcionales (pedido_en_preparacion, confirmar_detalle_pedido, solicitud_resena), todas UTILITY/es, solo texto, variables numericas con ejemplo; `plantillasBake.test.ts` (62) valida las reglas de Meta y que el panel las puede enviar. (2) **Cortes y fuera de horario** (`packages/domain/src/cortesAtencion.ts`, 7 tests): corte 8:00 p. m. clientes / 11:00 p. m. mayoristas (`customers.es_mayorista`) aplicado por el SERVIDOR en `crearPedido` (`CORTE_DEL_DIA` con `fechaMinima`; vale para recojo y delivery = fecha de entrega); el contexto de cada turno le dice al modelo el corte y si hay personas; **personas atienden 7:30 a. m.–10:00 p. m. (supuesto: abre Cedros / cierra Santa Marina; se ajusta en el dominio)**; fuera de ese horario toda derivacion (modelo, alergia, forzada, limite de vueltas) y el saludo del bot apagado agregan «te escribimos a primera hora» (una sola vez, lo garantiza el servidor). Regla 10 del prompt. `cortesBot.test.ts` (8, SDK mockeado). `botApagado.test.ts` ahora fija la hora a mediodia. (3) **Catalogo activo**: el bot lee solo lo activo/visible (Etapa 3; el prompt no trae precios ni productos escritos). (4) **Conversaciones de prueba**: `apps/api/test/fixtures/conversaciones/` (20 casos + `_plantilla.json` + `LEEME.md` para pegar conversaciones reales) y `cerebroFixtures.test.ts` (valida el formato siempre; ejecuta con Claude real SOLO con `RUN_FIXTURES=1`, en transaccion que se revierte). (5) **Checklist del encendido**: `docs/encendido-bot.md`. Suites: dominio 286, API 457 pasan / 65 saltados / 0 fallos. Fotos: cada subida usa un nombre UUID (la URL cambia al reemplazar); combos y catering borran el archivo viejo. Pendiente: probar las 20 conversaciones con Claude real (hay que cargar saldo), horario del sabado de Cedros, `DATOS_PAGO`, plantillas aprobadas en Meta.

**Etapa 7 — comparación con la Guía de Agendamiento de Catering v2.0 (2026-11-12):** se comparó la matriz de la guía contra `reglas_catering` (Supabase real, solo lectura) y `cateringSemaforo.ts`. Mínimos: los 14 coinciden. Se corrigió: (1) **«Hoy = CONSULTAR»** (Dulces de stock, Mini empanadas, Petit panes, Mini croissant, Triples) daba rojo; ahora amarillo (`sale_mismo_dia = true` significa «para hoy se consulta»; «Hoy = NO CONFIRMAR» sigue rojo y nunca hay verde para hoy); (2) **«Mañana = AGENDAR»** sin horario propio (Dulces de stock, Mini empanadas, Petit panes) daba amarillo; ahora verde antes de las 8:30 p. m. (**supuesto**: la guía no da hora para esos tres, se les aplica el mismo corte de las 8:30 p. m.; después de esa hora pasa a consultar); (3) el semáforo usaba la hora del servidor (UTC en Coolify): a las 8 p. m. de Lima ya veía «mañana»; ahora todo va en hora de Lima (`zonaLima`); (4) **más de 500 unidades de un ítem → amarillo** (`CAPACIDAD_ESTANDAR_BOCADITOS_POR_HORA`; la suma con otros ítems/pedidos de la franja la ve la persona); (5) regla 2 del prompt: no prometer disponibilidad/horario/movilidad y anotar para la persona pago al recoger, domingo, entrega muy temprana o cantidad grande. **Migración 0044 (datos de `reglas_catering`): validada en local, NO aplicada al Supabase real (espera OK).** Hasta que se aplique, los datos reales siguen con el comportamiento anterior en esos 8 ítems. Sin código: movilidad/auto obligatorio, horarios de despacho, ticket interno, Drive y cobro (los hace la persona; catering siempre pasa a una persona). `availability.ts` (`horasDeAnticipacion`, tienda) todavía mide con el huso del servidor: pendiente revisar para la Etapa 8.

**Etapa 7 (cierre, 2026-11-12):** OK del cliente a la Etapa 7 y a la decisión de las 8:30 p. m. **Migración 0044 aplicada al Supabase real** (conector, verificada: 5 ítems con «hoy se consulta» y 3 más con corte de las 8:30 p. m.). **`availability.ts` ahora mide todo en hora de Lima** (`horasDeAnticipacion` contra las 00:00 de Lima del día de entrega, `esDomingo` sin huso, validación de fecha de calendario); `pedidosTienda` la usa con el mismo efecto. Dominio probado con `TZ=UTC`, `America/Lima` y `Asia/Tokyo` (298 tests), API con `TZ=UTC` (472 pasan, 65 saltados). **Auditoría de cálculos de fecha/hora con la hora del servidor o del dispositivo:** limpio en `apps/api/src`, `apps/admin/src` y `packages/domain/src` (todo lo demás usa instantes, `zonaLima` o `timeZone: 'America/Lima'`; las funciones SQL de métricas ya usaban `at time zone 'America/Lima'` desde la 0027). Lo único que queda con huso del dispositivo es `apps/web/src/components/DatePicker.jsx` (y `pages/Catering.jsx`, que lo usa): **código de la tienda vieja que no está enrutado** (App.jsx lo tiene comentado), la web actual no toma pedidos; si algún día se reactiva, hay que pasarlo a `zonaLima`. Órdenes (rama del ciclo) todavía no está mergeada: revisar su fecha/hora cuando se construya (Etapa 5). **Tartaleta de fresa: se queda la foto actual (la 2); la confirma el cliente después.**

### Etapa 6 — dominios nuevos, SEO y contacto (2026-11-12)

**Dominios vigentes (reemplazan a los de todo el texto histórico de arriba, que se deja como historia):** landing `https://www.bakebrothers.pe` (`bakebrothers.pe` y `bake-brothers.com` redirigen ahí); panel `https://dashboard.bakebrothers.pe`; **la API y el webhook NO cambian** (`https://api.bake-brothers.com`, `/webhook`). Cambiado en el repo: `apps/web/index.html` (canonical, `og:url`, `og:image`, `twitter:image`), `robots.txt` y `sitemap.xml` (4 URLs: `/`, `/menu`, `/locales`, `/privacidad`), JSON-LD `Bakery` nuevo (uno por local, sin horarios a propósito: el sábado de Cedros está por confirmar), comentario de `Privacidad.jsx`, `docs/migracion-numero.md` (URL de la política de privacidad para Meta = `https://www.bakebrothers.pe/privacidad`), `VAPID_SUBJECT` por defecto / `.env.example` / `generar-vapid.ts` y las pruebas que lo usan. **CORS** (`apps/api/src/app.ts`): se permiten `https://www.bakebrothers.pe`, `https://bakebrothers.pe` y `https://dashboard.bakebrothers.pe`, **y se dejan los anteriores** mientras dure la transición (retirarlos después); `security.test.ts` prueba los nuevos y rechaza imitaciones (sufijo falso, otro dominio, http). No existían: `metadataBase` (es una SPA de Vite, no Next), correos con el dominio viejo en código, ni referencias en el manifest del panel (usa rutas relativas). **No se tocó** `migrations/0031` (el correo `adminbake@bake-brothers.com` es el usuario de login ya creado en `auth.users`: cambiarlo rompería el acceso; si se quiere un correo en el dominio nuevo hay que cambiarlo en Supabase Auth, con OK).
**Consecuencias del cambio de dominio del panel (avisar al equipo):** el navegador guarda la sesión, el service worker y las suscripciones push **por origen**: en `dashboard.bakebrothers.pe` cada persona tiene que **volver a iniciar sesión, reinstalar el panel en el celular y volver a activar los avisos** (Ajustes → Avisos → aviso de prueba); las suscripciones viejas del dominio anterior dejan de servir. En Supabase Auth conviene agregar el dominio nuevo en *Site URL / Redirect URLs* (hoy el login es por contraseña, no lo necesita, pero evita sorpresas con recuperación de contraseña).
**Formulario de contacto: NO existe en el sitio publicado.** La web enrutada (`/`, `/menu`, `/locales`, `/privacidad`) no tiene formularios (decisión de alcance: todo empuja a WhatsApp); los formularios de `Contacto.jsx` y `Catering.jsx` pertenecen a la tienda vieja no enrutada y solo simulan el envío (`setEnviado(true)`). La API no tiene ningún código de envío de correo. Pendiente de decisión del cliente (ver propuesta en la respuesta de la Etapa 6): servicio de correo transaccional, variables `CONTACTO_DESTINO`, remitente `@bakebrothers.pe` y registros DNS (sin tocar MX/SPF de Zoho).
**URL del sitemap para Search Console:** `https://www.bakebrothers.pe/sitemap.xml` (propiedad tipo «Dominio» `bakebrothers.pe`; verificación por TXT en el DNS, lo hace el cliente).

**Etapa 6 (cierre, 2026-11-12):** OK del cliente. **Decisión: no se construye formulario de contacto**; el sitio lleva todo a WhatsApp (el canal que atiende el bot y queda en el panel). Revisado en la build real, en las 4 rutas (`/`, `/menu`, `/locales`, `/privacidad`): **0 formularios y 0 `mailto:`**; todos los botones de contacto/pedido son `https://wa.me/51912944096?text=…` con mensaje inicial (5 en Inicio, 8 en Menú, 3 en Locales, 4 en Privacidad); el resto son navegación interna, Instagram, Facebook, «Cómo llegar» de Google Maps y el crédito de DevHorses. **Mejora futura anotada:** formulario de contacto con **Resend** (variables `RESEND_API_KEY`, `CONTACTO_DESTINO`, `CONTACTO_REMITENTE` @bakebrothers.pe, responder-a el correo del cliente; el servicio pide registros SPF/DKIM/MX, normalmente en un subdominio de envío —sin tocar MX/SPF de Zoho en la raíz—; verificar los valores exactos en su panel al agregar el dominio). **`VAPID_SUBJECT`** (`https://dashboard.bakebrothers.pe`): lo actualiza el cliente en Coolify junto con el Redeploy final → incluirlo en la lista de variables de la Etapa 8. **Search Console:** lo hace el cliente (tiene el DNS); sitemap `https://www.bakebrothers.pe/sitemap.xml`.

### Etapa 4 — clientes (2026-11-12; migración 0045 validada en local, NO aplicada al Supabase real, espera OK)

**Teléfono único en E.164.** Antes el teléfono se guardaba tal como lo escribía quien tomaba el pedido y `findOrCreateCustomer` comparaba el texto exacto: «912944096», «51 912 944 096» y «+51912944096» eran tres clientes. Ahora `normalizarTelefono` (dominio, `telefono.ts`, 28 tests) lleva cualquier forma a `+51912944096` y devuelve null si no se entiende (nunca adivina: «812944096», «12345», 8 dígitos sueltos); `normalizarTelefonoWhatsApp` hace lo mismo con el `wa_id` de Meta. La **migración 0045** deja la regla en la base: `customers.telefono` pasa a ser opcional (los mayoristas no tienen), con `check` E.164 (`NOT VALID`: protege lo nuevo sin bloquear un dato viejo no reconocible) e **índice único `(tenant_id, telefono)`**; normaliza lo existente (hoy `customers` está vacía en el real). `findOrCreateCustomer` normaliza al guardar y buscar, es seguro ante dos pedidos a la vez (`on conflict`) y lanza `TelefonoInvalidoError`; `POST /api/orders` y `POST /api/dashboard/orders` rechazan con 400 «Teléfono no válido…»; `crearPedido` (bot) devuelve `TELEFONO_INVALIDO` para que el modelo lo vuelva a pedir. «Nuevo pedido» valida el teléfono en pantalla, busca por dígitos y no ofrece clientes sin teléfono (los mayoristas hacen sus pedidos en Órdenes, Etapa 5).
**Conversación ↔ cliente.** `conversaciones.customer_id` (0045). En cada mensaje de WhatsApp, en su propia transacción y **sin cortar nunca el mensaje** (si falla se anota y se reintenta con el siguiente), `vincularClienteConversacion` busca al cliente por teléfono y, si no existe, lo crea con el **nombre del perfil de WhatsApp** (`contacts[].profile.name`, que el parser ahora lee; sin perfil, el número legible) y `nombre_confirmado = false`. Cuando un pedido trae su nombre real, se actualiza y queda confirmado; después no se pisa. Una segunda política RLS deja ver al cliente de una conversación que la persona ya puede ver (aunque aún no tenga pedidos). Mismo cliente entre WhatsApp, pedidos del bot y de «Nuevo pedido».
**Mayoristas.** `services/importarMayoristas.ts` + `pnpm mayoristas:importar -- --archivo <csv> [--aplicar]` (ensayo por defecto). Hoja DATOS: **83 mayoristas** (59 Grande «GR», 24 Mediana «MED»), sin teléfono, sin repetidos; se comparan por nombre (sin mayúsculas/tildes/puntuación), nunca pisa un tamaño distinto ni adivina un código que no sea GR/MED. Idempotente (probado: 83 → 0). **Atención:** la hoja incluye «TIENDA CEDROS» y «TIENDA S. MARINA» (envíos a los locales propios); se importan como cualquier otro, el cliente decide si se quedan. Clientes muestra «Mayorista · Grande/Mediana» y «Sin teléfono». El CSV y el SQL de carga real viven **fuera de git** (`BakeBrothers-datos-privados\mayoristas_hoja_DATOS.csv` y `importar_mayoristas_real.sql`, probado dos veces en local). `CLIENTES_MIFACT_*.xlsx` (455 clientes, 2 con teléfono) no se importa: sirve para facturación, no para enlazar WhatsApp.
**Bug latente de paso:** en `crearPedido.ts` el `'\D'` de la consulta de mayoristas estaba dentro de una plantilla de JS, donde `\D` vale «D»; ahora es `'\D'`.
**Pruebas.** Nuevas: `telefono.test.ts` (dominio), `clientesTelefono.test.ts` (14: formas del mismo celular = un cliente, rechazo de inválidos, concurrencia, índice y check de la base, webhook crea/enlaza/no duplica, pedido posterior confirma el nombre, 400 en `/api/orders`, `TELEFONO_INVALIDO` del bot) y `importarMayoristas.test.ts` (7). Las pruebas existentes que insertaban o borraban clientes por el número «pelado» se pasaron a E.164 / comparación por los últimos 9 dígitos, y `test/globalSetupClientes.ts` borra al empezar y terminar los clientes que el webhook crea solos en la base de pruebas. `campanaAtribucion.test.ts` dependía de la hora (pedía «hoy» y, pasadas las 8:00 p. m., el corte del día lo rechazaba): ahora pide «mañana». Suites: dominio 326, API 499 pasan / 65 saltados / 0 fallos. Panel compilado; **no verificado a ojo en el navegador** (necesita sesión real).
**Para aplicar (con OK):** 0045 al Supabase real (customers y conversaciones tienen 0 filas) y luego el SQL de los 83 mayoristas. **Pendiente de Javier:** lista de mayoristas con teléfono (se completa cuando llegue; la importación no pisa nada) y qué hacer con las dos «TIENDA».

**Etapa 4 (cierre, 2026-11-12) — clientes internos y estado de la 0045:** OK del cliente. **TIENDA CEDROS y TIENDA S. MARINA** (filas de la hoja de mayoristas = envíos a los propios locales) se importan **marcadas como internas** (`customers.es_interno`, columna nueva dentro de la 0045 antes de aplicarla): siguen siendo producción real (Pedidos, Producción, alertas), pero **no son clientes ni ventas**. Las 4 funciones de Métricas (`metricas_kpis`, `_productos_vendidos`, `_tendencia_diaria`, `_sin_asignar`) las dejan fuera (misma definición de la 0038 + una condición); el Resumen del día/semana y «Origen de clientes» filtran `customers.es_interno = false`; Clientes las muestra con la etiqueta **Interno** pero no las cuenta ni las pone en segmentos. El importador acepta `--internos "TIENDA CEDROS,TIENDA S. MARINA"` (también marca las que ya existían). Pruebas: `clientesInternos.test.ts` (4: admin con claims reales, 4 funciones, un mayorista real sigue contando, importador). Suites: dominio 326, API 503 pasan / 65 saltados / 0 fallos. **El conector RECHAZÓ la 0045** (como pasó con la 0042): no se forzó por otro camino; se entrega el SQL para el SQL Editor (`apps/api/migrations/0045_clientes_telefono_unico.sql` + `importar_mayoristas_real.sql` en la carpeta privada, que cierra con una consulta de verificación `83 | 2 | 59 | 24 | 0`). **Estado: 0045 y la carga de mayoristas pendientes de ejecutar a mano**; luego se registra la 0045 en el historial de Supabase (sin reejecutarla).

### Etapa 8 — revisión final y salida (2026-11-12)

Documento operativo: **`docs/salida-produccion.md`** (variables de Coolify/Vercel/Supabase/Meta sin valores —incluido `VAPID_SUBJECT`—, orden exacto del merge y del Redeploy, qué probar justo después, cómo volver atrás y el aviso para el equipo). `release/produccion` está **18 commits adelante de `main` y `main` no tiene nada que ella no tenga**: el merge es un fast-forward. **Nada se ha mergeado ni empujado.**
**Verificado:** dominio 326 tests (también con `TZ=UTC`, `America/Lima` y `Asia/Tokyo` en lo que toca fechas), API 503 pasan / 65 saltados (necesitan Claude real o JWT reales) / 0 fallos, builds de `apps/web` y `apps/admin`. **No hecho (necesita sesión real):** recorrer el panel completo con admin y con empleado a 375 px y en escritorio buscando errores de consola — el navegador de pruebas no tiene las contraseñas de las cuentas del equipo; se hace con una persona que inicie sesión en el panel del navegador, o durante las pruebas posteriores al deploy (sección E del documento).
**Pendientes que quedan (todo lo pedido y no entregado, o esperando algo):**
- *De Javier / cliente:* lista de **mayoristas con teléfono**; **17 productos** del Excel que no existen en el catálogo + 16 dudas de la comparación; precios (empanada mediana, mayoristas, si Santa Marina tiene precios distintos); clasificación por pedido/vitrina; **horario del sábado de Cedros**; **`DATOS_PAGO`** (Yape/cuentas); **foto del Cuchareable de manjar** (¿existe el sabor?); **fotos de 24 productos** sin foto y del Milhojas con crema pastelera (no tiene producto); confirmar la foto de la **Tartaleta de fresa** (se dejó la actual); horario real de atención de personas (hoy 7:30 a. m.–10:00 p. m., provisional); si TIENDA CEDROS/S. MARINA se quedan.
- *Del equipo técnico:* **Etapa 5 — Órdenes** (merge de `feature/ciclo-ordenes-produccion-stock`, la 0039 ya está aplicada; antes mostrar la tabla de equivalencias Excel → Bake OS y la captura de la grilla de mayoristas y esperar OK; sale unos días después del lanzamiento); **Mifact** (facturación: emisores en `emisores_mifact` ya existen, faltan series/token/RUC de Cedros; el importador del catálogo está oculto tras `VITE_MIFACT_ACTIVO`); **ManyChat / Instagram y Facebook** (después del lanzamiento; los eventos crudos ya se guardan en `eventos_meta_sin_procesar`); **perfiles del equipo** (cuando llegue la lista; hoy 3 cuentas y rol «empleado» = operador); **avisos push de pedidos nuevos y de pagos reportados** (hoy solo mensajes/conversaciones); **disparadores automáticos de plantillas** (hoy se envían a mano desde el panel); correr las 20 conversaciones de prueba y las pruebas con Claude real cuando haya saldo (clave nueva, revocar la anterior) y luego evaluar Haiku; formulario de contacto con Resend (mejora futura); retirar de CORS los dominios viejos y las cuentas/correos `@bake-brothers.com` (el login `adminbake@…` es un usuario real: cambiarlo en Supabase Auth, con OK); catálogo público `GET /api/products` aún muestra `products.disponible` sin mirar el stock por sede; `DatePicker.jsx`/`Catering.jsx` de la tienda vieja usan el huso del dispositivo (código no enrutado); quitar el registro huérfano `.git/worktrees/bb-main-check` (la carpeta ya no existe, falta permiso); decidir plan de Supabase (free se pausa y no tiene backups automáticos); el repo pasará a privado (comprobar que Coolify y Vercel siguen teniendo acceso).

**0045 aplicada y verificada en el Supabase real (2026-11-12, a mano en el SQL Editor; el conector la había rechazado):** columnas `es_interno` y `nombre_confirmado`, `telefono` opcional, check E.164, índice único `(tenant_id, telefono)`, `conversaciones.customer_id`, política `customers_select_por_conversacion` y las 4 funciones de Métricas con la condición de internos (con `execute` solo para `authenticated`, no `anon`). **83 mayoristas cargados** (59 Grande, 24 Mediana, 0 con teléfono) y **2 internos** (TIENDA CEDROS, TIENDA S. MARINA). Registrada en el historial (`20261112212000`, sin reejecutarla). Con esto, en el Supabase real están aplicadas las migraciones 0001→0045. **Ya no hay nada de base de datos pendiente para la salida.**

**Etapa 8 — recorrido del panel como admin (2026-11-12, contra el Supabase real, código de `release/produccion`, solo lectura):** las 14 pantallas (Resumen, Control Tower, Pedidos, Nuevo pedido, Producción, Stock, Catálogo, Clientes, Atención, Conversaciones, Métricas, Origen de clientes, Ajustes, Avisos) a **375 px y a 1280 px**: sin errores de consola, sin alertas en pantalla, sin imágenes rotas y sin desborde horizontal. Datos reales confirmados: Clientes = 81 (los 2 internos no cuentan), lista de 83, «Mayorista · Grande/Mediana», «Sin teléfono» y la etiqueta «Interno» en TIENDA CEDROS y TIENDA S. MARINA; Métricas y Resumen cargan con las funciones nuevas de la 0045. **Dos hallazgos reales corregidos:** (1) a 375 px la lista de Clientes ensanchaba toda la página (449 px): la rejilla no tenía `minmax(0,1fr)` y los nombres con etiqueta no podían encogerse; (2) el segmento «Nuevos del mes» mostraba 81 porque los mayoristas recién importados cuentan como «creados este mes»: ahora un mayorista o un cliente interno no es un cliente nuevo (`segmentarClientes`, con test). Falta el recorrido como **empleado** (cuenta de un local). Limitación: este panel local no tiene la API, así que «Nuevo pedido» enviado, responder una conversación y plantillas no se probaron (van en las pruebas posteriores al deploy).

**Cuenta de empleado de PRUEBA (2026-11-12) — SE BORRA cuando carguemos las cuentas reales del equipo (la lista de Javier):** correo de prueba con alias `+cedros` del Gmail de Mathias (no se escribe aquí), `usuarios_dashboard` rol `operador`, sede Cedros, nombre «Prueba Cedros», **creada sin contraseña** (mismo método que las 3 cuentas reales: INSERT en `auth.users`/`auth.identities` con los `*_token` en `''`, no `NULL`). Nadie —ni Claude Code— conoce ni definió su contraseña: la define Mathias desde un correo de recuperación. Sirve solo para revisar el rol empleado. Para borrarla: `delete from usuarios_dashboard where id = '7ba7f91b-cca8-4606-8051-c958525f95dd'; delete from auth.identities where user_id = '7ba7f91b-cca8-4606-8051-c958525f95dd'; delete from auth.users where id = '7ba7f91b-cca8-4606-8051-c958525f95dd';`. La cuenta de administrador no se tocó.
**Pantalla «Define tu contraseña» (nueva, `pages/DefinirContrasena.jsx`):** hasta hoy el panel **no tenía cómo definir una contraseña**: un enlace de invitación o de recuperación de Supabase deja la sesión puesta en el `#` de la URL y la persona entraba sin contraseña (y no podía volver a entrar). Ahora `lib/supabase.js` anota el enlace (`#access_token=…&type=recovery|invite`) antes de crear el cliente (supabase-js lo consume), `AuthContext` expone `definiendoContrasena`/`definirContrasena` (también escucha `PASSWORD_RECOVERY`) y `App` muestra solo esa pantalla (mínimo 10 caracteres, repetir, `supabase.auth.updateUser`) hasta que se guarda; un enlace vencido o sin sesión vuelve al login normal (verificado). **Para que un correo lleve a esta pantalla hacen falta tres cosas:** (1) el código desplegado en el dominio al que apunta el enlace (hoy `dashboard.bakebrothers.pe` sirve la versión anterior de `main`, que entraría sin contraseña), (2) Supabase → Authentication → URL Configuration con `https://dashboard.bakebrothers.pe` como Site URL y en Redirect URLs, y (3) enviar el correo con ese `redirect_to`. No verificado de punta a punta todavía: la pantalla se construyó y compila, y falta recibir un enlace real.
**Enviada la recuperación a la cuenta de prueba (2026-11-12, destino `http://localhost:5174/`)** — solo para la revisión del rol empleado antes del deploy; Mathias agregó `http://localhost:5174/**` a Redirect URLs de Supabase y confirmó la Site URL `https://dashboard.bakebrothers.pe`. **Paso obligatorio después del deploy** (agregado a `docs/salida-produccion.md`, §2.E punto 9): quitar `http://localhost:5174/**` de Redirect URLs y probar «Define tu contraseña» con un enlace real a `dashboard.bakebrothers.pe`.

**Etapa 8 — recorrido del panel como EMPLEADO (2026-11-12, cuenta de prueba de Cedros, contraseña definida por Mathias con SQL; contra el Supabase real, código de `release/produccion`):** las 7 pantallas del rol (Pedidos, Nuevo pedido, Producción, Conversaciones, Stock, Ajustes, Avisos) a **1280 px y 375 px**: sin errores de consola, sin alertas, sin imágenes rotas y sin desborde. **Bloqueos de menú/rutas:** Resumen, Control Tower, Catálogo, Clientes, Atención, Métricas, Origen de clientes y Mifact devuelven a Pedidos. **Específicos del rol:** el interruptor del bot y el de la bienvenida salen deshabilitados («Bot apagado», solo lectura); Stock fijo en Cedros, sin selector de sede. **Bloqueo en los datos** (verificado por catálogo, solo lectura): escritura de `products`, `product_sizes`, `product_photos`, `combos`, `catering_items`, `configuracion_bot` y `respuestas_rapidas` exige rol admin (`admin_*`); `usuarios_dashboard` solo permite leer la fila propia (sin permiso de escritura); `emisores_mifact`, `whatsapp_conexiones` y `push_suscripciones` no tienen ningún permiso para el panel; `mifact_codigos` solo la lee el admin; las 4 funciones de Métricas exigen admin (probado antes con roles reales en `rlsRolEmpleado.test.ts`). **No hecho a propósito:** una prueba en vivo de escrituras prohibidas con el token del empleado (el sistema de permisos la bloqueó, con razón: si una regla fallara habría cambiado datos reales); el bloqueo de escritura queda cubierto por las políticas y por los tests con roles reales. **La cuenta de prueba sigue existiendo y se borra con las cuentas reales** (SQL de borrado arriba). Pendiente de este bloque: la pantalla «Define tu contraseña» con un enlace real (paso obligatorio post-deploy en `docs/salida-produccion.md`).

### Push de respaldo y arranque sin variables (2026-11-13) — antes del merge

**`release/produccion` empujada a GitHub como copia de seguridad (sin merge).** Antes de empujar se quitó el correo personal de la cuenta de prueba de los archivos (queda en commits viejos de `main`, que ya lo tenían) y se escaneó el diff contra `main` buscando secretos: ninguno (el único acierto fue el texto «service_role» en una explicación). Pendiente de Mathias: confirmar si el repo ya es privado (su respuesta llegó con la plantilla sin elegir; no hay `gh` instalado para comprobarlo desde aquí).
**La API ahora arranca y funciona en producción con solo `DATABASE_URL`.** Hallazgo real: hasta hoy, **sin `WHATSAPP_TOKEN_ENCRYPTION_KEY` la API NO arrancaba en producción** (`env.ts` lo exigía). Corregido: ya no es obligatoria para arrancar (una clave presente pero mal formada sí impide arrancar); sin ella, `claveCifradoTokens()` falla visible al primer uso real (registrar o usar un token), nunca inventa una clave. Nuevo `src/avisosDeArranque.ts`: en producción el log de arranque lista, con su consecuencia, lo que falta (`WHATSAPP_TOKEN_ENCRYPTION_KEY`, `META_APP_SECRET`, `DATOS_PAGO`, `ANTHROPIC_API_KEY`, `VAPID_*`) como líneas «Sin …». Comprobado arrancando `node dist/server.js` con `NODE_ENV=production` y solo `DATABASE_URL`: `/health` 200, verificación del webhook responde, `POST /webhook` 503 `FIRMA_NO_CONFIGURADA` (esperado), `/api/products` y `/api/categories` 200, rutas del panel 401 sin sesión; el único error del log es el rechazo intencional del webhook. Sin `DATOS_PAGO` el bot pasa el cobro a una persona (ya probado en `reglasLanzamiento.test.ts`). Tests: `arranqueSinVariables.test.ts` (5) y `envArranque.test.ts` actualizado al comportamiento nuevo. **Dos pruebas dependían de la hora** (`cerebroForzado` y `reglasLanzamiento` comparaban el texto exacto y fallaban pasadas las 10:00 p. m. de Lima, cuando el bot agrega «te escribimos a primera hora»): ahora fijan la hora a mediodía. Suite API: 508 pasan / 65 saltados / 0 fallos, corrida a las 10 p. m. Dominio 327.
**Variables en tres momentos** (reescrito en `docs/salida-produccion.md` §1): *Hoy* (qué debería estar ya cargado —`DATABASE_URL`, `ANTHROPIC_API_KEY` de pruebas, `VOYAGE_API_KEY` por verificar— y qué es nuevo: **`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT=https://dashboard.bakebrothers.pe`**, que casi seguro no estaban porque las notificaciones push nunca se desplegaron); *Migración* (`META_APP_SECRET`, `META_VERIFY_TOKEN` real, `WHATSAPP_TOKEN_ENCRYPTION_KEY`, token de WhatsApp por terminal, configuración en Meta); *Cuando responda el cliente* (`DATOS_PAGO`); y aparte el encendido del bot (clave nueva de Anthropic). Servidor local `localhost:5174` detenido.

### Salida (2026-11-13) — registro paso a paso (`docs/salida-produccion.md`)
- **Claves generadas** (OK de Mathias): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` y `WHATSAPP_TOKEN_ENCRYPTION_KEY` en `BakeBrothers-datos-privados\claves-para-coolify.txt` (fuera de git, nunca mostradas en el chat; longitudes verificadas). Mathias las copia a Coolify. El repo sigue **público** hasta después del lanzamiento (luego pasa a privado y Coolify cambia a GitHub App); mientras tanto, nada sensible en git (revisado).
- **B. Merge a `main` (fast-forward) y push:** `main` = `b39e64b`.
- **C. Vercel:** los dos deploys de producción (`bake-brothers` y `bake-brothers-admin`) en **READY** con `b39e64b`. Dominios ya correctos (landing: `www.bakebrothers.pe` principal, `bakebrothers.pe` → 308, `bake-brothers.com` y `www.bake-brothers.com` → `www`; panel: `dashboard.bakebrothers.pe` principal, `dashboard.bake-brothers.com` y `bake-brothers-admin.vercel.app` → 307 al nuevo). Verificado en vivo: `/`, `/menu`, `/locales`, `/privacidad`, `sitemap.xml` (4 URLs `www`) y `robots.txt` en 200; canonical/og:url/JSON-LD con `www.bakebrothers.pe`; panel, `sw.js` y `manifest.webmanifest` en 200.
- **Hallazgo:** la API que corre hoy en Coolify es una **versión anterior** (`GET /api/dashboard/conversaciones/:id/plantillas` da 404 y no devuelve `Access-Control-Allow-Origin` para `https://dashboard.bakebrothers.pe`). Con el panel nuevo ya publicado, «Nuevo pedido», responder conversaciones y plantillas **no funcionan hasta el Redeploy de la API** (paso D). Verificación después del Redeploy: `/plantillas` → 401 (no 404) y el CORS del dominio nuevo presente.
- **D. Coolify (2026-11-13):** Mathias cargó `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `WHATSAPP_TOKEN_ENCRYPTION_KEY` (más `ANTHROPIC_API_KEY`, `META_VERIFY_TOKEN`, `DATABASE_URL`, `PORT`, `DEFAULT_TENANT_SLUG`) y redesplegó. Revisión de variables: no falta ninguna para hoy; `ADMIN_KEY` es obsoleta (se puede borrar); `VOYAGE_API_KEY` no hace falta (el RAG no está conectado al bot en ejecución). **Verificado desde fuera tras el Redeploy:** `/health` 200; `GET …/plantillas` y `POST …/plantilla` pasaron de 404 a **401** (código nuevo en producción); `push/clave`, `dashboard/orders` 401 sin sesión; `/api/products` y `/api/categories` 200; `POST /webhook` 503 `FIRMA_NO_CONFIGURADA` (esperado hasta `META_APP_SECRET`); la verificación del webhook con el token por defecto `cambiame` da **403** (ya hay un `META_VERIFY_TOKEN` real); CORS permite `https://dashboard.bakebrothers.pe`, `https://www.bakebrothers.pe` y `https://dashboard.bake-brothers.com` y rechaza un origen ajeno. **Pendiente (depende de Mathias, paso E):** entrar al panel nuevo con las cuentas, aviso push de prueba desde el celular, «Nuevo pedido» de prueba (queda BB-2500; anularlo), «Define tu contraseña» con un enlace real y quitar `http://localhost:5174/**` de Redirect URLs.

### Órdenes (el flujo real del Excel) integrado a `main` (2026-11-13) — corrección de un error mío
**Error reconocido:** la Etapa 5 (merge de `feature/ciclo-ordenes-produccion-stock`) se había aplazado «para después del lanzamiento», y mientras tanto el panel en producción mostraba solo el tablero viejo; además yo renombré ese tablero a «Órdenes», lo que lo hacía pasar por lo que no era. Mathias lo detectó en la revisión final («no se entiende nada»). Se deshizo el renombre y se **integró la rama completa** directamente en `main` (sin rama nueva). Ahora hay dos secciones distintas: **Órdenes** (`/ordenes`: pestañas *Del día / Mayorista / Rappi*, selector de hora de 15 en 15 min, «repetir el anterior», tamaño habitual del mayorista, botón Registrar fijo, hojas A4 para imprimir; reemplaza «el grupo de WhatsApp + Excel de la noche») y **Producción** (`/produccion`: arriba el *plan del día* por pedido y vitrina, abajo el tablero con el vocabulario del equipo; `/plan-vitrina` editable solo por el admin; «producido → stock»). La 0039 ya estaba aplicada en el Supabase real.
**Conflictos resueltos (9) y adaptaciones:** (1) `ResultadoCorte` chocaba entre `cortesAtencion` (bot) y `corteOrdenes` (órdenes): el de órdenes se exporta como `ResultadoCorteOrden`; (2) los mayoristas ya no se crean con teléfonos inventados `MAY-…`/`RAPPI` (rechazados por el índice E.164 de la 0045): nuevo `findOrCreateClienteSinTelefono` (por nombre, sin importar tildes/mayúsculas; Rappi es un canal, sin teléfono) y, si se da un teléfono válido, se usa el cliente por teléfono; (3) filtros `ps.activo` del catálogo se conservaron en el bot y `productsRepo` (devuelve también el `id` del tamaño); (4) `RUTAS_DE_EMPLEADO` suma `ordenes` junto a `ajustes`/`avisos`. Tests: dominio 373, API 538 pasan / 65 saltados / 0 fallos.
**El corte de las órdenes ya es 11:00 p. m. para todos** (confirmado por el cliente el 2026-11-14; una sola definición en `corteOrdenes.ts`; solo avisa y marca `fuera_de_corte`, no bloquea). **Para que funcione en producción** hace falta el Redeploy de `apps/api` (rutas nuevas `/api/dashboard/ordenes/*` y `/produccion/*`, hojas PDF).
**Gráficas del Resumen y Métricas** (`GraficoArea`, `GraficoBarras`): se dibujaban con un `viewBox` fijo que crecía con la pantalla (a 1400 px, texto gigante y cortado); ahora usan el ancho real del contenedor (`lib/useAncho.js`), texto de 11 px y etiquetas solo si caben. **Lección para la revisión de pantallas:** medir desbordes y errores de consola NO basta; hay que mirar capturas a 1440 y 1280 px.

### Contactos de la agenda como base para mensajes masivos (2026-11-13) — migración 0046 aplicada

Decisión del cliente: se importan **todos** los contactos del celular (`contacts.vcf`) a `customers`, como una pequeña base de datos para reconocer a quien escribe y, cuando la API de WhatsApp esté migrada, mandar mensajes masivos. No son clientes nuevos ni compradores.
- **0046** (aplicada al Supabase real con el conector y verificada): `customers.origen` (`'contactos'` = importado de la agenda; NULL = cliente normal), `acepta_marketing` (NULL = no se sabe; **todos los importados quedan en NULL**) y `acepta_marketing_en`. `segmentarClientes` excluye `origen = 'contactos'` de «Nuevos del mes» (test). **El envío masivo debe filtrar por `acepta_marketing = true`, nunca por «tiene teléfono»**: las reglas de WhatsApp Business exigen que la persona haya aceptado recibir mensajes de la marca, y mandar promociones a contactos que no lo aceptaron baja la calidad del número y puede llevar a su bloqueo. Quien escriba primero al número o lo acepte en una compra se marca `true` con fecha.
- **Clientes** (panel): buscador por nombre o teléfono, filtro Todos / Con pedidos / Solo contactos, y solo se dibujan las primeras 150 filas (el buscador hace el resto). El encabezado dice «N contactos · X con pedidos · Y solo en la lista».
- **Carga** (fuera de git, en `BakeBrothers-datos-privados\`, **todavía NO ejecutada en el real**, la corre Mathias en el SQL Editor): `contactos_0_telefonos_mayoristas.sql` (primero: pone el teléfono a 7 mayoristas que coinciden con un único contacto) y luego `contactos_1_importar.sql` … `contactos_5_importar.sql` (6,194 contactos, tandas de 1,500, idempotentes: `on conflict do nothing`). Los importados entran con `nombre_confirmado = false` (un pedido con el nombre real lo corrige) y `origen = 'contactos'`. **Probado contra la base local** con los 11 mayoristas simulados: 7 con teléfono, 6,194 importados, repetir una tanda no duplica; datos locales borrados.
- **Quedan fuera** (a propósito): 135 contactos «por revisar» (servicios, equipo propio, proveedores, mismo teléfono con nombres distintos, segundos teléfonos) y 421 sin teléfono válido. Dos mayoristas (VERONICA y MARIA RODRIGUEZ) coinciden con 2 contactos cada uno: no se adivinó, esos 4 números se importan como contactos normales y los dos mayoristas siguen sin teléfono (completar a mano).
- RLS: un empleado solo ve clientes con pedidos en su sede o con una conversación que puede ver; los contactos sin pedidos solo los ve el admin (y aparecen para el empleado cuando esa persona escribe).

## Decisiones y pendientes del cliente (2026-11-13)

Mathias revisó la lista de preguntas pendientes: decidió una parte él mismo y mandó el resto al cliente en un Word. **Regla para esta sección: lo «preguntado» NO se inventa ni se supone; cuando llegue cada respuesta, Mathias la pasa y se carga (y se mueve a «Decidido y aplicado»).**

### Decidido y aplicado
1. **Órdenes: no hay paso de «aceptar» entre trabajadores.** Las órdenes se registran confirmadas, como en su Excel. No se construye (tampoco un aviso de «orden nueva» por ahora: depende de lo que conteste el cliente sobre quién lo recibe).
2. **TIENDA CEDROS y TIENDA S. MARINA se quedan como clientes internos** (`es_interno = true`, ya cargados desde la Etapa 4): producción real, pero no son clientes ni ventas. Sin cambios de código.
3. **Consentimiento de marketing — el bot lo pide una vez y lo guarda (NUEVO, código).**
   - Regla 11 del prompt (`bot/cerebro.ts`): cuando `crearPedido` registra el pedido (ok), el bot agrega al final de su confirmación UNA vez la pregunta exacta `PREGUNTA_PROMOCIONES` («¿Quieres recibir promociones y novedades de Bake Brothers por este WhatsApp?», constante del dominio). Nunca antes del pedido, nunca como obligatorio ni condicionado a la compra.
   - Herramienta nueva `registrarConsentimientoPromociones { acepta: boolean }`: el bot solo la llama con una respuesta clara. Escribe `customers.acepta_marketing` + `acepta_marketing_en = now()` en el cliente **de la conversación** (el dueño del número de WhatsApp que escribe, que es a quien llegarán los mensajes), no en el cliente del pedido (que puede ser otra persona). Un `acepta` que no sea booleano se rechaza (`is_error`, no guarda nada). Sin conversación real (simulador) no guarda.
   - **«Una sola vez» lo hace cumplir el servidor, no el modelo:** el bloque `CONSENTIMIENTO DE PROMOCIONES: pendiente` solo viaja al modelo si `acepta_marketing IS NULL`; y el `update` lleva `where acepta_marketing is null`, así que una respuesta ya guardada (sí o no) nunca se pisa desde el bot (cambiarla es cosa de una persona, a mano). Si la persona nunca responde, queda sin saber y se le volverá a preguntar en su próximo pedido (límite conocido).
   - **Regla única para envíos masivos:** `puedeRecibirEnvioMasivo()` en `packages/domain/src/consentimientoMarketing.ts` — solo `acepta_marketing === true` + teléfono + no interno. Todo envío masivo futuro DEBE pasar por ahí; nunca filtrar por «tiene teléfono». Hoy no existe ningún envío masivo.
4. **Los 135 contactos «por revisar» quedan sin consentimiento y fuera de cualquier envío masivo.** No se importaron (están en `BakeBrothers-datos-privados\contactos_para_revisar.csv`); si alguno escribe al bot, se crea como cliente normal con consentimiento sin responder. Los 6,194 importados también tienen `acepta_marketing = NULL`: ninguno recibe envíos masivos hasta que lo acepte.
5. **Nombre real (NUEVO, código):** el servidor le dice al modelo qué sabe de quien escribe (bloque `CLIENTE`, `textoContextoCliente`). Si el contacto tiene `nombre_confirmado = false` (contactos de la agenda o solo el nombre del perfil de WhatsApp), el bot **pide el nombre al tomar un pedido**; si ya está confirmado, lo usa y no lo vuelve a pedir (solo pregunta si el pedido es para otra persona). El nombre confirmado se guarda como siempre al crear el pedido (`findOrCreateCustomer`). El nombre viaja al prompt entre comillas, en una línea y recortado a 60 caracteres (es texto escrito por una persona: nunca como instrucción).
6. **Catering: siempre lo confirma una persona** (ya estaba así: `crearPedido` lo rechaza con `CATERING_REQUIERE_PERSONA` y fuerza la escalada). Sin cambios.
7. **Plantillas de WhatsApp: al inicio se envían a mano desde el panel** (ya funciona: Conversaciones → «Elegir una plantilla»). La automatización por disparadores queda para después.
8. **Helados: NO se crea la familia todavía.** Siguen en «Bebidas». Depende de que el cliente marque en el Excel del catálogo que se siguen vendiendo.
9. **Formulario de contacto: no se construye.** Todo empuja a WhatsApp.
10. **ManyChat (Instagram/Facebook), links de campaña y Mifact: fase siguiente.** No se toca nada de eso ahora (los eventos crudos de Messenger/Instagram ya se guardan en `eventos_meta_sin_procesar`; el importador de Mifact sigue oculto tras `VITE_MIFACT_ACTIVO`).

**Pruebas de lo aplicado** (sin Claude real: SDK mockeado, base local): `apps/api/test/consentimientoBot.test.ts` (12: contexto con nombre confirmado / sin confirmar / malicioso / sin conversación, consentimiento pendiente vs. ya respondido, guardado con fecha, «no se pisa», valor inválido rechazado, simulador, conversación sin cliente) y `packages/domain/test/consentimientoMarketing.test.ts` (5). Suites: dominio 379, API 550 pasan / 65 saltados / 0 fallos. **No probado con Claude real** (sin saldo): que el modelo haga la pregunta en el momento correcto y una sola vez es comportamiento del prompt; el límite «una sola vez» y el guardado sí los garantiza el servidor. Se revisa con las conversaciones de prueba (`test/fixtures/conversaciones/`) cuando haya saldo. **Para que rija en producción hace falta el Redeploy de `apps/api` en Coolify** (no hay migración nueva: usa las columnas de la 0046).

### Preguntado al cliente — lo que SIGUE pendiente (no inventar; cuando llegue la respuesta, Mathias la pasa y se carga)
- **Equipo:** lista con nombre, correo, local y perfil de cada persona, y quién recibe el aviso de órdenes nuevas. **Sara (administradora) confirma los pagos y debe recibir el aviso de «pago reportado»**: **pendiente de su correo** para crearle la cuenta; mientras tanto queda la alerta «Pago por confirmar» del Control Tower. Los avisos de «pedido nuevo» (pedidos para hoy) llegan al local del pedido y a la dirección.
- **Quién ve Métricas** y si alguien que no es administrador ve Resumen o Clientes.
- ~~Forma de impresión de las hojas~~ **Resuelto (2026-11-14): una sola hoja consolidada con todas las órdenes del día** (ver «Hoja única del día» al final).
- **Precios:** mayoristas (la mediana ya quedó en desde S/ 5.00); diferencias Cedros vs Santa Marina **ya resueltas** (valen los de Cedros, ver más abajo) — falta que el cliente corrija los de Mifact de Santa Marina. ~~Clasificación vitrina / por pedido~~ **confirmada por el cliente el 2026-11-14 y verificada en la base real** (ver «Hoja única del día»).
- **Foto oficial del Cuchareable de alfajor:** la sube Mathias (ver «Cuchareable»).
- **Foto de la tartaleta:** RESUELTO (se queda la actual).
- **Teléfonos de mayoristas:** los irá pasando el cliente de a poco (hoy 74 mayoristas sin teléfono, incluidas TIENDA CEDROS y TIENDA S. MARINA, que son internas y no lo necesitan). Se cargan sin pisar nada. VERONICA y MARIA RODRIGUEZ ya tienen sus dos números.
- **Excel del catálogo** (`Catalogo_Bake_Brothers_para_revision.xlsx`): qué se vende hoy y precios actuales; de ahí salen los 17 productos que faltan, las 16 diferencias, los 11 que no están en su Excel y la decisión de Helados.

### Respuestas del cliente del 2026-11-13 (rama `feature/respuestas-cliente-13nov`, SIN mergear a `main` hasta el OK de Mathias)
Estado de cada punto: **[código]** hecho en la rama, con pruebas · **[base]** migración validada en la base local y **NO aplicada al Supabase real** · **[propuesta]** diseño mostrado, esperando OK antes de aplicar.

**Cobros**
- Hay dos razones sociales: **Baker Brothers E.I.R.L.** cobra **Santa Marina y TODO delivery** (con o sin local asignado); **Corporación Hermanos Loarte S.A.C.** cobra **Cedros**. **[código]** `entidadDeCobro` en `packages/domain/src/cobros.ts`.
- Variables (Coolify, **no en git**): `DATOS_PAGO` = Baker Brothers E.I.R.L. (Yape, BCP, Interbank) — **ya cargada en Coolify** por Mathias. Formato: **texto libre**, el bot lo da «tal cual»; en una sola línea se pueden usar `\n` para los saltos de línea. `DATOS_PAGO_CEDROS` (Hermanos Loarte) **ya no es un pendiente**: por ahora no hace falta y el arranque ya no avisa de su falta (la variable opcional sigue soportada si algún día se carga). **Nunca** se usan los datos de una razón social para el local de la otra.
- **Cuándo se paga (decidido el 2026-11-14):** el bot **solo pide pago por adelantado en el DELIVERY** (y los datos de pago los envía una persona cuando se cotiza el envío). El **recojo se paga en la tienda** (`pagoPorAdelantado = false`, «Canceló en tienda»): el bot no lo ofrece. Si el cliente pide por su cuenta pagar por adelantado un recojo: en **Santa Marina** el sistema da `DATOS_PAGO`; en **Cedros** no hay datos que dar y **se deriva a una persona** (`enviar los datos de pago de Corporación Hermanos Loarte S.A.C. al cliente`). El motivo de un delivery dice que se cobra con los datos de Baker Brothers.
- **Tarjeta / link Izipay:** lo generan las chicas de chats. El bot NO lo genera ni lo ofrece: si el cliente quiere pagar con tarjeta, registra el pedido (`payment_pending`), no da datos de pago y lo deriva a una persona (`generar y enviar el link de pago con tarjeta (Izipay)`). Pagar con tarjeta AL RECOGER en el local sigue siendo «paga al recoger».
- **Quien confirma pagos:** Sara. Su aviso de pago reportado queda pendiente de su cuenta (ver arriba).

**Horarios**
- **Personas en WhatsApp:** lunes a sábado 8:00 a. m.–8:30 p. m.; domingo 10:00 a. m.–8:30 p. m. **[código]** `packages/domain/src/cortesAtencion.ts` (antes 7:30 a. m.–10:00 p. m. todos los días). El «te escribimos a primera hora» ahora dice cuándo vuelven («desde las 8:00 a. m.» / «mañana desde las 10:00 a. m.» si mañana es domingo).
- **Cedros:** lunes a sábado 7:30 a. m.–8:30 p. m.; domingo 10:30 a. m.–8:30 p. m. **Santa Marina:** viernes a miércoles 12:00 m.–10:00 p. m.; jueves 1:00 p. m.–10:00 p. m. Ya no hay «por confirmar». **[base]** migración `0048_horarios_locales.sql` (`sedes.horario`, que lee el bot) · **[código]** `apps/web/src/config/landing.js` y el JSON-LD `openingHoursSpecification` de `apps/web/index.html`.

**Corte, pedido para hoy y horarios estructurados — [código] + [base: 0050]** (decidido por el cliente el 2026-11-14; reemplaza el corte de 8:00 p. m. para minoristas y la propuesta anterior): (1) **Mañana**: un pedido para mañana se toma hasta las **11:00 p. m. de hoy, para todos**; desde esa hora la fecha más cercana es pasado mañana (`CORTE_DEL_DIA` con `fechaMinima`). Una sola definición del corte: `corteOrdenes.ts` (`CORTE_HORA`/`CORTE_MINUTO`), que usa también `cortesAtencion.ts`. (2) **Hoy**: el bot **SÍ crea el pedido**, pero el servidor valida antes (`services/crearPedido.ts`): (a) el producto (y tamaño/sabor) disponible en el Stock de ese local (no agotado, y con cantidad si se lleva conteo: `PRODUCTO_AGOTADO` con `disponibleEn`, el bot ofrece el otro local o el día siguiente); (b) la **hora de recojo dentro del horario del local ese día** y posterior a la hora actual (`HORA_FUERA_DE_HORARIO`, `HORA_PASADA`, `HORA_NO_ENTENDIDA`, `LOCAL_CERRADO`; el error trae `abre`, `cierra` y `otrosLocales`); (c) que no sea un producto **solo por encargo** (`modo_produccion = 'por_pedido'` del producto, que el tamaño pisa si tiene el suyo: el Carrot Cake individual es vitrina, el familiar es por encargo): `SOLO_POR_ENCARGO` con `fechaMinima` (mañana, o pasado mañana pasadas las 11 p. m.). Si todo calza, crea el pedido normal (`paraHoy = true`) y **avisa al local** (aviso `pedido_nuevo`, campana + push, a ese local y a la dirección; `services/avisos.ts`, `procesarWebhookWhatsApp.ts`); al cliente le dice que quedó registrado y que le avisan cuando esté listo, **sin prometer una hora exacta**. Si algo no se puede validar (`NO_SE_PUDO_VALIDAR`: el local no tiene horario cargado), **no se crea** y la conversación pasa a una persona con un **resumen listo para confirmar** en el motivo. Los combos para hoy se revisan por la composición (un combo con un producto por encargo no sale hoy). El **delivery no valida la hora** (lo coordina una persona) pero sí stock y por encargo. (3) **Horarios estructurados**: tabla `sedes_horarios` (0050; `dia_semana` 0=domingo…6=sábado, `abre`/`cierra`; sin fila = cerrado; solo la lee la API): Cedros lun–sáb 7:30–20:30, domingo 10:30–20:30; Santa Marina vie–mié 12:00–22:00, jueves 13:00–22:00. Se recoge desde `abre` hasta **antes** de `cierra`. **Una sola fuente (rama `feature/horarios-una-fuente`, 0051)**: `sedes_horarios` es la ÚNICA fuente; el texto del bot, los renglones de la web y el JSON-LD se generan de ahí (ver «Horarios: una sola fuente» más abajo). La columna de texto `sedes.horario` quedó **en desuso** (nada la lee). El contexto de cada turno trae el horario de HOY de cada local (`textoHorarioDeHoy`) para que el bot ofrezca solo horas válidas (`packages/domain/src/horarioLocal.ts`). (4) **«Nuevo pedido» de operadores: sin bloqueo**; solo se marca `fuera_de_corte` si es para mañana y se registró desde las 11 p. m. (un pedido para hoy no se marca). Un test nuevo (`pedidoParaHoy.test.ts`, 16) cubre los cuatro casos pedidos (hoy disponible; agotado en un local y disponible en el otro; hora fuera de horario; producto por encargo para hoy) y los fixtures 18 y 33–36 los reproducen con Claude real (sin ejecutar: sin saldo). Las sedes temporales de los tests reciben horario con `test/horariosDePrueba.ts`.

**Precios y mayoristas**
- **Empanada mediana: desde S/ 5.00.** **[base]** `0049_precio_mediana_y_cuchareable.sql` (el tamaño oculto `Mediana` de los 10 sabores, solo donde no tenía precio; la web y el bot no lo ven y las órdenes de mayoristas siguen «por cotizar»).
- **Mayoristas: el bot no les cotiza ni toma pedidos.** Si el cliente es mayorista (`customers.es_mayorista`, reconocido por cualquiera de sus dos teléfonos) o pide «por mayor», lo deriva al **+51 986 639 228** con el link `https://wa.me/51986639228` (variable `WHATSAPP_MAYORISTAS`, ese número por defecto). **[código]** `crearPedido` lo rechaza con `MAYORISTA_ATENCION_DIRECTA` (el servidor lo hace cumplir aunque el modelo no lo detecte), el prompt trae la regla 12 y el contexto de la conversación marca al cliente como mayorista. Esto reemplaza al corte de 11 p. m. de mayoristas dentro del bot (el corte de las órdenes del equipo en el panel sigue en 11 p. m.).
- **Precios válidos = los de Cedros, iguales para los dos locales.** Los de Mifact de Santa Marina están mal y los corrige el cliente: **no se usan precios de Mifact** (el importador de Mifact sigue oculto).

**Cuchareable**
- El sabor que se llamaba «manjar» es el **Cuchareable de alfajor**; no existe uno de manjar aparte. **[base: 0049]** quita el duplicado «chocolate con manjar blanco» y **agrega «fresa»** (el cliente confirmó que existe y tiene foto): descripción final «Sabores: fresa, alfajor, chocolate con manjar de lúcuma, chocolate con Nutella, chocolate Princesa». La web ya lo llama «Cuchareable de Alfajor».
- **Foto oficial del Cuchareable de alfajor:** guardada y comprimida (64 KB, WebP) en `BakeBrothers-datos-privados\fotos-para-subir\cuchareable-alfajor-oficial.webp` (original en JPG al lado). **La sube Mathias desde el panel** (Catálogo → Cuchareable → agregar foto → hacerla principal; la anterior queda como secundaria).
- La descripción ya incluye **fresa** (ver arriba): sin pendiente.

**Delivery**
- El costo del envío se calcula por aplicativo. El bot **nunca da un monto** (ni aproximado, ni «desde», ni «gratis»): dice que el envío se cotiza al momento y que una persona confirma el costo (plantilla `envio_cotizado`). **[código]** regla del prompt.
- Distritos: se mantiene la lista actual (`DISTRITOS_DELIVERY`).

**Lo que el bot NUNCA debe hacer — [código]** regla 13 del prompt (`apps/api/src/bot/cerebro.ts`) y 12 fixtures nuevos (`apps/api/test/fixtures/conversaciones/21`–`32`, ahora 32 casos): no prometer disponibilidad inmediata de stock · no dar tiempos exactos de entrega ni de recojo (la hora que pide el cliente se anota como solicitada) · no confirmar reservas sin una persona · no presentar precios como permanentes · no ofrecer descuentos no aprobados · no aceptar devoluciones ni reembolsos sin validación del equipo · no confirmar pedidos personalizados sin revisión previa · no afirmar como absoluta la información de alérgenos o seguridad alimentaria · no responder de forma agresiva, irónica ni sin empatía ante reclamos. Siempre claro y amable, dejando dicho cuando algo depende de la validación del equipo de Bake Brothers. `apps/api/test/reglasBotCliente.test.ts` comprueba lo que viaja en el prompt y lo que hace cumplir el servidor; las 12 conversaciones **no se probaron con Claude real** (sin saldo).

**La hoja que imprimen hoy (13 de noviembre) y las hojas PDF — [código]**
- `13 NOVIEMBRE 2026.pdf` está guardado **fuera de git** en `BakeBrothers-datos-privados\13_NOVIEMBRE_2026_hoja_impresa.pdf` (tiene nombres de clientes). Es su Excel impreso con las 4 hojas de la plantilla; la hoja DATOS es interna y **no se imprime**.
- Las reglas salen de las **fórmulas reales** del Excel: *producción madrugada = SÍ si la familia del producto es EMPANADA o MINI EMPANADA*; *prioridad = NORMAL si no hay madrugada; si la hay, ALTA con hora listo/salida hasta las 8:00 a. m. **inclusive**, MEDIA hasta las 12:00 m., NORMAL después* (3 niveles). `packages/domain/src/hojasImpresas.ts`.
- **Tres PDF** (`apps/api/src/services/hojasPdf.ts`, apaisados, mismos títulos, franjas y columnas): **pedidos mayoristas** (una fila por cliente y tamaño GR/MED, las 10 columnas POLLO·CARNE·JQ·AJI·LOMO·CHAMP·HAW·CABAN·3Q·CARNIV, total, y los postres como texto en «Observación»; sin sumar al total), **pedidos agendados** (venta digital: un cliente con varios productos ocupa una fila por producto, agrupadas; columnas cliente, modalidad, hora, cantidad, producto, área, prioridad, estado, medio de pago, dirección/distrito, observación y producción madrugada) y **resumen de producción** (primero «Pedidos con hora crítica: producir primero», después empanadas por sabor con la fila VARIADA (CATERING) y TOTAL EMPANADAS, y al lado catering/otros). Rutas: `GET /api/dashboard/ordenes/empaque-mayorista.pdf`, `GET /api/dashboard/ordenes/agendados.pdf` (nueva) y `GET /api/dashboard/produccion/hoja.pdf`; los responsables de carga y de empaque se escriben **al imprimir** (`carga`/`empaque`) desde Órdenes (`ImprimirHojas.jsx`, se recuerdan en el dispositivo).
- **Interpretaciones de las hojas (la 1 —horas críticas sin mayoristas— y la 3 —agendados con «POR PAGAR»— quedaron CONFIRMADAS por el cliente el 2026-11-14: «queda como está»):** (1) las horas críticas del resumen no repiten a los mayoristas (igual que su Excel: salen por su hoja de empaque) pero sí cuentan Rappi; (2) el encabezado de agendados dice «corte principal: 11:00 p. m.» (su hoja impresa dice 8:00 p. m., anterior a la decisión del corte); (3) la hoja de agendados incluye los pedidos que esperan pago (como «POR PAGAR») y excluye los anulados; (4) en «Dirección / Distrito» un recojo muestra el local; (5) se agregan líneas en blanco para anotar a mano.
- Comparaciones lado a lado (su hoja vs. la nuestra con datos de prueba) y los PDF de ejemplo: `BakeBrothers-datos-privados\hojas-de-prueba\`.

**Pruebas de este lote** (base local con 0001→0050, sin Claude real): dominio 416 / API 618 pasan, 0 fallos; builds del panel y la web OK. **Antes de mergear**: aplicar **0048, 0049 y 0050** al Supabase real (la 0050 tiene que estar antes del Redeploy: `crearPedido` lee `sedes_horarios`), `DATOS_PAGO` ya está en Coolify, y luego Redeploy (incluye también el commit de `/health`). **Sin probar con Claude real**: que el modelo ofrezca solo horas válidas y no prometa hora exacta es comportamiento del prompt (regla 10 y 13); lo que hace cumplir el servidor sí está probado.

### Ajustes del mismo día (resueltos)
- **Archivos para el cliente:** no se exporta ni se manda la lista de mayoristas sin teléfono ni las fotos de la tartaleta (los archivos que se habían generado en `BakeBrothers-datos-privados\para-enviar\` se borraron; quedan solo los que ya existían: `Catalogo_Bake_Brothers_para_revision.xlsx`, `cuchareable_fresa_vs_manjar.png`, `tartaleta_versiones.png`).
- **Tartaleta de fresa — RESUELTO:** las dos fotos son muy parecidas; **se deja la actual del catálogo** (`Tartaleta de Frutas`, 1 foto). La nueva de Rappi (`imagenes/Tartaleta de fresa (version 12-nov).png`) no se usa. Ya no es pendiente.
- **Cuchareable de manjar:** *(reemplazado el 2026-11-13 por la respuesta del cliente: no existe un «manjar» aparte, es el Cuchareable de **alfajor**; ver «Respuestas del cliente» más arriba.)*
- **VERONICA y MARIA RODRIGUEZ — dos teléfonos cada una (migración 0047, aplicada al Supabase real):** nueva columna `customers.telefono_secundario`. Cada mayorista quedó con **principal + secundario**: VERONICA `+51943906299` / `+51933241549`; MARIA RODRIGUEZ `+51936465829` / `+51994734275`. **Cuál es principal es un orden provisional** (el del archivo de contactos): no había dato para elegir, y se cambia con un `update` si el cliente dice otro. Las 4 filas sueltas que se habían importado de la agenda con esos números (sin pedidos ni conversaciones) se borraron para no duplicar a la persona. Estado real tras el cambio: 74 mayoristas sin teléfono, 9 con teléfono, 6,190 contactos de agenda, 6,273 clientes.
  - **Reglas que sostiene la base:** secundario en E.164; no hay secundario sin principal ni igual a él; un número no puede estar en dos clientes **ni cruzado** (secundario de uno = principal o secundario de otro): índice único + trigger `customers_telefonos_sin_cruce` (error 23505).
  - **Qué lo usa:** el bot y los pedidos reconocen al cliente por cualquiera de los dos números (`findOrCreateCustomer`, `encontrarOCrearClienteDeWhatsApp`, el corte de mayorista de las 11 p. m. en `crearPedido`, el nombre en los avisos, `listarPedidos`); el panel lo muestra en Clientes («· 2.º +51 …»), lo busca en Clientes y en Nuevo pedido, y muestra el nombre en Conversaciones cuando escribe desde el segundo número. **Los pedidos se registran siempre con el número principal.**
  - **Orden de despliegue (importante):** el código nuevo consulta `telefono_secundario`, así que la **0047 tiene que estar aplicada antes** del Redeploy de `apps/api` y del deploy de `apps/admin` (ya está aplicada en el real). Para sumar un segundo número a otro cliente: `update customers set telefono_secundario = '+51…' where id = …` (el trigger rechaza un número que ya sea de otro).
  - **Pruebas:** `apps/api/test/clientesTelefonoSecundario.test.ts` (11: formato, secundario sin principal/igual, repetido, cruces en insert y update, reconocimiento por bot y pedidos, corte de mayorista con el segundo número). API 561 pasan / 65 saltados / 0 fallos; build del panel OK. **Pendiente de verificar a ojo en el panel** (necesita sesión real).
- **`GET /health` ahora dice qué commit corre (2026-11-13):** `{"ok":true,"commit":"25a7044"}` — solo el hash corto (7 hex) de `SOURCE_COMMIT` (que entrega Coolify; el Dockerfile lo declara también como `ARG`/`ENV`) o `GIT_COMMIT_SHA`; con algo que no sea un hash, o sin variable, devuelve `"desconocido"` y el healthcheck sigue en 200 (`src/version.ts`, `test/versionHealth.test.ts`). **Cómo verificar un Redeploy desde fuera:** `curl https://api.bake-brothers.com/health` y comparar `commit` con `git rev-parse --short HEAD`. Si dice `desconocido` tras el primer deploy con este código, Coolify no está entregando `SOURCE_COMMIT` en ejecución: agregarlo a mano en las variables de la app (o revisar el log del deploy).

### Horarios: una sola fuente (en `main` desde el 2026-11-14; migración 0051 aplicada)
- **La tabla por día `sedes_horarios` es la única fuente** del horario de cada local. De ahí se generan, con lógica pura del dominio (`packages/domain/src/horarioSemanal.ts`, que junta los días iguales en rangos, también dando la vuelta a la semana: «viernes a miércoles»): (1) el **texto que lee el bot** (`textoHorarioBot`, en cada turno desde `horariosDeLocales`; ya no lee `sedes.horario`); (2) los **renglones de la web** («Lunes a sábado · 7:30 a. m. – 8:30 p. m.», `renglonesHorarioWeb`) y (3) el **JSON-LD** de Google (`horarioJsonLd`, `openingHoursSpecification`).
- **Cómo se cambia un horario (un solo lugar):** se cambia `sedes_horarios` (un `update`/migración). El bot lo toma en el siguiente mensaje, sin deploy. Para la web, que es estática y no consulta la API: correr `pnpm --filter @bakebrothers/api horarios:web` (con `DATABASE_URL` de la base real; reescribe `apps/web/src/config/horarios.generated.json`; se niega a escribir si algún local no tiene horario) y commitear/publicar. El JSON-LD de `apps/web/index.html` lleva marcadores `__HORARIOS_JSONLD_*__` que el build reemplaza con ese archivo (plugin en `apps/web/vite.config.js`). **Un test compara el archivo del repo contra la tabla** (`horariosUnaFuente.test.ts`): si el horario cambia y no se regenera la web, el test falla.
- **`sedes.horario` (texto):** en desuso desde la 0051 (solo un comentario de columna; no se borró porque la API anterior todavía la seleccionaba). Se puede borrar en una migración posterior, ya sin despliegues viejos. El mediodía ahora sale como «12:00 p. m.» (antes «12:00 m.»).
- **Pruebas:** dominio 423 · API 623 pasan, 0 fallos; build de la web verificado (el JSON-LD generado es idéntico al que se escribía a mano). La tabla real tiene los mismos datos que la local (verificado fila por fila).

#### Cómo cambiar un horario (pasos exactos)
Ejemplo: Cedros pasa a abrir los sábados a las 9:00 a. m. y a cerrar a las 2:00 p. m. El horario vive **solo** en la tabla `sedes_horarios` (una fila por local y día; `dia_semana` 0 = domingo … 6 = sábado; un día sin fila = cerrado; se recoge desde `abre` hasta antes de `cierra`).

1. **Cambiar la tabla** (Supabase → SQL Editor, o una migración nueva `00NN_...sql` en `apps/api/migrations/` para que quede en el historial; si es migración, aplicarla al Supabase real y registrarla):
   ```sql
   update sedes_horarios set abre = '09:00', cierra = '14:00'
    where dia_semana = 6 and sede_id = (select id from sedes where nombre = 'Cedros');
   -- cerrar un día: delete from sedes_horarios where dia_semana = 0 and sede_id = (select id from sedes where nombre = 'Cedros');
   -- abrir un día que estaba cerrado: insert into sedes_horarios (sede_id, dia_semana, abre, cierra) values ((select id from sedes where nombre = 'Cedros'), 0, '10:30', '20:30');
   ```
   **Con esto el bot ya lo usa** en el siguiente mensaje (texto del prompt, horas que ofrece y validación del recojo en el servidor): no hace falta Redeploy.
2. **Regenerar la web** (desde la raíz del repo, con `apps/api/.env` apuntando a la base real; `npx pnpm` no existe en este equipo: usar `pnpm` instalado o `npx tsx`):
   ```bash
   cd apps/api
   pnpm horarios:web
   ```
   Reescribe `apps/web/src/config/horarios.generated.json` (renglones de «Nuestros locales» y JSON-LD) y muestra el horario de cada local en pantalla para revisarlo. Se niega a escribir si algún local no tiene horario.
3. **Revisar y publicar**: `git diff apps/web/src/config/horarios.generated.json` (solo debe cambiar lo que cambiaste), `pnpm test` (el test `horariosUnaFuente.test.ts` falla si el archivo no coincide con la tabla), y luego `git add apps/web/src/config/horarios.generated.json` (más la migración, si hiciste una), `git commit` y `git push origin main`. Vercel publica la web sola (1–2 min).
4. **Comprobar**: en `https://www.bakebrothers.pe/locales` los renglones nuevos, y en el código fuente de la página el bloque `application/ld+json` con `openingHoursSpecification` del local.

**No se edita a mano** `horarios.generated.json`, ni el JSON-LD de `apps/web/index.html` (lleva marcadores que el build reemplaza), ni la columna de texto `sedes.horario` (en desuso: nada la lee). El horario de las **personas que atienden WhatsApp** es otra cosa y vive en `packages/domain/src/cortesAtencion.ts`.

### Hoja única del día, corte de las 11:00 p. m. y clasificación confirmada (2026-11-14) — rama `feature/hoja-unica-del-dia`

Respuestas confirmadas del cliente (se aplican sin más preguntas):
1. **Corte: 11:00 p. m. para todos los pedidos del día siguiente** (venta digital y mayoristas). Una sola definición (`corteOrdenes.ts`: `CORTE_HORA`/`CORTE_MINUTO`/`CORTE_TEXTO`) que usan el bot, «Nuevo pedido», Órdenes y las hojas. **La hoja de agendados dice «CORTE PRINCIPAL: 11:00 p. m.»** y la de mayoristas «CORTE MAYORISTA: 11:00 p. m.»: ya lo decían (salen de `CORTE_TEXTO`), ahora quedan como constantes exportadas (`TEXTO_CORTE_PRINCIPAL`, `TEXTO_CORTE_MAYORISTA`) y un test lee el texto realmente escrito dentro del PDF (no solo la constante) y comprueba que no aparece «8:00 p. m.» como corte.
2. **Impresión: UNA sola hoja consolidada con todas las órdenes del día, como en su ejemplo. No hay impresión por orden individual.**
   - Nueva ruta `GET /api/dashboard/ordenes/hoja-del-dia.pdf?fecha=…&sedeId=…&carga=…&empaque=…` (`hojaDelDiaPdf` en `services/hojasPdf.ts`): UN PDF A4 apaisado con, en el orden de su Excel y cada una en su propia página, **pedidos mayoristas → pedidos agendados (venta digital) → resumen de producción**. La hoja DATOS del Excel es interna y no se imprime. Las tres hojas se dibujan sobre un mismo documento (`dibujarMayoristas`/`dibujarAgendados`/`dibujarProduccion`); las rutas sueltas (`empaque-mayorista.pdf`, `agendados.pdf`, `produccion/hoja.pdf`) siguen existiendo y usan el mismo dibujo.
   - **Panel**: en Órdenes el botón principal es «Imprimir hoja del día» (grande); «Solo mayoristas» y «Solo agendados» quedan como enlaces discretos debajo. En Producción el botón principal también es «Imprimir hoja del día» y «Solo el resumen de producción» quedó como enlace secundario. En «Nuevo pedido», el comprobante de un pedido (PDF para el cliente) pasó a un enlace secundario y el botón principal es «Registrar otro pedido». La lógica de impresión vive en `apps/admin/src/lib/hojaDelDia.js` (responsables de carga y empaque recordados en el dispositivo, los mismos en Órdenes y Producción).
   - Pruebas: `hojasPdf.test.ts` (extrae el texto real de cada página del PDF: orden mayoristas → agendados → resumen, responsables, corte 11 p. m., sin «DATOS», y la hoja vacía sale completa) y `cicloProduccion.test.ts` (la ruta combinada: PDF de ≥3 páginas, respeta sede, 401 sin sesión, 400 con fecha mala, 403 sin sede).
   - Ejemplo visual (datos inventados) en `BakeBrothers-datos-privados\hojas-de-prueba\hoja-unica\`.
3. **Clasificación vitrina / por encargo: confirmada por el cliente y VERIFICADA en la base real** (`products.modo_produccion`, con override por tamaño en `product_sizes.modo_produccion`): empanadas (10) y alfajores (5, las cajas) = `ambos`; sándwiches (6), Cuchareable, Cupcakes Artesanal, Tartaleta de Frutas y Tres Leches de Chocolate (producto de un solo tamaño «Individual») = `vitrina`; tortas y kekes (8), cheesecakes, Crema Volteada, pies, Tres Leches de Vainilla, postres en caja y cajitas dulces = `por_pedido`; bebidas = `no_produce`. Los postres/tortas que tienen tamaño «Individual» lo traen como `vitrina` (override por tamaño; el entero sigue por encargo); la empanada «Mediana» (oculta) es `por_pedido`. Es la regla que usa el bot para decidir si un pedido «para hoy» es «solo por encargo». Ya no es una propuesta.

### SEO del sitio y mudanza a bakebrothers.pe (2026-11-19) — rama `fix/seo-rutas`

Con el reporte de cobertura de Search Console (propiedad de dominio `bakebrothers.pe`: 366 sin indexar, 10 indexadas) se encontró y corrigió lo siguiente en `apps/web`:
- **Cabecera propia por ruta.** Antes `/menu`, `/locales` y `/privacidad` servían el `index.html` de la portada: mismo título, misma descripción y **`canonical` a `/`**, por lo que Google las trataba como copias de la portada («página alternativa con etiqueta canónica adecuada»). Ahora la fuente es `src/config/seo.js` y el plugin `seo-por-ruta` de `vite.config.js` genera `dist/<ruta>/index.html` con su título, descripción, canonical, `og:*` y `twitter:*` (si una etiqueta del `index.html` cambia de forma y no se puede reemplazar, **el build falla**). El hook `useSeo` (en `Layout`) las vuelve a poner al navegar sin recargar. **Para una página nueva: agregarla a `SEO` en `config/seo.js`, al sitemap y a `vercel.json`.**
- **404 reales.** Antes `vercel.json` reescribía `/(.*)` a `index.html`, así que cualquier URL (`/xyz`, `/assets/x.js`) daba 200 con la portada (soft 404, rastreo desperdiciado). Ahora solo `/menu`, `/locales` y `/privacidad` están en `rewrites` (y Vercel sirve primero los archivos reales); lo demás cae en `public/404.html` (estado 404, `noindex`). Dentro de la app la ruta `*` muestra `NoEncontrada` con `noindex`.
- **Dominio viejo:** `bake-brothers.com` redirige con 308 (permanente) a `www.bakebrothers.pe` conservando la ruta; **`www.bake-brothers.com` estaba en 307 (temporal) y debe cambiarse a 308** en Vercel (Settings → Domains → Edit; lo hace el cliente). Después: en Search Console, enviar el sitemap `https://www.bakebrothers.pe/sitemap.xml` en la propiedad nueva y usar «Cambio de dirección» desde la propiedad `bake-brothers.com`. Mantener las redirecciones y el dominio viejo al menos un año; actualizar bios de Instagram/Facebook, Google Business Profile y enlaces externos.
- **Sin diagnóstico todavía:** 179 URL «bloqueadas por robots.txt», 144 con redirección y 4 con 404 — el Excel de cobertura solo trae conteos; hay que pasar los ejemplos (Search Console → motivo → «Ver ejemplos»). El `robots.txt` de `www.bakebrothers.pe` permite todo y el panel (`dashboard.bakebrothers.pe`) ya lleva `noindex` en su HTML.

### Perfiles del equipo y precios/códigos de Mifact (2026-11-19) — rama `feature/perfiles-equipo`, SIN mergear ni aplicada al Supabase real

Detalle completo en `docs/perfiles-equipo.md`. Resumen:
- **Perfiles** (migración **0054**): `administracion`, `caja`, `venta_digital`, `ordenes`, `produccion` (+ `empleado_temporal`, transitorio para `adminalameda` y `adminsantamaria`, que conservan su acceso de hoy hasta que las cuentas nuevas estén probadas). Una cuenta puede tener varios; el acceso es la unión. `usuarios_dashboard.rol` queda derivado. **Venta digital y Órdenes NO se filtran por local** (Venta digital atiende el único WhatsApp de los dos locales; Órdenes ve todas las órdenes y todos los mayoristas); Caja y Producción sí quedan en su local. Resumen, Clientes completo y Métricas: solo Administración (Venta digital ve Clientes reducido: solo clientes con pedidos o conversaciones). Cada cuenta tiene además `avisa_ordenes` (aviso de «orden nueva» y de pedido nuevo para hoy del bot) y `avisa_pagos` (aviso de «pago reportado»); tipos nuevos de aviso `orden_nueva` y `pago_reportado`. Se hace cumplir en el menú/rutas (`packages/domain/permisosPanel.ts`), en la API (`exigirPerfil`) y en la RLS (`acceso_a_sede`, `usuario_recibe_aviso`). Tests: `rlsPerfiles`, `apiPerfiles`, `avisosPerfiles` (API 674 pasan / 0 fallos; dominio 435).
- **Corrección de un bug existente**: un empleado no veía a los 83 mayoristas importados en Órdenes (la RLS solo le mostraba clientes con pedidos en su local); el perfil Órdenes ahora lee a todos los mayoristas.
- **Cuentas del equipo**: los SQL (invitar → asignar perfiles → borrar la cuenta de prueba → desactivar las anteriores) viven en `BakeBrothers-datos-privados\perfiles-equipo\` (tienen correos; fuera de git). Los correos de Sara y de Caja Santa Marina están pendientes de confirmar (el Excel de Mifact registra a Sara como `sara.leon@bakebrothers.lat`).
- **Mifact (Cedros, RUC 20605451005)** — migración **0055** (después de la 0054): precios oficiales y códigos de producto de `PRODUCTOS_MIFACT_20605451005.xlsx` (guardado fuera de git). Emparejados 80 productos/tamaños (códigos en `mifact_codigos`, almacén tal cual el archivo: TODOS; «Infusion» viene de CENTRAL) y 8 combos. **Resultado: el catálogo ya coincidía con Mifact; solo cambian 2 precios de combos** (Tortipack 16.00 → 14.90 y Pack Postres de Locura 28.90 → 29.90). Quedan sin aplicar 4 dudosos (Trufas, Tres leches familiar, Mini Torta tres leches, Jugo) esperando al cliente; lo que está en Mifact y no en Bake OS (o al revés) no se creó ni se ocultó. Pendiente al llegar el archivo de Baker Brothers E.I.R.L. (Santa Marina): `mifact_codigos` se llave por almacén, no por emisor, así que habrá que sumar el emisor a la llave.
- Correos de invitación: configurar SMTP propio (Resend) en Supabase antes de invitar (el SMTP incluido tiene un tope muy bajo de envíos por hora).

### Mifact: boletas y facturas electrónicas desde un pedido — probado contra el DEMO (2026-11-17) — rama `feature/mifact-demo`, SIN mergear

**Alcance:** solo el **entorno de pruebas** de Mifact (`demo.mifact.net.pe`). Nada contra producción, **Mifact sigue oculto en el panel** (detrás de `VITE_MIFACT_ACTIVO`, hasta tener el token de producción) y la migración **0053 (antes 0052, ver «Numeración de migraciones» más abajo) está aplicada SOLO a bases locales de pruebas, NO al Supabase real** (hace falta OK antes de aplicarla y antes del Redeploy). Documentación y ejemplos oficiales: `github.com/mifact/apijson` → `integracionConJson_FV_BV_NC_ND` (`URLs_PRUEBAS.txt`, el Excel de campos y la carpeta de ejemplos). El token y el RUC del demo (`20100100100`) son públicos y están ahí.

**Qué se construyó**
- **Dominio** (`packages/domain/src/comprobante.ts`, 14 tests): desglose del IGV en **céntimos enteros** (los precios de Bake Brothers ya incluyen el 18 %; cada línea cumple `base + IGV = lo cobrado`, al céntimo, comprobado en miles de combinaciones), validación de RUC (módulo 11) y DNI, receptor (factura exige RUC válido; boleta sin documento solo hasta S/ 700, regla SUNAT), códigos de estado de Mifact (101 en proceso, 102 aceptado, 103 con observaciones, 104 rechazado, 105 anulado, 108 anulación solicitada) y qué pedidos se facturan (confirmado, pagado, en producción, en camino, entregado; no borrador, no pago pendiente, no anulado).
- **Migración `0053_comprobantes_mifact.sql`** (renumerada desde 0052): además de lo siguiente agrega a `customers` `ruc`, `razon_social` y `direccion_fiscal` (con check de formato del RUC), de donde sale el receptor de cada comprobante. `comprobantes` (una fila por comprobante: emisor, entorno, serie, correlativo, receptor, montos, **el JSON enviado SIN token**, estado y códigos de SUNAT, **PDF guardado (bytea) + URL pública de Mifact**, motivo de anulación, correo enviado) y `comprobantes_numeradores` (último correlativo por emisor/entorno/serie). **Sin ningún permiso para `anon`/`authenticated`** (tiene DNI/RUC y el PDF): solo la API. Un índice único garantiza **un solo comprobante vigente por pedido**; un comprobante con la anulación ya solicitada deja el pedido libre para emitir otro.
- **API** (`apps/api/src/mifact/` + `services/comprobantes.ts` + `routes/dashboardComprobantes.ts`): `config.ts` (variables por emisor), `cliente.ts` (SendInvoice, GetEstatusInvoice, GetInvoice, LowInvoice, SendMailInvoice), `construirDocumento.ts` (el JSON de Mifact; función pura). Rutas **solo administrador**: `POST /api/dashboard/comprobantes` (`{pedido, tipo}`: **sin receptor**, ver «El receptor sale siempre del cliente»), `GET /api/dashboard/pedidos/:numero/facturacion` (lo que muestra el panel en el pedido), `PUT /api/dashboard/clientes/:id/facturacion` (completa RUC/razón social/dirección fiscal/DNI/correo del cliente), `GET …?pedido=`, `GET …/:id`, `POST …/:id/estado`, `POST …/:id/reintentar`, `GET …/:id/pdf`, `POST …/:id/anular`, `POST …/:id/correo`. Sin las variables de Mifact responden **503 `MIFACT_NO_CONFIGURADO`** diciendo qué variable falta (nunca el valor), así que desplegar el código no activa nada.

**Variables de entorno, una configuración POR EMISOR** (todo lo que cambia entre demo y producción; ver `.env.example`): prefijo `MIFACT_BAKER_BROTHERS_` (Baker Brothers E.I.R.L.: Santa Marina y todo delivery) o `MIFACT_HERMANOS_LOARTE_` (Hermanos Loarte S.A.C.: Cedros) + `URL`, `TOKEN`, `RUC`, `RAZON_SOCIAL`, `UBIGEO`, `DIRECCION`, `SERIE_BOLETA`, `SERIE_FACTURA` y, opcionales, `NOMBRE_COMERCIAL`, `CODIGO_ANEXO`, `CORRELATIVO_INICIAL`, `FORMATO_PDF`. **Qué razón social factura un pedido** lo decide `entidadDeCobro` (la misma regla de los cobros). El entorno se deduce de la URL (`demo.…` = demo); **en producción se exige que el RUC pase el dígito verificador**, y el RUC de pruebas de Mifact NO lo pasa, así que no se puede usar por error contra producción. Un comprobante del demo nunca se opera con la configuración de producción (`ENTORNO_NO_COINCIDE`).

**Lo que se descubrió contra el demo real (y por eso el código es como es)**
- Mifact responde **siempre HTTP 200**, también cuando falla: lo que manda es el campo `errors`. Un **número repetido** dice «…el documento ya existe en la BD»; una consulta de algo inexistente dice «El documento consultado no existe». El cliente distingue `MifactApiError` (Mifact respondió que no: el documento NO quedó registrado) de `MifactRedError` (sin conexión, tiempo agotado, HTTP 5xx, cuerpo ilegible: el documento PUDO quedar registrado).
- **El correlativo lo genera nuestro sistema** (Mifact no lo hace). La fila se guarda **antes** de llamar a Mifact (`pendiente_envio`): una respuesta perdida no deja un comprobante fantasma — se consulta el estado y se **adopta**, o se reintenta el **mismo** envío con el **mismo** número. Un número que pudo haber llegado a Mifact nunca se reutiliza para otro pedido. Si el número ya existe allá (el demo es compartido, o alguien emitió desde el portal), se marca el intento como error y se usa el siguiente (hasta 5).
- `LowInvoice` deja el documento en **108** (solicitud de baja) y Mifact lo pasa a **105** al final del día; pedirla dos veces es inofensivo. `GetInvoice` devuelve el PDF en base64 **y** una URL pública del PDF; los dos se guardan.
- Se verificó el **XML UBL que va a SUNAT** (`GetInvoice` con `RETORNA_XML_ENVIO`): valor unitario 10.93, IGV 3.94, total 41.70 y el CDR dice «ha sido aceptada» (código 0). **La plantilla de PDF del demo imprime «Valor unit.» igual al precio con IGV** (12.90 en vez de 10.93) aunque los totales (op. gravada, IGV, total) sí son correctos: es de la plantilla de Mifact, no de lo que enviamos; revisar con Mifact la plantilla de producción.

**Decisiones de diseño** — toda la validación (pedido facturable, total que cuadra con las líneas, receptor que SUNAT aceptaría) ocurre **antes** de gastar un correlativo; el delivery se factura como una línea; las líneas a precio 0 (composición de un combo, catering cotizado aparte) no se facturan; el correo del receptor se manda a Mifact **solo si se indica** (podría disparar un envío real); la llamada a Mifact siempre va **fuera** de cualquier transacción; el token no se guarda en la base ni sale en ningún error o respuesta (probado). Si Mifact **rechaza** un documento por validación, su número queda gastado (hueco en la numeración): decidir con el contador si se prefiere reutilizarlo.

**Cómo correrlo** (todo local, con datos ficticios; `.env.mifact-demo` NO está en git y apunta a la base local): `pnpm --filter @bakebrothers/api mifact:demo` (recorrido completo contra el demo: emitir, estado, PDF, anular y, si se define `MIFACT_DEMO_CORREO`, correo) `pnpm --filter @bakebrothers/api mifact:correo -- --comprobante FHL2-00000001 --correo <dirección>` (manda por correo un comprobante del demo; la dirección es siempre un argumento explícito, Mifact envía un correo REAL) y `pnpm --filter @bakebrothers/api test:mifact-demo` (3 pruebas de contrato contra el demo real; emiten documentos nuevos). Se niegan a correr si la base no es local o si algún emisor apunta a producción. Los PDF y el resumen quedan en `BakeBrothers-datos-privados\mifact-demo\` (fuera de git).

**Comprobantes reales emitidos en el demo (RUC de pruebas 20100100100)** — recorrido de `mifact:demo`, de pedidos de Bake OS: (⚠ los comprobantes de este primer recorrido se emitieron con receptores copiados de los ejemplos de la documentación de Mifact —p. ej. «OSYS COMPANY SAC», por eso el correo de prueba saludaba a ese nombre—; eso ya no es posible, ver más abajo) **boleta `BBK2-00000001`** (pedido BB-3182, S/ 41.70, Baker Brothers, aceptada), **factura `FHL2-00000001`** (BB-3183, S/ 83.40, Hermanos Loarte, aceptada, receptor RUC 20601847834) y **boleta `BBK2-00000002`** (BB-3184, delivery, S/ 19.90, **anulación solicitada**). Además, las pruebas automáticas de contrato dejaron `BBK2-00000003…08` y `FHL2-00000002…03` (algunas anuladas a propósito; `BBK2-00000004` simula un documento «de otro sistema»), y las sondas manuales previas `BBK1-00000001` (boleta aceptada) y `FBK1-00000001` (factura con baja solicitada). Series del demo: `BBK2`/`FBK2` (Baker Brothers) y `BHL2`/`FHL2` (Hermanos Loarte).

**Correo (paso 5):** `SendMailInvoice` recibe el serie-correlativo, la fecha de emisión y la dirección (`TXT_CORREO_ENVIO`) y responde sin errores; el servicio guarda a quién se mandó y cuándo (`correo_enviado_a/en`). Mifact manda el correo desde su sistema, con el PDF y el XML adjuntos según su documentación.

**Pruebas:** dominio 437 (14 nuevas, también con `TZ=America/Lima` y `Asia/Tokyo`); API 680 pasan / 84 saltadas / 0 fallos, con 53 nuevas sin red — `mifact.test.ts` (13: configuración, cliente, JSON), `comprobantes.test.ts` (34, contra Postgres real y un simulador de Mifact que reproduce lo observado: validaciones previas, numeración, concurrencia, respuesta perdida, estados, PDF, anulación, correo, token) y `dashboardComprobantes.test.ts` (8, con las rutas nuevas de facturación) — más 3 de contrato en vivo (`mifactDemoLive.test.ts`, apagadas por defecto). Se comprobó que las pruebas detectan fallos rompiendo a propósito dos reglas clave.

**Pendiente antes de producción:** **OK para aplicar la 0053 al Supabase real** (y antes del Redeploy de la API); del cliente/Mifact: **token de producción**, **series de producción (las confirma Mifact; NO asumir BBK2/FBK2/BHL2/FHL2, que son solo del demo)**, plantilla de PDF de producción (y si se prefiere ticket de 80 mm), cómo reportan las boletas a SUNAT (resumen diario) y los datos fiscales de cada emisor (ver más abajo: ubigeo y dirección de Santa Marina sin confirmar); cargar las variables en Coolify; activar `VITE_MIFACT_ACTIVO` solo con el token de producción listo. El correo de `SendMailInvoice` **sí llegó** (la factura `FHL2-00000001`, 2026-11-17).

#### Mifact en el pedido: botón «Emitir», receptor del cliente y numeración de migraciones (2026-11-17)

- **Numeración de migraciones — quién va primero.** La rama `feature/respuestas-automaticas-instagram` ya tiene `0052_respuestas_automaticas_instagram.sql` (solo en `origin`, sin mergear). La de Mifact se renumeró a **`0053_comprobantes_mifact.sql`**. **Orden de aplicación: primero la 0052 (Instagram), después la 0053 (Mifact)**; si Mifact sale antes a producción, igual se aplica con ese número y la 0052 pendiente se aplica cuando su rama se mergee (no hay dependencia entre ambas). Quien mergee segunda: volver a mirar `ls apps/api/migrations` por si apareció otro número. La 0053 también agrega a `customers` `ruc`, `razon_social` y `direccion_fiscal`.
- **El receptor (nombre o razón social, DNI/RUC y correo) sale SIEMPRE del cliente del pedido.** La ruta `POST /api/dashboard/comprobantes` ya no acepta `receptor` (400 si llega, aunque sea el de un ejemplo de Mifact): el servidor lo arma con `receptorDelCliente` a partir de `customers` (razón social si la tiene, si no el nombre —solo si está confirmado—; documento: RUC para factura, DNI para boleta; correo). Sin documento una boleta solo vale hasta S/ 700 (`CLIENTE SIN NOMBRE`); una factura exige RUC válido. **Guarda de datos de ejemplo:** `packages/domain/src/datosEjemploMifact.ts` lista los datos de los ejemplos de la documentación de Mifact (RUC/DNI, correos, razones sociales como «OSYS COMPANY SAC», direcciones); `resolverReceptor` los rechaza (`DATOS_DE_EJEMPLO`) y `PUT /clientes/:id/facturacion` también. **Test que falla si aparece un dato de ejemplo en el JSON enviado:** `apps/api/test/comprobantesSinDatosDeEjemplo.test.ts` (9) — recorre TODO lo que se manda a Mifact (SendInvoice, GetInvoice, SendMailInvoice, LowInvoice), compara el receptor con el cliente del pedido y escanea el código fuente en busca de esos valores. Las pruebas y el recorrido `mifact:demo` usan datos ficticios propios (DNI `12345678`, RUC `20123456786`).
- **Cuándo se emite:** por ahora **a mano**, con un botón **«Comprobante»** dentro de cada pedido (`apps/admin/src/components/FacturacionPedido.jsx`, en la tarjeta de celular y en la fila de la tabla). Aparece solo para **administración** (en este sistema quien confirma pagos es administración: la API de comprobantes es solo-admin; si algún día hace falta un perfil «pagos», hay que agregarlo en `usuarios_dashboard`, `soloAdmin` y `FacturacionPedido`), con **`VITE_MIFACT_ACTIVO=true`** y solo en ventas firmes (confirmado, pagado, en producción, listo o despachado; no «Por pagar» ni anulado). Desplegado: «Emitir boleta» / «Emitir factura» (la factura solo si el cliente tiene RUC; si falta, se explica y hay un editor para completar RUC, razón social, dirección fiscal, DNI y correo del cliente), con **confirmación** que dice monto, a nombre de quién y con qué razón social; muestra el estado de SUNAT, **Ver PDF**, **Actualizar estado**, **Reintentar envío** (si quedó pendiente) y **Anular** (pide un motivo y confirmación). La razón social se elige sola por local (`entidadDeCobro`). Mifact sigue oculto sin esa variable.
- **Emisión automática al confirmar el pago: NO construida.** Solo queda reservada la variable `MIFACT_EMISION_AUTOMATICA=false` (documentada en `apps/api/.env.example`); **ningún código la lee**.
- **Política de huecos (decidida):** nunca se reutiliza un número que pudo llegar a Mifact; si se pierde la respuesta se **adopta** (se consulta el estado) o se **reintenta con el mismo número**; un número que Mifact rechazó por validación queda gastado.
- **Datos fiscales de los emisores (consulta pública del padrón de SUNAT, vía un espejo; sin confirmar por el cliente):** Corporación Hermanos Loarte S.A.C. — RUC `20605451005`, activo y habido; domicilio fiscal «ALM. LOS HORIZONTES NRO. 820 URB. LOS CEDROS DE VILLA, CHORRILLOS, LIMA». Baker Brothers E.I.R.L. — RUC `20612010880`, activo y habido; **su domicilio fiscal también figura en esa misma dirección de Cedros** (no en Santa Marina). **Ubigeo: no sale en esa consulta**; Chorrillos es `150108` (INEI) pero queda por confirmar. El portal oficial de SUNAT pide captcha y no se automatizó. Ninguno de estos valores está cargado en ninguna variable: solo se cargan con el OK del cliente.
- **Confirmado por el cliente (2026-11-17):** ubigeo **`150108`** (Chorrillos) para los dos emisores. **Siguen pendientes de confirmar con Mifact**: los domicilios fiscales (tal como salieron de la consulta de SUNAT) y el **código de establecimiento (anexo) de Santa Marina** (el cliente le preguntó a Mifact). Cuando Mifact responda, el cliente pasa tokens, series y códigos de anexo; hasta entonces **no se mergea ni se aplica la 0053**.
- **Código de establecimiento por local (preparado, sin valores):** además de `MIFACT_<EMISOR>_CODIGO_ANEXO` (el del emisor; también lo usa un delivery sin local), `leerConfigEmisor(emisor, env, local)` lee `MIFACT_<EMISOR>_CODIGO_ANEXO_<LOCAL>` (p. ej. `MIFACT_BAKER_BROTHERS_CODIGO_ANEXO_SANTA_MARINA`, `MIFACT_HERMANOS_LOARTE_CODIGO_ANEXO_CEDROS`; el sufijo es el nombre de la sede en mayúsculas, sin tildes, con `_`) y gana cuando el pedido es de ese local; se usa en el `COD_ANEXO_EMIS` del documento (el comprobante ya emitido conserva el suyo en su JSON). Un código mal formado se reporta con el nombre de su variable. Tests en `mifact.test.ts`.
- **Regla de trabajo del cliente: en bases de datos NUNCA `drop table`** (ni en bases locales de prueba): usar `alter` o una base nueva.
- **Error mío, corregido:** al reaplicar la migración renumerada en la base local de evidencias (`bb_mifact_evidencia`) usé `drop table comprobantes` en vez de `alter`, así que se perdieron las filas de esa base local. Los PDF de `BakeBrothers-datos-privados\mifact-demo\`, `resumen-demo.json` y los documentos en el portal demo de Mifact siguen intactos. No afectó ningún Supabase.

### Unidades de negocio, porcionado y gestión del equipo (2026-11-20 → 24) — rama `feature/unidades-porcionado-equipo`
El dueño pidió tres cosas; plan aprobado por Mathias (migraciones **0056, 0057, 0058**: la 0052/0053 viven en otras ramas). **1. Equipo (0056): en `main` y aplicada al Supabase real desde el 2026-11-20.** **2. Porcionado (0057) y 3. Unidades (0058): construidos y probados; migraciones 0057 y 0058 APLICADAS al Supabase real el 2026-11-24 (con el conector, registradas en el historial) y verificadas: las 6 reglas de porcionado (torta-chocolate-manjar, torta-carrot-cake, torta-red-velvet, pie-manzana, pie-limon = 12; crema-volteada = 10; ninguna sobre tamaños mini), las dos unidades (Calle `regresa_a_stock = true`, Mayoristas `false`), `precios_internos`, historial, salidas y pagos en 0 filas, RLS activa y solo `app_api` con permisos en las tablas de Unidades/porcionados (el panel solo lee las reglas, y solo Administración las escribe). Código mergeado a `main` tras el OK de Mathias; falta el Redeploy de la API y activar «Encargado» en `caja.cedros` y `caja.santamarina` cuando existan.**
1. **Equipo (0056) — HECHO en la rama.** Pantalla `/equipo` (solo Administración): crear cuentas con usuario + contraseña definida por el administrador (correo interno `usuario@equipo.bakebrothers.pe`, ya confirmado, sin correos), editar perfiles/local/avisos/Encargado, cambiar contraseña, desactivar y reactivar (nunca borrar), historial de auditoría. Login por «usuario o correo». Detalle y reglas en `docs/perfiles-equipo.md`. Lo no obvio: (a) **desactivar corta el acceso al instante en los datos** — `usuarios_dashboard_propio` y las funciones de acceso de la 0054 exigen `activo` (las políticas inline leen la tabla a través de esa política, por eso no hubo que reescribirlas); además se bloquea el ingreso en Auth; (b) la auditoría la escribe un **trigger** (con el actor que fija la API vía `set_config('app.actor_id')`), no el código; (c) la guardia «siempre un administrador activo / nadie se quita Administración» vive en un trigger cuyo nombre empieza con `z` para correr DESPUÉS del que deriva `rol`; (d) la **llave de servicio** (`SUPABASE_SERVICE_ROLE_KEY`, y `SUPABASE_URL` opcional) solo se usa en `apps/api/src/auth/supabaseAdmin.ts` con `fetch` (sin librería nueva), detrás de `soloAdmin`; sin ella Equipo lista pero crear/cambiar da 503. **Supabase acepta el dominio `equipo.bakebrothers.pe`** (probado por el cliente). Tests: `equipoApi` (32), `rlsEquipo` (11, roles reales), `supabaseAdmin` (7), dominio `cuentasEquipo` y `auditoriaEquipo`. Pendiente: aplicar la 0056 al Supabase real, cargar la variable en Coolify, Redeploy y crear las 6 cuentas desde la pantalla (Sara con su correo real `sara.leon@bakebrothers.pe`, Administración; Caja Santa Marina y las demás con usuario).
2. **Porcionado (0057) — HECHO en la rama.** «Porcionar» en Stock: resta enteras y suma porciones según la regla del producto (`porcionado_reglas`: tamaño entero → tamaño porción → porciones; editable solo por Administración desde Catálogo, nunca se borra, se apaga). **Datos iniciales cargados por la migración (confirmados por el dueño):** Familiar → Individual = **12** porciones en Torta de Chocolate (`torta-chocolate-manjar`), Carrot Cake, Red Velvet, Pie de Manzana y Pie de Limón, y **10** en Crema Volteada; **las tortas mini NO llevan regla** (se venden siempre enteras: sin regla no aparece el botón, y el editor ni las ofrece como tamaño a porcionar). Todos esos productos tienen su tamaño Individual (la migración se detiene con error si falta, no inventa tamaños). Quién puede: **Administración (sin ser Encargado)** y las cuentas de Caja marcadas **Encargado** (`usuarios_dashboard.es_encargado`, 0056); a quien no puede ni se le muestra el botón y la API lo rechaza (`SOLO_ENCARGADOS`). La API (`POST /api/dashboard/stock/porcionar`) lo hace en UNA transacción con las filas de stock bloqueadas, y **solo descuenta donde hay conteo** (lógica pura en `packages/domain/src/porcionado.ts`, la misma que usa la vista previa del panel): las enteras tienen que tener conteo y alcanzar; la fila de porciones puede no existir (se crea) pero si existe tiene que llevar conteo. El local sale de la cuenta (una encargada solo porciona en el suyo; Administración elige). Historial en `porcionados` (quién, cuándo, cuánto, copia de nombres y rendimiento; inmutable salvo la reversión, que solo puede hacer Administración con `POST /api/dashboard/porcionados/:id/revertir`: devuelve las enteras y quita las porciones, y se bloquea diciendo cuántas faltan si ya no están). **Pendiente del dueño:** marcar como Encargado a `caja.cedros` y `caja.santamarina` cuando existan (hoy no existen; en Equipo es el interruptor «Encargado» al crearlas, o `update usuarios_dashboard set es_encargado = true where usuario in ('caja.cedros','caja.santamarina')`). Tests: dominio `porcionado` (12), API `porcionadoApi` (22, con el rol real de la API, incluida la carrera de dos personas porcionando a la vez) y `rlsPorcionado` (4, roles reales).
3. **Unidades de negocio y precios internos (0058) — HECHO en la rama.** Unidades **Calle** (`regresa_a_stock = true`, decisión del dueño) y **Mayoristas** (`false`: se producen contra su orden, NO descuentan vitrina). **La lista de precios internos nace VACÍA** (precios aún sin confirmar; se sabe empanada S/ 3 y alfajor S/ 8 para Calle, pero no se cargaron): se carga desde Unidades → Precios (solo Administración), cada cambio queda en `precios_internos_historial`. **«Salida a calle»** (Administración y Órdenes): `planificada` el día anterior (entra a la hoja de producción como demanda por pedido, en `planProduccionDia.ts`) → «Confirmar que salió» con las cantidades reales (descuenta el stock del local de origen **solo donde hay conteo, nunca bloquea**: deja 0 y avisa; congela el precio interno de ese momento) → «Anotar lo que volvió» (regresa al stock donde hay conteo). También se puede registrar directo lo que ya salió. Una salida que ya salió no se edita ni se anula (se corrige con la devolución). **Reporte (solo Administración, por DÍA por defecto):** cantidades, valor a precio interno, pagos y saldo por día, con saldo acumulado y saldo anterior al rango; los pagos se anulan, no se borran. **No hay porcentajes de reparto ni cálculo de sueldos** (decisión del dueño). Un producto sin precio interno no se valora como 0 en silencio: sale como «línea sin precio» y se valora con el precio vigente cuando se carga. Las órdenes de mayoristas se valorizan al precio de la unidad Mayoristas (un trigger congela `order_items.precio_interno` al crear cada línea; sin precio cargado queda vacío). **Métricas y Resumen ya no cuentan las órdenes de mayoristas como venta al público** (las 4 funciones SQL de Métricas llevan `o.canal <> 'mayorista'`; Resumen filtra `canal <> 'mayorista'`): esto cambia las cifras anteriores (antes sumaban como pedidos de S/ 0 y bajaban el ticket promedio) y por eso Métricas muestra una **nota visible** que lo explica más una tarjeta aparte de «Transferencias internas». El test viejo `clientesInternos` que usaba un pedido `canal='mayorista'` como «venta de un cliente normal» se cambió a `whatsapp`. Acceso: pantalla `/unidades` (Órdenes ve solo Salidas; Administración ve Salidas, Reporte y Precios); todo por la API (`routes/dashboardUnidades.ts`), las tablas no tienen ningún permiso para el panel. Tests: `unidadesApi` (20, rol real de la API: permisos por ruta, precios con historial, ciclo planificada→salió→volvió, stock, plan de producción, reporte con saldo acumulado/anterior, órdenes de mayoristas, Métricas).

### Panel: «Control Tower» dentro del Resumen y «Mifact» dentro de Catálogo (2026-11-25) — en `main` (mergeada y publicada el 2026-11-26, con OK de Mathias)
Solo frontend (`apps/admin`): sin migración, sin cambios en la API ni en Coolify. Los textos más viejos de este archivo que hablan del menú «Control Tower» o «Mifact» son historia.
- **Control Tower → Resumen.** Las dos pantallas eran solo de Administración y usaban las mismas alertas (`AlertasContext`), así que se fundieron: la tarjeta **«Hoy · prioridades»** (`components/bakeos/TarjetaAlertas.jsx`) va **arriba de los números** del Resumen y muestra **todas** las alertas (pedidos para hoy sin empezar, conversaciones escaladas, pagos por confirmar, pagados sin empezar, combos por revisar y agotados; los agotados muestran 5 y el resto se abre con «Ver los N agotados»). El **contador rojo** del menú pasó de «Control Tower» a «Resumen». Se borró `pages/ControlTower.jsx`; `/control-tower` redirige a `/resumen` y el aviso de la pantalla Avisos apunta al Resumen.
- **Mifact → pestaña de Catálogo.** El importador (`pages/Mifact.jsx`) ahora es `components/catalogo/ImportarMifact.jsx`, la pestaña **«Códigos de Mifact»** de Catálogo; `/mifact` redirige a `/catalogo`. Se separó la variable en dos: **`VITE_MIFACT_ACTIVO`** queda solo para el botón «Comprobante» de los pedidos y **`VITE_MIFACT_IMPORTADOR`** (nueva, apagada por defecto) muestra la pestaña. Con la segunda apagada Catálogo solo tiene Productos, Combos y Catering.
- **Verificación:** build del panel y dominio (474 tests) en verde; capturas a 375 y 1280 px con un cliente de datos falso (arnés temporal, ya borrado): tarjeta con 13 alertas y el contador en «Resumen», «Ver los 7 agotados» abre y cierra, estado «Todo en orden» sin alertas, las dos redirecciones, el menú sin «Control Tower» ni «Mifact», y la pestaña de Mifact presente con la variable encendida y ausente apagada. Sin desborde horizontal a 375 px.
- **Hallazgo (corrige algo que dije antes):** los comprobantes **no usan** `mifact_codigos`. En `services/comprobantes.ts` el código de cada línea (`COD_ITEM`) sale del `slug` de nuestro producto (o `COMBO`, `CATERING`, `DELIVERY`). Hoy los códigos que guarda el importador no alimentan ninguna emisión.
- **PENDIENTE (anotado, sin hacer): la tabla de códigos de Mifact debe identificarse por empresa y no solo por almacén.** Hoy `mifact_codigos` (0033) es única por `codigo` (global), por (`product_id`, `almacen`) y por (`product_size_id`, `almacen`), y la 0055 cargó 80 códigos de Cedros (Corporación Hermanos Loarte) con el almacén tal cual el archivo. Las dos empresas tienen su propio catálogo en Mifact: el mismo producto puede tener códigos distintos y el mismo código puede repetirse entre empresas, y el índice único global lo rechazaría. Plan (migración nueva: la **0059** la tomó «efectivo» (ver «Pago en Nuevo pedido»), esta pasa a ser la **0060**; **va a la base real: necesita OK de Mathias**): (1) columna `emisor text not null` con `check` en (`baker_brothers`, `hermanos_loarte`); las 80 filas existentes pasan a `hermanos_loarte`; (2) crear los índices únicos nuevos (`emisor`+`codigo`, `emisor`+`product_id`+`almacen`, `emisor`+`product_size_id`+`almacen`) y recién después quitar los tres viejos (un `drop index` está permitido por la regla fija: no borra datos); (3) `services/mifactCodigos.ts` recibe el `emisor` y filtra por él al leer y al guardar; (4) el importador pide **«¿De qué empresa es este Excel?»** (obligatorio) antes de guardar; (5) tests: guardar el mismo código en las dos empresas, no pisar el de otra, y las 80 filas migradas siguen leyéndose. Orden: migración → Redeploy de la API → recién entonces encender `VITE_MIFACT_IMPORTADOR`. Si más adelante se quiere que los comprobantes lleven el código de Mifact en vez del `slug`, es otro cambio aparte (usar el código del emisor del pedido).

### Analítica de la landing: Google Tag Manager (2026-11-25) — en `main` (mergeada y publicada el 2026-11-25)
> **Regla del cliente (2026-11-25): para la landing (`apps/web`) no hace falta crear ramas; se trabaja directo en `main`** (siempre sin tocar el panel ni la API). El panel y la API siguen con rama y OK.
Solo `apps/web` (la landing). **El panel (`apps/admin`) NO lleva analítica a propósito**: tiene datos de clientes y pedidos.
- **Contenedor `GTM-TQQGD3V9`** (público, va en `apps/web/index.html`). Se verificó que está publicado: trae un destino de GA4 con id de medición `G-J17WDZ3EQ4` y las funciones de medición mejorada (vistas de página, scroll, clics de salida, descargas, búsqueda en el sitio, video, formularios). Qué etiquetas hay y cuándo se disparan se administra en tagmanager.google.com, no en el código.
- **El código pegado por el cliente estaba incompleto.** Cargaba `gtm.js` pero nunca publicaba el evento `gtm.start`/`gtm.js`, que es el que dispara las etiquetas de «todas las páginas»; y `gtag()` es del otro método (gtag.js con un id `G-`), no se usa con un contenedor GTM. Se puso el fragmento oficial de GTM.
- **Solo carga en el sitio publicado** (`bakebrothers.pe` y `www.bakebrothers.pe`; probado: no carga en localhost, en `*.vercel.app`, en `bake-brothers.com` ni en el panel): así las visitas de prueba y las vistas previas no ensucian las estadísticas. El `dataLayer` se crea siempre. Sin el `<noscript>` de GTM: el sitio es una app de JavaScript, sin JavaScript no muestra nada. `public/404.html` tampoco lleva GTM.
- **Evento propio `whatsapp_click`** (`src/utils/analitica.js`, arranca en `main.jsx`): reenvía al `dataLayer` el CustomEvent que ya disparaba `components/landing/WhatsAppCTA.jsx` —por ahí pasan los 8 botones de Menú, el del encabezado, el flotante, el del inicio y el del cierre— con `producto` (el slug del producto o de la sección). Es el objetivo del sitio. **En GTM hace falta** un activador «Evento personalizado» = `whatsapp_click`, una etiqueta de evento de GA4 con el parámetro `producto` (variable de capa de datos) y marcarlo como evento clave en GA4; sin eso el evento llega al `dataLayer` pero no a Google Analytics.
- **Vistas de página al navegar dentro del sitio** (Inicio/Menú/Locales/Privacidad, es una SPA): dependen de que la medición mejorada del flujo de GA4 tenga activado «Cambios de página según el historial del navegador». No se agregó ningún evento propio de vista de página para no contar doble; si en Tiempo real de GA4 solo aparece la primera página de cada visita, hay que activar esa opción (o agregar el evento).
- **Aviso de cookies (mismo día):** `components/landing/AvisoCookies.jsx` (montado en `pages/Layout.jsx`) y `utils/consentimiento.js`. Aparece a los 1.4 s si la persona no eligió; dos botones del mismo peso, «Solo necesarias» y «Aceptar», más «Más información» (a `/privacidad`); la elección se guarda en `localStorage` (`bb_cookies`) y se puede cambiar desde «Preferencias de cookies» en el pie. Está conectado al **Consent Mode de Google**: `index.html` publica `consent default = denied` (analítica y publicidad) ANTES de cargar GTM, y «Aceptar» manda `analytics_storage = granted`; la publicidad nunca se activa. Al rechazar, o al cambiar de «aceptadas» a «solo necesarias», se borran las cookies `_ga*`/`_gid` que hubieran quedado. Con «Solo necesarias» el contenedor de GTM igual carga: las etiquetas de Google que respetan el consentimiento envían señales básicas sin cookies (modo avanzado). **Si el cliente quiere bloqueo total sin consentimiento, se configura en GTM** (en la etiqueta de GA4, «Requerir consentimiento adicional» = `analytics_storage`); no se hace por código. Diseño: tarjeta crema con el ícono naranja decorativo, título en Fredoka, botones tinta/blanco (el naranja no se usa para texto por el contraste); **barra de TODO el ancho** pegada abajo (el contenido se alinea con `page-container`; en celular, esquinas superiores redondeadas y margen seguro del iPhone; desde `sm`, texto a la izquierda y botones a la derecha). Mientras está en pantalla publica su alto en la variable CSS `--aviso-cookies-alto` y el botón flotante de WhatsApp se sube esa altura (`WhatsAppFloatButton.jsx`) para que la barra no lo tape. El título del aviso es un `<p>`, no un `<h2>`, para que no entre en el esquema de títulos ni en el SEO de cada página.
- **Política de privacidad:** `pages/Privacidad.jsx` ganó la sección «Cookies y estadísticas del sitio web» y Google en la lista de proveedores; fecha de actualización 25-nov-2026. **Es un borrador que el cliente debe revisar** (es texto legal del negocio).
- **Verificado:** build; el bloque (con el consentimiento) sale en las 4 rutas (`/`, `/menu`, `/locales`, `/privacidad`) sin tocar su canonical ni su SEO; en local, 0 pedidos a Google, un clic de WhatsApp deja `{event: 'whatsapp_click', producto: 'alfajor-manjar'}` en el `dataLayer`, y el aviso se probó entero: primera visita (aparece y el `dataLayer` arranca con `consent default denied`), Aceptar (`update granted`, no vuelve a salir al recargar y el `update granted` se publica solo), reabrir desde el pie, Solo necesarias (`update denied` y las cookies `_ga`/`_ga_*` borradas, otra cookie intacta), sin errores de consola y sin desborde a 375, 640 y 1280 px. **No verificado:** que lleguen datos a GA4 (solo se puede con el sitio publicado: Tiempo real de GA4 o Tag Assistant).


### Boletas en proceso: nota en el panel y actualización automática (2026-11-26) — en `main` (mergeada el 2026-11-26)
Las boletas llegan a SUNAT por el **resumen diario**: Mifact las deja «En proceso» (101) y las pasa a «Aceptado» (102) en la madrugada siguiente. Hasta hoy había que pulsar «Actualizar estado» a mano. Sin migración.
- **Nota en el panel** (`FacturacionPedido.jsx`, regla pura `notaEstadoComprobante` en el dominio): una boleta «En proceso» emitida hoy dice que SUNAT la confirma en la madrugada y se actualizará sola; si es de un día anterior dice que sigue esperando y que, pasados 2 días, se avise a Mifact; una baja solicitada explica que se confirma al terminar el día. Los demás estados no llevan nota.
- **Actualización automática** (`apps/api/src/mifact/actualizacionAutomatica.ts`, arranca en `server.ts`): cada 30 min (la primera vuelta a los 2 min de arrancar) llama a `actualizarEstadosPendientes` (`services/comprobantes.ts`), que consulta a Mifact —con la misma `consultarEstado` del botón— los comprobantes `en_proceso` con `fecha_emision` anterior a hoy (hora de Lima) y los `anulacion_solicitada` de días anteriores. Nunca toca lo de hoy, ni un `pendiente_envio` (un reintento puede gastar un número: lo decide una persona), ni estados finales o con error. Tope de 50 por vuelta, de a uno, sin reconsultar uno consultado hace menos de 60 min; un fallo (Mifact sin respuesta, entorno distinto…) solo queda en el log y no corta a los demás; una vuelta no se pisa con la anterior. **Se apaga con `MIFACT_ACTUALIZACION_AUTOMATICA=false`** (viene encendida; sin comprobantes o sin Mifact configurado no hace nada). El botón «Actualizar estado» sigue funcionando.
- **Pruebas** (base local, simulador de Mifact): 8 en `comprobantes.test.ts` («actualización automática de estados») y `actualizacionAutomatica.test.ts` (3), más 4 del dominio. API 864 pasan / 84 saltadas, dominio 478. **Para que rija hace falta el Redeploy de `apps/api` en Coolify** (verificar con `/health`); la nota del panel sale con el deploy de Vercel.
- **No construido (opcional, a pedido):** alerta en el Resumen para boletas con más de 2 días sin respuesta.

### Pago en Nuevo pedido: «Pagado» y «Efectivo» (2026-11-26) — en `main` (mergeada el 2026-11-26); migración **0059 aplicada al Supabase real** el 2026-11-26 (registrada como `metodo_pago_efectivo`)
- **Pantalla:** el selector de medio de pago solo aparece si se marca «Pagado» («¿Con qué pagó?»: Yape, Plin, Transferencia, Tarjeta y **Efectivo**). Sin marcar dice «se cobra al recoger».
- **Regla del servidor** (`crearPedidoDashboard`, ruta `POST /api/dashboard/orders`): sin `yaPago` el pedido nace «Confirmado» y se guarda siempre como `contraentrega` (paga al recoger), aunque el navegador mande otro medio; con `yaPago` hay que mandar el medio y no puede ser `contraentrega` (400). Antes se guardaba siempre un medio (Yape por defecto) aunque nadie hubiera pagado.
- **Alcance:** solo el Nuevo pedido del panel. El bot y `POST /api/orders` no cambian (no usan «efectivo»). El comprobante en PDF imprime el medio con su nombre («Efectivo», «Paga al recoger») y la hoja de agendados dice EFECTIVO.
- **Migración 0059** (`0059_metodo_pago_efectivo.sql`): reemplaza el check `orders_metodo_pago_check` para admitir `efectivo`; ninguna fila cambia. Con la 0059 ya aplicada, falta el **Redeploy de la API** (el panel sale solo con Vercel; si el panel saliera antes que la API, «Efectivo» daría error de validación).
- **Pruebas:** `nuevoPedidoPago.test.ts` (11) con las rutas reales; API 864 pasan / 84 saltadas, dominio 474.

### Alerta de boletas sin respuesta, avisos de pedidos nuevos y migración del número con portafolio nuevo (2026-11-26) — en `main` (mergeada el 2026-11-26 con OK del dueño)
Aprobado por el dueño (en rama, con capturas a 375 px). Sin migración. Los avisos de pedidos del bot de cualquier día se **dejan así** (decisión del dueño).
- **Alerta en el Resumen** (`TarjetaAlertas`, regla pura en `packages/domain/src/alertas.ts`): una boleta/factura que sigue esperando a Mifact/SUNAT (`pendiente_envio`, `en_proceso` o `anulacion_solicitada`) **más de 2 días** (`DIAS_SIN_RESPUESTA_COMPROBANTE`) sale como una fila («B002-… lleva N días sin respuesta de SUNAT · avisa a Mifact»), la más antigua primero, y suma al contador rojo de «Resumen». Los comprobantes no se leen por Supabase (no tienen permisos para el panel): salen de la API, `GET /api/dashboard/comprobantes/sin-respuesta` (solo Administración); solo se consulta con `VITE_MIFACT_ACTIVO`, y si la API falla el resto de las alertas se muestra igual. Probado: dominio (4 tests nuevos), ruta (borde de 2 días, orden, solo Administración) y captura a 375 px sin desborde.
- **Avisos de pedidos nuevos:** ya existían `orden_nueva` (Nuevo pedido, órdenes de mayoristas y Rappi), `pedido_nuevo` (bot) y `pago_reportado` (captura de pago), todos respetando `avisa_ordenes` / `avisa_pagos` (`usuario_recibe_aviso`, 0054). Lo que cambió: el bot ahora avisa **todo** pedido que registra (antes solo los «para hoy»; el título dice «Pedido para hoy» o «Pedido nuevo»), el push de `pedido_nuevo` abre Pedidos, y un pedido o un pago ya no comparten la etiqueta del push con el mensaje de su conversación (antes la notificación del pedido reemplazaba a la del mensaje).
- **CORS limpiado (con OK del dueño, 2026-11-26):** `apps/api/src/app.ts` ya no permite `bake-brothers.com`, `www.bake-brothers.com`, `dashboard.bake-brothers.com`, `bake-brothers-admin.vercel.app` ni el alias de rama de la landing en Vercel; quedan los tres dominios de `bakebrothers.pe`, `localhost` (5173 y 5174) y el patrón de vistas previas del panel (`security.test.ts` verifica que los viejos ya NO pasan). Necesita Redeploy de la API. Verificado antes el 26-nov: `dashboard.bake-brothers.com` y `bake-brothers-admin.vercel.app` redirigen (307) a `dashboard.bakebrothers.pe`; `bake-brothers.com` y `www.bake-brothers.com` redirigen (308) a `www.bakebrothers.pe`; `bake-brothers.vercel.app` ya da 404.
- **`docs/migracion-numero.md` reescrito** para un portafolio comercial nuevo (el anterior fue hackeado): parte 1 = qué crea el dueño en Meta y en qué orden (11 pasos con comprobación: asegurar la cuenta personal, portafolio, 2FA obligatorio, dominio y verificación del negocio, app, método de pago, usuario del sistema y token, variables y Redeploy, webhook, plantillas, SIM/PIN), parte 2 = qué hace Claude Code y cuándo, y la checklist de la noche. Hallazgos al preparar: nada del portafolio anterior dejó rastro en la base (0 conexiones, 0 mensajes y 0 eventos de Meta; el webhook responde 503 sin firma); hay que **cambiar `META_VERIFY_TOKEN`** y usar el **secreto de la app nueva**; el bot arranca apagado. **Razón social del portafolio: BAKER BROTHERS E.I.R.L.** (RUC 20612010880; el dueño lo confirma con Javier) y nombre visible «Bake Brothers» (riesgo: el nombre legal lleva «Baker», con «r»; se propone una línea «marca de BAKER BROTHERS E.I.R.L.» en la web). **Pendiente del dueño:** averiguar si el número estuvo en el portafolio hackeado; el documento trae cómo detectarlo antes de la noche y qué hacer si estuvo y no se puede liberar (caso con soporte de Meta, no eliminar la cuenta del celular hasta que liberen, plan B con número nuevo solo para el bot).

### Cierre del 26-nov: Redeploy verificado y traspaso (2026-11-26)
`main` = `a11ca3c` en producción: `GET https://api.bake-brothers.com/health` → `{"ok":true,"commit":"a11ca3c"}`; CORS permite `dashboard.bakebrothers.pe` y `www.bakebrothers.pe` y ya no `dashboard.bake-brothers.com`, `bake-brothers-admin.vercel.app`, `www.bake-brothers.com` ni `bake-brothers.com`; `GET /api/dashboard/comprobantes/sin-respuesta` responde 401 sin sesión. **Resumen del tramo, errores corregidos, pendientes en orden y cómo seguir desde otro equipo: `docs/estado-del-proyecto-2026-11-26.md`** (empezar por ahí). **Siguiente al hablar con el dueño:** (1) verificar en la base, solo lectura, que BB-2500 y BB-2501 estén `aceptado` / 102; (2) ajustar `docs/migracion-numero.md` según si el número estuvo en el portafolio hackeado; (3) si aprueba la línea «marca de BAKER BROTHERS E.I.R.L.», agregarla al pie y a `/privacidad` de la landing (directo a `main`). En espera: migración 0060 y pruebas con Claude real.

### Traspaso completo para una sesión nueva (2026-11-26)
Para retomar el trabajo con todo el contexto: leer primero `docs/CONTEXTO-Y-PENDIENTES.md` (visión completa, decisiones, estado de producción y TODOS los pendientes, incluidos los que están en stand by: línea «marca de …» en la landing —ya publicada el 2-dic con CORPORACION HERMANOS LOARTE S.A.C.—, migración 0060 y pruebas con Claude real), y después `docs/estado-del-proyecto-2026-11-26.md` y `docs/migracion-numero.md`.

### Boletas reales y mensaje a Mifact (2026-11-30)
Estado verificado en la base (solo lectura): **BB-2500** (Baker Brothers, B002-00000001) **aceptada por SUNAT (102) el 27-nov**; **BB-2501** (Hermanos Loarte, B002-00000001, S/ 9.00, emitida el 26-nov) **sigue «En proceso» (101) a los 4 días**, sin código de SUNAT, 1 solo intento de envío y sin errores; la actualización automática la consulta cada 30 min sin cambio. El portal de Mifact de Hermanos Loarte muestra 62 en proceso, 1,551 aceptados, 22 anulados y 0 rechazados en noviembre (posible retraso general del resumen diario). **El 30-nov el dueño envió un mensaje a Mifact** con la duda de BB-2501 y cuatro más (anexo de Santa Marina, plantilla de PDF de Baker Brothers, anulación de boletas con resumen diario, archivo de productos de Santa Marina); ninguna bloquea el lanzamiento. No se reenvía ni se anula nada hasta que respondan. **Al consultar `comprobantes` nunca usar `select *`** (trae el PDF y supera el límite): pedir columnas concretas. Detalle y pendientes en `docs/CONTEXTO-Y-PENDIENTES.md`.

**Respuesta de Mifact (2026-12-01):** BB-2501 escalada a su segundo nivel (soporte WhatsApp 905 535 050); el anexo y las direcciones de Santa Marina salen del portal SOL de SUNAT (no de Mifact); la plantilla de PDF de ambas empresas ahora es la de Hermanos Loarte (verificar con el primer PDF de Baker Brothers); **una boleta solo se puede anular si está ACEPTADA**; el archivo de productos de Santa Marina se descarga desde la tabla de productos del portal de Mifact. En código: `ESTADOS_ANULABLES` ya no incluye `en_proceso` y el correo usa la constante nueva `ESTADOS_ENVIABLES_POR_CORREO` (rama `fix/anular-solo-aceptada`, **mergeada a `main` el 2026-12-01**; hace falta Redeploy de la API en Coolify —verificar con `/health`— y el panel sale solo con Vercel). Mensaje de respuesta a Mifact listo para pegar: `docs/mensaje-a-mifact-respuesta-2026-12-01.md`.

### Portafolio de Meta a nombre de CORPORACION HERMANOS LOARTE S.A.C. (2026-12-02) — en `main`
**Decisión del dueño:** el portafolio comercial nuevo de Meta se verifica a nombre de **CORPORACION HERMANOS LOARTE S.A.C. (RUC 20605451005)**, **no** de BAKER BROTHERS E.I.R.L. Esto **reemplaza** todas las menciones anteriores de este archivo y de `docs/` que dicen «razón social del portafolio: BAKER BROTHERS E.I.R.L.» o «marca de BAKER BROTHERS E.I.R.L.» (las de las entradas del 26-nov, 30-nov y de los traspasos son historia). **No cambia** nada más: Santa Marina y todo delivery siguen cobrando y facturando con BAKER BROTHERS E.I.R.L. (`DATOS_PAGO`, emisor de Mifact).
- `docs/migracion-numero.md` reescrito con el nombre legal nuevo (portafolio, verificación del negocio, documentos, caso con soporte de Meta). Domicilio fiscal de Hermanos Loarte según la consulta pública de SUNAT: Alm. Los Horizontes N.° 820, Urb. Los Cedros de Villa, Chorrillos (el local de Cedros); **confirmarlo contra la ficha RUC actual antes de escribirlo en Meta**.
- **Landing (directo a `main`, aprobado):** el pie de `apps/web` (`ClosingFooter.jsx`) y «Quiénes somos» de `/privacidad` dicen «Bake Brothers es una marca de CORPORACION HERMANOS LOARTE S.A.C.» (sin RUC, texto tal como lo pidió el dueño); la política pasó a «Última actualización: 2 de diciembre de 2026». La política conserva la frase de las dos razones sociales que venden (Hermanos Loarte en Cedros, Baker Brothers E.I.R.L. en Santa Marina).
- **Pendiente del dueño:** que las biografías de Instagram y Facebook (`@bakebrothers.pe`) digan lo mismo; confirmar que el nombre legal salga igual que en la ficha RUC; averiguar si el número estuvo en el portafolio hackeado.

### Estado y cómo seguir en otro equipo (2026-12-01)
- **Producción:** `apps/api` corre `a11ca3c` (el Redeploy con la anulación corregida está pendiente); web y panel en Vercel salen solos con cada push a `main`. Supabase real con las migraciones 0001→0059 (la 0060, códigos de Mifact por empresa, sigue sin escribir: espera el archivo de productos de Santa Marina).
- **Lo que dejó este tramo:** respuesta de Mifact (BB-2501 en segundo nivel, anexo de Santa Marina sale de SOL, plantilla de PDF unificada, anular solo si está aceptada, archivo de productos desde el portal), corrección de la anulación, mensaje de respuesta a Mifact. Todo está en `docs/CONTEXTO-Y-PENDIENTES.md` (empezar por ahí en una sesión nueva).
- **Qué sigue, en orden:** (1) el dueño avisa cuándo Mifact resuelva BB-2501 → verificar en la base, solo lectura y con columnas concretas, que quede `aceptado`/102; (2) el dueño revisa el portal SOL (anexo de Santa Marina) y baja el archivo de productos de Santa Marina → cargar el anexo como variable, escribir la 0060; (3) el camino crítico del lanzamiento sigue siendo la migración del número de WhatsApp (`docs/migracion-numero.md`; falta que el dueño confirme si el número estuvo en el portafolio hackeado y que Javier confirme la razón social); (4) cuentas reales del equipo y borrar la cuenta «Prueba Cedros»; (5) en stand by sin OK: línea «marca de BAKER BROTHERS E.I.R.L.» en la landing y pruebas con Claude real (sin saldo).
- **Correr los tests en un equipo nuevo:** `dominio`: `cd packages/domain && npx tsc -p . && npx vitest run` (482 tests). **API** (necesita Postgres local): arrancar Docker Desktop y el contenedor `bb-pg-sim` (puerto 55432; si no existe hay que recrearlo y aplicar las migraciones a una base nueva, nunca `drop`), y correr con `DATABASE_URL=postgres://postgres:bbtest_local@localhost:55432/bb_estado_auto` (base con migraciones hasta la 0059) `npx vitest run test/<archivo>`; los archivos van en secuencia. `pnpm` no funciona en el equipo de Mathias: usar `npx`. Reconstruir el dominio (`npx tsc -p .`) antes de compilar el panel o la API. `apps/api/.env` solo trae `ANTHROPIC_API_KEY`: no apunta a ninguna base. En esa máquina, el puerto 5432 y los contenedores `sabre-*`/`supabase_*_Odonto` son de otros proyectos: no tocarlos.

### Multimedia de WhatsApp (2026-12-09) — rama `feature/multimedia-whatsapp`, mergeada a `main` con OK
Detalle en `docs/multimedia-whatsapp/README.md`. Se reciben todos los tipos (foto, audio/nota de voz, documento, video, sticker, ubicación, contactos, botones, reacciones); lo desconocido queda como «Mensaje no soportado (tipo X)», escala y avisa — nada se descarta. El archivo se baja de Meta al llegar (`descargarArchivoWhatsApp`, tope 25 MB: más grande queda `muy_grande` y se avisa en el chat) y se guarda en el bucket PRIVADO `whatsapp-media` (`storage/whatsappMedia.ts`, REST con `SUPABASE_SERVICE_ROLE_KEY`); registro en `mensajes_media` (migración **0060**, solo `app_api`; **aplicada al Supabase real el 2026-12-09**, versión `20261209222741`, verificada: RLS, permisos solo de `app_api`, bucket privado de 25 MB sin ninguna política). Plan de Supabase confirmado: **Free** (organización Devhorses). El panel pide `GET /api/dashboard/conversaciones/:id/media/:mediaId` → URL firmada de 5 min, con los permisos de Conversaciones y del local. Con el bot encendido, audio/documento/video/no soportado pasan a una persona con respuesta fija y push (`bot/mensajesParaPersona.ts`); ubicación, contactos y botones van al bot como texto. La ventana de 24 h la abre cualquier mensaje del cliente salvo una reacción (`noAbreVentana`). Los códigos de Mifact por empresa pasan a la siguiente migración libre después de 0061–0063. **Sin `SUPABASE_SERVICE_ROLE_KEY` cada archivo queda «No se pudo guardar»** (el mensaje igual entra y avisa).

**Limpieza a los 60 días (migración 0061, estado `vencido` en `mensajes_media`; aplicada al Supabase real el 2026-12-10, versión `20261210222010`):** cada 6 h la API borra del bucket los archivos de más de `MEDIA_DIAS_RETENCION` días (60; mínimo 7), marca la fila y el historial y el chat dice «Archivo borrado por antigüedad»; `MEDIA_LIMPIEZA_AUTOMATICA=false` la apaga. La Fase 1 (flujo de caja) pasa a 0062–0064.

**Bloque 2 (rama `feature/multimedia-envio`):** enviar foto/PDF desde Conversaciones (`POST /api/dashboard/conversaciones/:id/adjunto`, mismas reglas que responder; primero Meta, después copia y anotación), estados de entrega desde los `statuses` del webhook anotados en `historial[].entrega` por wamid (todo envío guarda su wamid; nunca retrocede; el fallido gana y se muestra con su motivo, `packages/domain/src/entregaWhatsApp.ts`) y push solo a quien envió un mensaje que Meta marca fallido (por `autorId`; si fue el bot, a quien atiende conversaciones del local; sin migración), clip atenuado que explica la plantilla con la ventana cerrada, y Ajustes → Almacenamiento (solo Administración, aviso desde el 70 %; límites por `SUPABASE_PLAN`/`SUPABASE_LIMITE_STORAGE_MB`/`SUPABASE_LIMITE_BASE_MB`, por defecto Free 1 GB / 500 MB). Sin migración. Detalle en `docs/multimedia-whatsapp/README.md`.

### Conversaciones en celular como WhatsApp (2026-12-10) — en `main`
Solo panel (`apps/admin`), sin migración. Detalle y capturas antes/después (375, 430 y 1440 px, demo local) en `docs/conversaciones-celular/`. En celular el chat es pantalla completa (se oculta el menú de módulos; alto = `visualViewport` con `100dvh` de respaldo; la página no se desplaza): barra de una línea (volver, nombre/teléfono, estado, ⋮ con Tomar / Devolver al bot / Cerrar / Crear pedido / Datos del cliente en hoja desde abajo), solo los mensajes con scroll («↓ nuevos mensajes» si llega uno estando arriba), «Tomar conversación» encima del cuadro cuando espera persona, ventana de 24 h en una línea, burbujas al 75 % y foto con su proporción real (máx. 260×320). Lista compacta; escritorio a todo el ancho. En celular Enter hace salto de línea. **Mathias no usa vistas previas de Vercel: prueba en la app real después del merge.**

### Fase 1 (flujo de caja) — decisiones del negocio (2026-12-10, no volver a preguntar)
Plan en `docs/plan-flujo-caja-v2/` (fuera de git). Entregas: **A** = 7 → 1 → 4a (sin base) · **B** = 0062 + 0063 + puntos 2, 3 y 4b–e · **C** = 0064 + puntos 5, 6, 8 y 9. Migraciones escritas en la rama `feature/flujo-caja-entrega-a`; **no se aplican al Supabase real hasta que la Entrega B esté lista para probarse** (ahí se muestran finales y se pide OK).
1. **La venta descuenta el conteo desde esta fase**, solo en productos con conteo (sin conteo: disponible/agotado como siempre).
2. **Turnos de caja: apertura y cierre libres**; el número de turno es automático por local y día (1, 2, 3…).
3. **Canje: lista editable de destinos** (influencer, cortesía, degustación, reposición a cliente, otro) + texto libre solo si es «otro». **Motivo obligatorio.**
4. **Stock que no alcanza no se oculta:** si una salida es mayor que el saldo, el saldo queda en 0 pero el movimiento guarda la cantidad completa y el `faltante` (lo que salió sin stock registrado), sumable por local, día y turno para el cierre.
5. **Saldo inicial:** al aplicar la 0062 se crea un movimiento `ajuste` «saldo inicial» por cada fila de stock con conteo, y toda escritura directa a `stock` (pantalla Stock, porcionado, salidas a calle, producido) queda como movimiento.

**Estado de 0062–0064 (2026-12-10): escritas y validadas en bases locales, NO aplicadas al Supabase real.** Pruebas: `apps/api/test/fase1Migraciones.test.ts` (10) y la suite completa en una base nueva (0001→0064 sin pgvector): 948 pasan / 0 fallos. Lo que hace la base:
- *0062:* `stock_movimientos` (libro inmutable). Un trigger aplica cada movimiento a `stock.cantidad` (nunca baja de 0; lo que falte queda en `faltante`) y la vista `stock_faltantes` suma lo faltante por local, día de Lima, turno y producto. **Red de seguridad:** cualquier cambio directo de `stock.cantidad` se anota solo como `ajuste` «cambio directo en stock» (o «conteo inicial»). Así, Stock, porcionado, salidas a calle y producido ya dejan movimiento sin tocar su código; en la Entrega B se cambian para que escriban el movimiento con su tipo real (venta, porcionado, salida a calle, producción) en vez del ajuste genérico.
- *0063:* `orders.tipo_documento`/`tipo_pedido`, tabla editable `canje_destinos` (el detalle solo se pide en «Otro»), motivo obligatorio, `cobros` (se anulan, no se borran) y Métricas sin canjes.
- *0064:* `caja_turnos` (una abierta por local), con **el número de turno lo pone la base** (trigger `caja_turnos_numerar`: 1, 2, 3… por local y día de Lima; lo que mande la API se ignora), `caja_movimientos`, y cobros/movimientos de stock ligados al turno.

**Entrega A (rama `feature/flujo-caja-entrega-a`, 2026-12-11, sin merge):** sin «Acción rápida»; Órdenes guarda fecha/local/pestaña en la dirección y no pierde lo cargado al cambiarlas (aviso «Registrando para…»); marco único de hasta 1600 px (`MARCO` en `LayoutBakeOS.jsx`). **Celular:** sin menú arriba ni fila «Bake OS» — una barra fija con el nombre de la pantalla, campana y salir, y abajo una barra fija con 4 accesos según el perfil (orden `PRIORIDAD_CELULAR`) + «Más» (hoja con el resto); la variable CSS `--nav-inferior` sube las barras fijas de «Registrar». `Portada` en celular oculta fecha y subtítulo. Clientes: tabla a todo el ancho y el historial en un panel lateral. Nuevo pedido conserva su diseño (se rehace en la Entrega B).

**Entrega B (en `main` desde el 2026-12-11; 0062 y 0063 APLICADAS al Supabase real el 2026-12-11 con el conector y verificadas: 1 saldo inicial que coincide con el stock, 5 destinos de canje, los 4 pedidos existentes como venta «interna», `stock_movimientos`/`cobros` solo para `app_api`; la 0064 sigue SIN aplicar):**
- *Permisos (solo dos cambios):* Caja gana Nuevo pedido (vende en SU local: la API la fuerza a su sede) y «Nuevo pedido» entra al menú de escritorio. Producción imprime la hoja del día y la de SU área (`GET /api/dashboard/produccion/hoja.pdf?area=pasteleria|empanaderia|cocina|empaque`) sin acceso al resto de Órdenes.
- *Venta tipo caja* (`pages/NuevoPedido.jsx` + `components/caja/`): catálogo | ticket en escritorio, total fijo + «Continuar» en celular; atajos `/`, Enter y F9. «Cliente varios» por defecto. Entrega «Se lleva ahora» (nace entregado, hoy/ahora, tiene que estar pagado), Recojo o Delivery. El conteo NO bloquea el mostrador (el producto está en la mano): sale con movimiento `venta`/`canje` y lo que falte queda como faltante. Los encargos para otro día no descuentan (reservas = Entrega C).
- *Documento:* venta interna (ticket 80 mm: `comprobante.pdf?formato=ticket|ticket58`) / boleta / factura. Boleta/factura se emiten en Mifact después de guardar la venta; si Mifact falla la venta queda y el resultado ofrece «Reintentar» (`POST /api/dashboard/orders/:numero/comprobante`). Sin Mifact configurado responde 409 `MIFACT_NO_CONFIGURADO` ANTES de registrar y la pantalla los muestra desactivados (`GET /api/dashboard/caja/documentos`). Los datos de factura/boleta se guardan en el cliente (`guardarDatosFacturacion`).
- *Canje:* total 0, sin cobro ni documento, destino de `canje_destinos` (+ detalle en «Otro») y motivo obligatorio.
- *Cobros:* una venta pagada deja su fila en `cobros`; `POST /api/dashboard/orders/:numero/cobros` cobra un pedido ya registrado (fija el total si estaba «por cotizar»); `GET /api/dashboard/orders/cobrado?fecha=` (los cobros no se leen desde el panel). `cobros.creado_por`/`stock_movimientos.creado_por` quedan null si la cuenta no existe en `auth.users`. `caja_turno_id` queda null hasta la Entrega C.
- *Stock con su tipo real:* porcionado = `traslado_salida` + `traslado_entrada`; salida a calle = `traslado_salida` (ruta) / `devolucion`; producido = `entrada_produccion` (vitrina; corrección a la baja = `ajuste` con motivo). La pantalla Stock sigue escribiendo directo y queda como `ajuste` con motivo «conteo manual» puesto solo (la red de seguridad lo reconoce por la sesión del panel, `auth.uid()`; un cambio sin sesión queda «cambio directo en stock»). Helper: `services/movimientosStock.ts`.
- *Órdenes:* pestañas Mayoristas / Encargos (Rappi es un canal del filtro); «Repetir pedido habitual» marca en naranja lo que cambió; total a mano + Pagado/Por cobrar en la orden de mayorista y «Cobrar» en cada tarjeta; barra fija «Hoja del … · local» con vista previa del PDF dentro del panel (Responsables, Imprimir, Descargar; parciales en «Más»). Producción usa la misma barra, con la hoja de cada área.
- *Pruebas:* `ventaCaja.test.ts` (13) + tipos de movimiento en porcionado/unidades/producido. API 961 pasan / 84 saltadas / 0 fallos (base local `bb_fase1_d`), dominio 489.

**Entrega C (rama `feature/flujo-caja-entrega-c`, 2026-12-11, SIN mergear; **0064, 0065, 0066 y 0067 APLICADAS al Supabase real el 2026-12-14** con el conector, en ese orden y con OK de Mathias, tras validar la Entrega B en producción. Verificado: las 4 claves hacia la caja `on delete restrict`, los 7 triggers, RLS activa y solo `app_api` con permisos en `caja_turnos`/`caja_movimientos`/`orders_entregas_deshechas`, la función de transiciones nueva, las 3 políticas con `acceso_a_pedido` y `anon` sin `execute`. Falta: OK para mergear a `main` y el Redeploy de la API —la API desplegada (`3df283b`) no usa estas tablas, así que convive sin problema hasta entonces):**
- *Reservas (0065 + `services/reservas.ts`):* marcar «producido» mete TODO lo hecho al stock del local (`entrada_produccion`, también sin plan de vitrina; la fila queda con conteo) y reserva los encargos de esa fecha y local (confirmado/pagado/en producción/listo, por hora, hasta lo libre; lo que no alcanza queda «sin reservar»). Disponible para vender y para el bot = saldo − reservado (`stockRepo`, `bot/tools.ts`, Nuevo pedido). Trigger `orders_reserva_al_cerrar`: al **entregar** libera la reserva y escribe la `venta` (o `canje`) de lo que falte descontar; al **anular** solo libera. Producción muestra «N producidos · N reservados · N para vender · Ajustar» (`POST /api/dashboard/produccion/reserva`, motivo obligatorio). **Límite conocido:** un encargo creado DESPUÉS de marcar producido no se reserva solo (usar Ajustar; al entregarse igual descuenta).
- *Caja (0064 + `services/caja.ts`, `routes/dashboardCaja.ts`, `pages/Caja.jsx`):* abrir con efectivo inicial (sugiere lo que entregó el turno anterior), número de turno lo pone la base, ingresos/egresos con motivo, cobros y ventas de mostrador ligados al turno abierto. **Una cuenta solo de Caja no puede cobrar sin caja abierta** (409 `CAJA_CERRADA`); los demás perfiles cobran igual y la respuesta dice `sinTurno`. Cierre: arqueo por medio (esperado vs contado), faltantes de stock del turno (vista `stock_faltantes`), nota obligatoria si algo no cuadra, «entrega a» la siguiente persona, foto del cierre en `caja_turnos.resumen`. Cierre imprimible (ticket 58/80 mm, `cierreCajaPdf.ts`): **estructura provisional hasta tener la captura del cierre de Mifact**. Rutas: `GET /api/dashboard/caja`, `POST /caja/abrir|movimientos|cerrar`, `GET /caja/turnos` (solo Administración: historial de arqueos), `GET /caja/turnos/:id` y `/:id/cierre.pdf` (Caja: solo su local y su día). Caja entra a `/caja` al iniciar sesión.
- *Permisos (0066):* una cuenta solo de Caja ve y modifica pedidos de su local únicamente si son de hoy (entrega o creación, hora de Lima), también en RLS (`acceso_a_pedido`); los perfiles se suman. Pruebas: `rlsCajaDelDia.test.ts` (roles reales; se salta sin rol que pueda `set role`), `cajaTurnos.test.ts` (7), `cicloProduccion.test.ts` (reservas), `permisosPanel` del dominio.
- *Verificado:* API 975 pasan / 84 saltadas / 0 fallos en `bb_entrega_c`; dominio 489; build del panel; capturas a 375/1440 px con datos de ejemplo. **No probado contra el Supabase real.**
- *Correcciones antes de aplicar (2026-12-13, mismo rama, migraciones aún SIN aplicar):* (1) **Buscador de clientes por la API**: con la 0066 una cuenta de Caja solo ve por RLS los clientes con pedidos de hoy, así que Nuevo pedido ya no busca en Supabase: `GET /api/dashboard/clientes/buscar?q=` (Caja, Venta digital, Administración; `routes/dashboardClientes.ts`) busca en TODOS por nombre o razón social (sin tildes), teléfono principal/secundario, DNI y RUC, y devuelve solo id, nombre, teléfonos, DNI, RUC, razón social y dirección fiscal (nada de historial ni totales; los internos no salen). Prueba `clientesBuscar.test.ts`. (2) **0064: todas las claves hacia la caja son `on delete restrict`** (`caja_turnos.sede_id`, `caja_movimientos.caja_turno_id`, `cobros.caja_turno_id`, `stock_movimientos.caja_turno_id`), también como ALTER por si la tabla ya existía. (3) **0065: el trigger sabe quién cambió el pedido aunque lo cambie la API**: `withTenantTx` acepta `{ tenantId, usuarioId }` (helper `contextoTx(req)`, usado en todas las rutas del panel) y deja `app.usuario` en la transacción; el trigger usa `coalesce(auth.uid(), app.usuario)` (solo si existe en `auth.users`). (4) **0065: deshacer un «entregado»** registra una `devolucion` ligada al pedido de lo que salió por él, y si se vuelve a entregar sale de nuevo. **Ojo: hoy la máquina de estados (0011, `delivered: []`) no deja salir de «entregado»**, así que ese camino solo se usa si algún día se permite; la prueba apaga esa validación dentro de su transacción. (5) Las vistas previas de PDF (cierre de caja y hoja del día) se ven en Chromium (el navegador del panel); la captura en blanco era de Edge sin interfaz. Se agregó `navpanes=0` para que el visor no abra con la columna de miniaturas. Suite API 983 pasan / 84 saltadas / 0 fallos, dominio 489.
- *«Deshacer entrega» (2026-12-13, migración **0067**, aplicada al real el 2026-12-14):* un pedido entregado por error vuelve a «Listo» (`delivered → out_for_delivery`) **solo por Administración y con motivo**. La 0067 reemplaza la función de la 0011 (no edita ese archivo): la excepción exige que quien cambia (auth.uid() o `app.usuario`) sea Administración activa y que en la MISMA transacción exista su fila en `orders_entregas_deshechas` (quién, cuándo, motivo; inmutable, solo la API). Cualquier otro perfil y un pedido anulado siguen bloqueados en la base. Ruta `POST /api/dashboard/orders/:numero/deshacer-entrega` (`{ motivo }`); el panel muestra «Deshacer entrega» en cada pedido entregado de Pedidos (`components/DeshacerEntrega.jsx`) solo a Administración. El stock vuelve como `devolucion` (0065) al **turno de caja abierto** del local, o sin turno; un turno cerrado nunca cambia (además la 0064 lo prohíbe). Cobros y comprobante no se tocan; si hay uno vigente responde el aviso «El comprobante sigue vigente. Si la venta no se hizo, emite una nota de crédito». La máquina de estados del dominio (`orderStatus.ts`) sigue con `delivered: []`: deshacer no es una transición del flujo normal. Pruebas `deshacerEntrega.test.ts` (5). **Orden para aplicar al real: 0064 → 0065 → 0066 → 0067**, antes del Redeploy.

### Prueba de la Entrega C en producción y sus hallazgos (2026-12-14)
- *Aplicado y desplegado:* 0064→0067 en el Supabase real; `main` con la Entrega C; **la API no puede leer `auth.users`** (rol `app_api`): quién hizo cada cosa sale de `usuarios_dashboard` (`881b011`, prueba `rolAppApi.test.ts` con el rol real); **precio sin tamaño** = el de catálogo, sin redondear a soles enteros (`a18ea86`; BB-2500, BB-2501 —con boleta— y BB-2502 se cobraron S/ 9.00 en vez de 8.90). Prueba en Santa Marina: turno 1 cerrado y BB-2504/BB-2505 `[PRUEBA]`.
- *Rama `fix/hallazgos-entrega-c` (migración **0068 aplicada al Supabase real el 2026-12-14** y verificada: BB-2504 quedó como mostrador; mergeada a `main`):* (1) `orders.es_mostrador`: la API lo marca en una venta «Se lleva ahora»; el plan de producción, la hoja de agendados y Órdenes la dejan fuera (backfill: salida de stock en la misma transacción que el pedido); (2) el trigger `orders_reserva_al_cerrar` liga la venta/canje al entregar al turno de caja abierto del local, como la devolución; (3) «Producido» y «Ajustar» actualizan la tarjeta con la respuesta de la API (`ajustarDatos` en `useDatosVivos`) y esperan la recarga; (4) `useTapaBarraHoja`: cualquier formulario abierto (cobrar, «Otra cantidad», «Ajustar») esconde la barra «Hoja del día». Prueba `hallazgosEntregaC.test.ts`. **Orden: aplicar 0068 antes del Redeploy y del deploy del panel** (el panel filtra por `es_mostrador`).
- *Pendiente menor:* tu cuenta de administración no tiene nombre en Equipo («Sin nombre» en caja y cierre).

### Fase 2 · piloto Cedros — D1 «Hoy» y destinos (2026-12-14) — en `main`; **0069 y 0070 aplicadas al Supabase real el 2026-12-14** (versiones `20261214194558`/`…194612`, verificadas: 6 puestos, RLS activa, 0 permisos para el panel y 20 para `app_api` en las tablas del turno, 2 triggers, `hora_salida` en `salidas_unidad` y `plan_vitrina`)
Plan aprobado con condiciones: `docs/plan-flujo-caja-v2/plan-fase2-choques.md` (fuera de git; trae también el punto 9 completo de la D3 y las condiciones de la D2: `acceso_a_pedido` para pedidos abiertos con algo pendiente y Métricas solo por lo entregado).
- *Turno del equipo (0069)* aparte de la caja: `turnos_equipo` (uno abierto por local, varios por día numerados por la base como la caja), `turnos_equipo_puestos`, `_prioridades`, `_pendientes` y `puestos_turno` (lista editable por Administración: Caja, Atención, Empanadería, Pastelería, Empaque, Despacho). Solo la API (sin permisos para el panel). Lo abre un «Encargado» del local con «Iniciar turno» o solo al abrir la caja (`abrirCaja`, si no hay uno abierto); **cerrar la caja no lo cierra**: se cierra con el relevo (nota obligatoria). Los pendientes sin terminar pasan al turno siguiente al abrirlo; el líder nuevo toca «Recibir turno» (queda quién y cuándo, una sola vez). Editan el líder del turno abierto y Administración; la persona responsable puede marcar hecho su propio pendiente.
- *«Hoy»* (`/hoy`, `routes/dashboardHoy.ts`, `services/turnosEquipo.ts`, `pages/Hoy.jsx`) es la pantalla de inicio de todos (`rutaInicial` → `/hoy`; la anterior quedó en `rutaDeTrabajo`) y el primer acceso de la barra del celular. Una cuenta con local trabaja en el suyo; sin local elige. Una cuenta solo de Caja ve solo hoy.
- *Destinos (0070)*: el destino no se escribe, se deduce (`destinoDeCanal`: mayorista / ruta = salida a calle / encargo / vitrina). Se agregó `hora_salida` a `salidas_unidad` y `plan_vitrina` (selector de hora en Unidades y en Plan de vitrina). Las **salidas a calle planificadas se reservan** al marcar lo producido (movimiento `reserva` con destino `ruta` y referencia a la salida, en orden de hora junto con los encargos) y se liberan al salir, anularse o editarse. `estadoReservasDelDia` devuelve `porDestino`.
- *«Qué sale hoy»* (dominio `queSaleHoy.ts`): cada salida por hora con destino, sin hora al final; stock del día por destino y «para tienda» (producido o planificado − comprometido). Ticket 80/58 mm: `GET /api/dashboard/hoy/que-sale.pdf`. *Faltantes*: «Faltan N de X para las HH:MM» cuando lo comprometido supera lo producido (sin producir no avisa), en «Hoy» y en Producción (`plan.faltantes`).
- Pruebas: dominio `queSaleHoy.test.ts` (10) y permisos; API `hoyTurnoEquipo.test.ts` (12). Suite: dominio 500, API 1006 / 84 saltadas. Capturas a 375 y 1440 px con datos de ejemplo en `docs/plan-flujo-caja-v2/fase2-d1/`.
- **Orden para salir:** aplicar 0069 y 0070 antes del Redeploy de la API y antes de que Vercel publique el panel (Plan de vitrina lee `hora_salida`).
- *Pruebas por escenario (2026-12-14)*: panel real + API real contra una base local nueva (`bb_e2e_d1`, rol `e2e_api` que entra como `app_api`; el login se simula con un `jose` falso cargado con `--import`, ver `docs/plan-flujo-caja-v2/fase2-d1/pruebas-escenarios.md`, fuera de git). 14 escenarios con 8 cuentas; 7 fallas corregidas, la más seria: **editar una salida a calle después de marcar lo producido le quitaba lo reservado** (ahora `reservarSalidaSiYaSeProdujo` la vuelve a apartar, también al crear una después de producir). Además: hora con un solo formato (`horaDeSalida`), ruta sin código interno, «Salió» en lo ya salido, ocultos de la lista de puestos recuperables, aviso de error fijo abajo, salidas de Unidades por hora.
- *Permisos con el rol real* (`rlsFase2D1.test.ts`): lo único de la D1 que el panel lee directo es `plan_vitrina.hora_salida` (Administración lee y edita; Producción lee solo su local; Caja no ve); las tablas del turno y `salidas_unidad` dan `42501` al panel (solo la API).


### Fase 2 · D2 — producción por área, merma, empaque y despacho (2026-12-20) — en `main` desde el 2026-12-20; migración **0071 aplicada al Supabase real** el 2026-12-20 (versión `20261220063905`, verificada: columnas, RLS de `entregas_pedido` solo para `app_api`, las 4 políticas con `pedido_abierto_pendiente`, `anon` sin `execute`)
Plan aprobado el 2026-12-14 (sin estados nuevos). Validada en bases locales (`bb_d2`, `bb_e2e_d2`).
- *0071:* `order_items.cantidad_empacada`/`cantidad_entregada`; `orders.empacado_en`/`empacado_por`/`entrega_parcial_en`/`monto_entregado`; tablas `entregas_pedido` + `entregas_pedido_items` (solo la API; se deshacen marcándolas); en `stock_movimientos`: `merma_motivo` (quemado, roto, mal_formado, vencido, otro), `valor_unitario` (precio de catálogo), `costo_unitario` (vacío hasta tener insumos), `turno_equipo_id` y la referencia `entrega`. `acceso_a_pedido` gana un 4.º argumento: Caja ve un pedido de otro día si sigue abierto y está empacado o con entrega parcial (`pedido_abierto_pendiente`). Métricas: un pedido abierto con entrega parcial cuenta solo lo entregado (`venta_del_pedido`, `cantidad_vendida_linea`).
- *Empacado / Entrega parcial* se ven sobre «Listo»: empacar todo lleva el pedido a «Listo» y marca `empacado_en`; cada entrega libera su parte de la reserva y saca venta/canje (ligada al turno de caja abierto, referencia `entrega`); entregar el resto lo pasa a «Entregado» y el trigger de la 0065/0068 no saca nada más. Un mayorista sin reserva no descuenta (igual que el trigger). «Deshacer» una entrega parcial (Administración, con motivo) devuelve y vuelve a reservar; «Deshacer entrega» de un pedido entregado (0067) también deja sus entregas deshechas. `encargosPendientes` (reservas) ya no vuelve a reservar lo entregado.
- *API:* `GET /api/dashboard/despacho`, `POST /api/dashboard/orders/:numero/empaque`, `POST …/entregas`, `POST …/entregas/:id/deshacer` (Administración), `POST /api/dashboard/produccion/merma`, `GET /api/dashboard/produccion/etiquetas.pdf` (80 mm, una por salida: número de pedido en grande o «VITRINA»), y el plan trae `mermas`. Perfiles: Producción, Caja, transitorio y Administración, en su local.
- *Panel:* pantalla **Despacho** (`/despacho`; Caja y Producción la tienen en la barra del celular), y en Producción: filtro por área (se recuerda en el dispositivo), destino y hora de cada salida en la tarjeta, «Merma» y «Etiquetas» (por producto o por área). El menú de escritorio quedó en una fila con 18 secciones (`xl:w-[72px]`).
- *Pruebas:* `despachoD2.test.ts` (10) y `packages/domain/test/despacho.test.ts` (7). Suite: API 1022 / 84 saltadas / 0 fallos; dominio 509. Capturas en `docs/plan-flujo-caja-v2/fase2-d2/` (fuera de git).
- **Para salir:** aplicar la 0071 (con OK) antes del Redeploy de la API y del deploy del panel.

### Fase 2 · D3 — traslados entre locales y ruta (2026-12-20) — en `main` desde el 2026-12-20; migración **0072 aplicada al Supabase real** el 2026-12-20 (versión `20261221023952`, verificada: RLS activa y solo `app_api` en `traslados`/`traslados_items`/`ventas_ruta`, los 5 triggers, columnas nuevas de la salida a calle y `referencia_tipo` con `traslado`)
- *0072:* `traslados` + `traslados_items` (enviado → recibido/anulado; quien recibe confirma la cantidad; si llega menos, nota obligatoria = «faltante en traslado»; no es venta, sin cobro), `ventas_ruta` (precio de la lista Calle congelado, se anulan con motivo, nunca se borran) y en `salidas_unidad` responsable, vehículo y liquidación (cargado − vendido − devuelto − perdido = diferencia, nota si ≠ 0; efectivo esperado vs entregado, nota si no cuadra; el efectivo entra a la caja abierta del local como ingreso «Liquidación de ruta»; sin caja abierta → `CAJA_CERRADA`). Una salida liquidada queda congelada. Solo `app_api`.
- *API:* `routes/dashboardTraslados.ts`, `routes/dashboardRuta.ts` (ticket 80/58 mm `liquidacion.pdf`, historial solo Administración por fecha/local/persona). Lógica pura en `packages/domain/src/ruta.ts`.
- *Panel:* sección **Traslados** (`/traslados`) con pestañas «Entre locales» (Caja, Producción) y «Ruta» (Órdenes, Caja) según `pestanasTraslados`; en Unidades, la salida a calle pide quién la lleva y en qué. Menú de escritorio a `xl:w-[68px]` (19 secciones).
- *Pruebas:* `trasladosRuta.test.ts` (6) y `ruta.test.ts`. API 1028 pasan / 84 saltadas / 0 fallos (`bb_d3`), dominio 519, build del panel OK.
- **Probada en producción (2026-12-20)** con la API en `cdd50ff`: traslados T-1 (recibido 4 de 5 con nota) y T-2 (anulado), ruta «[PRUEBA] Pedro» (salida, venta de 3 a S/ 3 en efectivo, liquidación con 6 devueltas, 1 perdida y S/ 8 entregados de S/ 9 → ingreso en el turno 1 de caja de Cedros, cerrado cuadrando), ticket 80 mm e historial; todo verificado en la base. Quedó cargado un precio Calle de prueba (S/ 3, Empanada de Pollo · Grande). Capturas a 375/1440 px en `docs/plan-flujo-caja-v2/fase2-d3/` (fuera de git). Visto una vez y no repetido: tras enviar un traslado la lista no lo mostró hasta recargar. A 375 px el nombre del producto se corta en la tabla de la ruta («Empanada de …»).

### Pruebas generales en producción (2026-12-20/21) — arreglos en `main` (`c13d6a6`)
Recorrido completo en Cedros con Administración (caja/mostrador, encargo → producción → despacho, mayorista, Rappi, hoja del día, porcionado, métricas, cierre de caja): las cifras cuadran. Detalle y hallazgos en `docs/plan-flujo-caja-v2/pruebas-generales/resultado.md` (fuera de git). Datos de prueba BB-2507→BB-2512 anulados; conteos devueltos a «sin conteo»; quedan los clientes `[PRUEBA]`.
Arreglado: Despacho avisa «Falta cobrar» y pide segundo toque (`saldoPorCobrar` en `services/despacho.ts`, la API devuelve `porCobrar`/`totalPorCotizar`); tarjetas de Despacho sin doble toque; «Deshacer entrega» ya no queda tapado por el aviso viejo; anular desde el selector pide confirmación; egreso que deja la caja en negativo avisa; Nuevo pedido relee el stock tras vender, avisa «solo quedan N» y no ofrece horas pasadas hoy.
**Comprobado en producción el 2026-12-21** (API `a23984e`): todos esos arreglos funcionan (BB-2513 y BB-2514 `[PRUEBA]` anulados, caja de Cedros turno 1 de prueba cerrada, stock igual que antes).
**Hallazgos chicos (`9328a30`, en `main` y en el panel publicado desde el 2026-12-21; API en `0662c34`; el recojo se comprobó en los dos locales, en lunes, martes, jueves y domingo):** (1) la hora se ve siempre «3:00 pm» y Producción/Órdenes ordenan por la hora real (`compararHoras`, antes por texto); un pedido confirmado dice «Por cobrar»; (2) en Pedidos (escritorio) «Deshacer entrega» y «Comprobante» van juntos y pegados a su pedido; (3) en Rappi y en los postres de mayoristas, el producto elegido sin tocar «Agregar» se incluye al registrar; (4) el recojo de Nuevo pedido solo ofrece horas con el local abierto (`GET /api/dashboard/caja/documentos` ahora trae `horarios`, de `sedes_horarios`; sin ese dato no limita). `sedes_horarios` solo sabe de días de la semana: no hay feriados ni horarios especiales (Navidad, Año Nuevo).
Sigue abierta la lentitud. Medido el 2026-12-21 desde el Chrome de Mathias (Lima): lo que el panel lee directo de Supabase tarda 120-250 ms; lo que pasa por la API, 730-1,100 ms como mínimo, porque la API está en Alemania y la base en São Paulo (`/health`, sin base, ~190 ms; el resto son viajes a la base). «Hoy» carga en ~1.1 s (4 s la primera vez en frío). Las consultas ya van en paralelo; lo que queda es acercar la API a la base: decisión de infraestructura.

### Copia de seguridad, alerta de boletas rechazadas y CLAUDE.md corto (2026-12-21)
- `scripts/respaldo-base.mjs`: copia (`pg_dump` 17) de `public`, `auth` y `supabase_migrations` y prueba de restauración en un Postgres en memoria, comparando filas por tabla. Probado contra la base local (61 tablas); **aún no contra la real** (falta `respaldo.env`).
- BB-2501 (Hermanos Loarte, B002-00000001, S/ 9.00) figura `rechazado` (104) desde el 2026-12-02, sin código ni descripción de SUNAT. El Resumen solo avisaba de las que no tenían respuesta. Rama `fix/alerta-boleta-rechazada` (en `main` desde el 2026-12-21; la API necesita Redeploy): la rechazada avisa desde el primer día hasta que el pedido tenga otro comprobante.
- Horarios especiales por fecha (feriados): ofrecidos y descartados por Mathias.

**Comprobado en producción (2026-12-21):** tras el Redeploy, `/health` responde `7d1dbf1` y el Resumen muestra «SUNAT rechazó B002-00000001» (BB-2501) con su botón «Ver pedido».
