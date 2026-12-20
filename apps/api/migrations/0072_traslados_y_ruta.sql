-- 0072 — Fase 2 · D3: traslados entre locales y la ruta (salida a calle con ventas y liquidación).
--
-- Plan aprobado (2026-12-14): la ruta se construye SOBRE la «Salida a calle» de la 0058; no es otra cosa.
--
-- 1. Traslado entre locales: sale de un local (`traslado_salida`) y entra al otro (`traslado_entrada`) con la cantidad que
--    el local que recibe confirma. NO es venta: no tiene cobro y no aparece en ventas ni en Métricas. Si llega menos, la
--    diferencia queda en la línea como «faltante en traslado» y la recepción exige una nota (lo hace cumplir la base).
--    Mientras no se recibe se puede anular con motivo: lo enviado vuelve al local de origen (`devolucion`).
-- 2. Ruta: la salida a calle gana quién la lleva y en qué (auto, moto o a pie), las ventas en ruta (al precio de la lista
--    Calle, congelado en cada venta) y la liquidación al volver:
--      · devuelto (vuelve al stock del local) y perdido con motivo, por línea;
--      · cargado − vendido − devuelto − perdido = diferencia; si no es 0, nota obligatoria;
--      · efectivo esperado (ventas en ruta en efectivo) frente al entregado; si no cuadra, nota obligatoria. Lo cobrado
--        por Yape, Plin, transferencia o tarjeta queda aparte y no entra al efectivo;
--      · el efectivo entregado entra a la caja ABIERTA del local como ingreso «liquidación de ruta». Sin caja abierta no
--        se liquida (la API lo avisa; la base exige el turno).
--    Una salida liquidada no se toca más: ni ventas nuevas, ni anular ventas, ni cambiar lo que volvió.
-- Nada se borra: los traslados y las ventas en ruta se anulan, no se eliminan. Todo lo escribe la API (app_api); el panel
-- no tiene permisos directos.

-- ———————————————————————————————————————————————————————————— 1. traslados entre locales ————

create table if not exists traslados (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id),
  numero            bigint generated always as identity,
  sede_origen_id    uuid not null references sedes(id) on delete restrict,
  sede_destino_id   uuid not null references sedes(id) on delete restrict,
  estado            text not null default 'enviado' check (estado in ('enviado', 'recibido', 'anulado')),
  nota              text check (nota is null or length(btrim(nota)) between 1 and 300),
  enviado_por       uuid references usuarios_dashboard(id),
  enviado_en        timestamptz not null default now(),
  recibido_por      uuid references usuarios_dashboard(id),
  recibido_en       timestamptz,
  nota_recepcion    text check (nota_recepcion is null or length(btrim(nota_recepcion)) between 3 and 300),
  anulado_por       uuid references usuarios_dashboard(id),
  anulado_en        timestamptz,
  motivo_anulacion  text check (motivo_anulacion is null or length(btrim(motivo_anulacion)) between 3 and 300),
  constraint traslados_locales_distintos check (sede_origen_id <> sede_destino_id),
  constraint traslados_recibido_completo check ((estado = 'recibido') = (recibido_en is not null)),
  constraint traslados_anulado_completo check ((estado = 'anulado') = (anulado_en is not null and motivo_anulacion is not null))
);
create unique index if not exists traslados_numero_unico on traslados (numero);
create index if not exists traslados_origen_idx on traslados (sede_origen_id, enviado_en desc);
create index if not exists traslados_destino_idx on traslados (sede_destino_id, estado, enviado_en desc);

comment on table traslados is
  'Traslado de productos entre locales (Fase 2 · D3). NO es venta: sin cobro y fuera de ventas/Métricas. Solo la API.';

