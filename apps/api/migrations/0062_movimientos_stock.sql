-- 0062 — Movimientos de stock (Fase 1, Entrega B: base común de reservas, canje, caja y Fase 2).
--
-- Hoy `stock` es una foto (`disponible`, `cantidad`) que cada pantalla pisa. Desde aquí cada cambio de CONTEO es un
-- movimiento con motivo, y `stock.cantidad` pasa a ser el saldo que mantiene un trigger. Nada cambia para quien lee
-- `stock` (bot, Pedidos, Stock): la tabla sigue igual, con una columna nueva `reservado`.
--
-- Reglas:
--   · El signo lo decide el tipo (lo sostiene la base): entra produccion, traslado de entrada, devolucion, compra y
--     reserva (+); sale venta, canje, traslado de salida, merma y liberacion (−); ajuste puede ir en ambos sentidos.
--   · `reserva`/`liberacion` mueven `stock.reservado` (lo apartado para encargos), no la cantidad.
--   · Solo se toca una fila de stock que EXISTE y lleva conteo (`cantidad` no nula). Un producto sin conteo sigue
--     como hoy (disponible / agotado): el movimiento queda anotado y no cambia nada.
--   · Stock que no alcanza NO se oculta: si una salida es mayor que el saldo, el saldo queda en 0, el movimiento
--     guarda la cantidad completa y `faltante` = lo que salió sin stock registrado. La vista `stock_faltantes` lo
--     suma por local, día de Lima y turno de caja, para mostrarlo en el cierre como diferencia a explicar.
--   · Red de seguridad: CUALQUIER cambio directo de `stock.cantidad` (pantalla Stock, porcionado, salidas a calle,
--     producido, o una consulta suelta) queda como movimiento `ajuste` con la diferencia: «conteo manual» si lo
--     cambió una persona desde el panel (pantalla Stock), «cambio directo en stock» si fue otra cosa.
--     La Entrega B pasa cada una de esas escrituras a su movimiento con tipo y referencia propios.
--   · Saldo inicial: esta migración anota un `ajuste` «saldo inicial» por cada fila con conteo, para que la suma de
--     movimientos coincida con el saldo de hoy.
--   · El historial no se edita ni se borra: una corrección es otro movimiento (`ajuste`).
--   · Sin permisos para el panel: se escribe y se lee por la API (app_api). La red de seguridad corre con permisos
--     propios (security definer) para que la pantalla Stock siga funcionando.
-- Ninguna fila de stock cambia de valor.

create table if not exists stock_movimientos (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id),
  -- Igual que `stock`: si se borra un local, producto o tamaño (no pasa en producción), su historial se va con él.
  sede_id         uuid not null references sedes(id) on delete cascade,
  product_id      uuid not null references products(id) on delete cascade,
  product_size_id uuid references product_sizes(id) on delete cascade,
  tipo            text not null check (tipo in ('entrada_produccion', 'reserva', 'liberacion', 'venta', 'canje',
                    'traslado_salida', 'traslado_entrada', 'devolucion', 'merma', 'ajuste', 'recepcion_compra')),
  cantidad        integer not null check (cantidad <> 0),
  -- null = general (Fase 2: vitrina / mayorista / ruta).
  destino         text check (destino in ('vitrina', 'mayorista', 'ruta')),
  order_id        uuid references orders(id) on delete set null,
  -- Otra referencia: turno de caja, salida a calle, porcionado…
  referencia_tipo text check (referencia_tipo in ('caja_turno', 'salida_unidad', 'porcionado', 'produccion')),
  referencia_id   uuid,
  motivo          text check (motivo is null or length(btrim(motivo)) between 1 and 300),
  -- Saldo (cantidad o reservado, según el tipo) que quedó en `stock` después del movimiento; null = sin conteo.
  saldo_despues   integer,
  -- Lo que salió sin stock registrado (la salida fue mayor que el saldo). 0 si alcanzó.
  faltante        integer not null default 0 check (faltante >= 0),
  -- Turno de caja en que ocurrió (la llave foránea se agrega en la 0064, con la tabla de turnos).
  caja_turno_id   uuid,
  creado_por      uuid references auth.users(id),
  creado_en       timestamptz not null default now(),
  constraint stock_movimientos_signo check (
    (tipo in ('entrada_produccion', 'traslado_entrada', 'devolucion', 'recepcion_compra', 'reserva') and cantidad > 0)
    or (tipo in ('venta', 'canje', 'traslado_salida', 'merma', 'liberacion') and cantidad < 0)
    or tipo = 'ajuste'),
  constraint stock_movimientos_ajuste_con_motivo check (tipo not in ('ajuste', 'merma') or motivo is not null),
  constraint stock_movimientos_referencia_completa check ((referencia_tipo is null) = (referencia_id is null)),
  constraint stock_movimientos_faltante_solo_en_salidas check (faltante = 0 or cantidad < 0),
  constraint stock_movimientos_faltante_no_mayor check (faltante <= abs(cantidad))
);

