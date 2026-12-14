-- 0070 — Hora de salida en la salida a calle y en el plan de vitrina (Fase 2, D1 punto 2).
--
-- El destino de cada salida no se escribe a mano: sale de dónde viene (orden de mayorista, encargo, salida a calle o
-- plan de vitrina). Lo que faltaba era la HORA de salida de la ruta y de la vitrina (los pedidos ya la tienen en
-- `orders.horario_entrega`). Mismo formato de texto que los pedidos («7:30 am»); null = sin hora (en «Qué sale hoy» va al
-- final con «Sin hora»).
--
-- Las salidas a calle planificadas también se reservan al marcar lo producido (movimientos `reserva` con destino «ruta»
-- y referencia a la salida); se liberan cuando la salida sale de verdad o se anula. Eso no necesita cambios de esquema:
-- `stock_movimientos.destino` y `referencia_tipo = 'salida_unidad'` existen desde la 0062.

alter table salidas_unidad add column if not exists hora_salida text;
alter table salidas_unidad drop constraint if exists salidas_unidad_hora_salida_check;
alter table salidas_unidad add constraint salidas_unidad_hora_salida_check
  check (hora_salida is null or length(btrim(hora_salida)) between 1 and 20);

alter table plan_vitrina add column if not exists hora_salida text;
alter table plan_vitrina drop constraint if exists plan_vitrina_hora_salida_check;
alter table plan_vitrina add constraint plan_vitrina_hora_salida_check
  check (hora_salida is null or length(btrim(hora_salida)) between 1 and 20);

comment on column salidas_unidad.hora_salida is 'Hora a la que sale la ruta («7:30 am»); null = sin hora.';
comment on column plan_vitrina.hora_salida is 'Hora a la que la vitrina tiene que estar lista («8:40 am»); null = sin hora.';
