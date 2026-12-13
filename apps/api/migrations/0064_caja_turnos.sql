-- 0064 — Caja por local y turno (Fase 1, Entrega C).
--
-- Una caja abierta por local a la vez. Al abrir: responsable y efectivo inicial; el número de turno (1, 2, 3…) lo pone
-- la base, por local y día de Lima (decisión del negocio: apertura y cierre libres, sin turnos fijos). Mientras está abierta,
-- cada cobro (0063) y cada ingreso/egreso de efectivo queda ligado al turno. Al cerrar: arqueo por medio de pago
-- (esperado, contado, diferencia), nota y a quién se entrega; el siguiente turno abre con el efectivo contado.
--
-- Sin permisos para el panel: todo por la API, que limita al perfil Caja a su turno abierto (igual que comprobantes).

create table if not exists caja_turnos (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id),
  sede_id          uuid not null references sedes(id) on delete restrict, -- el historial de caja nunca se borra en cascada
  numero_turno     smallint not null, -- lo asigna caja_turnos_numerar: 1, 2, 3… por local y día
  fecha            date not null default ((now() at time zone 'America/Lima')::date), -- fecha de Lima del turno
  responsable_id   uuid not null references auth.users(id),
  abierto_en       timestamptz not null default now(),
  efectivo_inicial numeric(10,2) not null check (efectivo_inicial >= 0),
  cerrado_en       timestamptz,
  cerrado_por      uuid references auth.users(id),
  -- [{ "medio": "efectivo", "esperado": 532.00, "contado": 530.00, "diferencia": -2.00 }, …]
  arqueo           jsonb,
  nota_cierre      text,
  entregado_a      uuid references auth.users(id),
  -- Foto del turno al cerrar: ventas, total cobrado, ingresos, egresos y los faltantes de stock del turno (lo que salió
  -- sin stock registrado, de la vista `stock_faltantes`), para el historial y el cierre impreso.
  resumen          jsonb,
  constraint caja_turnos_cierre_completo check (
    (cerrado_en is null and cerrado_por is null and arqueo is null and entregado_a is null)
    or (cerrado_en is not null and cerrado_en >= abierto_en and cerrado_por is not null
        and jsonb_typeof(arqueo) = 'array'))
);

alter table caja_turnos drop constraint if exists caja_turnos_numero_turno_check;
alter table caja_turnos add constraint caja_turnos_numero_turno_check check (numero_turno >= 1);
alter table caja_turnos alter column fecha set default ((now() at time zone 'America/Lima')::date);
alter table caja_turnos add column if not exists resumen jsonb;

-- Una sola caja abierta por local, y un número de turno que no se repite en el mismo local y día.
-- El historial de caja nunca se borra en cascada: ni un local ni un turno se pueden borrar si tienen caja.
-- (Se repite como ALTER para que también corrija una base donde la tabla ya existía con «on delete cascade».)
alter table caja_turnos drop constraint if exists caja_turnos_sede_id_fkey;
alter table caja_turnos add constraint caja_turnos_sede_id_fkey foreign key (sede_id) references sedes(id) on delete restrict;

create unique index if not exists caja_un_turno_abierto on caja_turnos (sede_id) where cerrado_en is null;
create unique index if not exists caja_turno_numero_unico on caja_turnos (sede_id, fecha, numero_turno);

-- El número de turno no lo elige nadie: es el siguiente del local en ese día de Lima (lo que venga en el insert se
-- ignora). El candado por local evita que dos aperturas a la vez saquen el mismo número.
create or replace function caja_turnos_numerar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.fecha := coalesce(new.fecha, (now() at time zone 'America/Lima')::date);
  perform pg_advisory_xact_lock(hashtext('caja_turnos:' || new.sede_id::text));
  select coalesce(max(t.numero_turno), 0) + 1 into new.numero_turno
    from caja_turnos t where t.sede_id = new.sede_id and t.fecha = new.fecha;
  return new;
end
$$;

drop trigger if exists caja_turnos_numerar on caja_turnos;
create trigger caja_turnos_numerar
  before insert on caja_turnos
  for each row execute function caja_turnos_numerar();
create index if not exists caja_turnos_sede_fecha_idx on caja_turnos (sede_id, fecha desc);

comment on table caja_turnos is
  'Turnos de caja por local: apertura, cierre y arqueo. Una abierta por local. Solo la API.';