create index if not exists stock_movimientos_sku_idx on stock_movimientos (sede_id, product_id, product_size_id, creado_en desc);
create index if not exists stock_movimientos_order_idx on stock_movimientos (order_id) where order_id is not null;
create index if not exists stock_movimientos_faltantes_idx on stock_movimientos (sede_id, creado_en) where faltante > 0;
create index if not exists stock_movimientos_referencia_idx on stock_movimientos (referencia_tipo, referencia_id) where referencia_id is not null;

comment on table stock_movimientos is
  'Cada cambio del conteo de stock, con motivo. Un trigger mantiene stock.cantidad y stock.reservado. Solo la API (app_api); no se edita ni se borra.';

-- Lo apartado para encargos (reservas menos liberaciones). Disponible para vender = cantidad − reservado.
alter table stock add column if not exists reservado integer not null default 0;
alter table stock drop constraint if exists stock_reservado_no_negativo;
alter table stock add constraint stock_reservado_no_negativo check (reservado >= 0);

-- ——— trigger: aplica el movimiento a la fila de stock ———
-- `app.stock_solo_anotar` = '1': el cambio YA ocurrió en `stock` (red de seguridad o saldo inicial); solo se anota.
create or replace function stock_movimientos_aplicar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  fila stock%rowtype;
  resultado integer;
begin
  if current_setting('app.stock_solo_anotar', true) = '1' then
    return new;
  end if;

  select * into fila
    from stock s
   where s.sede_id = new.sede_id
     and s.product_id = new.product_id
     and s.product_size_id is not distinct from new.product_size_id
   for update;

  if not found or fila.cantidad is null then
    new.saldo_despues := null; -- sin conteo: queda anotado, no cambia nada
    new.faltante := 0;
    return new;
  end if;

  -- Mientras se aplica el movimiento, la red de seguridad de `stock` no anota otro.
  perform set_config('app.stock_aplicando_movimiento', '1', true);
  if new.tipo in ('reserva', 'liberacion') then
    resultado := greatest(0, fila.reservado + new.cantidad);
    update stock set reservado = resultado, actualizado_en = now() where id = fila.id;
    new.faltante := 0;
  else
    resultado := greatest(0, fila.cantidad + new.cantidad);
    new.faltante := greatest(0, -(fila.cantidad + new.cantidad));
    update stock set cantidad = resultado, actualizado_en = now() where id = fila.id;
  end if;
  perform set_config('app.stock_aplicando_movimiento', '0', true);
  new.saldo_despues := resultado;
  return new;
end
$$;

drop trigger if exists stock_movimientos_aplicar on stock_movimientos;
create trigger stock_movimientos_aplicar
  before insert on stock_movimientos
  for each row execute function stock_movimientos_aplicar();

-- ——— red de seguridad: un cambio directo de stock.cantidad queda como movimiento ———
create or replace function stock_anotar_cambio_directo()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  antes integer;
  diferencia integer;
