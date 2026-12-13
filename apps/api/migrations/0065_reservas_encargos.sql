-- 0065 — Reservas de encargos (Fase 1, Entrega C, punto 6).
--
-- Al cargar la producción del día, la API aparta lo de cada encargo de esa fecha con un movimiento `reserva` (0062)
-- ligado a su pedido. Lo disponible para vender (y para el bot) pasa a ser `stock.cantidad − stock.reservado`.
-- Esta migración se ocupa de lo que pasa DESPUÉS, sin importar desde dónde se cambie el estado del pedido (Pedidos,
-- Producción, Órdenes, la API): un trigger en `orders`.
--   · Entregado (`delivered`): la reserva del pedido se libera (`liberacion`) y sale como `venta` (o `canje`). Lo que
--     no estaba reservado también sale como venta (decisión del negocio: toda venta descuenta en los productos con
--     conteo), salvo en las órdenes de mayoristas, que se producen contra su orden y no salen de la vitrina.
--     Lo que ya salió al registrar la venta (venta de mostrador, Entrega B) no se descuenta dos veces.
--   · Anulado (`cancelled`): la reserva se libera; no sale nada.
--   · Deja de estar entregado (se marcó por error): vuelve al stock, como `devolucion` ligada al pedido, lo que salió
--     por él. Si después se vuelve a entregar, sale de nuevo (lo devuelto se descuenta de «lo que ya salió»).
-- `creado_por`: la persona del panel (auth.uid()) o la que la API deja en `app.usuario` dentro de su transacción.
-- `pedido_lineas_stock` dice qué lleva un pedido en stock: sus productos (con el tamaño) y la composición fija de sus
-- combos. Un combo que admite cambios no aporta su composición (lo elegido por el cliente ya viene como línea de
-- producto). La usan este trigger y la API al reservar.

create or replace function pedido_lineas_stock(p_order uuid)
returns table(product_id uuid, product_size_id uuid, cantidad integer)
language sql
stable
set search_path = public, pg_temp
as $$
  select l.product_id, l.product_size_id, sum(l.cantidad)::integer
    from (
      select oi.product_id, ps.id as product_size_id, oi.cantidad
        from order_items oi
        left join product_sizes ps on ps.product_id = oi.product_id and ps.tamano = oi.tamano
       where oi.order_id = p_order and oi.product_id is not null
      union all
      select ci.product_id, ci.product_size_id, ci.cantidad * oi.cantidad
        from order_items oi
        join combos co on co.id = oi.combo_id and not co.permite_cambios
        join combo_items ci on ci.combo_id = oi.combo_id
       where oi.order_id = p_order
    ) l
   group by l.product_id, l.product_size_id
$$;

revoke all on function pedido_lineas_stock(uuid) from public, anon, authenticated;
grant execute on function pedido_lineas_stock(uuid) to app_api;

create or replace function orders_reserva_al_cerrar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  l record;
  reservado integer;
  ya_salio integer;
  pendiente integer;
  -- Quién hizo el cambio: la sesión del panel (auth.uid()) o, si lo cambió la API (conexión app_api, sin auth.uid()),
  -- la persona que la API deja en la transacción (set_config('app.usuario', …), ver withTenantTx). Solo si existe.
  usuario uuid := (
    select u.id from auth.users u
     where u.id = coalesce(auth.uid(), nullif(current_setting('app.usuario', true), '')::uuid));
begin
  if new.estado is not distinct from old.estado or new.sede_id is null then
    return new;
  end if;

  -- Se deshace un «entregado» (se marcó por error): vuelve al stock lo que salió por este pedido.
  if old.estado = 'delivered' then
    for l in
      select m.product_id, m.product_size_id, -sum(m.cantidad)::integer as neto
        from stock_movimientos m
       where m.order_id = new.id and m.sede_id = new.sede_id
         and (m.tipo in ('venta', 'canje') or (m.tipo = 'devolucion' and m.referencia_tipo is null))
       group by m.product_id, m.product_size_id
    loop
      if l.neto > 0 then
        -- Al turno de caja ABIERTO del local (o sin turno si no hay): nunca al turno, quizá ya cerrado, de la venta.
        insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, motivo, order_id, creado_por, caja_turno_id)
        values (new.tenant_id, new.sede_id, l.product_id, l.product_size_id, 'devolucion', l.neto,
                'el pedido dejó de estar entregado', new.id, usuario,
                (select t.id from caja_turnos t where t.sede_id = new.sede_id and t.cerrado_en is null limit 1));
      end if;
    end loop;
  end if;

  if new.estado not in ('delivered', 'cancelled') then
    return new;
  end if;

  for l in select * from pedido_lineas_stock(new.id) loop
    select coalesce(sum(m.cantidad), 0) into reservado
      from stock_movimientos m
     where m.order_id = new.id and m.tipo in ('reserva', 'liberacion')
       and m.product_id = l.product_id and m.product_size_id is not distinct from l.product_size_id;
    if reservado > 0 then
      insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, motivo, order_id, creado_por)
      values (new.tenant_id, new.sede_id, l.product_id, l.product_size_id, 'liberacion', -reservado,
              case when new.estado = 'delivered' then 'entrega del encargo' else 'pedido anulado' end, new.id, usuario);
    end if;

    if new.estado = 'delivered' and (reservado > 0 or new.canal <> 'mayorista') then
      -- Lo que ya salió neto por este pedido (ventas/canjes menos lo devuelto al deshacer un «entregado»).
      select coalesce(-sum(m.cantidad), 0) into ya_salio
        from stock_movimientos m
       where m.order_id = new.id
         and (m.tipo in ('venta', 'canje') or (m.tipo = 'devolucion' and m.referencia_tipo is null))
         and m.product_id = l.product_id and m.product_size_id is not distinct from l.product_size_id;
      pendiente := l.cantidad - ya_salio;
      if pendiente > 0 then
        insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, order_id, creado_por)
        values (new.tenant_id, new.sede_id, l.product_id, l.product_size_id,
                case when new.tipo_pedido = 'canje' then 'canje' else 'venta' end, -pendiente, new.id, usuario);
      end if;
    end if;
  end loop;
  return new;
end
$$;

revoke all on function orders_reserva_al_cerrar() from public;

drop trigger if exists orders_reserva_al_cerrar on orders;
create trigger orders_reserva_al_cerrar
  after update of estado on orders
  for each row execute function orders_reserva_al_cerrar();
