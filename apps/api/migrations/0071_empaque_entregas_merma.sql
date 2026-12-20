-- 0071 — Fase 2 · D2: producción por área, merma, empaque y despacho con entregas parciales.
--
-- Plan aprobado (2026-12-14): NO se agregan estados al pedido. Sigue en «Listo» (out_for_delivery) y:
--   · «Empacado» = todas sus líneas verificadas en empaque (`order_items.cantidad_empacada`, `orders.empacado_en`).
--   · «Entrega parcial» = una o más entregas registradas en `entregas_pedido` sin haberse entregado todo. Cada entrega
--     escribe su salida de stock en ese momento (venta o canje, ligada al turno de caja abierto). Al entregar el resto el
--     pedido pasa a «Entregado» y el trigger de la 0065/0068 descuenta solo lo que falte (pedido − lo que ya salió):
--     no hay salidas dobles.
--   · Un pedido abierto con algo pendiente (empacado o con entrega parcial) de otro día lo sigue viendo Caja, aunque la
--     0066 la limite al día.
--   · Métricas: un pedido con entrega parcial que sigue abierto cuenta como venta solo por lo entregado.
-- Merma: un movimiento de stock «merma» (ya existía el tipo en la 0062) con su motivo de la lista, ligado al turno de
-- caja y al turno del equipo, valorizado a precio de catálogo y con el costo listo para cuando haya insumos.
-- Nada se borra: las entregas se deshacen marcándolas, no eliminándolas.

-- ——————————————————————————————————————————————————— 1. empaque y entrega por línea ————

alter table order_items add column if not exists cantidad_empacada integer not null default 0;
alter table order_items add column if not exists cantidad_entregada integer not null default 0;
alter table order_items drop constraint if exists order_items_cantidad_empacada_valida;
alter table order_items add constraint order_items_cantidad_empacada_valida check (cantidad_empacada between 0 and cantidad);
alter table order_items drop constraint if exists order_items_cantidad_entregada_valida;
alter table order_items add constraint order_items_cantidad_entregada_valida check (cantidad_entregada between 0 and cantidad);

comment on column order_items.cantidad_empacada is 'Lo que empaque verificó de esta línea (Fase 2). Igual a cantidad = línea completa.';
comment on column order_items.cantidad_entregada is 'Lo entregado de esta línea en entregas parciales vigentes (Fase 2). Lo escribe la API.';

alter table orders add column if not exists empacado_en timestamptz;
alter table orders add column if not exists empacado_por uuid references usuarios_dashboard(id);
alter table orders add column if not exists entrega_parcial_en timestamptz;
alter table orders add column if not exists monto_entregado numeric(10,2) not null default 0;
alter table orders drop constraint if exists orders_monto_entregado_valido;
alter table orders add constraint orders_monto_entregado_valido check (monto_entregado >= 0);

comment on column orders.empacado_en is 'Cuándo empaque verificó todas las líneas. El pedido sigue en «Listo»; en pantalla dice «Empacado».';
comment on column orders.entrega_parcial_en is 'Primera entrega parcial vigente. Con el pedido abierto, en pantalla dice «Entrega parcial».';
comment on column orders.monto_entregado is 'Valor de lo entregado en entregas parciales vigentes: lo que Métricas cuenta mientras el pedido siga abierto.';

-- ——————————————————————————————————————————————————————————————— 2. entregas ————

create table if not exists entregas_pedido (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id),
  order_id        uuid not null references orders(id) on delete restrict,
  sede_id         uuid not null references sedes(id) on delete restrict,
  numero          smallint not null check (numero >= 1), -- 1, 2, 3… dentro del pedido
  monto           numeric(10,2) not null default 0 check (monto >= 0),
  -- La que entregó todo lo que faltaba (el pedido pasó a «Entregado» con ella).
  completa        boolean not null default false,
  nota            text check (nota is null or length(btrim(nota)) between 1 and 300),
  entregado_por   uuid references usuarios_dashboard(id),
  entregado_en    timestamptz not null default now(),
  caja_turno_id   uuid references caja_turnos(id) on delete restrict,
  deshecha_en     timestamptz,
  deshecha_por    uuid references usuarios_dashboard(id),
  motivo_deshacer text check (motivo_deshacer is null or length(btrim(motivo_deshacer)) between 3 and 300),
  constraint entregas_pedido_deshecha_con_motivo check ((deshecha_en is null) = (motivo_deshacer is null)),
  constraint entregas_pedido_numero_unico unique (order_id, numero)
);

create index if not exists entregas_pedido_order_idx on entregas_pedido (order_id);
create index if not exists entregas_pedido_sede_idx on entregas_pedido (sede_id, entregado_en desc);

