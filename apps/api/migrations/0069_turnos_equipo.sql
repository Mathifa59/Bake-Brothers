-- 0069 — Turno del equipo y pantalla «Hoy» (Fase 2, D1 punto 1).
--
-- El turno del EQUIPO de un local (líder, puestos, prioridades, pendientes y relevo) es aparte de la caja (0064): la caja
-- guarda dinero y la abre Caja; producción y empaque nunca la abren. Decisiones del negocio (2026-12-14):
--  · Varios turnos por día (mañana, tarde…) con número automático por local y día de Lima, igual que la caja.
--  · Una cuenta «Encargado» que abre la caja abre el turno del equipo si no hay uno, ligado a esa caja. Cerrar la caja
--    NO cierra el turno del equipo: se cierra con el relevo (nota del líder).
--  · Los pendientes sin terminar pasan solos al turno siguiente del local; el nuevo líder toca «Recibir turno» y queda
--    registrado quién lo recibió y a qué hora.
--  · La lista de puestos la edita Administración.
--
-- Sin permisos para el panel: todo por la API (quién edita lo decide la API: el líder del turno abierto y Administración).

-- ——— puestos (lista editable) ———
create table if not exists puestos_turno (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id),
  nombre     text not null check (length(btrim(nombre)) between 2 and 40),
  orden      smallint not null default 0,
  activo     boolean not null default true,
  creado_en  timestamptz not null default now()
);
create unique index if not exists puestos_turno_nombre_unico on puestos_turno (tenant_id, lower(btrim(nombre)));

insert into puestos_turno (tenant_id, nombre, orden)
select t.id, x.nombre, x.orden
  from tenants t
 cross join (values ('Caja', 1), ('Atención', 2), ('Empanadería', 3), ('Pastelería', 4), ('Empaque', 5), ('Despacho', 6)) as x(nombre, orden)
on conflict do nothing;

-- ——— turnos del equipo ———
create table if not exists turnos_equipo (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id),
  sede_id         uuid not null references sedes(id) on delete restrict,
  numero_turno    smallint not null check (numero_turno >= 1), -- lo pone turnos_equipo_numerar: 1, 2, 3… por local y día
  fecha           date not null default ((now() at time zone 'America/Lima')::date),
  lider_id        uuid not null references usuarios_dashboard(id),
  -- La caja con la que se abrió (si la abrió un Encargado al abrir caja). Cerrar la caja no cierra este turno.
  caja_turno_id   uuid references caja_turnos(id) on delete restrict,
  abierto_en      timestamptz not null default now(),
  cerrado_en      timestamptz,
  cerrado_por     uuid references usuarios_dashboard(id),
  nota_relevo     text check (nota_relevo is null or length(btrim(nota_relevo)) between 1 and 1000),
  -- Quién lo recibió (el líder del turno siguiente) y cuándo.
  recibido_por    uuid references usuarios_dashboard(id),
  recibido_en     timestamptz,
  constraint turnos_equipo_cierre_completo check (
    (cerrado_en is null and cerrado_por is null and nota_relevo is null)
    or (cerrado_en is not null and cerrado_en >= abierto_en and cerrado_por is not null and nota_relevo is not null)),
  constraint turnos_equipo_recibido_completo check (
    (recibido_en is null and recibido_por is null) or (recibido_en is not null and recibido_por is not null and cerrado_en is not null))
);

create unique index if not exists turnos_equipo_uno_abierto on turnos_equipo (sede_id) where cerrado_en is null;
create unique index if not exists turnos_equipo_numero_unico on turnos_equipo (sede_id, fecha, numero_turno);
create index if not exists turnos_equipo_sede_fecha_idx on turnos_equipo (sede_id, fecha desc, numero_turno desc);

create or replace function turnos_equipo_numerar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.fecha := coalesce(new.fecha, (now() at time zone 'America/Lima')::date);
  perform pg_advisory_xact_lock(hashtext('turnos_equipo:' || new.sede_id::text));
  select coalesce(max(t.numero_turno), 0) + 1 into new.numero_turno
    from turnos_equipo t where t.sede_id = new.sede_id and t.fecha = new.fecha;
  return new;
end
$$;

drop trigger if exists turnos_equipo_numerar on turnos_equipo;
create trigger turnos_equipo_numerar
  before insert on turnos_equipo
  for each row execute function turnos_equipo_numerar();

