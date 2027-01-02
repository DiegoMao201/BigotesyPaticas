'use client';

import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Package, MapPin, MessageCircle, CheckCircle2, Truck, Star, Inbox, ClipboardCheck, PackageOpen, PartyPopper, XCircle, CreditCard, Receipt, ListChecks, History, type LucideIcon } from 'lucide-react';
import Image from 'next/image';
import { orders } from '@/lib/api';
import { formatCOP, WHATSAPP_NUMBER } from '@/lib/utils';
import { LoadingSpinner } from '@/components/ui/loading-spinner';

const WORKFLOW_STEPS = [
  { key: 'received',           label: 'Recibimos tu pedido' },
  { key: 'under_review',       label: 'Lo estamos revisando' },
  { key: 'awaiting_customer',  label: 'Falta tu aprobación' },
  { key: 'ready_to_invoice',   label: 'Pedido aprobado' },
  { key: 'invoiced',           label: 'Pedido facturado' },
  { key: 'in_preparation',     label: 'Lo estamos empacando' },
  { key: 'ready_for_delivery', label: 'Listo para salir' },
  { key: 'in_transit',         label: 'Va en camino' },
  { key: 'delivered',          label: 'Entregado' },
];

// Los 9 estados internos se muestran como 5 etapas que el cliente entiende,
// cada una con su icono (antes eran 9 puntos sin nombre y un emoji).
const ETAPAS: { label: string; Icono: LucideIcon; estados: string[] }[] = [
  { label: 'Recibido',   Icono: Inbox,          estados: ['received', 'under_review', 'awaiting_customer'] },
  { label: 'Aprobado',   Icono: ClipboardCheck, estados: ['ready_to_invoice', 'invoiced'] },
  { label: 'Empacando',  Icono: PackageOpen,    estados: ['in_preparation', 'ready_for_delivery'] },
  { label: 'En camino',  Icono: Truck,          estados: ['in_transit'] },
  { label: 'Entregado',  Icono: PartyPopper,    estados: ['delivered'] },
];

const PAYMENT_LABELS: Record<string, string> = {
  bold: 'Pago en línea con Bold',
  cash: 'Efectivo contra entrega',
  card: 'Tarjeta al recibir',
  nequi: 'Nequi',
  daviplata: 'Daviplata',
  transfer: 'Transferencia bancaria',
};