create table if not exists traslados_items (
  id                 uuid primary key default gen_random_uuid(),
  traslado_id        uuid not null references traslados(id) on delete restrict,
  product_id         uuid not null references products(id),
  product_size_id    uuid references product_sizes(id),
  nombre_producto    text not null,
  tamano             text,
  cantidad_enviada   integer not null check (cantidad_enviada between 1 and 5000),
  cantidad_recibida  integer check (cantidad_recibida >= 0),
  constraint traslados_items_recibe_lo_enviado check (cantidad_recibida is null or cantidad_recibida <= cantidad_enviada)
);
create unique index if not exists traslados_items_unico on traslados_items (traslado_id, product_id, coalesce(product_size_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists traslados_items_traslado_idx on traslados_items (traslado_id);

comment on column traslados_items.cantidad_recibida is
  'Lo que el local de destino confirmó que llegó. cantidad_enviada − cantidad_recibida = faltante en traslado.';

-- Reglas que sostiene la base: al recibir, toda línea tiene lo recibido y, si falta algo, la recepción lleva nota.
-- Un traslado ya recibido o anulado no cambia; sus líneas tampoco.
create or replace function traslados_reglas()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if old.estado <> 'enviado' then
      raise exception 'Un traslado % no se modifica', old.estado using errcode = 'P0001';
    end if;
    if new.sede_origen_id <> old.sede_origen_id or new.sede_destino_id <> old.sede_destino_id then
      raise exception 'Los locales de un traslado no se cambian' using errcode = 'P0001';
    end if;
    if new.estado = 'recibido' then
      if exists (select 1 from traslados_items i where i.traslado_id = new.id and i.cantidad_recibida is null) then
        raise exception 'Falta confirmar lo recibido en alguna línea' using errcode = 'P0001';
      end if;
      if new.nota_recepcion is null
         and exists (select 1 from traslados_items i where i.traslado_id = new.id and i.cantidad_recibida < i.cantidad_enviada) then
        raise exception 'Llegó menos de lo enviado: la recepción necesita una nota' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists traslados_reglas on traslados;
create trigger traslados_reglas
  before update on traslados
  for each row execute function traslados_reglas();

create or replace function traslados_items_reglas()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_estado text;
begin
  select estado into v_estado from traslados where id = coalesce(new.traslado_id, old.traslado_id);
  if tg_op = 'DELETE' then
    raise exception 'Una línea de traslado no se borra' using errcode = 'P0001';
  end if;
  if v_estado is distinct from 'enviado' then
    raise exception 'Un traslado % no se modifica', v_estado using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and (new.cantidad_enviada <> old.cantidad_enviada or new.product_id <> old.product_id
                            or new.product_size_id is distinct from old.product_size_id) then
    raise exception 'Lo enviado no se cambia: anula el traslado y registra otro' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists traslados_items_reglas on traslados_items;
create trigger traslados_items_reglas
  before insert or update or delete on traslados_items
  for each row execute function traslados_items_reglas();

-- ——————————————————————————————————————————————————————————————— 2. ruta (salida a calle) ————

alter table salidas_unidad add column if not exists responsable_id uuid references usuarios_dashboard(id);
alter table salidas_unidad add column if not exists responsable_nombre text;
alter table salidas_unidad add column if not exists vehiculo text;
alter table salidas_unidad add column if not exists liquidada_en timestamptz;
alter table salidas_unidad add column if not exists liquidada_por uuid references usuarios_dashboard(id);
alter table salidas_unidad add column if not exists diferencia_unidades integer;
alter table salidas_unidad add column if not exists nota_diferencia text;
alter table salidas_unidad add column if not exists efectivo_esperado numeric(10,2);
alter table salidas_unidad add column if not exists efectivo_entregado numeric(10,2);
alter table salidas_unidad add column if not exists nota_efectivo text;
alter table salidas_unidad add column if not exists caja_turno_id uuid references caja_turnos(id) on delete restrict;
alter table salidas_unidad add column if not exists caja_movimiento_id uuid references caja_movimientos(id) on delete restrict;

alter table salidas_unidad drop constraint if exists salidas_unidad_responsable_nombre_valido;
alter table salidas_unidad add constraint salidas_unidad_responsable_nombre_valido
  check (responsable_nombre is null or length(btrim(responsable_nombre)) between 1 and 80);
alter table salidas_unidad drop constraint if exists salidas_unidad_vehiculo_valido;
alter table salidas_unidad add constraint salidas_unidad_vehiculo_valido
  check (vehiculo is null or vehiculo in ('auto', 'moto', 'a_pie'));
alter table salidas_unidad drop constraint if exists salidas_unidad_notas_validas;
alter table salidas_unidad add constraint salidas_unidad_notas_validas
  check ((nota_diferencia is null or length(btrim(nota_diferencia)) between 3 and 300)
     and (nota_efectivo is null or length(btrim(nota_efectivo)) between 3 and 300));
-- Una salida liquidada ya salió, tiene sus cifras y su turno de caja; una diferencia distinta de 0 lleva nota.
alter table salidas_unidad drop constraint if exists salidas_unidad_liquidacion_completa;
alter table salidas_unidad add constraint salidas_unidad_liquidacion_completa check (
  liquidada_en is null
  or (estado = 'salio' and liquidada_por is not null and diferencia_unidades is not null
      and efectivo_esperado is not null and efectivo_entregado is not null and caja_turno_id is not null
      and efectivo_esperado >= 0 and efectivo_entregado >= 0
      and (diferencia_unidades = 0 or nota_diferencia is not null)
      and (efectivo_entregado = efectivo_esperado or nota_efectivo is not null))
);

comment on column salidas_unidad.responsable_nombre is 'Quién lleva la ruta (texto; responsable_id si es una cuenta del equipo).';
comment on column salidas_unidad.vehiculo is 'En qué va la ruta: auto, moto o a pie.';
comment on column salidas_unidad.liquidada_en is 'Cuándo se liquidó la ruta al volver. Después no se cambia nada de la salida.';
comment on column salidas_unidad.diferencia_unidades is 'Suma de cargado − vendido − devuelto − perdido de todas las líneas. Distinto de 0 = nota obligatoria.';
comment on column salidas_unidad.caja_movimiento_id is 'El ingreso «liquidación de ruta» en la caja abierta del local (null si no se entregó efectivo).';

alter table salidas_unidad_items add column if not exists cantidad_perdida integer not null default 0;
alter table salidas_unidad_items add column if not exists motivo_perdida text;
alter table salidas_unidad_items drop constraint if exists salidas_items_perdida_valida;
alter table salidas_unidad_items add constraint salidas_items_perdida_valida check (
  cantidad_perdida >= 0
  and (cantidad_perdida = 0 or (motivo_perdida is not null and length(btrim(motivo_perdida)) between 3 and 200))
);

create table if not exists ventas_ruta (
  id               uuid primary key default gen_random_uuid(),
  salida_id        uuid not null references salidas_unidad(id) on delete restrict,
  item_id          uuid not null references salidas_unidad_items(id) on delete restrict,
  cantidad         integer not null check (cantidad between 1 and 5000),
  precio_unitario  numeric(10,2) not null check (precio_unitario >= 0),  -- lista Calle, congelado al vender
  total            numeric(10,2) not null check (total >= 0),
  medio            text not null check (medio in ('efectivo', 'yape', 'plin', 'transferencia', 'tarjeta')),
  creado_por       uuid references usuarios_dashboard(id),
  creado_en        timestamptz not null default now(),
  anulada_por      uuid references usuarios_dashboard(id),
  anulada_en       timestamptz,
  motivo_anulacion text check (motivo_anulacion is null or length(btrim(motivo_anulacion)) between 3 and 300),
  constraint ventas_ruta_total_cuadra check (total = round(cantidad * precio_unitario, 2)),
  constraint ventas_ruta_anulada_completa check ((anulada_en is null) = (anulada_por is null) and (anulada_en is null) = (motivo_anulacion is null))
);
create index if not exists ventas_ruta_salida_idx on ventas_ruta (salida_id);
create index if not exists ventas_ruta_item_idx on ventas_ruta (item_id);

comment on table ventas_ruta is
  'Ventas hechas en la ruta, al precio de la lista Calle (congelado). No mueven el stock del local: lo que va en la ruta ya salió con la salida. Solo la API.';

-- Las líneas de una salida que ya tiene ventas en ruta no se pueden reemplazar (la edición de una planificada borra y
-- vuelve a crear líneas; con ventas eso no puede pasar porque solo se vende lo que ya salió). Una salida liquidada no
-- acepta ventas nuevas ni anulaciones; una venta no se edita más que para anularla.
create or replace function ventas_ruta_reglas()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_s salidas_unidad%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'Una venta en ruta no se borra: se anula' using errcode = 'P0001';
  end if;
  select * into v_s from salidas_unidad where id = new.salida_id;
  if v_s.estado <> 'salio' then
    raise exception 'Solo se vende en una ruta que ya salió' using errcode = 'P0001';
  end if;
  if v_s.liquidada_en is not null then
    raise exception 'La ruta ya está liquidada' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from salidas_unidad_items i where i.id = new.item_id and i.salida_id = new.salida_id) then
      raise exception 'Esa línea no es de esta ruta' using errcode = 'P0001';
    end if;
    return new;
  end if;
  -- UPDATE: solo se permite anular (una vez).
  if old.anulada_en is not null
     or new.cantidad <> old.cantidad or new.precio_unitario <> old.precio_unitario or new.total <> old.total
     or new.medio <> old.medio or new.item_id <> old.item_id or new.salida_id <> old.salida_id
     or new.anulada_en is null then
    raise exception 'Una venta en ruta no se edita: se anula' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists ventas_ruta_reglas on ventas_ruta;
create trigger ventas_ruta_reglas
  before insert or update or delete on ventas_ruta
  for each row execute function ventas_ruta_reglas();

-- Una salida liquidada queda congelada: sus líneas (lo que volvió y lo perdido) y la salida misma.
create or replace function salidas_liquidadas_congeladas()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_liq timestamptz;
begin
  if tg_table_name = 'salidas_unidad' then
    if old.liquidada_en is not null then
      raise exception 'La ruta ya está liquidada: no se cambia' using errcode = 'P0001';
    end if;
    return new;
  end if;
  select liquidada_en into v_liq from salidas_unidad where id = coalesce(new.salida_id, old.salida_id);
  if v_liq is not null then
    raise exception 'La ruta ya está liquidada: no se cambia' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

drop trigger if exists salidas_unidad_liquidada_congelada on salidas_unidad;
create trigger salidas_unidad_liquidada_congelada
  before update on salidas_unidad
  for each row execute function salidas_liquidadas_congeladas();
drop trigger if exists salidas_items_liquidada_congelada on salidas_unidad_items;
create trigger salidas_items_liquidada_congelada
  before update or delete on salidas_unidad_items
  for each row execute function salidas_liquidadas_congeladas();

-- ——————————————————————————————————————————————————————— 3. movimientos de stock del traslado ————

alter table stock_movimientos drop constraint if exists stock_movimientos_referencia_tipo_check;
alter table stock_movimientos add constraint stock_movimientos_referencia_tipo_check
  check (referencia_tipo in ('caja_turno', 'salida_unidad', 'porcionado', 'produccion', 'entrega', 'traslado'));

-- ——————————————————————————————————————————————————————————————————— 4. permisos ————
-- Solo la API. El panel lee todo por la API (sin permisos directos), igual que las salidas a calle (0058).

alter table traslados       enable row level security;
alter table traslados_items enable row level security;
alter table ventas_ruta     enable row level security;

grant select, insert, update on traslados to app_api;
grant select, insert, update on traslados_items to app_api;
grant select, insert, update on ventas_ruta to app_api;

drop policy if exists traslados_app_api on traslados;
create policy traslados_app_api on traslados for all to app_api using (true) with check (true);
drop policy if exists traslados_items_app_api on traslados_items;
create policy traslados_items_app_api on traslados_items for all to app_api using (true) with check (true);
drop policy if exists ventas_ruta_app_api on ventas_ruta;
create policy ventas_ruta_app_api on ventas_ruta for all to app_api using (true) with check (true);