create table if not exists entregas_pedido_items (
  id            uuid primary key default gen_random_uuid(),
  entrega_id    uuid not null references entregas_pedido(id) on delete restrict,
  order_item_id uuid not null references order_items(id) on delete restrict,
  cantidad      integer not null check (cantidad > 0),
  constraint entregas_pedido_items_unico unique (entrega_id, order_item_id)
);

create index if not exists entregas_pedido_items_item_idx on entregas_pedido_items (order_item_id);

comment on table entregas_pedido is
  'Cada entrega de un pedido (Fase 2): qué, cuánto, quién y cuándo. Una entrega parcial deja el pedido abierto. Solo la API; se deshace marcándola.';

alter table entregas_pedido enable row level security;
alter table entregas_pedido_items enable row level security;
grant select, insert, update on entregas_pedido, entregas_pedido_items to app_api;
drop policy if exists entregas_pedido_app_api on entregas_pedido;
create policy entregas_pedido_app_api on entregas_pedido for all to app_api using (true) with check (true);
drop policy if exists entregas_pedido_items_app_api on entregas_pedido_items;
create policy entregas_pedido_items_app_api on entregas_pedido_items for all to app_api using (true) with check (true);

-- ——————————————————————————————————————————————————————————————— 3. merma ————

alter table stock_movimientos add column if not exists merma_motivo text;
alter table stock_movimientos drop constraint if exists stock_movimientos_merma_motivo_valido;
alter table stock_movimientos add constraint stock_movimientos_merma_motivo_valido
  check (merma_motivo is null or merma_motivo in ('quemado', 'roto', 'mal_formado', 'vencido', 'otro'));
-- Solo para lo nuevo: una merma anterior a esta migración no tiene motivo de la lista.
alter table stock_movimientos drop constraint if exists stock_movimientos_merma_con_motivo_de_lista;
alter table stock_movimientos add constraint stock_movimientos_merma_con_motivo_de_lista
  check (tipo <> 'merma' or merma_motivo is not null) not valid;

-- Precio de catálogo al momento (con IGV) y costo (vacío hasta que existan los insumos).
alter table stock_movimientos add column if not exists valor_unitario numeric(10,2);
alter table stock_movimientos add column if not exists costo_unitario numeric(10,2);
alter table stock_movimientos drop constraint if exists stock_movimientos_valores_no_negativos;
alter table stock_movimientos add constraint stock_movimientos_valores_no_negativos
  check ((valor_unitario is null or valor_unitario >= 0) and (costo_unitario is null or costo_unitario >= 0));

-- El turno del equipo en que pasó (0069), además del de caja.
alter table stock_movimientos add column if not exists turno_equipo_id uuid references turnos_equipo(id) on delete restrict;
create index if not exists stock_movimientos_merma_idx on stock_movimientos (sede_id, creado_en) where tipo = 'merma';

-- Nueva referencia: la entrega que sacó el stock.
alter table stock_movimientos drop constraint if exists stock_movimientos_referencia_tipo_check;
alter table stock_movimientos add constraint stock_movimientos_referencia_tipo_check
  check (referencia_tipo in ('caja_turno', 'salida_unidad', 'porcionado', 'produccion', 'entrega'));

comment on column stock_movimientos.merma_motivo is 'Merma (Fase 2): quemado, roto, mal_formado, vencido u otro (con nota en motivo). La degustación va por canje.';

-- ——————————————————————————————— 4. Caja también ve lo pendiente de otro día ————

-- ¿El pedido sigue abierto con algo pendiente (empacado o con una entrega parcial)?
create or replace function pedido_abierto_pendiente(p_estado text, p_empacado_en timestamptz, p_entrega_parcial_en timestamptz)
returns boolean
language sql
immutable
as $$
  select p_estado in ('confirmed', 'paid', 'in_production', 'out_for_delivery')
     and (p_empacado_en is not null or p_entrega_parcial_en is not null)
$$;

grant execute on function pedido_abierto_pendiente(text, timestamptz, timestamptz) to authenticated, app_api;

-- Igual que la 0066, más: Caja ve el pedido abierto con algo pendiente, aunque no sea del día.
create or replace function acceso_a_pedido(p_sede uuid, p_fecha_entrega date, p_creado_en timestamptz, p_pendiente boolean)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select acceso_a_sede(p_sede, array['venta_digital', 'ordenes'], array['produccion', 'empleado_temporal'], true)
      or (
        acceso_a_sede(p_sede, array[]::text[], array['caja'], true)
        and (p_pendiente
             or p_fecha_entrega = (now() at time zone 'America/Lima')::date
             or (p_creado_en at time zone 'America/Lima')::date = (now() at time zone 'America/Lima')::date)
      )
$$;