-- Un turno no se borra. Cerrado, solo se puede anotar quién lo recibió (una vez).
create or replace function turnos_equipo_proteger()
returns trigger
language plpgsql
as $$
begin
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Un turno del equipo no se borra' using errcode = 'P0001';
  end if;
  if new.sede_id <> old.sede_id or new.fecha <> old.fecha or new.numero_turno <> old.numero_turno
     or new.abierto_en <> old.abierto_en or new.lider_id <> old.lider_id then
    raise exception 'El local, la fecha, el número, el líder y la hora de apertura del turno no cambian' using errcode = 'P0001';
  end if;
  if old.cerrado_en is not null then
    if new.cerrado_en is distinct from old.cerrado_en or new.cerrado_por is distinct from old.cerrado_por
       or new.nota_relevo is distinct from old.nota_relevo or new.caja_turno_id is distinct from old.caja_turno_id then
      raise exception 'Un turno cerrado no se edita' using errcode = 'P0001';
    end if;
    if old.recibido_en is not null and (new.recibido_en is distinct from old.recibido_en or new.recibido_por is distinct from old.recibido_por) then
      raise exception 'El turno ya fue recibido' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists turnos_equipo_proteger on turnos_equipo;
create trigger turnos_equipo_proteger
  before update or delete on turnos_equipo
  for each row execute function turnos_equipo_proteger();

comment on table turnos_equipo is
  'Turno del equipo de un local (pantalla «Hoy»): líder, puestos, prioridades, pendientes y relevo. Aparte de la caja. Solo la API.';

-- ——— puestos asignados en el turno ———
create table if not exists turnos_equipo_puestos (
  id           uuid primary key default gen_random_uuid(),
  turno_id     uuid not null references turnos_equipo(id) on delete restrict,
  usuario_id   uuid not null references usuarios_dashboard(id),
  puesto_id    uuid not null references puestos_turno(id),
  asignado_por uuid references usuarios_dashboard(id),
  asignado_en  timestamptz not null default now()
);
create unique index if not exists turnos_equipo_puestos_unico on turnos_equipo_puestos (turno_id, usuario_id, puesto_id);

-- ——— prioridades del turno (lista corta y ordenable) ———
create table if not exists turnos_equipo_prioridades (
  id         uuid primary key default gen_random_uuid(),
  turno_id   uuid not null references turnos_equipo(id) on delete restrict,
  texto      text not null check (length(btrim(texto)) between 1 and 200),
  orden      smallint not null default 0,
  creado_por uuid references usuarios_dashboard(id),
  creado_en  timestamptz not null default now()
);
create index if not exists turnos_equipo_prioridades_turno on turnos_equipo_prioridades (turno_id, orden);

-- ——— pendientes (con check y responsable; los sin terminar pasan al turno siguiente) ———
create table if not exists turnos_equipo_pendientes (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id),
  sede_id         uuid not null references sedes(id) on delete restrict,
  -- El turno donde está ahora (cambia al pasar al siguiente) y el turno donde se anotó (no cambia).
  turno_id        uuid not null references turnos_equipo(id) on delete restrict,
  turno_origen_id uuid not null references turnos_equipo(id) on delete restrict,
  texto           text not null check (length(btrim(texto)) between 1 and 300),
  responsable_id  uuid references usuarios_dashboard(id),
  hecho_en        timestamptz,
  hecho_por       uuid references usuarios_dashboard(id),
  creado_por      uuid references usuarios_dashboard(id),
  creado_en       timestamptz not null default now(),
  constraint turnos_equipo_pendientes_hecho check ((hecho_en is null) = (hecho_por is null))
);
create index if not exists turnos_equipo_pendientes_turno on turnos_equipo_pendientes (turno_id);
create index if not exists turnos_equipo_pendientes_abiertos on turnos_equipo_pendientes (sede_id) where hecho_en is null;

-- ——— permisos: solo la API ———
do $$
declare t text;
begin
  foreach t in array array['puestos_turno', 'turnos_equipo', 'turnos_equipo_puestos', 'turnos_equipo_prioridades', 'turnos_equipo_pendientes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to app_api', t);
    execute format('drop policy if exists %I on %I', 'app_api_' || t, t);
    execute format('create policy %I on %I for all to app_api using (true) with check (true)', 'app_api_' || t, t);
  end loop;
end
$$;
