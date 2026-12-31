'use client';

import { useState, useEffect } from 'react';
import { useBorrador } from '@/lib/borradores';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FileText, XCircle, ShoppingCart, Search, RefreshCw, Eye,
  TrendingUp, DollarSign, Hash, MessageCircle, AlertTriangle,
  Package, User,
} from 'lucide-react';
import { NotasCreditoVenta } from '@/components/NotasCredito';
import { toast } from 'sonner';
import { sales, adminEtl, customers, ApiError, type Order, type OrdersListResponse } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { formatCurrency, formatDate } from '@/lib/utils';
import { usePuede } from '@/lib/auth-store';

const STATUS_BADGE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  Pagado: 'success',
  'Abono parcial': 'warning',
  Pendiente: 'danger',
};

const FUENTE_CRUCE = {
  banco: 'aviso del banco',
  whatsapp: 'solo comprobante de WhatsApp',
  'banco+whatsapp': 'banco y WhatsApp',
} as const;

function buildWhatsAppMsg(order: Order): string {
  const items = order.items.map((i) =>
    `  • ${i.name_snapshot} ×${i.quantity} → $${Number(i.line_total).toLocaleString('es-CO')}`
  ).join('\n');
  return encodeURIComponent(
    `🐾 *¡Gracias por tu compra en Bigotes y Paticas!* 🐾\n\n` +
    `📋 *Orden:* ${order.order_number}\n` +
    `📅 *Fecha:* ${new Date(order.occurred_at).toLocaleDateString('es-CO', { dateStyle: 'medium' })}\n\n` +
    `🛍️ *Productos:*\n${items}\n\n` +
    `💰 *Total:* *$${Number(order.grand_total).toLocaleString('es-CO')}*\n\n` +
    `📱 *¿Ya conocés nuestro portal?* Llevá el historial de tu mascota, acumulá Puntos Bigotes para reclamar snacks gratis y pedí domicilio:\n` +
    `👉 https://mi.bigotesypaticas.com/registro\n\n` +
    `🛒 bigotesypaticas.com · 📸 @bigotesypaticas\n` +
    `📍 Samara Plaza Mall, Local 2 · 320 687 6633\n\n` +
    `¡Gracias por confiar en nosotros! 🐶🐱🐾`
  );
}