revoke all on function acceso_a_pedido(uuid, date, timestamptz, boolean) from public, anon;
grant execute on function acceso_a_pedido(uuid, date, timestamptz, boolean) to authenticated;

drop policy if exists orders_select_por_sede on orders;
create policy orders_select_por_sede on orders
  for select to authenticated
  using (acceso_a_pedido(orders.sede_id, orders.fecha_entrega, orders.creado_en,
                         pedido_abierto_pendiente(orders.estado, orders.empacado_en, orders.entrega_parcial_en)));

drop policy if exists orders_update_por_sede on orders;
create policy orders_update_por_sede on orders
  for update to authenticated
  using (
    acceso_a_sede(orders.sede_id, array['venta_digital'], array['produccion', 'empleado_temporal'], false)
    or (acceso_a_sede(orders.sede_id, array[]::text[], array['caja'], false)
        and (pedido_abierto_pendiente(orders.estado, orders.empacado_en, orders.entrega_parcial_en)
             or orders.fecha_entrega = (now() at time zone 'America/Lima')::date
             or (orders.creado_en at time zone 'America/Lima')::date = (now() at time zone 'America/Lima')::date)))
  with check (
    acceso_a_sede(orders.sede_id, array['venta_digital'], array['produccion', 'empleado_temporal'], false)
    or (acceso_a_sede(orders.sede_id, array[]::text[], array['caja'], false)
        and (pedido_abierto_pendiente(orders.estado, orders.empacado_en, orders.entrega_parcial_en)
             or orders.fecha_entrega = (now() at time zone 'America/Lima')::date
             or (orders.creado_en at time zone 'America/Lima')::date = (now() at time zone 'America/Lima')::date)));

drop policy if exists order_items_select_por_sede on order_items;
create policy order_items_select_por_sede on order_items
  for select to authenticated
  using (
    exists (
      select 1 from orders o
      where o.id = order_items.order_id
        and acceso_a_pedido(o.sede_id, o.fecha_entrega, o.creado_en, pedido_abierto_pendiente(o.estado, o.empacado_en, o.entrega_parcial_en))
    )
  );

drop policy if exists customers_select_por_sede on customers;
create policy customers_select_por_sede on customers
  for select to authenticated
  using (
    tiene_perfil_panel(array[]::text[])
    or (customers.es_mayorista and tiene_perfil_panel(array['ordenes']))
    or exists (
      select 1 from orders o
      where o.customer_id = customers.id
        and acceso_a_pedido(o.sede_id, o.fecha_entrega, o.creado_en, pedido_abierto_pendiente(o.estado, o.empacado_en, o.entrega_parcial_en))
    )
  );

-- ————————————————————————————————— 5. Métricas: lo entregado parcialmente ————

-- Lo que vale como venta: un pedido abierto con entrega parcial vale solo lo entregado; el resto, su total.
create or replace function venta_del_pedido(p_estado text, p_entrega_parcial_en timestamptz, p_total numeric, p_monto_entregado numeric)
returns numeric
language sql
immutable
as $$
  select case when p_estado <> 'delivered' and p_entrega_parcial_en is not null then p_monto_entregado else p_total end
$$;

create or replace function cantidad_vendida_linea(p_estado text, p_entrega_parcial_en timestamptz, p_cantidad integer, p_entregada integer)
returns integer
language sql
immutable
as $$
  select case when p_estado <> 'delivered' and p_entrega_parcial_en is not null then p_entregada else p_cantidad end
$$;

grant execute on function venta_del_pedido(text, timestamptz, numeric, numeric) to authenticated, app_api;
grant execute on function cantidad_vendida_linea(text, timestamptz, integer, integer) to authenticated, app_api;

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
    coalesce(sum(venta_del_pedido(o.estado, o.entrega_parcial_en, o.total, o.monto_entregado)), 0)::numeric,
    case when count(*) = 0 then 0::numeric
         else round(coalesce(sum(venta_del_pedido(o.estado, o.entrega_parcial_en, o.total, o.monto_entregado)), 0) / count(*), 2) end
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
    sum(cantidad_vendida_linea(o.estado, o.entrega_parcial_en, oi.cantidad, oi.cantidad_entregada))::bigint,
    sum(oi.precio_unitario * cantidad_vendida_linea(o.estado, o.entrega_parcial_en, oi.cantidad, oi.cantidad_entregada))::numeric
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
    and cantidad_vendida_linea(o.estado, o.entrega_parcial_en, oi.cantidad, oi.cantidad_entregada) > 0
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
    coalesce(sum(venta_del_pedido(o.estado, o.entrega_parcial_en, o.total, o.monto_entregado)), 0)::numeric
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
  select count(*)::bigint, coalesce(sum(venta_del_pedido(o.estado, o.entrega_parcial_en, o.total, o.monto_entregado)), 0)::numeric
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
