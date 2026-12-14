-- 0068 — Hallazgos de la prueba de la Entrega C en producción (2026-12-14).
--
-- 1. Venta de mostrador («Se lleva ahora», registrada en caja): no es un encargo. Hasta aquí solo se distinguía
--    porque nacía entregada, y aparecía en Órdenes → Encargos y se sumaba al plan de producción y a la hoja de
--    agendados. Ahora queda marcada en `orders.es_mostrador` (la pone la API al registrarla) y esas listas la dejan
--    fuera. Las ventas de mostrador anteriores se reconocen porque su salida de stock (venta o canje) se escribió en la
--    MISMA transacción que el pedido (mismo `now()`); las salidas al entregar un encargo se escriben después.
--
-- 2. Salida de stock al entregar un pedido: el trigger de la 0065 ya ligaba la devolución (al deshacer una entrega) al
--    turno de caja abierto del local, pero la venta o el canje que escribe al entregar quedaba sin turno. Ahora va al
--    turno abierto del local en ese momento, igual que la devolución; sin turno abierto, queda sin turno. Un turno
--    cerrado nunca cambia (la 0064 lo impide).

alter table orders add column if not exists es_mostrador boolean not null default false;

comment on column orders.es_mostrador is
  'Venta de mostrador («Se lleva ahora»): no es un encargo. No va a Órdenes → Encargos, ni al plan de producción, ni a la hoja de agendados.';

update orders o
   set es_mostrador = true
 where not o.es_mostrador
   and o.canal = 'presencial'
   and exists (
     select 1 from stock_movimientos m
      where m.order_id = o.id and m.tipo in ('venta', 'canje') and m.creado_en = o.creado_en
   );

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
  -- El turno de caja ABIERTO del local en este momento (o ninguno): ahí van la salida al entregar y la devolución.
  turno uuid;
begin
  if new.estado is not distinct from old.estado or new.sede_id is null then
    return new;
  end if;
  turno := (select t.id from caja_turnos t where t.sede_id = new.sede_id and t.cerrado_en is null limit 1);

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
                'el pedido dejó de estar entregado', new.id, usuario, turno);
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
        insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, order_id, creado_por, caja_turno_id)
        values (new.tenant_id, new.sede_id, l.product_id, l.product_size_id,
                case when new.tipo_pedido = 'canje' then 'canje' else 'venta' end, -pendiente, new.id, usuario, turno);
      end if;
    end if;
  end loop;
  return new;
end
$$;

revoke all on function orders_reserva_al_cerrar() from public;
