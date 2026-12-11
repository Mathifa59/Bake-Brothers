-- 0063 — Documento de venta, canje y cobros (Fase 1, Entrega B).
--
-- 1. `orders.tipo_documento`: con qué documento se registró la venta — venta interna (ticket, nunca va a Mifact),
--    boleta o factura. Todo pedido existente queda como 'interna' (el default); la boleta/factura emitida sigue en
--    `comprobantes`, esto solo dice qué se eligió al registrar.
-- 2. `orders.tipo_pedido` = 'canje' (la «K» del Excel): total 0, sin cobro ni documento, con destino (de la lista
--    editable `canje_destinos`; «otro» exige detalle) y motivo obligatorio. Descuenta
--    stock (movimiento 'canje', 0062) y cuenta como demanda en Producción, pero NO es venta: las 4 funciones de
--    Métricas lo excluyen (misma definición de la 0058 + `o.tipo_pedido <> 'canje'`).
-- 3. `cobros`: un pedido se cobra en una o varias partes, con medios distintos; cada cobro cae en un turno de caja
--    (la columna se enlaza en la 0064). Un cobro no se borra: se anula, con quién y por qué.
--
-- `orders.metodo_pago` deja de ser obligatorio (un canje no tiene medio de pago). Ninguna fila existente cambia:
-- todas tienen medio de pago y quedan como venta con documento 'interna'.

alter table orders add column if not exists tipo_documento text not null default 'interna';
alter table orders drop constraint if exists orders_tipo_documento_check;
alter table orders add constraint orders_tipo_documento_check check (tipo_documento in ('interna', 'boleta', 'factura'));

alter table orders add column if not exists tipo_pedido text not null default 'venta';
alter table orders drop constraint if exists orders_tipo_pedido_check;
alter table orders add constraint orders_tipo_pedido_check check (tipo_pedido in ('venta', 'canje'));

-- ——— destinos de canje: lista editable (Administración), con «otro» que pide detalle ———
create table if not exists canje_destinos (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id),
  nombre           text not null check (length(btrim(nombre)) between 1 and 60),
  -- true = al elegirlo se escribe el detalle (el caso «otro»).
  requiere_detalle boolean not null default false,
  activo           boolean not null default true,
  orden            integer not null default 0,
  creado_en        timestamptz not null default now()
);
create unique index if not exists canje_destinos_nombre_unico on canje_destinos (tenant_id, lower(btrim(nombre)));

comment on table canje_destinos is
  'Destinos de un canje (influencer, cortesía, degustación…). Los edita Administración; no se borran, se desactivan.';

insert into canje_destinos (tenant_id, nombre, requiere_detalle, orden)
select t.id, d.nombre, d.requiere_detalle, d.orden
  from tenants t
 cross join (values ('Influencer', false, 1), ('Cortesía', false, 2), ('Degustación', false, 3),
                    ('Reposición a cliente', false, 4), ('Otro', true, 99)) as d(nombre, requiere_detalle, orden)
on conflict do nothing;

alter table canje_destinos enable row level security;
revoke all on canje_destinos from anon, authenticated;
grant select on canje_destinos to authenticated;
grant insert, update on canje_destinos to authenticated;
grant select, insert, update on canje_destinos to app_api;
drop policy if exists personal_lee_canje_destinos on canje_destinos;
create policy personal_lee_canje_destinos on canje_destinos for select to authenticated
  using (exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.activo));
drop policy if exists admin_escribe_canje_destinos on canje_destinos;
create policy admin_escribe_canje_destinos on canje_destinos for all to authenticated
  using (exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.rol = 'admin' and u.activo))
  with check (exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.rol = 'admin' and u.activo));
drop policy if exists app_api_canje_destinos on canje_destinos;
create policy app_api_canje_destinos on canje_destinos for all to app_api using (true) with check (true);

-- Un destino no se borra (los canjes viejos lo siguen nombrando): se desactiva.
create or replace function canje_destinos_no_borrar()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Un destino de canje no se borra: desactívalo' using errcode = 'P0001';
end
$$;
drop trigger if exists canje_destinos_no_borrar on canje_destinos;
create trigger canje_destinos_no_borrar before delete on canje_destinos
  for each row execute function canje_destinos_no_borrar();

