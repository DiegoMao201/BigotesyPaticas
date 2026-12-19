'use client';
// Notas crédito de una venta (19-dic-2026): devolver uno o varios productos, rebajar o
// ajustar el precio, sin tocar la venta. Cada nota tiene su consecutivo (NC-000001) y su
// concepto de la DIAN, listo para la facturación electrónica. Después se le manda al
// cliente la venta corregida por WhatsApp.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Minus, Plus, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { sales, type NotaCredito, type NotasDeVenta, type Order } from '@/lib/api';
import { usePuede } from '@/lib/auth-store';
import { buildWhatsAppUrl } from '@/lib/phone';
import { formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogBody, DialogFooter } from '@/components/ui/dialog';

const fecha = (s: string) => new Date(s).toLocaleDateString('es-CO', { dateStyle: 'medium' });

/** El mensaje de la venta corregida: qué compró, qué devolvió y cuánto queda. */
export function mensajeVentaCorregida(order: Order, r: NotasDeVenta): string {
  const lineas = r.lineas.map((l) => {
    const quedan = l.vendidas - l.devueltas;
    return quedan > 0
      ? `  • ${l.name} ×${quedan}${l.devueltas ? ` (devolviste ${l.devueltas})` : ''}`
      : `  • ~${l.name} ×${l.vendidas}~ (devuelto)`;
  }).join('\n');
  const notas = r.notas.filter((n) => n.concept_code !== 2).map((n) =>
    `  • ${n.number} · ${fecha(n.issued_at)} · ${n.concept}: -${formatCurrency(n.total)}` +
    (n.refund_amount > 0 ? `\n    Te devolvimos ${formatCurrency(n.refund_amount)} por ${n.refund_method}` : ''),
  ).join('\n');
  return (
    `🐾 *Bigotes y Paticas — tu compra actualizada*\n\n` +
    `📋 *Venta:* ${order.order_number} del ${fecha(order.occurred_at)}\n\n` +
    `🛍️ *Te quedaste con:*\n${lineas}\n\n` +
    `🧾 *Notas crédito:*\n${notas}\n\n` +
    `Valor original: ${formatCurrency(r.grand_total)}\n` +
    `💰 *Valor final de tu compra: ${formatCurrency(r.neto)}*\n` +
    (r.balance_due > 0 ? `Saldo pendiente: ${formatCurrency(r.balance_due)}\n` : '') +
    `\n¡Gracias por confiar en nosotros! 🐶🐱`
  );
}

/** Bloque para el detalle de la venta: notas emitidas, valor final y el botón para hacer una. */
export function NotasCreditoVenta({ order }: { order: Order }) {
  const puede = usePuede()('sales:refund');
  const [abierta, setAbierta] = useState(false);
  const { data } = useQuery({ queryKey: ['notas-credito', order.id], queryFn: () => sales.notasCredito(order.id) });
  const visibles = (data?.notas ?? []).filter((n) => n.concept_code !== 2);
  const activa = order.status !== 'cancelled';

  return (
    <div className="space-y-2">
      {!!visibles.length && data && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/40 bg-amber-50/60 dark:bg-amber-950/40 p-3 text-sm space-y-2">
          <p className="text-xs font-medium uppercase text-amber-800 dark:text-amber-300">Notas crédito</p>
          {visibles.map((n) => <FilaNota key={n.id} n={n} />)}
          <div className="flex justify-between border-t border-amber-200 dark:border-amber-500/40 pt-2 font-semibold">
            <span>Valor final de la venta</span><span className="text-emerald-700">{formatCurrency(data.neto)}</span>
          </div>
        </div>
      )}
      <div className="flex gap-2 flex-wrap">
        {puede && activa && (
          <Button variant="outline" size="sm" onClick={() => setAbierta(true)} className="text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-500/40 hover:bg-amber-50 dark:bg-amber-950/40">
            <Undo2 className="w-4 h-4 mr-1" /> Devolver o corregir
          </Button>
        )}
        {!!visibles.length && data && (
          <a href={buildWhatsAppUrl(order.customer_phone, mensajeVentaCorregida(order, data))} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm" className="text-emerald-700 border-emerald-300 hover:bg-emerald-50 dark:bg-emerald-950/40">
              <MessageCircle className="w-4 h-4 mr-1" /> Enviar venta corregida
            </Button>
          </a>
        )}
      </div>
      {abierta && data && <NuevaNota order={order} resumen={data} onClose={() => setAbierta(false)} />}
    </div>
  );
}

