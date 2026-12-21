import { Minus, Plus, Trash2, UserRound, X } from 'lucide-react'
import { horaLegible, horarioDelDia } from '@bakebrothers/domain'
import SelectorHora from '../ordenes/SelectorHora'
import { minutosAhoraLima } from '../../utils/ordenes'

// Horas que se ofrecen: hoy, solo las que faltan; en un recojo, solo con el local abierto ese día (si se conoce su horario).
function horasDisponibles(v) {
  const ahora = v.fecha === v.hoy ? minutosAhoraLima() + 1 : 0
  if (v.entrega !== 'recojo' || !v.horarios?.length || !v.fecha) return { desde: ahora, hasta: null, texto: null }
  const dia = horarioDelDia(v.horarios, v.fecha)
  if (!dia) return { desde: 0, hasta: 0, texto: 'El local no abre ese día.' }
  const horario = `${horaLegible(dia.abre)} a ${horaLegible(dia.cierra)}`
  if (ahora >= dia.cierra) return { desde: 0, hasta: 0, texto: `El local ya cerró hoy (${horario}).` }
  return { desde: Math.max(ahora, dia.abre), hasta: dia.cierra, texto: `Ese día el local atiende de ${horario}` }
}

const soles = (n) => `S/ ${Number(n).toFixed(2)}`

export const MEDIOS = [
  ['efectivo', 'Efectivo'],
  ['yape', 'Yape'],
  ['plin', 'Plin'],
  ['tarjeta', 'Tarjeta'],
  ['transferencia', 'Transf.'],
]

/** Botones segmentados (una sola elección), con estados de hover/foco/activo. */
function Segmentos({ valor, opciones, onCambio, etiqueta }) {
  return (
    <div role="radiogroup" aria-label={etiqueta} className="grid gap-1 rounded-xl bg-hueso p-1 ring-1 ring-borde" style={{ gridTemplateColumns: `repeat(${opciones.length}, minmax(0, 1fr))` }}>
      {opciones.map((o) => (
        <button
          key={o.valor}
          type="button"
          role="radio"
          aria-checked={valor === o.valor}
          disabled={o.deshabilitado}
          title={o.ayuda}
          onClick={() => onCambio(o.valor)}
          className={`min-h-10 rounded-lg px-2 py-1.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-acento ${
            valor === o.valor ? 'bg-tinta text-white shadow-sm' : 'text-tinta hover:bg-white disabled:cursor-not-allowed disabled:text-gris/60 disabled:hover:bg-transparent'
          }`}
        >
          {o.texto}
        </button>
      ))}
    </div>
  )
}

const Campo = ({ etiqueta, children, ayuda }) => (
  <label className="block">
    <span className="mb-1 block text-xs font-semibold text-gris">{etiqueta}</span>
    {children}
    {ayuda && <span className="mt-1 block text-[11px] text-gris">{ayuda}</span>}
  </label>
)
const claseInput = 'h-11 w-full rounded-xl border border-borde bg-white px-3 text-base outline-none transition focus:border-acento focus:ring-4 focus:ring-acento/15'

const Bloque = ({ titulo, children, derecha }) => (
  <section className="border-t border-borde/70 pt-3.5">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-gris">{titulo}</h3>
      {derecha}
    </div>
    {children}
  </section>
)

/**
 * El ticket: cliente, líneas y total, entrega, pago, documento (o canje) y nota. Lo usa la columna derecha en
 * escritorio y la hoja «Continuar» en el celular. Toda la lógica vive en la página: aquí solo se pinta.
 */
