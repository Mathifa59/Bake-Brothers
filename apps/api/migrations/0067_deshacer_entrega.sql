-- 0067 — Deshacer una entrega (Fase 1, Entrega C).
--
-- Un pedido marcado «entregado» por error puede volver a «listo» (`delivered → out_for_delivery`), y solo eso:
--   · solo Administración (perfil `administracion` o rol `admin`, cuenta activa). Cualquier otro perfil sigue
--     bloqueado, también aquí en la base, venga el cambio del panel (auth.uid()) o de la API (`app.usuario`);
--   · con motivo obligatorio: en la misma transacción tiene que quedar una fila en `orders_entregas_deshechas`
--     (quién, cuándo, motivo). Sin ella el cambio se rechaza;
--   · un pedido anulado sigue sin poder cambiar.
-- Al deshacer, el trigger de la 0065 devuelve al stock lo que salió (`devolucion`). Cobros y comprobantes no se tocan.
-- No edita la 0011: reemplaza su función con las mismas transiciones más esta excepción.

create table if not exists orders_entregas_deshechas (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id),
  order_id     uuid not null references orders(id) on delete restrict,
  motivo       text not null check (length(btrim(motivo)) between 3 and 300),
  deshecho_por uuid not null references auth.users(id),
  deshecho_en  timestamptz not null default now()
);

create index if not exists orders_entregas_deshechas_order_idx on orders_entregas_deshechas (order_id);

comment on table orders_entregas_deshechas is
  'Cada vez que Administración devolvió un pedido de «entregado» a «listo»: quién, cuándo y por qué. No se edita ni se borra. Solo la API.';

create or replace function orders_entregas_deshechas_inmutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'El registro de una entrega deshecha no se edita ni se borra' using errcode = 'P0001';
end
$$;

drop trigger if exists orders_entregas_deshechas_inmutable on orders_entregas_deshechas;
create trigger orders_entregas_deshechas_inmutable
  before update or delete on orders_entregas_deshechas
  for each row execute function orders_entregas_deshechas_inmutable();

alter table orders_entregas_deshechas enable row level security;
revoke all on orders_entregas_deshechas from anon, authenticated;
grant select, insert on orders_entregas_deshechas to app_api;
drop policy if exists app_api_orders_entregas_deshechas_select on orders_entregas_deshechas;
create policy app_api_orders_entregas_deshechas_select on orders_entregas_deshechas for select to app_api using (true);
drop policy if exists app_api_orders_entregas_deshechas_insert on orders_entregas_deshechas;
create policy app_api_orders_entregas_deshechas_insert on orders_entregas_deshechas for insert to app_api with check (true);

-- Mismas transiciones que la 0011 (y que packages/domain/src/orderStatus.ts) + deshacer una entrega.
create or replace function validar_transicion_estado_pedido()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  transiciones jsonb := '{
    "draft":            ["confirmed", "cancelled"],
    "confirmed":        ["payment_pending", "paid", "in_production", "cancelled"],
    "payment_pending":  ["paid", "cancelled"],
    "paid":             ["in_production", "cancelled"],
    "in_production":    ["out_for_delivery", "cancelled"],
    "out_for_delivery": ["delivered", "cancelled"],
    "delivered":        [],
    "cancelled":        []
  }'::jsonb;
  quien uuid;
begin
  if new.estado = old.estado then
    return new;
  end if;

  if old.estado = 'delivered' and new.estado = 'out_for_delivery' then
    quien := coalesce(auth.uid(), nullif(current_setting('app.usuario', true), '')::uuid);
    if quien is null or not exists (
      select 1 from usuarios_dashboard u
       where u.id = quien and u.activo and (u.rol = 'admin' or 'administracion' = any(u.perfiles))
    ) then
      raise exception 'Solo Administración puede deshacer una entrega' using errcode = '42501';
    end if;
    if not exists (
      select 1 from orders_entregas_deshechas d
       where d.order_id = new.id and d.deshecho_por = quien and d.deshecho_en = now() -- en esta misma transacción
    ) then
      raise exception 'Para deshacer una entrega hay que registrar el motivo' using errcode = '23514';
    end if;
    return new;
  end if;

  if not (transiciones -> old.estado) ? new.estado then
    raise exception 'Transición de pedido inválida: % → %', old.estado, new.estado
      using errcode = '23514';
  end if;
  return new;
end
$$;

revoke all on function validar_transicion_estado_pedido() from public;