function FilaNota({ n }: { n: NotaCredito }) {
  return (
    <div>
      <div className="flex justify-between gap-2">
        <span><span className="font-mono font-semibold">{n.number}</span> · {n.concept}</span>
        <span className="font-semibold text-rose-600">-{formatCurrency(n.total)}</span>
      </div>
      <div className="text-xs text-muted-foreground">
        {fecha(n.issued_at)} · {n.reason}
        {n.items.length > 0 && ` · ${n.items.map((i) => `${i.name} ×${i.quantity}${i.restocked ? '' : ' (no volvió al stock)'}`).join(', ')}`}
        {n.refund_amount > 0 && ` · devuelto ${formatCurrency(n.refund_amount)} por ${n.refund_method}`}
        {n.debt_reduction > 0 && ` · bajó la deuda ${formatCurrency(n.debt_reduction)}`}
      </div>
    </div>
  );
}

function NuevaNota({ order, resumen, onClose }: { order: Order; resumen: NotasDeVenta; onClose: () => void }) {
  const qc = useQueryClient();
  const [concepto, setConcepto] = useState<1 | 3 | 4>(1);
  const [cant, setCant] = useState<Record<string, number>>({});
  const [danado, setDanado] = useState<Record<string, boolean>>({});
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [metodo, setMetodo] = useState('');
  const [hecha, setHecha] = useState<NotaCredito | null>(null);

  const total = concepto === 1
    ? Math.min(resumen.neto, resumen.lineas.reduce((s, l) => s + (cant[l.order_item_id] ?? 0) * l.valor_unidad, 0))
    : Number(monto) || 0;
  const reembolso = Math.max(0, total - resumen.balance_due);
  const listo = total > 0 && total <= resumen.neto && motivo.trim().length >= 3 && (reembolso === 0 || !!metodo);

  const crear = useMutation({
    mutationFn: () => sales.crearNotaCredito(order.id, {
      concepto,
      motivo: motivo.trim(),
      metodo_reembolso: reembolso > 0 ? metodo : undefined,
      ...(concepto === 1
        ? { lineas: resumen.lineas.filter((l) => (cant[l.order_item_id] ?? 0) > 0).map((l) => ({ order_item_id: l.order_item_id, cantidad: cant[l.order_item_id], reingresa: !danado[l.order_item_id] })) }
        : { monto: Number(monto) }),
    }),
    onSuccess: (n) => {
      toast.success(`${n.number} emitida`);
      qc.invalidateQueries({ queryKey: ['notas-credito', order.id] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['pos-history'] });
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      setHecha(n);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Hecha: se ofrece mandar la venta corregida con los datos ya actualizados.
  const { data: nuevo } = useQuery({ queryKey: ['notas-credito', order.id], queryFn: () => sales.notasCredito(order.id), enabled: !!hecha });
  if (hecha) {
    return (
      <Dialog open onClose={onClose} title={`${hecha.number} emitida`} size="sm">
        <DialogBody className="space-y-3 text-sm">
          <FilaNota n={hecha} />
          {hecha.refund_amount > 0 && (
            <p className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-500/40 p-2">Entrégale al cliente <b>{formatCurrency(hecha.refund_amount)}</b> por <b>{hecha.refund_method}</b>. Ya queda restado del cierre de caja de hoy.</p>
          )}
          {nuevo && <p>Valor final de la venta: <b className="text-emerald-700">{formatCurrency(nuevo.neto)}</b></p>}
        </DialogBody>
        <DialogFooter>
          {nuevo && (
            <a href={buildWhatsAppUrl(order.customer_phone, mensajeVentaCorregida(order, nuevo))} target="_blank" rel="noopener noreferrer">
              <Button className="bg-emerald-600 hover:bg-emerald-700"><MessageCircle className="w-4 h-4 mr-1" /> Enviar venta corregida</Button>
            </a>
          )}
          <Button variant="outline" onClick={onClose}>Listo</Button>
        </DialogFooter>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} title={`Nota crédito · ${order.order_number}`} size="md">
      <DialogBody className="space-y-4 text-sm">
        <div className="flex gap-1 flex-wrap" role="tablist">
          {([[1, 'Devolver productos'], [3, 'Rebaja o descuento'], [4, 'Ajuste de precio']] as const).map(([c, l]) => (
            <button key={c} role="tab" aria-selected={concepto === c} onClick={() => setConcepto(c)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium ${concepto === c ? 'bg-brand-500 text-white' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>{l}</button>
          ))}
        </div>

        {concepto === 1 ? (
          <div className="rounded-xl border border-border divide-y divide-border">
            {resumen.lineas.map((l) => {
              const n = cant[l.order_item_id] ?? 0;
              const fijar = (v: number) => setCant((c) => ({ ...c, [l.order_item_id]: Math.max(0, Math.min(l.quedan, v)) }));
              return (
                <div key={l.order_item_id} className={`p-3 flex items-center gap-3 flex-wrap ${l.quedan === 0 ? 'opacity-50' : ''}`}>
                  <div className="flex-1 min-w-[160px]">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-muted-foreground">Vendidas {l.vendidas}{l.devueltas ? ` · ya devueltas ${l.devueltas}` : ''} · {formatCurrency(l.valor_unidad)} c/u</div>
                  </div>
                  {l.quedan > 0 ? (
                    <div className="flex items-center gap-2">
                      <button type="button" aria-label="Menos" onClick={() => fijar(n - 1)} className="w-8 h-8 rounded-lg border border-border grid place-items-center"><Minus className="w-4 h-4" /></button>
                      <span className="w-6 text-center font-semibold">{n}</span>
                      <button type="button" aria-label="Más" onClick={() => fijar(n + 1)} className="w-8 h-8 rounded-lg border border-border grid place-items-center"><Plus className="w-4 h-4" /></button>
                    </div>
                  ) : <span className="text-xs">Todo devuelto</span>}
                  {n > 0 && (
                    <label className="w-full text-xs flex items-center gap-2 text-muted-foreground">
                      <input type="checkbox" checked={!!danado[l.order_item_id]} onChange={(e) => setDanado((d) => ({ ...d, [l.order_item_id]: e.target.checked }))} />
                      Llegó dañado o vencido: no vuelve a la estantería
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <label className="block text-xs font-medium">
            Valor a {concepto === 3 ? 'rebajar' : 'ajustar'} (máximo {formatCurrency(resumen.neto)})
            <Input type="number" min={1} max={resumen.neto} value={monto} onChange={(e) => setMonto(e.target.value)} className="mt-1" />
          </label>
        )}

        <label className="block text-xs font-medium">
          Motivo (queda en la nota)
          <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: no le sirvió la talla, empaque roto, precio mal cobrado" className="mt-1" />
        </label>

        {total > 0 && (
          <div className="rounded-xl bg-muted/50 p-3 space-y-1">
            <div className="flex justify-between"><span>Valor de la nota</span><b>{formatCurrency(total)}</b></div>
            {resumen.balance_due > 0 && <div className="flex justify-between text-xs text-muted-foreground"><span>Baja la deuda pendiente</span><span>{formatCurrency(Math.min(total, resumen.balance_due))}</span></div>}
            <div className="flex justify-between"><span>Valor final de la venta</span><span>{formatCurrency(resumen.neto - total)}</span></div>
            {reembolso > 0 && (
              <div className="pt-2">
                <p className="text-xs font-medium mb-1">¿Cómo le devuelves {formatCurrency(reembolso)}?</p>
                <div className="flex gap-1 flex-wrap">
                  {resumen.metodos_reembolso.map((m) => (
                    <button key={m} type="button" onClick={() => setMetodo(m)}
                      className={`px-3 py-1 rounded-full text-xs font-medium border ${metodo === m ? 'bg-brand-500 text-white border-brand-500' : 'border-border bg-white dark:bg-background'}`}>{m}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button disabled={!listo || crear.isPending} onClick={() => crear.mutate()}>
          {crear.isPending ? 'Emitiendo…' : `Emitir nota por ${formatCurrency(total)}`}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