function stepIndex(ws: string): number {
  return WORKFLOW_STEPS.findIndex((s) => s.key === ws);
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const qc = useQueryClient();
  const { data: order, isLoading } = useQuery({
    queryKey: ['portal-order-timeline', id],
    queryFn: () => orders.timeline(id),
  });
  // El cliente aprueba los cambios aquí mismo, sin tener que escribir (28-sep-2026)
  const approve = useMutation({
    mutationFn: () => orders.approveChanges(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal-order-timeline', id] }),
  });

  if (isLoading) return <LoadingSpinner />;
  if (!order) return <p className="p-6 text-center text-muted">Pedido no encontrado.</p>;

  const ws = order.workflow_status ?? order.status;
  const isCancelled = ws === 'cancelled' || order.status === 'cancelled';
  const isDelivered = ws === 'delivered' || order.status === 'delivered';
  const isAwaiting = ws === 'awaiting_customer';
  const currentStep = stepIndex(ws);
  const etapa = Math.max(0, ETAPAS.findIndex((e) => e.estados.includes(ws)));
  const EtapaIcono = ETAPAS[etapa].Icono;

  return (
    <div className="flex flex-col min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b px-4 pt-10 pb-4 sticky top-0 z-10">
        <div className="flex items-center gap-3 mb-1">
          <button onClick={() => router.back()} className="p-2 rounded-xl bg-gray-100 text-gray-600">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="font-bold text-gray-900">Mi pedido</h1>
            <p className="text-xs text-gray-400">{new Date(order.created_at).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4 p-4">
        {/* Status hero */}
        {isCancelled ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-5 text-center">
            <XCircle className="mx-auto mb-2 h-10 w-10 text-red-500" />
            <p className="font-bold text-red-800 text-lg">Pedido cancelado</p>
            {order.customer_facing_notes && (
              <p className="text-sm text-red-600 mt-2">{order.customer_facing_notes}</p>
            )}
          </div>
        ) : isDelivered ? (
          <div className="bg-green-50 border border-green-200 rounded-2xl p-5 text-center">
            <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-green-600 text-white shadow-lg shadow-green-600/30"><PartyPopper className="h-7 w-7" /></div>
            <p className="font-bold text-green-800 text-lg">¡Pedido entregado!</p>
            {order.delivered_at && (
              <p className="text-xs text-green-600 mt-1">
                {new Date(order.delivered_at).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })}
              </p>
            )}
          </div>
        ) : (
          <div className={`relative overflow-hidden rounded-3xl p-5 text-white shadow-lg ${isAwaiting ? 'bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-500/25' : 'bg-gradient-to-br from-teal-600 to-teal-800 shadow-teal-700/25'}`}>
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
                <EtapaIcono className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                  Pedido #{String(id).slice(0, 8).toUpperCase()}
                </p>
                <p className="text-lg font-extrabold leading-tight">{WORKFLOW_STEPS[currentStep]?.label ?? ws}</p>
              </div>
            </div>
            {isAwaiting && (
              <p className="mt-3 text-sm text-white/90">
                Revisamos tu pedido y hay cambios. Mira cómo quedó abajo y apruébalo con un toque.
              </p>
            )}
            {order.customer_facing_notes && (
              <div className="mt-3 flex gap-2 rounded-2xl bg-white p-3 text-left text-sm text-gray-700">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
                {order.customer_facing_notes}
              </div>
            )}

            {/* Rastreo por etapas: la barra se llena hasta la etapa actual */}
            <div className="relative mt-5">
              <div className="absolute left-7 right-7 top-4 h-1 rounded-full bg-white/20" />
              <div
                className="absolute left-7 top-4 h-1 rounded-full bg-white transition-[width] duration-700 ease-out"
                style={{ width: `calc((100% - 3.5rem) * ${etapa / (ETAPAS.length - 1)})` }}
              />
              <ol className="relative flex justify-between">
                {ETAPAS.map(({ label, Icono }, i) => (
                  <li key={label} className="flex w-14 flex-col items-center gap-1.5">
                    <span className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                      i < etapa ? 'bg-white text-teal-700' :
                      i === etapa ? `bg-white ${isAwaiting ? 'text-orange-600' : 'text-teal-700'} ring-4 ring-white/30` :
                      'bg-white/15 text-white/60'
                    }`}>
                      {i < etapa ? <CheckCircle2 className="h-4 w-4" /> : <Icono className="h-4 w-4" />}
                    </span>
                    <span className={`text-center text-[10px] font-semibold leading-tight ${i <= etapa ? 'text-white' : 'text-white/55'}`}>{label}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}

        {/* Aprobación: en el portal con un toque, o dudas por WhatsApp a la tienda */}
        {isAwaiting && (
          <div className="flex flex-col gap-2">
            <button
              onClick={() => approve.mutate()}
              disabled={approve.isPending}
              className="flex items-center justify-center gap-2 py-3.5 rounded-2xl font-bold text-white bg-teal-600 active:scale-[0.99] transition disabled:opacity-60"
            >
              <CheckCircle2 className="h-5 w-5" />
              {approve.isPending ? 'Aprobando…' : 'Aprobar mi pedido así'}
            </button>
            {approve.isError && (
              <p className="text-center text-xs text-red-600">No pudimos aprobarlo. Intenta de nuevo o escríbenos.</p>
            )}
            <a
              href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(`¡Hola! Tengo una duda sobre los cambios de mi pedido #${String(id).slice(0, 8).toUpperCase()}.`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 py-3 rounded-2xl font-semibold text-[#128C7E] bg-white border-2 border-[#25D366]"
            >
              <MessageCircle className="h-5 w-5" />
              Tengo una duda — escribir por WhatsApp
            </a>
          </div>
        )}
        {approve.isSuccess && !isAwaiting && (
          <div className="rounded-2xl bg-teal-50 border border-teal-200 p-4 text-center text-sm font-semibold text-teal-800">
            ¡Listo! Aprobaste tu pedido. Ya lo estamos preparando.
          </div>
        )}

        {/* Envío nacional: con quién va, en qué va y su guía */}
        {order.envio && !isCancelled && (
          <div className="rounded-2xl bg-white p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-gray-900"><Truck className="h-4 w-4 text-teal-600" />Envío a {order.envio.ciudad} con {order.envio.carrier_nombre}</p>
            <p className="mt-1 text-sm text-gray-600">
              {order.envio.estado ?? (order.payment_status === 'paid'
                ? 'Estamos alistando tu pedido. Aquí aparecerá la guía para rastrearlo.'
                : 'Sale cuando se confirme tu pago.')}
              {!isDelivered && order.envio.dias ? ` Tiempo estimado: ${order.envio.dias} desde tu compra.` : ''}
            </p>
            {order.envio.tracking_number && <p className="mt-2 text-sm text-gray-600">Guía <span className="select-all font-mono font-bold text-gray-900">{order.envio.tracking_number}</span></p>}
            {order.envio.track_url && (
              <a href={order.envio.track_url} target="_blank" rel="noopener noreferrer" className="mt-3 flex h-12 items-center justify-center gap-2 rounded-2xl bg-teal-600 text-sm font-bold text-white"><Truck className="h-4 w-4" /> Rastrear mi paquete</a>
            )}
          </div>
        )}

        {/* Items */}
        <div className="bg-white rounded-2xl p-4 flex flex-col gap-3">
          <p className="flex items-center gap-2 font-semibold text-gray-900 text-sm"><Package className="h-4 w-4 text-teal-600" />Productos</p>
          {order.items.map((item) => (
            <div key={item.id} className={`flex items-center gap-3 ${item.is_substituted ? 'bg-amber-50 rounded-xl p-2 -mx-1' : ''}`}>
              <div className="h-14 w-14 rounded-xl bg-gray-50 flex items-center justify-center overflow-hidden shrink-0">
                {item.image_url ? (
                  <Image
                    src={item.image_url}
                    alt={item.name ?? ''}
                    width={56}
                    height={56}
                    className="h-full w-full object-contain p-1"
                  />
                ) : (
                  <Package className="h-6 w-6 text-gray-300" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm text-gray-900 leading-snug">{item.name}</p>
                {item.is_substituted && (
                  <p className="text-xs text-amber-600">↔ Cambio: antes era {item.substituted_from_name}</p>
                )}
                <p className="text-xs text-gray-400">x{item.quantity} · {formatCOP(item.unit_price)} c/u</p>
              </div>
              <p className="text-sm font-bold text-gray-900 shrink-0">{formatCOP(item.subtotal)}</p>
            </div>
          ))}

          {/* Totals */}
          <div className="border-t pt-3 flex flex-col gap-1.5">
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">Subtotal</span>
              <span className="text-gray-900">{formatCOP(order.subtotal)}</span>
            </div>
            {order.discount_amount > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-green-600">Descuento</span>
                <span className="text-green-600">-{formatCOP(order.discount_amount)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">Envío</span>
              <span className="text-gray-900">{order.shipping === 0 ? 'Gratis' : formatCOP(order.shipping)}</span>
            </div>
            <div className="flex justify-between font-bold text-base border-t pt-2 mt-1">
              <span>Total</span>
              <span className="text-teal-700">{formatCOP(order.total)}</span>
            </div>
          </div>
        </div>

        {/* Delivery info */}
        <div className="bg-white rounded-2xl p-4 flex flex-col gap-2">
          <p className="flex items-center gap-2 font-semibold text-gray-900 text-sm mb-1"><ListChecks className="h-4 w-4 text-teal-600" />Detalle</p>
          {order.shipping_address && (
            <div className="flex items-start gap-2 text-sm text-gray-700">
              <MapPin className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
              {order.shipping_address}
            </div>
          )}
          {order.payment_method && (
            <div className="flex items-center gap-2 text-sm text-gray-700">
              <CreditCard className="h-4 w-4 text-gray-400 shrink-0" />
              {PAYMENT_LABELS[order.payment_method] ?? order.payment_method}
            </div>
          )}
          {order.invoice_number && (
            <div className="flex items-center gap-2 text-sm text-gray-700">
              <Receipt className="h-4 w-4 text-gray-400 shrink-0" />
              Factura: {order.invoice_number}
            </div>
          )}
        </div>

        {/* Timeline */}
        {order.timeline.length > 0 && (
          <div className="bg-white rounded-2xl p-4">
            <p className="flex items-center gap-2 font-semibold text-gray-900 text-sm mb-3"><History className="h-4 w-4 text-teal-600" />Historial</p>
            <div className="relative flex flex-col gap-3">
              <div className="absolute left-3 top-3 bottom-3 w-0.5 bg-gray-100" />
              {order.timeline.map((entry, idx) => (
                <div key={idx} className="flex gap-3 relative">
                  <div className="h-6 w-6 rounded-full bg-teal-100 flex items-center justify-center shrink-0 z-10 mt-0.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                  </div>
                  <div className="flex-1 pb-1">
                    <p className="text-sm font-semibold text-gray-900">{entry.label}</p>
                    {entry.notes && <p className="text-xs text-gray-500 mt-0.5">{entry.notes}</p>}
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      {new Date(entry.created_at).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Rate order (if delivered) */}
        {isDelivered && (
          <div className="bg-teal-50 border border-teal-100 rounded-2xl p-4 text-center">
            <Star className="h-8 w-8 text-amber-400 fill-amber-400 mx-auto mb-2" />
            <p className="font-semibold text-teal-800 mb-1">¿Cómo fue tu experiencia?</p>
            <p className="text-xs text-teal-600 mb-3">Tu reseña ayuda a otras familias de Pereira y Dosquebradas a encontrarnos</p>
            <a
              href="https://g.page/r/CfL67OgLB-10EBM/review"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block bg-teal-600 text-white rounded-xl px-5 py-2.5 text-sm font-bold"
            >
              Calificar en Google
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