alter table orders add column if not exists canje_destino_id uuid references canje_destinos(id);
alter table orders add column if not exists canje_destino_detalle text;
alter table orders add column if not exists canje_motivo text;
alter table orders drop constraint if exists orders_canje_completo;
alter table orders add constraint orders_canje_completo check (
  (tipo_pedido <> 'canje' and canje_destino_id is null and canje_destino_detalle is null and canje_motivo is null)
  or (tipo_pedido = 'canje' and total = 0 and tipo_documento = 'interna'
      and canje_destino_id is not null
      and length(btrim(coalesce(canje_motivo, ''))) > 0)
);

-- «Otro» (o cualquier destino que pida detalle) exige el texto; los demás no lo llevan.
create or replace function orders_canje_detalle()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  pide boolean;
begin
  if new.tipo_pedido <> 'canje' then
    return new;
  end if;
  select d.requiere_detalle into pide from canje_destinos d where d.id = new.canje_destino_id;
  if pide and length(btrim(coalesce(new.canje_destino_detalle, ''))) = 0 then
    raise exception 'Este destino de canje pide un detalle' using errcode = '23514';
  end if;
  if not pide then
    new.canje_destino_detalle := null;
  end if;
  return new;
end
$$;
drop trigger if exists orders_canje_detalle on orders;
create trigger orders_canje_detalle before insert or update of tipo_pedido, canje_destino_id, canje_destino_detalle on orders
  for each row execute function orders_canje_detalle();

alter table orders alter column metodo_pago drop not null;

-- ——— cobros ———
create table if not exists cobros (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id),
  order_id      uuid not null references orders(id) on delete cascade,
  medio         text not null check (medio in ('efectivo', 'yape', 'plin', 'transferencia', 'tarjeta')),
  monto         numeric(10,2) not null check (monto > 0),
  caja_turno_id uuid, -- la llave foránea se agrega en la 0064
  anulado       boolean not null default false,
  anulado_por   uuid references auth.users(id),
  anulado_en    timestamptz,
  anulado_motivo text,
  creado_por    uuid references auth.users(id),
  creado_en     timestamptz not null default now(),
  constraint cobros_anulacion_completa check (
    (not anulado and anulado_por is null and anulado_en is null and anulado_motivo is null)
    or (anulado and anulado_en is not null and length(btrim(coalesce(anulado_motivo, ''))) > 0))
);

create index if not exists cobros_order_idx on cobros (order_id);
create index if not exists cobros_turno_idx on cobros (caja_turno_id) where caja_turno_id is not null;

comment on table cobros is
  'Cobros de un pedido (uno o varios, por medio de pago), ligados al turno de caja. No se borran: se anulan. Solo la API.';

-- Un cobro solo cambia para anularse (una vez); nunca se borra.
create or replace function cobros_solo_anular()
returns trigger
language plpgsql
as $$
begin
  if pg_trigger_depth() > 1 then -- cascada de borrar el pedido (solo pedidos de prueba)
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Un cobro no se borra: se anula' using errcode = 'P0001';
  end if;
  if old.anulado
     or new.id <> old.id or new.order_id <> old.order_id or new.medio <> old.medio or new.monto <> old.monto
     or new.creado_por is distinct from old.creado_por or new.creado_en <> old.creado_en
     or (new.caja_turno_id is distinct from old.caja_turno_id and old.caja_turno_id is not null) then
    raise exception 'Un cobro solo se puede anular (una vez)' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists cobros_solo_anular on cobros;
create trigger cobros_solo_anular
  before update or delete on cobros
  for each row execute function cobros_solo_anular();

alter table cobros enable row level security;
revoke all on cobros from anon, authenticated;
grant select, insert, update on cobros to app_api;
drop policy if exists app_api_cobros on cobros;
create policy app_api_cobros on cobros for all to app_api using (true) with check (true);

-- ——— Métricas: un canje no es venta ———
-- Mismas definiciones de la 0058 (hora de Lima, no anuladas, sin clientes internos, sin mayoristas, solo dirección)
-- con una condición más: `o.tipo_pedido <> 'canje'`.