export default function TicketCaja({ v, set, lineas, onCantidad, onQuitar, total, clientes, docs, destinos, soloLineas = false, sinLineas = false }) {
  const esCanje = v.canje
  const seLleva = v.entrega === 'ahora'
  const horas = horasDisponibles(v)

  const bloqueLineas = (
    <div>
      {lineas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-borde px-3 py-6 text-center text-sm text-gris">Toca un producto para agregarlo.</p>
      ) : (
        <ul className="divide-y divide-borde/60">
          {lineas.map((l) => (
            <li key={l.key} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-tinta">{l.nombre}</p>
                <p className="text-xs text-gris">{l.precio === null ? 'por cotizar' : `${soles(l.precio)} c/u`}</p>
                {l.quedan != null && l.cantidad > l.quedan && (
                  <p className="text-xs font-semibold text-amber-800">
                    {l.quedan === 0 ? 'Sin stock registrado' : l.quedan === 1 ? 'Solo queda 1' : `Solo quedan ${l.quedan}`} · {l.cantidad - l.quedan === 1 ? 'faltará' : 'faltarán'} {l.cantidad - l.quedan}
                  </p>
                )}
              </div>
              <div className="flex items-center rounded-full ring-1 ring-borde">
                <button type="button" aria-label={`Quitar uno de ${l.nombre}`} onClick={() => (l.cantidad > 1 ? onCantidad(l.key, l.cantidad - 1) : onQuitar(l.key))} className="grid h-8 w-8 place-items-center rounded-full text-tinta hover:bg-hueso">
                  {l.cantidad > 1 ? <Minus size={15} /> : <Trash2 size={15} />}
                </button>
                <span className="w-7 text-center text-sm font-bold tabular-nums">{l.cantidad}</span>
                <button type="button" aria-label={`Agregar uno de ${l.nombre}`} onClick={() => onCantidad(l.key, l.cantidad + 1)} className="grid h-8 w-8 place-items-center rounded-full text-tinta hover:bg-hueso">
                  <Plus size={15} />
                </button>
              </div>
              <span className="w-16 text-right text-sm font-bold tabular-nums">{l.precio === null ? '—' : soles(l.precio * l.cantidad)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-baseline justify-between rounded-xl bg-hueso px-3 py-2.5 ring-1 ring-borde">
        <span className="text-sm font-semibold text-gris">{esCanje ? 'Valor (no se cobra)' : 'Total'}</span>
        <span className={`text-2xl font-bold tabular-nums ${esCanje ? 'text-gris line-through decoration-1' : 'text-tinta'}`}>{soles(total)}</span>
      </div>
    </div>
  )

  if (soloLineas) return bloqueLineas

  return (
    <div className="space-y-3.5">
      {/* ——— Cliente ——— */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-gris">Cliente</h3>
          {v.cliente.modo !== 'varios' && (
            <button type="button" onClick={() => set.cliente({ modo: 'varios' })} className="text-xs font-semibold text-acento-oscuro underline underline-offset-2">
              Cliente varios
            </button>
          )}
        </div>
        {v.cliente.modo === 'varios' && (
          <div className="flex items-center gap-2">
            <span className="flex h-11 flex-1 items-center gap-2 rounded-xl bg-hueso px-3 text-sm font-semibold ring-1 ring-borde">
              <UserRound size={16} className="text-gris" aria-hidden /> Cliente varios
            </span>
            <button type="button" onClick={() => set.cliente({ modo: 'buscar', texto: '' })} className="h-11 rounded-xl border border-borde bg-white px-3 text-sm font-semibold hover:border-tinta/40">
              Buscar
            </button>
            <button type="button" onClick={() => set.cliente({ modo: 'nuevo', nombre: '', telefono: '' })} className="h-11 rounded-xl border border-borde bg-white px-3 text-sm font-semibold hover:border-tinta/40">
              + nuevo
            </button>
          </div>
        )}
        {v.cliente.modo === 'buscar' && !v.cliente.elegido && (
          <div>
            <input autoFocus value={v.cliente.texto ?? ''} onChange={(e) => set.cliente({ ...v.cliente, texto: e.target.value })} placeholder="Nombre, teléfono, DNI o RUC…" className={claseInput} />
            {clientes.length > 0 && (
              <ul className="mt-1.5 max-h-48 overflow-auto rounded-xl border border-borde bg-white">
                {clientes.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => set.cliente({ modo: 'buscar', elegido: c })} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-hueso">
                      <span className="truncate font-semibold">{c.nombre}</span>
                      <span className="shrink-0 text-xs text-gris">{c.telefono ?? (c.ruc ? `RUC ${c.ruc}` : c.dni ? `DNI ${c.dni}` : 'sin teléfono')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {v.cliente.modo === 'buscar' && v.cliente.elegido && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-acento-suave px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-tinta">{v.cliente.elegido.nombre}</p>
              <p className="text-xs text-acento-oscuro">
                {v.cliente.elegido.telefono ?? 'sin teléfono'}
                {v.cliente.elegido.ruc ? ` · RUC ${v.cliente.elegido.ruc}` : ''}
              </p>
            </div>
            <button type="button" aria-label="Quitar cliente" onClick={() => set.cliente({ modo: 'buscar', texto: '' })} className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/60">
              <X size={16} />
            </button>
          </div>
        )}
        {v.cliente.modo === 'nuevo' && (
          <div className="grid grid-cols-2 gap-2">
            <input autoFocus value={v.cliente.nombre} onChange={(e) => set.cliente({ ...v.cliente, nombre: e.target.value })} placeholder="Nombre" className={claseInput} />
            <input value={v.cliente.telefono} onChange={(e) => set.cliente({ ...v.cliente, telefono: e.target.value })} placeholder={v.entrega === 'delivery' || v.documento === 'factura' ? 'Teléfono' : 'Teléfono (opcional)'} inputMode="tel" className={claseInput} />
          </div>
        )}
      </section>

      {!sinLineas && <Bloque titulo="Ticket">{bloqueLineas}</Bloque>}

      {/* ——— Entrega ——— */}
      <Bloque titulo="Entrega">
        <Segmentos
          etiqueta="Entrega"
          valor={v.entrega}
          onCambio={set.entrega}
          opciones={[
            { valor: 'ahora', texto: 'Se lleva ahora' },
            { valor: 'recojo', texto: 'Recojo' },
            { valor: 'delivery', texto: 'Delivery', deshabilitado: esCanje, ayuda: esCanje ? 'Un canje se entrega en el local' : undefined },
          ]}
        />
        {!seLleva && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Campo etiqueta="Día">
              <input type="date" value={v.fecha} min={v.hoy} onChange={(e) => set.fecha(e.target.value)} className={claseInput} />
            </Campo>
            <Campo etiqueta="Hora">
              <SelectorHora
                value={v.hora}
                onChange={set.hora}
                vacio="Elegir…"
                className="h-11 bg-white"
                desdeMin={horas.desde}
                hastaMin={horas.hasta}
              />
            </Campo>
            {horas.texto && <p className="col-span-2 text-xs text-gris">{horas.texto}</p>}
          </div>
        )}
        {v.entrega === 'delivery' && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <input value={v.direccion} onChange={(e) => set.direccion(e.target.value)} placeholder="Dirección" className={`${claseInput} col-span-2`} />
            <input value={v.distrito} onChange={(e) => set.distrito(e.target.value)} placeholder="Distrito" className={claseInput} />
            <input value={v.referencia} onChange={(e) => set.referencia(e.target.value)} placeholder="Referencia" className={claseInput} />
          </div>
        )}
      </Bloque>

      {/* ——— Canje o venta ——— */}
      <Bloque
        titulo={esCanje ? 'Canje' : 'Pago'}
        derecha={
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-tinta">
            <input type="checkbox" checked={esCanje} onChange={(e) => set.canje(e.target.checked)} className="h-4 w-4 accent-[var(--color-acento-oscuro)]" />
            Es un canje
          </label>
        }
      >
        {esCanje ? (
          <div className="space-y-2">
            <Campo etiqueta="Para">
              <select value={v.destinoId} onChange={(e) => set.destinoId(e.target.value)} className={claseInput}>
                <option value="">Elegir destino…</option>
                {destinos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nombre}
                  </option>
                ))}
              </select>
            </Campo>
            {destinos.find((d) => d.id === v.destinoId)?.requiere_detalle && (
              <input value={v.destinoDetalle} onChange={(e) => set.destinoDetalle(e.target.value)} placeholder="¿Cuál? (obligatorio)" className={claseInput} />
            )}
            <Campo etiqueta="Motivo (obligatorio)">
              <input value={v.motivo} onChange={(e) => set.motivo(e.target.value)} placeholder="Ej.: colaboración de diciembre" className={claseInput} />
            </Campo>
            <p className="text-[11px] text-gris">Total S/ 0: no se cobra ni lleva boleta. Sale del stock como «canje» y no cuenta en las ventas.</p>
          </div>
        ) : (
          <div className="space-y-2">
            <Segmentos
              etiqueta="Pago"
              valor={v.pagado ? 'pagado' : 'porCobrar'}
              onCambio={(x) => set.pagado(x === 'pagado')}
              opciones={[
                { valor: 'pagado', texto: 'Pagado' },
                { valor: 'porCobrar', texto: 'Por cobrar', deshabilitado: seLleva, ayuda: seLleva ? 'Lo que se lleva ahora se cobra ahora' : undefined },
              ]}
            />
            {v.pagado && (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Medio de pago">
                {MEDIOS.map(([valor, texto]) => (
                  <button
                    key={valor}
                    type="button"
                    role="radio"
                    aria-checked={v.medio === valor}
                    onClick={() => set.medio(valor)}
                    className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${v.medio === valor ? 'bg-acento-oscuro text-white shadow-sm' : 'border border-borde bg-white text-tinta hover:border-acento/60'}`}
                  >
                    {texto}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Bloque>

      {/* ——— Documento ——— */}
      {!esCanje && (
        <Bloque titulo="Documento">
          <Segmentos
            etiqueta="Documento"
            valor={v.documento}
            onCambio={set.documento}
            opciones={[
              { valor: 'interna', texto: 'Venta interna' },
              { valor: 'boleta', texto: 'Boleta', deshabilitado: !docs.ok, ayuda: docs.ok ? undefined : 'Mifact aún no configurado' },
              { valor: 'factura', texto: 'Factura', deshabilitado: !docs.ok, ayuda: docs.ok ? undefined : 'Mifact aún no configurado' },
            ]}
          />
          {!docs.ok && <p className="mt-1.5 text-[11px] text-gris">Boleta y factura: Mifact aún no configurado{docs.razonSocial ? ` para ${docs.razonSocial}` : ''}.</p>}
          {docs.ok && v.documento !== 'interna' && <p className="mt-1.5 text-[11px] text-gris">Se emite en Mifact al registrar, a nombre de {docs.razonSocial}.</p>}
          {v.documento === 'factura' && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <input value={v.ruc} onChange={(e) => set.ruc(e.target.value.replace(/\D/g, '').slice(0, 11))} placeholder="RUC" inputMode="numeric" className={claseInput} />
              <input value={v.razonSocial} onChange={(e) => set.razonSocial(e.target.value)} placeholder="Razón social" className={claseInput} />
              <input value={v.direccionFiscal} onChange={(e) => set.direccionFiscal(e.target.value)} placeholder="Dirección fiscal" className={`${claseInput} col-span-2`} />
            </div>
          )}
          {v.documento === 'boleta' && (
            <div className="mt-2">
              <input value={v.dni} onChange={(e) => set.dni(e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder={total > 700 ? 'DNI (obligatorio sobre S/ 700)' : 'DNI (opcional)'} inputMode="numeric" className={claseInput} />
            </div>
          )}
        </Bloque>
      )}

      <Bloque titulo="Nota">
        <input value={v.nota} onChange={(e) => set.nota(e.target.value)} placeholder="Opcional" className={claseInput} />
      </Bloque>
    </div>
  )
}
