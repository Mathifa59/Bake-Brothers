# Multimedia de WhatsApp: bloque 1 (rama `feature/multimedia-whatsapp`)

Estado al 9-dic: **construido y probado en local. Sin commit, sin push, sin aplicar a la base real.**

## Qué hace

| Punto | Estado |
|---|---|
| 1. Recibir todos los tipos | Hecho. Se reciben y se guardan: texto, foto, audio, nota de voz, documento, video, sticker, ubicación, contactos, botones de lista, botones de plantilla y reacciones. Cualquier otro tipo (encuesta, pedido de catálogo, `unsupported`…) queda como «Mensaje no soportado (tipo X)», pasa a una persona y genera aviso. |
| 2. Descarga a Storage privado | Hecho. El archivo se baja de Meta apenas llega (la URL de Meta vence) y se guarda en el bucket privado `whatsapp-media`. El panel pide a la API una URL firmada de 5 minutos. La API revisa los permisos antes de firmar: Administración y Venta digital ven todo; el empleado temporal, su local y lo que aún no tiene local; Caja y Producción, nada. **Límite: 25 MB.** Un archivo más grande no se descarga: queda como «Archivo de 40 MB: pasa el límite… pídeselo por otro medio» y la conversación igual pasa a una persona. Si falla Meta o Storage, el mensaje queda anotado con «No se pudo guardar este archivo». |
| 3. Mostrar en el chat | Hecho. Foto (se toca para verla a pantalla completa, con zoom y descarga), reproductor de audio, documento (Abrir y Descargar), ubicación (Abrir en Google Maps), contacto (con su teléfono), sticker y video. |
| 4. Ventana de 24 h | Hecho. Cualquier mensaje del cliente abre la ventana, salvo una reacción (👍): no está claro que Meta la cuente, y así no se ofrece texto libre que Meta podría rechazar. |
| 5. Escalar lo que el bot no lee | Hecho. Con el bot encendido, un audio, documento, video o mensaje no soportado no pasa por Claude. Pasa a una persona con aviso push, y el cliente recibe un aviso fijo («Recibimos tu audio 🙌 Una persona del equipo lo escucha…»). Una foto sigue el camino de la captura de pago (que ya existía). La ubicación, los contactos y los botones van al bot como texto. Un sticker solo queda anotado. |
| 6. Push de multimedia | Hecho. El aviso dice «🎤 Nota de voz», «📄 Documento: x.pdf», «📷 Foto · pie»… Antes la foto con el bot encendido no avisaba; ahora sí. |

**Bloque 2** (enviar imagen/PDF y estados de entrega): construido en la rama `feature/multimedia-envio`, sin mergear (ver abajo). Sin migración.

## Migración 0060: espera tu OK

`apps/api/migrations/0060_multimedia_whatsapp.sql`:
- tabla `mensajes_media`: un registro por archivo, con su estado (`guardado`, `muy_grande` o `fallo`). Solo la API puede leerla; el panel no.
- bucket privado `whatsapp-media` de 25 MB por archivo, sin políticas: nadie del panel ni anónimo puede leerlo.

Solo agrega objetos; no toca nada existente. Toma el número 0060, que estaba reservado para los códigos de Mifact (no escritos); esos pasan a la siguiente libre.

## Requisito en Coolify

La API sube y firma los archivos con `SUPABASE_SERVICE_ROLE_KEY`, la misma variable que usa Equipo. **Confirma que está cargada en Coolify.** Sin ella, los mensajes igual entran y avisan, pero cada archivo queda como «No se pudo guardar» y la API responde 503 al pedir una URL.

## Pruebas

- `test/parsearMultimedia.test.ts`: 20 pruebas, una por tipo, con payloads de la forma real de Meta.
- `test/multimediaWhatsApp.test.ts`: 15 pruebas de punta a punta, con Meta y Storage simulados. Cubren:
  - nota de voz con el bot apagado;
  - audio, documento y video con el bot encendido;
  - archivo de más de 25 MB;
  - Storage caído;
  - ubicación que va al bot;
  - sticker;
  - reacción;
  - tipo no soportado;
  - foto descargada una sola vez;
  - permisos y vencimiento de la URL firmada.
- Suite completa: API 920 pasan / 0 fallan; dominio 482.
- **Falta la prueba real** con el número de prueba de Meta, desde tu celular.

## Capturas (375 px, datos de ejemplo)

`375-foto-y-audio.jpg`, `375-pdf-ubicacion-contacto.jpg`, `375-sticker-y-video.jpg`, `375-muy-grande-no-soportado-reaccion.jpg`.

## Para la prueba real y la salida (en orden)

1. Tu OK a la 0060 → la aplico al Supabase real.
2. Confirmar `SUPABASE_SERVICE_ROLE_KEY` en Coolify.
3. Commit y push de la rama. Para probar con el número de prueba, la API tiene que correr este código: o apuntar Coolify a la rama, o mergear a `main` con tu OK.
4. Me mandas desde tu celular audio, foto, PDF, ubicación, sticker y video. Reviso la base (solo lectura), el bucket y el panel.
5. Merge a `main` con tu OK.