begin
  if current_setting('app.stock_aplicando_movimiento', true) = '1' or new.cantidad is null then
    return new;
  end if;
  antes := case when tg_op = 'INSERT' then 0 else coalesce(old.cantidad, 0) end;
  diferencia := new.cantidad - antes;
  if diferencia = 0 then
    return new;
  end if;
  perform set_config('app.stock_solo_anotar', '1', true);
  insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, motivo, saldo_despues, creado_por)
  select p.tenant_id, new.sede_id, new.product_id, new.product_size_id, 'ajuste', diferencia,
         case when auth.uid() is not null then 'conteo manual'  -- la pantalla Stock (sesión de una persona del panel)
              when tg_op = 'INSERT' or old.cantidad is null then 'conteo inicial'
              else 'cambio directo en stock' end,
         new.cantidad, (select u.id from auth.users u where u.id = auth.uid())
    from products p where p.id = new.product_id;
  perform set_config('app.stock_solo_anotar', '0', true);
  return new;
end
$$;

revoke all on function stock_anotar_cambio_directo() from public;

drop trigger if exists stock_anotar_cambio_directo on stock;
create trigger stock_anotar_cambio_directo
  after insert or update of cantidad on stock
  for each row execute function stock_anotar_cambio_directo();

-- ——— el historial no se edita ni se borra ———
create or replace function stock_movimientos_inmutable()
returns trigger
language plpgsql
as $$
begin
  -- Solo se deja pasar la cascada de borrar un local/producto o de quitar un pedido (nivel de trigger > 1).
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'Los movimientos de stock no se editan ni se borran: registra un ajuste' using errcode = 'P0001';
end
$$;

drop trigger if exists stock_movimientos_inmutable on stock_movimientos;
create trigger stock_movimientos_inmutable
  before update or delete on stock_movimientos
  for each row execute function stock_movimientos_inmutable();

-- ——— permisos: solo la API ———
alter table stock_movimientos enable row level security;
revoke all on stock_movimientos from anon, authenticated;
grant select, insert on stock_movimientos to app_api;
drop policy if exists app_api_stock_movimientos_select on stock_movimientos;
create policy app_api_stock_movimientos_select on stock_movimientos for select to app_api using (true);
drop policy if exists app_api_stock_movimientos_insert on stock_movimientos;
create policy app_api_stock_movimientos_insert on stock_movimientos for insert to app_api with check (true);

-- ——— faltantes: lo que salió sin stock registrado, por local, día de Lima y turno ———
create or replace view stock_faltantes
with (security_invoker = true) as
select m.sede_id,
       (m.creado_en at time zone 'America/Lima')::date as fecha,
       m.caja_turno_id,
       m.product_id,
       m.product_size_id,
       sum(m.faltante)::integer as faltante,
       count(*)::integer as movimientos
  from stock_movimientos m
 where m.faltante > 0
 group by 1, 2, 3, 4, 5;

comment on view stock_faltantes is
  'Lo que salió sin stock registrado, por local, día (Lima), turno de caja y producto. Para el cierre: diferencias a explicar.';
revoke all on stock_faltantes from anon, authenticated;
grant select on stock_faltantes to app_api;

-- ——— saldo inicial: la suma de movimientos parte del saldo de hoy ———
-- Una vez por fila con conteo distinto de 0 (si ya tiene «saldo inicial», no se repite).
-- Dentro de un DO: la marca «solo anotar» y el insert van en la misma transacción.
do $$
begin
  perform set_config('app.stock_solo_anotar', '1', true);
  insert into stock_movimientos (tenant_id, sede_id, product_id, product_size_id, tipo, cantidad, motivo, saldo_despues)
  select p.tenant_id, s.sede_id, s.product_id, s.product_size_id, 'ajuste', s.cantidad, 'saldo inicial', s.cantidad
    from stock s
    join products p on p.id = s.product_id
   where s.cantidad is not null and s.cantidad <> 0
     and not exists (
       select 1 from stock_movimientos m
        where m.sede_id = s.sede_id and m.product_id = s.product_id
          and m.product_size_id is not distinct from s.product_size_id
          and m.motivo = 'saldo inicial');
  perform set_config('app.stock_solo_anotar', '0', true);
end $$;