-- Un turno cerrado no se reabre ni se edita; nunca se borra.
create or replace function caja_turnos_proteger()
returns trigger
language plpgsql
as $$
begin
  if pg_trigger_depth() > 1 then -- cascada de borrar el local (no pasa en producción)
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Un turno de caja no se borra' using errcode = 'P0001';
  end if;
  if old.cerrado_en is not null then
    raise exception 'Un turno cerrado no se edita' using errcode = 'P0001';
  end if;
  if new.sede_id <> old.sede_id or new.abierto_en <> old.abierto_en or new.fecha <> old.fecha
     or new.numero_turno <> old.numero_turno then
    raise exception 'El local, la fecha, el número y la hora de apertura del turno no cambian' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists caja_turnos_proteger on caja_turnos;
create trigger caja_turnos_proteger
  before update or delete on caja_turnos
  for each row execute function caja_turnos_proteger();

-- ——— ingresos y egresos de efectivo, con motivo ———
create table if not exists caja_movimientos (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id),
  caja_turno_id uuid not null references caja_turnos(id) on delete restrict,
  tipo          text not null check (tipo in ('ingreso', 'egreso')),
  monto         numeric(10,2) not null check (monto > 0),
  motivo        text not null check (length(btrim(motivo)) between 1 and 300),
  creado_por    uuid references auth.users(id),
  creado_en     timestamptz not null default now()
);

alter table caja_movimientos drop constraint if exists caja_movimientos_caja_turno_id_fkey;
alter table caja_movimientos add constraint caja_movimientos_caja_turno_id_fkey foreign key (caja_turno_id) references caja_turnos(id) on delete restrict;

create index if not exists caja_movimientos_turno_idx on caja_movimientos (caja_turno_id);

comment on table caja_movimientos is
  'Ingresos y egresos de efectivo de un turno de caja, con motivo. No se editan ni se borran. Solo la API.';

create or replace function caja_movimientos_inmutable()
returns trigger
language plpgsql
as $$
begin
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'Un movimiento de caja no se edita ni se borra: registra otro' using errcode = 'P0001';
end
$$;

drop trigger if exists caja_movimientos_inmutable on caja_movimientos;
create trigger caja_movimientos_inmutable
  before update or delete on caja_movimientos
  for each row execute function caja_movimientos_inmutable();

-- Un ingreso/egreso o un cobro solo entra a un turno ABIERTO.
create or replace function caja_turno_debe_estar_abierto()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.caja_turno_id is not null
     and not exists (select 1 from caja_turnos t where t.id = new.caja_turno_id and t.cerrado_en is null) then
    raise exception 'El turno de caja está cerrado' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists caja_movimientos_turno_abierto on caja_movimientos;
create trigger caja_movimientos_turno_abierto
  before insert on caja_movimientos
  for each row execute function caja_turno_debe_estar_abierto();

-- ——— los cobros se enlazan al turno ———
alter table cobros drop constraint if exists cobros_turno_fk;
alter table cobros add constraint cobros_turno_fk foreign key (caja_turno_id) references caja_turnos(id) on delete restrict;

drop trigger if exists cobros_turno_abierto on cobros;
create trigger cobros_turno_abierto
  before insert on cobros
  for each row execute function caja_turno_debe_estar_abierto();

-- Los movimientos de stock (0062) también se enlazan al turno.
alter table stock_movimientos drop constraint if exists stock_movimientos_turno_fk;
alter table stock_movimientos add constraint stock_movimientos_turno_fk foreign key (caja_turno_id) references caja_turnos(id) on delete restrict;

-- ——— permisos: solo la API ———
alter table caja_turnos enable row level security;
revoke all on caja_turnos from anon, authenticated;
grant select, insert, update on caja_turnos to app_api;
drop policy if exists app_api_caja_turnos on caja_turnos;
create policy app_api_caja_turnos on caja_turnos for all to app_api using (true) with check (true);

alter table caja_movimientos enable row level security;
revoke all on caja_movimientos from anon, authenticated;
grant select, insert on caja_movimientos to app_api;
drop policy if exists app_api_caja_movimientos_select on caja_movimientos;
create policy app_api_caja_movimientos_select on caja_movimientos for select to app_api using (true);
drop policy if exists app_api_caja_movimientos_insert on caja_movimientos;
create policy app_api_caja_movimientos_insert on caja_movimientos for insert to app_api with check (true);