function OrderDetailModal({ order, onClose, onCancelDone, onPaymentDone }: { order: Order; onClose: () => void; onCancelDone: () => void; onPaymentDone: () => void }) {
  const qc = useQueryClient();
  const [cancelReason, setCancelReason] = useState('');
  const [showCancel, setShowCancel] = useState(false);
  const anula = usePuede()('sales:refund'); // anular o devolver a pendiente: solo el administrador

  const cancelMut = useMutation({
    mutationFn: () => sales.cancel(order.id, cancelReason),
    onSuccess: () => {
      toast.success('Venta anulada — stock revertido');
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['pos-history'] });
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      onCancelDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // EL CAMINO DE VUELTA. Solo existía "marcar como pagada": un dedo que resbala en
  // la lista dejaba el dato mal para siempre, sin más salida que entrar a la base.
  // Un sistema que no deja corregir un error humano obliga a convivir con él.
  const markPendingMut = useMutation({
    mutationFn: (motivo: string) => sales.markPending(order.id, motivo),
    onSuccess: (res) => {
      toast.success(
        res.payments_removed > 0
          ? `Volvió a ${res.payment_status}. Se quitó ${formatCurrency(res.payments_removed)}`
          : `Volvió a ${res.payment_status}`,
      );
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['pos-history'] });
      qc.invalidateQueries({ queryKey: ['cash-closing-today'] });
      qc.invalidateQueries({ queryKey: ['cash-closings'] });
      onPaymentDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const markPaidMut = useMutation({
    mutationFn: (method: string) => sales.markPaid(order.id, { method, notes: 'Marcada como pagada desde Admin' }),
    onSuccess: (res) => {
      toast.success(`Pago aplicado: ${formatCurrency(res.amount_applied)}`);
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['pos-history'] });
      qc.invalidateQueries({ queryKey: ['cash-closing-today'] });
      qc.invalidateQueries({ queryKey: ['cash-closings'] });
      onPaymentDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function downloadInvoice() {
    sales.downloadInvoice(order.id)
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `comprobante-${order.order_number}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
        toast.success('Comprobante descargado');
      })
      .catch((e: unknown) => {
        const msg = e instanceof ApiError ? e.message : 'No se pudo generar el comprobante';
        toast.error(msg);
      });
  }

  const waText = buildWhatsAppMsg(order);

  if (showCancel) {
    return (
      <Dialog open onClose={() => setShowCancel(false)} title="Anular venta" size="sm">
        <DialogBody className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Se anulará la orden <strong>{order.order_number}</strong> y el stock será revertido automáticamente.
            Esta acción no se puede deshacer.
          </p>
          <div>
            <label className="text-xs font-medium text-muted-foreground uppercase mb-1 block">Motivo (opcional)</label>
            <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Ej: error en la venta, devolución del cliente…" />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowCancel(false)}>Volver</Button>
          <Button variant="destructive" disabled={cancelMut.isPending} onClick={() => cancelMut.mutate()}>
            {cancelMut.isPending ? 'Anulando…' : 'Confirmar anulación'}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} title={order.order_number} size="md">
      <DialogBody className="space-y-4">
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <div><span className="text-muted-foreground">Canal:</span> <span className="font-medium">{order.channel}</span></div>
          <div><span className="text-muted-foreground">Fecha:</span> <span className="font-medium">{formatDate(order.occurred_at)}</span></div>
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">Pago:</span>
            <Badge variant={STATUS_BADGE[order.payment_status] ?? 'neutral'} className="ml-1">{order.payment_status}</Badge>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">Estado:</span>
            <Badge variant={order.status === 'cancelled' ? 'danger' : 'success'} className="ml-1">{order.status}</Badge>
          </div>
          {order.notes && <div className="col-span-2 text-muted-foreground">📝 {order.notes}</div>}
          <ClienteDeVenta order={order} onCambio={onPaymentDone} />
        </div>

        <table className="w-full text-sm rounded-xl border border-border overflow-hidden">
          <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="text-left px-3 py-2">Producto</th>
              <th className="text-right px-3 py-2">Cant.</th>
              <th className="text-right px-3 py-2">Precio</th>
              <th className="text-right px-3 py-2">Dto.</th>
              <th className="text-right px-3 py-2">Total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((it) => (
              <tr key={it.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <div className="font-medium">{it.name_snapshot}</div>
                  <div className="text-xs text-muted-foreground font-mono">{it.sku_snapshot}</div>
                </td>
                <td className="px-3 py-2 text-right">{it.quantity}</td>
                <td className="px-3 py-2 text-right">{formatCurrency(Number(it.unit_price))}</td>
                <td className="px-3 py-2 text-right text-rose-500">{Number(it.discount) > 0 ? `-${formatCurrency(Number(it.discount))}` : '—'}</td>
                <td className="px-3 py-2 text-right font-semibold">{formatCurrency(Number(it.line_total))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted/30 border-t-2 border-border text-sm font-bold">
            {Number(order.discount_total) - (order.bono?.valor ?? 0) > 0 && (
              <tr><td colSpan={4} className="px-3 py-1 text-right text-rose-500 font-normal text-xs">Descuentos</td><td className="px-3 py-1 text-right text-rose-500">-{formatCurrency(Number(order.discount_total) - (order.bono?.valor ?? 0))}</td></tr>
            )}
            {order.bono && (
              <tr><td colSpan={4} className="px-3 py-1 text-right text-orange-600 font-semibold text-xs">🎁 Bono de bienvenida {order.bono.codigo} · {order.bono.email}</td><td className="px-3 py-1 text-right text-orange-600 font-semibold">-{formatCurrency(order.bono.valor)}</td></tr>
            )}
            <tr><td colSpan={4} className="px-3 py-2 text-right">Total</td><td className="px-3 py-2 text-right text-emerald-700 text-base">{formatCurrency(Number(order.grand_total))}</td></tr>
            {Number(order.shipping_total) > 0 && (
              <>
                <tr><td colSpan={4} className="px-3 py-1 text-right font-normal text-xs text-muted-foreground">Envío por transportadora (pagado por el cliente, aparte de la venta)</td><td className="px-3 py-1 text-right font-normal text-xs text-muted-foreground">{formatCurrency(Number(order.shipping_total))}</td></tr>
                <tr><td colSpan={4} className="px-3 py-1 text-right font-normal text-xs text-muted-foreground">Total pagado con el envío</td><td className="px-3 py-1 text-right font-normal text-xs text-muted-foreground">{formatCurrency(Number(order.grand_total) + Number(order.shipping_total))}</td></tr>
              </>
            )}
          </tfoot>
        </table>

        {order.payments.length > 0 && (
          <div className="text-sm">
            <p className="text-xs font-medium text-muted-foreground uppercase mb-1">Pagos recibidos</p>
            {order.payments.map((p) => (
              <div key={p.id} className="flex justify-between py-0.5">
                <span className="text-muted-foreground">{p.method}</span>
                <span className="font-semibold text-emerald-600">{formatCurrency(Number(p.amount))}</span>
              </div>
            ))}
          </div>
        )}

        <CruceDeVenta order={order} onListo={onPaymentDone} />
        {order.bold?.estado === 'cruzado' && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 p-3 text-sm">
            <p className="font-semibold">✓ Entró por Bold: {formatCurrency(order.bold.monto)}</p>
            <p>{order.bold.medio} · {new Date(order.bold.fecha).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}</p>
            <p className="text-xs">
              {order.bold.motivo}
              {order.bold.corrigio && ` · decía ${order.bold.corrigio} y el sistema lo corrigió`}
              {(order.bold.extra ?? 0) > 0 && ` · ${formatCurrency(order.bold.extra ?? 0)} de más quedan como ingreso adicional`}
            </p>
          </div>
        )}

        <NotasCreditoVenta order={order} />

        <div className="flex gap-2 flex-wrap pt-1">
          <Button variant="outline" size="sm" onClick={downloadInvoice}>
            <FileText className="w-4 h-4 mr-1" /> Comprobante PDF
          </Button>
          <a href={`https://wa.me/?text=${waText}`} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm" className="text-emerald-700 border-emerald-300 hover:bg-emerald-50">
              <MessageCircle className="w-4 h-4 mr-1" /> WhatsApp
            </Button>
          </a>
        </div>
      </DialogBody>
      <DialogFooter>
        <div className="flex justify-between w-full">
          <div>
            {order.status !== 'cancelled' && order.payment_status !== 'Pagado' && (
              // Se pregunta el medio: antes quedaba en Efectivo sin avisar (28-dic-2026)
              <select
                value=""
                aria-label="Marcar como pagada: ¿cómo pagó?"
                disabled={markPaidMut.isPending}
                onChange={(e) => e.target.value && markPaidMut.mutate(e.target.value)}
                className="h-9 rounded-md border border-emerald-300 bg-white px-2 text-sm font-medium text-emerald-700 mr-2"
              >
                <option value="">{markPaidMut.isPending ? 'Aplicando pago…' : 'Marcar pagada: ¿cómo pagó?'}</option>
                {['Efectivo', 'Transferencia', 'Nequi', 'Tarjeta'].map((m) => <option key={m}>{m}</option>)}
              </select>
            )}
            {/* Volver a pendiente. Aparece solo si hay algo que revertir, y pide el
                motivo antes de tocar nada: el rastro de POR QUÉ se revirtió es lo
                que hace que el cambio sea control y no un parche. */}
            {anula && order.status !== 'cancelled' && order.payment_status === 'Pagado' && (
              <Button
                variant="outline"
                size="sm"
                disabled={markPendingMut.isPending}
                onClick={() => {
                  const motivo = window.prompt(
                    '¿Por qué vuelve a pendiente?\n(Ej: se marcó por error, el cliente no alcanzó a pagar)',
                  );
                  if (motivo && motivo.trim().length >= 3) markPendingMut.mutate(motivo.trim());
                  else if (motivo !== null) toast.error('Escribe el motivo (mínimo 3 letras)');
                }}
                className="text-amber-700 border-amber-300 hover:bg-amber-50 mr-2"
              >
                {markPendingMut.isPending ? 'Revirtiendo…' : 'Volver a pendiente'}
              </Button>
            )}
            {anula && order.status !== 'cancelled' && (
              <Button variant="outline" size="sm" onClick={() => setShowCancel(true)} className="text-rose-600 border-rose-200 hover:bg-rose-50">
                <XCircle className="w-4 h-4 mr-1" /> Anular venta
              </Button>
            )}
          </div>
          <Button variant="outline" onClick={onClose}>Cerrar</Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}

export default function SalesPage() {
  const qc = useQueryClient();
  const [showDateWarning, setShowDateWarning] = useState(true);
  const jefe = usePuede()('sales:refund');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useBorrador('vista:ventas:buscar', '');

  // Pre-llena el buscador si se llega desde inventario con ?q=NUM_ORDEN
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (q) setSearch(q);
  }, []);
  const [statusFilter, setStatusFilter] = useBorrador('vista:ventas:estado', '');
  const [paymentFilter, setPaymentFilter] = useBorrador('vista:ventas:pago', '');
  const [channelFilter, setChannelFilter] = useBorrador('vista:ventas:canal', '');
  const [dateFrom, setDateFrom] = useBorrador('vista:ventas:desde', '');
  const [dateTo, setDateTo] = useBorrador('vista:ventas:hasta', '');
  const [productFilter, setProductFilter] = useBorrador('vista:ventas:producto', '');
  const [customerFilter, setCustomerFilter] = useBorrador('vista:ventas:cliente', '');
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);

  const fixDatesMut = useMutation({
    mutationFn: () => adminEtl.fixSalesDates(false),
    onSuccess: (res) => {
      toast.success(`Fechas corregidas: ${res.updated} órdenes actualizadas`);
      qc.invalidateQueries({ queryKey: ['orders'] });
      setShowDateWarning(false);
    },
    onError: (e: Error) => toast.error(`Error: ${e.message}`),
  });

  const { data, isLoading } = useQuery<OrdersListResponse>({
    queryKey: ['orders', page, search, productFilter, customerFilter, statusFilter, paymentFilter, channelFilter, dateFrom, dateTo],
    queryFn: () => sales.list({
      page, page_size: 30,
      q: search || undefined,
      product_q: productFilter || undefined,
      customer_q: customerFilter || undefined,
      status: statusFilter || undefined,
      payment_status: paymentFilter || undefined,
      channel: channelFilter || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    }),
    staleTime: 15_000,
  });

  const hasProductOrCustomerFilter = !!(productFilter || customerFilter);

  const totalRevenue = data?.total_revenue ?? 0;
  const avgTicket = data?.avg_ticket ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold font-display flex items-center gap-2">
            <ShoppingCart className="w-6 h-6 text-brand-600" /> Ventas
          </h1>
          <p className="text-sm text-muted-foreground">Historial completo · todos los canales · clic en fila para ver detalle</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => qc.invalidateQueries({ queryKey: ['orders'] })}>
          <RefreshCw className="w-4 h-4 mr-1" /> Actualizar
        </Button>
      </div>

      {/* Date warning banner */}
      {jefe && showDateWarning && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-800">Ventas legadas con fecha incorrecta (2026-05-10)</p>
              <p className="text-xs text-amber-700 mt-0.5">
                Las ventas legadas tienen la fecha de importación en lugar de la fecha real de venta.
                Haz clic en "Corregir fechas" para restaurarlas automáticamente.
              </p>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="border-amber-400 text-amber-800 hover:bg-amber-100"
              onClick={() => fixDatesMut.mutate()}
              disabled={fixDatesMut.isPending}
            >
              {fixDatesMut.isPending ? 'Corrigiendo…' : 'Corregir fechas'}
            </Button>
            <button onClick={() => setShowDateWarning(false)} className="text-amber-500 hover:text-amber-700">
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Total Ventas</span><DollarSign className="w-4 h-4 text-emerald-600" /></div>
          <div className="text-2xl font-bold font-display text-emerald-600">{formatCurrency(totalRevenue)}</div>
          <div className="text-xs text-muted-foreground mt-1">{data?.active_count ?? '…'} ventas activas</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Ticket promedio</span><TrendingUp className="w-4 h-4 text-brand-600" /></div>
          <div className="text-2xl font-bold font-display">{formatCurrency(avgTicket)}</div>
          <div className="text-xs text-muted-foreground mt-1">Con filtros actuales</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Órdenes</span><Hash className="w-4 h-4 text-muted-foreground" /></div>
          <div className="text-2xl font-bold font-display">{data?.total ?? '…'}</div>
          <div className="text-xs text-muted-foreground mt-1">Con filtros actuales</div>
        </Card>
      </div>

      {/* Filters */}
      <Card className="p-3 space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="absolute left-3 top-3 w-4 h-4 text-muted-foreground" />
            <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Buscar por # orden, producto o cliente…" className="pl-9" />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-muted-foreground">Desde</label>
            <Input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="w-40" />
            <label className="text-xs text-muted-foreground">Hasta</label>
            <Input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="w-40" />
            {(dateFrom || dateTo) && (
              <Button size="sm" variant="outline" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1); }}>
                <XCircle className="w-3 h-3" />
              </Button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Package className="absolute left-3 top-3 w-4 h-4 text-muted-foreground" />
            <Input value={productFilter} onChange={(e) => { setProductFilter(e.target.value); setPage(1); }} placeholder="Filtrar por producto…" className="pl-9" />
          </div>
          <div className="relative flex-1 min-w-[200px]">
            <User className="absolute left-3 top-3 w-4 h-4 text-muted-foreground" />
            <Input value={customerFilter} onChange={(e) => { setCustomerFilter(e.target.value); setPage(1); }} placeholder="Filtrar por cliente…" className="pl-9" />
          </div>
          {hasProductOrCustomerFilter && (
            <Button size="sm" variant="outline" onClick={() => { setProductFilter(''); setCustomerFilter(''); setPage(1); }}>
              <XCircle className="w-3 h-3 mr-1" /> Limpiar
            </Button>
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex gap-2 flex-wrap">
            <span className="text-xs font-medium text-muted-foreground self-center">Estado:</span>
            {['', 'confirmed', 'completed', 'cancelled'].map((s) => (
              <Button key={s} variant={statusFilter === s ? 'default' : 'outline'} size="sm" onClick={() => { setStatusFilter(s); setPage(1); }}>
                {s === '' ? 'Todos' : s === 'confirmed' ? 'Confirmada' : s === 'completed' ? 'Completada' : 'Anulada'}
              </Button>
            ))}
          </div>
          <div className="flex gap-2">
            <span className="text-xs font-medium text-muted-foreground self-center">Pago:</span>
            {['', 'Pagado', 'Pendiente', 'Abono parcial'].map((s) => (
              <Button key={s} variant={paymentFilter === s ? 'default' : 'outline'} size="sm" onClick={() => { setPaymentFilter(s); setPage(1); }}>
                {s === '' ? 'Todos' : s}
              </Button>
            ))}
          </div>
          <div className="flex gap-2">
            <span className="text-xs font-medium text-muted-foreground self-center">Canal:</span>
            {['', 'POS', 'STORE', 'STORE_LEGACY', 'PORTAL'].map((s) => (
              <Button key={s} variant={channelFilter === s ? 'default' : 'outline'} size="sm" onClick={() => { setChannelFilter(s); setPage(1); }}>
                {s === '' ? 'Todos' : s}
              </Button>
            ))}
          </div>
        </div>
      </Card>

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left px-4 py-3">Cliente / Orden</th>
                <th className="text-left px-4 py-3 hidden sm:table-cell">Canal</th>
                <th className="text-left px-4 py-3">Fecha</th>
                <th className="text-right px-4 py-3">Total</th>
                <th className="text-right px-4 py-3 hidden md:table-cell">Saldo</th>
                <th className="text-center px-4 py-3">Pago</th>
                <th className="text-center px-4 py-3">Estado</th>
                <th className="text-center px-4 py-3">Ver</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="border-t border-border"><td colSpan={8} className="px-4 py-3"><div className="h-4 bg-muted/40 rounded animate-pulse" /></td></tr>
              )) : data?.items.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-16 text-muted-foreground">
                  <ShoppingCart className="w-12 h-12 mx-auto mb-2 opacity-20" />
                  <p>No hay ventas con los filtros seleccionados</p>
                </td></tr>
              ) : data?.items.map((o) => (
                <tr key={o.id} className="border-t border-border hover:bg-muted/20 cursor-pointer" onClick={() => setDetailOrder(o)}>
                  {/* EL DOCUMENTO SOLO NO DICE NADA. Diego: "ver el número del
                      documento no me dice nada si no puedo ver el cliente, quién me
                      compró, su dirección, su teléfono". Un listado de
                      BP-20261005-0007 obliga a abrir cada venta para saber de qué
                      se trata; con el nombre al lado, el día se lee de un vistazo.
                      El número sigue ahí, en pequeño, porque es lo que se busca
                      cuando hace falta cuadrar algo. */}
                  <td className="px-4 py-3">
                    <div className="font-semibold text-sm leading-tight">
                      {o.customer_name ?? <span className="text-muted-foreground font-normal">Sin cliente</span>}
                    </div>
                    <div className="font-mono text-[11px] text-brand-700">
                      {o.order_number}
                      {o.bono && <span className="ml-1.5 font-sans font-semibold text-orange-600">🎁 bono bienvenida</span>}
                    </div>
                    {(o.customer_phone || o.customer_address) && (
                      <div className="mt-0.5 text-[11px] text-muted-foreground leading-tight">
                        {o.customer_phone && <span className="whitespace-nowrap">📱 {o.customer_phone}</span>}
                        {o.customer_phone && o.customer_address && ' · '}
                        {o.customer_address && (
                          <span>📍 {o.customer_address}{o.customer_city ? `, ${o.customer_city}` : ''}</span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs hidden sm:table-cell">{o.channel}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{formatDate(o.occurred_at)}</td>
                  <td className="px-4 py-3 text-right font-semibold">{formatCurrency(Number(o.grand_total))}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground hidden md:table-cell">
                    {Number(o.balance_due) > 0 ? <span className="text-rose-500 font-medium">{formatCurrency(Number(o.balance_due))}</span> : <span className="text-emerald-500">✓</span>}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <Badge variant={STATUS_BADGE[o.payment_status] ?? 'neutral'}>{o.payment_status}</Badge>
                    {o.cruce?.estado === 'pagada' && Number(o.paid_amount) > 0 && (
                      <div className="mt-1 text-[11px] font-semibold text-emerald-700 leading-tight">
                        ✓ {o.cruce.por === 'sistema' ? 'El sistema lo cruzó' : 'Cruce confirmado'}
                        <div className="font-normal">{FUENTE_CRUCE[o.cruce.fuente]}</div>
                        {o.cruce.corrigio && <div className="font-normal">decía {o.cruce.corrigio}: corregida</div>}
                        {o.ingreso_adicional && <div>+{formatCurrency(o.ingreso_adicional.valor)} excedente</div>}
                      </div>
                    )}
                    {o.bold?.estado === 'cruzado' && (
                      <div className="mt-1 text-[11px] font-semibold text-emerald-700 leading-tight">
                        ✓ {o.bold.medio}
                        {o.bold.corrigio && <div className="font-normal">decía {o.bold.corrigio}: corregida</div>}
                        {(o.bold.extra ?? 0) > 0 && <div>+{formatCurrency(o.bold.extra ?? 0)} de más</div>}
                      </div>
                    )}
                    {o.cruce?.estado === 'posible' && Number(o.balance_due) > 0 && (
                      <div className="mt-1 text-[11px] font-semibold text-amber-700 leading-tight">
                        ¿Es este pago?
                        <div className="font-normal">{formatCurrency(o.cruce.monto)}{o.cruce.quien ? ` · ${o.cruce.quien}` : ' · comprobante'}</div>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <Badge variant={o.status === 'cancelled' ? 'danger' : 'success'}>
                      {o.status === 'cancelled' ? 'Anulada' : o.status === 'confirmed' ? 'Activa' : o.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <button className="p-1.5 rounded text-muted-foreground hover:text-brand-600 hover:bg-brand-50 transition" onClick={(e) => { e.stopPropagation(); setDetailOrder(o); }}>
                      <Eye className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 border-t border-border">
          {data && <Pagination page={page} pageSize={data.page_size} total={data.total} onPageChange={setPage} />}
        </div>
      </Card>

      {detailOrder && (
        <OrderDetailModal
          order={detailOrder}
          onClose={() => setDetailOrder(null)}
          onCancelDone={() => setDetailOrder(null)}
          onPaymentDone={() => setDetailOrder(null)}
        />
      )}
    </div>
  );
}



/** El pago que el sistema encontró para la venta (28-dic-2026): verde si ya lo registró,
 *  ámbar con dos botones si no está seguro. */
function CruceDeVenta({ order, onListo }: { order: Order; onListo: () => void }) {
  const qc = useQueryClient();
  const c = order.cruce;
  const anula = usePuede()('sales:refund');
  const mut = useMutation({
    mutationFn: (es: boolean) => sales.resolverCruce(order.id, es),
    onSuccess: (r, es) => {
      toast.success(es ? `${r.order_number}: ${r.payment_status}` : 'Listo, ese pago no es de esta venta');
      for (const k of ['orders', 'pos-history', 'cash-closing-today', 'cash-closings']) qc.invalidateQueries({ queryKey: [k] });
      onListo();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!c) return null;
  const pagada = c.estado === 'pagada';
  if (pagada ? Number(order.paid_amount) <= 0 : Number(order.balance_due) <= 0) return null;
  return (
    <div className={`rounded-xl border p-3 text-sm ${pagada ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
      <p className="font-semibold">
        {pagada ? (c.por === 'sistema' ? '✓ Pagada: el sistema cruzó el pago' : '✓ Pago cruzado y confirmado') : '¿Este pago es de esta venta?'}
      </p>
      <p>
        {formatCurrency(c.pago_total ?? c.monto)}{c.quien ? ` de ${c.quien}` : ''} · {new Date(c.fecha).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}
      </p>
      <p className="text-xs">{FUENTE_CRUCE[c.fuente]} · {c.motivo}{(c.pago_total ?? c.monto) > c.monto && !order.ingreso_adicional ? ' · el pago cubrió varias ventas' : ''}</p>
      {pagada && order.ingreso_adicional && (
        <p className="mt-1 font-semibold">
          +{formatCurrency(order.ingreso_adicional.valor)} · {order.ingreso_adicional.concepto} (ingreso adicional en el margen de esta venta)
        </p>
      )}
      {pagada && c.corrigio && anula && (
        <Button size="sm" variant="outline" className="mt-2" disabled={mut.isPending} onClick={() => mut.mutate(false)}>
          No es: volver a {c.corrigio}
        </Button>
      )}
      {pagada && c.amarre && !c.corrigio && anula && (
        <Button size="sm" variant="outline" className="mt-2" disabled={mut.isPending} onClick={() => mut.mutate(false)}>
          No es este pago
        </Button>
      )}
      {!pagada && (c.sobra ?? 0) > 0 && (
        <p className="mt-1 text-xs">Si confirmas, los {formatCurrency(c.sobra ?? 0)} de más quedan como ingreso adicional de esta venta.</p>
      )}
      {!pagada && (
        <div className="mt-2 flex gap-2">
          <Button size="sm" disabled={mut.isPending} onClick={() => mut.mutate(true)}>Sí, es este pago</Button>
          <Button size="sm" variant="outline" disabled={mut.isPending} onClick={() => mut.mutate(false)}>No es</Button>
        </div>
      )}
    </div>
  );
}

/**
 * Corregir el cliente de una venta ya registrada, sin anularla (30-nov-2026).
 * Diego: "se fue sin cliente… crear la forma de ponerle el cliente en ventas ya
 * registradas sin necesidad de anular la venta". No toca inventario ni pagos.
 */
function ClienteDeVenta({ order, onCambio }: { order: Order; onCambio: () => void }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState('');
  const [nombre, setNombre] = useState<string | null>(order.customer_name ?? null);
  const { data } = useQuery({
    queryKey: ['clientes-venta', q],
    queryFn: () => customers.list({ q, page_size: 8 }),
    enabled: abierto && q.trim().length >= 2,
  });
  async function elegir(id: string | null, n: string | null) {
    try {
      const r = await sales.asignarCliente(order.id, id, 'Corrección desde Ventas');
      setNombre(n);
      setAbierto(false);
      setQ('');
      toast.success(id ? `${r.order_number} quedó a nombre de ${n}` : `${r.order_number} quedó sin cliente`);
      qc.invalidateQueries({ queryKey: ['orders'] });
      onCambio();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo cambiar el cliente');
    }
  }
  return (
    <div className="col-span-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Cliente:</span>
        <span className="font-medium">{nombre ?? <span className="text-amber-700">Sin cliente</span>}</span>
        {order.status !== 'cancelled' && (
          <button onClick={() => setAbierto((v) => !v)} className="text-xs font-semibold text-primary underline">
            {nombre ? 'Cambiar cliente' : 'Asignar cliente'}
          </button>
        )}
      </div>
      {abierto && (
        <div className="mt-2 rounded-xl border border-border p-2 space-y-1">
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, cédula o celular…" />
          {data?.items.map((c) => (
            <button key={c.id} onClick={() => elegir(c.id, c.full_name)} className="w-full text-left rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
              <b>{c.full_name}</b>
              <span className="text-xs text-muted-foreground"> {c.document_id ? `· ${c.document_id}` : ''} {c.phone ? `· ${c.phone}` : ''}</span>
            </button>
          ))}
          {q.trim().length >= 2 && data && !data.items.length && <p className="text-xs text-muted-foreground px-2">Ningún cliente con eso.</p>}
          {nombre && (
            <button onClick={() => elegir(null, null)} className="text-xs text-muted-foreground underline px-2">Dejar sin cliente</button>
          )}
          <p className="text-[11px] text-muted-foreground px-2">Solo cambia a quién pertenece la venta: no se anula ni se toca el inventario ni los pagos. Queda en el historial quién lo cambió.</p>
        </div>
      )}
    </div>
  );
}
