-- 0060 — Multimedia de WhatsApp: archivos que manda el cliente (foto, audio, documento, video, sticker).
--
-- Meta entrega un `media_id` cuya URL de descarga vence en minutos: la API descarga el archivo apenas llega el
-- mensaje y lo guarda en un bucket PRIVADO de Supabase Storage. El panel nunca lee el bucket directo: pide a la API
-- una URL firmada de corta duración, y la API revisa antes que esa persona pueda ver esa conversación.
--
-- Qué NO hace falta en la base:
--   · la ubicación, los contactos y los botones van como datos dentro del historial de la conversación;
--   · los estados de entrega (enviado/entregado/leído/fallido) se anotan en la entrada del historial del mensaje.
--
-- Número: la 0060 estaba reservada para los códigos de Mifact por empresa (no escrita). Multimedia sale antes, así
-- que toma la 0060; los códigos de Mifact pasan a la siguiente libre después de la Fase 1 (0061–0063).

-- ———————————————————— tabla de archivos (solo la API) ————————————————————
create table if not exists mensajes_media (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id),
  conversacion_id uuid not null references conversaciones(id) on delete cascade,
  -- wamid del mensaje de WhatsApp que trajo el archivo (uno por mensaje).
  mensaje_id      text not null unique,
  tipo            text not null check (tipo in ('image', 'audio', 'document', 'video', 'sticker')),
  media_id_meta   text not null,
  mime_type       text,
  nombre_archivo  text,
  tamano_bytes    bigint check (tamano_bytes is null or tamano_bytes >= 0),
  sha256          text,
  -- Ruta dentro del bucket `whatsapp-media` (solo si se guardó).
  ruta_storage    text,
  -- guardado: está en Storage · muy_grande: pasa el límite, no se descargó · fallo: Meta o Storage fallaron.
  estado          text not null check (estado in ('guardado', 'muy_grande', 'fallo')),
  error           text,
  creado_en       timestamptz not null default now(),
  check (estado <> 'guardado' or ruta_storage is not null)
);

create index if not exists mensajes_media_conversacion_idx on mensajes_media (conversacion_id);

comment on table mensajes_media is
  'Archivos que mandó un cliente por WhatsApp. Solo la API (app_api) la lee y escribe; el panel pide una URL firmada a la API.';

alter table mensajes_media enable row level security;
revoke all on mensajes_media from anon, authenticated;
grant select, insert, update, delete on mensajes_media to app_api;
drop policy if exists app_api_mensajes_media on mensajes_media;
create policy app_api_mensajes_media on mensajes_media for all to app_api using (true) with check (true);

-- ———————————————————— bucket privado (solo en Supabase: en un Postgres común no existe `storage`) ————
-- Sin ninguna política sobre storage.objects para este bucket: nadie del panel ni anónimo lo lee o escribe; solo la
-- llave de servicio de la API (que se salta RLS). Límite por archivo: 25 MB (WhatsApp manda audio y video de hasta
-- 16 MB; un documento más grande queda como «muy grande» y se avisa en el chat).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('whatsapp-media', 'whatsapp-media', false, 26214400, null)
    on conflict (id) do update
      set public = false, file_size_limit = 26214400, allowed_mime_types = null;
  end if;
end $$;