---

## Bloque 2 — enviar foto/PDF y estados de entrega (rama `feature/multimedia-envio`)

**Enviar desde Conversaciones.** Botón 📎 junto al cuadro de texto (44 px, usable a 375 px) → vista previa (la foto, o el
PDF con nombre y tamaño) → texto opcional que lo acompaña → «Enviar». Solo foto (JPG/PNG) y PDF. Una foto que no sea
JPG/PNG o pase 5 MB se convierte a JPEG en el navegador antes de enviarla; el PDF tiene tope de 25 MB.
`POST /api/dashboard/conversaciones/:id/adjunto` (el archivo tal cual en el cuerpo; nombre y pie en la query): mismas
reglas que responder con texto (perfil de Conversaciones, local, ventana de 24 h, número por el que escribió el cliente)
y la firma del archivo se revisa (un «PDF» que no empieza con `%PDF-` se rechaza). Orden: subir a Meta
(`POST /{phone_number_id}/media`) → enviar (`type: image|document`) → recién entonces copia en el bucket privado, fila
en `mensajes_media` y entrada en el historial. Si Meta lo rechaza, no queda nada anotado. **Con la ventana de 24 h
cerrada** el clip sigue a la vista, atenuado, junto a «Elegir una plantilla»: al tocarlo explica que fotos y PDF tampoco
se pueden enviar y que hay que mandar una plantilla primero.

**Estados de entrega.** El webhook ahora lee los `statuses` de Meta (`parsearEstadosWhatsApp`) y los anota en la
entrada del mensaje (`entrega: { estado, en, error? }`), buscándola por su wamid. Todos los envíos guardan ya su wamid:
respuestas de personas, plantillas, archivos, respuestas del bot, avisos fijos y la bienvenida. Un estado nunca
retrocede (un «entregado» que llega después del «leído» se ignora) y el fallido gana siempre. Si el estado llega antes
de que el mensaje esté anotado, se reintenta a los 3, 10 y 30 s. En la burbuja: ✓ enviado, ✓✓ entregado, ✓✓ azul leído,
y **fallido con borde rojo y el motivo en palabras del equipo** (códigos conocidos de Meta traducidos en
`packages/domain/src/entregaWhatsApp.ts`; lo que dijo Meta queda debajo, en chico). **Aviso push del fallido**
(`avisarFalloDeEntrega`): cada mensaje del panel guarda `autorId` (la cuenta que lo envió); la primera vez que Meta lo
marca fallido, llega un push SOLO a los dispositivos de esa persona («Tu mensaje no llegó al cliente» · el mensaje · el
motivo; tocarlo abre esa conversación). Si lo mandó el bot (o un mensaje automático) no hay autor: avisa a quien atiende
conversaciones de ese local, con la misma regla que «esperando persona». No se repite si Meta repite el estado. Va solo
por push, no a la campana (la campana no tiene ese tipo de aviso y agregarlo pediría migración). Los mensajes enviados
antes de este cambio no tienen `autorId`: si fallaran, avisan como si fueran del bot. Sin migración.

**Ajustes → Almacenamiento** (solo Administración): espacio de archivos (por bucket) y de la base frente al límite del
plan, con aviso desde el 70 %. `GET /api/dashboard/almacenamiento`: `whatsapp-media` = suma de `mensajes_media`
guardados; los demás buckets se listan por la API de Storage; la base con `pg_database_size`. Se recalcula cada 10 min.
Los límites salen de `SUPABASE_PLAN`, `SUPABASE_LIMITE_STORAGE_MB` y `SUPABASE_LIMITE_BASE_MB` (por defecto Free:
1 GB y 500 MB) porque el proyecto no puede leer su propio plan.

Pruebas: `apps/api/test/envioEstadosWhatsApp.test.ts` (14) y dominio `entregaWhatsApp` (4) y `almacenamiento` (3).
Capturas a 375 px (datos de ejemplo) en `bloque2/`.

## Limpieza automática a los 60 días (migración 0061)

Cada 6 horas la API borra del bucket `whatsapp-media` los archivos guardados hace más de `MEDIA_DIAS_RETENCION` días
(60 por defecto, nunca menos de 7), tanto los que mandó el cliente como los que envió el equipo, en tandas de 100.
La fila de `mensajes_media` no se borra: pasa a `vencido` (sin ruta, con `vencido_en`) y la entrada del historial
queda marcada, así el chat dice «Archivo borrado por antigüedad (se guardan 60 días)». Orden seguro: primero se
borra en Storage y después se marca; si Storage falla no se marca nada y se reintenta en la vuelta siguiente. Se
apaga con `MEDIA_LIMPIEZA_AUTOMATICA=false`. Pedir la URL de un archivo vencido devuelve 410 `ARCHIVO_VENCIDO`.
Pruebas: `apps/api/test/limpiezaMedia.test.ts` (4). La Fase 1 (flujo de caja) pasa a las migraciones 0062–0064.
