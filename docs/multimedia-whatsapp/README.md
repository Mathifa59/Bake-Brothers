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

**Bloque 2** (enviar imagen/PDF y estados de entrega): no empezado. No necesita otra migración: los estados se anotan en el mensaje dentro del historial.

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
