-- 0061 — Limpieza de archivos de WhatsApp: estado «vencido».
--
-- Los archivos de WhatsApp (los que manda el cliente y los que envía el equipo) se borran del bucket
-- `whatsapp-media` a los 60 días (MEDIA_DIAS_RETENCION), para no llenar el plan Free de Supabase (1 GB). La fila
-- de `mensajes_media` NO se borra: pasa a `vencido` (sin `ruta_storage`), así el chat dice «Archivo borrado por
-- antigüedad» en vez de «No se pudo guardar», y queda el registro de qué se recibió y cuándo.
--
-- Solo cambia el CHECK del estado; ninguna fila cambia. Número: la Fase 1 (flujo de caja) pasa a 0062–0064.

alter table mensajes_media drop constraint if exists mensajes_media_estado_check;
alter table mensajes_media add constraint mensajes_media_estado_check
  check (estado in ('guardado', 'muy_grande', 'fallo', 'vencido'));

-- Cuándo se borró el archivo del bucket (null mientras sigue guardado).
alter table mensajes_media add column if not exists vencido_en timestamptz;

-- La limpieza busca los guardados más viejos: índice parcial por fecha.
create index if not exists mensajes_media_guardados_por_fecha_idx
  on mensajes_media (creado_en) where estado = 'guardado';