create or replace function metricas_kpis(p_desde date, p_hasta date, p_sede_id uuid default null)
returns table(pedidos bigint, ingresos numeric, ticket_promedio numeric)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.rol = 'admin') then
    raise exception 'Las métricas son solo para dirección' using errcode = '42501';
  end if;
  return query
  select
    count(*)::bigint,
    coalesce(sum(o.total), 0)::numeric,
    case when count(*) = 0 then 0::numeric else round(coalesce(sum(o.total), 0) / count(*), 2) end
  from orders o
  where o.creado_en >= (p_desde::timestamp at time zone 'America/Lima')
    and o.creado_en < ((p_hasta + 1)::timestamp at time zone 'America/Lima')
    and o.estado <> 'cancelled'
    and o.canal <> 'mayorista'
    and o.tipo_pedido <> 'canje'
    and not exists (select 1 from customers cu where cu.id = o.customer_id and cu.es_interno)
    and (p_sede_id is null or o.sede_id = p_sede_id);
end
$$;

create or replace function metricas_productos_vendidos(p_desde date, p_hasta date, p_sede_id uuid default null)
returns table(id uuid, nombre text, cantidad bigint, ingresos numeric)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.rol = 'admin') then
    raise exception 'Las métricas son solo para dirección' using errcode = '42501';
  end if;
  return query
  select
    coalesce(p.id, c.id),
    coalesce(p.nombre, c.nombre, oi.nombre_producto),
    sum(oi.cantidad)::bigint,
    sum(oi.precio_unitario * oi.cantidad)::numeric
  from order_items oi
  join orders o on o.id = oi.order_id
  left join products p on p.id = oi.product_id
  left join combos c on c.id = oi.combo_id
  where o.creado_en >= (p_desde::timestamp at time zone 'America/Lima')
    and o.creado_en < ((p_hasta + 1)::timestamp at time zone 'America/Lima')
    and o.estado <> 'cancelled'
    and o.canal <> 'mayorista'
    and o.tipo_pedido <> 'canje'
    and not exists (select 1 from customers cu where cu.id = o.customer_id and cu.es_interno)
    and (p_sede_id is null or o.sede_id = p_sede_id)
    and (oi.product_id is not null or oi.combo_id is not null)
  group by coalesce(p.id, c.id), coalesce(p.nombre, c.nombre, oi.nombre_producto);
end
$$;

create or replace function metricas_tendencia_diaria(p_desde date, p_hasta date, p_sede_id uuid default null)
returns table(fecha date, pedidos bigint, ingresos numeric)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.rol = 'admin') then
    raise exception 'Las métricas son solo para dirección' using errcode = '42501';
  end if;
  return query
  select
    dias.fecha::date,
    coalesce(count(o.id), 0)::bigint,
    coalesce(sum(o.total), 0)::numeric
  from generate_series(p_desde::timestamp, p_hasta::timestamp, interval '1 day') as dias(fecha)
  left join orders o
    on o.creado_en >= (dias.fecha at time zone 'America/Lima')
   and o.creado_en < ((dias.fecha + interval '1 day') at time zone 'America/Lima')
   and o.estado <> 'cancelled'
    and o.canal <> 'mayorista'
    and o.tipo_pedido <> 'canje'
    and not exists (select 1 from customers cu where cu.id = o.customer_id and cu.es_interno)
   and (p_sede_id is null or o.sede_id = p_sede_id)
  group by dias.fecha
  order by dias.fecha;
end
$$;

create or replace function metricas_sin_asignar(p_desde date, p_hasta date)
returns table(pedidos bigint, ingresos numeric)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from usuarios_dashboard u where u.id = (select auth.uid()) and u.rol = 'admin') then
    raise exception 'Las métricas son solo para dirección' using errcode = '42501';
  end if;
  return query
  select count(*)::bigint, coalesce(sum(o.total), 0)::numeric
  from orders o
  where o.creado_en >= (p_desde::timestamp at time zone 'America/Lima')
    and o.creado_en < ((p_hasta + 1)::timestamp at time zone 'America/Lima')
    and o.estado <> 'cancelled'
    and o.canal <> 'mayorista'
    and o.tipo_pedido <> 'canje'
    and not exists (select 1 from customers cu where cu.id = o.customer_id and cu.es_interno)
    and o.sede_id is null;
end
$$;
