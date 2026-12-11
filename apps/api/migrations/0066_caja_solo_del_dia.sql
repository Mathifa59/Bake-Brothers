-- 0066 — Caja ve solo los pedidos del día, también en la base (Fase 1, Entrega C, punto 9).
--
-- Hasta aquí el «solo del día» de Caja era un filtro de la pantalla: la base le dejaba leer todos los pedidos de su
-- local, de cualquier fecha y con sus totales. Desde aquí, una cuenta que llega a un pedido SOLO por el perfil Caja ve
-- (y cambia) únicamente los pedidos de su local que se entregan hoy o que se registraron hoy (fecha de Lima). Si la
-- misma persona además tiene otro perfil (Producción, Venta digital, Órdenes, Administración…), ese perfil le da su
-- acceso de siempre: los perfiles se suman.
-- Lo mismo para las líneas del pedido y para los clientes (que se ven a través de sus pedidos).

create or replace function acceso_a_pedido(p_sede uuid, p_fecha_entrega date, p_creado_en timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select acceso_a_sede(p_sede, array['venta_digital', 'ordenes'], array['produccion', 'empleado_temporal'], true)
      or (
        acceso_a_sede(p_sede, array[]::text[], array['caja'], true)
        and (p_fecha_entrega = (now() at time zone 'America/Lima')::date
             or (p_creado_en at time zone 'America/Lima')::date = (now() at time zone 'America/Lima')::date)
      )
$$;

revoke all on function acceso_a_pedido(uuid, date, timestamptz) from public, anon;
grant execute on function acceso_a_pedido(uuid, date, timestamptz) to authenticated;

-- Ver: igual que la 0054, con Caja acotada al día.
drop policy if exists orders_select_por_sede on orders;
create policy orders_select_por_sede on orders
  for select to authenticated
  using (acceso_a_pedido(orders.sede_id, orders.fecha_entrega, orders.creado_en));

-- Cambiar estado / pago: venta digital (todos los locales); en su local, producción y el transitorio; Caja solo lo
-- del día. Un pedido sin local no lo toca un perfil de local sin tomarlo antes (0035), igual que antes.
drop policy if exists orders_update_por_sede on orders;
create policy orders_update_por_sede on orders
  for update to authenticated
  using (
    acceso_a_sede(orders.sede_id, array['venta_digital'], array['produccion', 'empleado_temporal'], false)
    or (acceso_a_sede(orders.sede_id, array[]::text[], array['caja'], false)
        and (orders.fecha_entrega = (now() at time zone 'America/Lima')::date
             or (orders.creado_en at time zone 'America/Lima')::date = (now() at time zone 'America/Lima')::date)))
  with check (
    acceso_a_sede(orders.sede_id, array['venta_digital'], array['produccion', 'empleado_temporal'], false)
    or (acceso_a_sede(orders.sede_id, array[]::text[], array['caja'], false)
        and (orders.fecha_entrega = (now() at time zone 'America/Lima')::date
             or (orders.creado_en at time zone 'America/Lima')::date = (now() at time zone 'America/Lima')::date)));

drop policy if exists order_items_select_por_sede on order_items;
create policy order_items_select_por_sede on order_items
  for select to authenticated
  using (
    exists (
      select 1 from orders o
      where o.id = order_items.order_id
        and acceso_a_pedido(o.sede_id, o.fecha_entrega, o.creado_en)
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
        and acceso_a_pedido(o.sede_id, o.fecha_entrega, o.creado_en)
    )
  );
