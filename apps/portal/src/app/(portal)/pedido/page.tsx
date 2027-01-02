'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Loader2, Zap, Banknote, CreditCard, Smartphone, Landmark, MapPin, Wallet, NotebookPen, Calculator, Sparkles, Clock, PawPrint, Check, Truck, type LucideIcon } from 'lucide-react';
import { usePortalCart } from '@/lib/cart-store';
import { auth, orders } from '@/lib/api';
import { formatCOP } from '@/lib/utils';
import { useDestino, type Tarifa } from '@/lib/envio';
import { EnvioNacional } from '@/components/shop/EnvioNacional';
import { promesaEntrega } from '@/components/shop/entrega';

const PAYMENT_METHODS = [
  // Primero el que cierra la venta al momento. Los demás siguen ahí, completos:
  // esconderlos los haría parecer un castigo, y son como ha vendido esta tienda
  // desde siempre.
  { value: 'bold', label: 'Pagar ahora en línea', nota: 'Tarjeta, PSE, Nequi o Daviplata', Icono: Zap },
  { value: 'cash', label: 'Efectivo contra entrega', Icono: Banknote },
  { value: 'card', label: 'Tarjeta al recibir', Icono: CreditCard },
  { value: 'nequi', label: 'Nequi', Icono: Smartphone },
  { value: 'daviplata', label: 'Daviplata', Icono: Smartphone },
  { value: 'transfer', label: 'Transferencia bancaria', Icono: Landmark },
] as { value: string; label: string; nota?: string; Icono: LucideIcon }[];

function Titulo({ Icono, children }: { Icono: LucideIcon; children: React.ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-700"><Icono className="h-4 w-4" /></span>
      {children}
    </h2>
  );
}

function isOutOfHours() {
  const now = new Date();
  const day = now.getDay(); // 0=dom, 6=sab
  const hour = now.getHours();
  if (day === 0) return true; // domingo
  return hour < 10 || hour >= 19;
}

function nextBusinessDay() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return d.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
}

export default function PedidoPage() {
  const router = useRouter();
  const items = usePortalCart((s) => s.items);
  const subtotal = usePortalCart((s) => s.subtotal());
  const pointsToEarn = usePortalCart((s) => s.pointsToEarn());
  const clearCart = usePortalCart((s) => s.clear);

  const { data: me } = useQuery({ queryKey: ['portal-me'], queryFn: auth.me });
  const [shippingAddress, setShippingAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [generalNotes, setGeneralNotes] = useState('');

  // Lo de la última vez ya viene puesto (1-ene-2027): quien repite solo revisa y confirma.
  // Antes había que escribir la dirección en cada pedido. Si ya la está escribiendo, no se toca.
  const { data: anteriores, isPending: buscando } = useQuery({ queryKey: ['portal-orders', 1], queryFn: () => orders.list(1) });
  const [recordada, setRecordada] = useState('');
  const puesto = useRef(false);
  useEffect(() => {
    if (puesto.current || buscando || !me) return;
    puesto.current = true;
    const ultimo = anteriores?.find((o) => o.shipping_mode !== 'national' && o.shipping_address);
    const direccion = [ultimo?.shipping_address, me.address].map((d) => d?.trim() ?? '').find((d) => d.length > 5 && /\d/.test(d)) ?? '';
    setRecordada(direccion);
    setShippingAddress((escrita) => escrita || direccion);
    if (PAYMENT_METHODS.some((m) => m.value === ultimo?.payment_method)) setPaymentMethod(ultimo!.payment_method!);
  }, [anteriores, buscando, me]);

  // Pereira y Dosquebradas: gratis siempre (27-sep-2026). Otra ciudad: transportadora, pagada en línea.
  const [nacional, setNacional] = useState(false);
  const [tarifa, setTarifa] = useState<Tarifa | null>(null);
  const destino = useDestino((s) => s.destino);
  const metodo = nacional ? 'bold' : paymentMethod;
  const shipping = nacional ? (tarifa?.precio ?? 0) : 0;
  const total = subtotal + shipping;

  const confirmado = useRef(false);
  const mutation = useMutation({
    mutationFn: (payload: Parameters<typeof orders.createMulti>[0]) =>
      orders.createMulti(payload),
    onSuccess: (order) => {
      // Si eligió pagar en línea, la API devuelve a dónde mandarlo: la misma
      // página de pago de la tienda. Un solo sitio donde se paga, venga el cliente
      // del portal, del checkout o de un enlace por WhatsApp.
      const pagarEn = (order as { pagar_en?: string }).pagar_en;
      if (pagarEn) {
        // El carrito NO se vacía todavía: si se arrepiente a medio pagar, volver y
        // encontrarlo vacío sería perder la venta por un detalle.
        toast.success('Te llevamos a pagar 🔒');
        window.location.href = pagarEn;
        return;
      }
      confirmado.current = true;
      clearCart();
      toast.success('¡Pedido confirmado! 🎉');
      router.replace(`/orders/${order.id}`);
    },
    onError: (err: Error) => {
      toast.error(err.message ?? 'Error al crear el pedido');
    },
  });

  // Al confirmar, el carrito se vacía y esta salida le ganaba a la del pedido recién hecho:
  // la persona terminaba en la tienda sin ver que había quedado (1-ene-2027).
  const vacio = items.length === 0;
  useEffect(() => {
    if (vacio && !confirmado.current) router.replace('/orders/new');
  }, [vacio, router]);
  if (vacio) return null;

  const correoOk = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(destino.email.trim());
  // Lo que falta se dice en el botón: uno gris sin explicación deja a la gente a medias.
  const falta = nacional
    ? !tarifa ? 'Elige tu ciudad para ver el envío'
      : destino.calle.trim().length < 6 ? 'Escribe la dirección de entrega'
      : !correoOk ? 'Escribe tu correo' : ''
    : shippingAddress.trim().length > 5 ? '' : 'Escribe la dirección de entrega';
  const canSubmit = !falta && !mutation.isPending;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    mutation.mutate({
      items: items.map((i) => ({
        product_id: i.product_id,
        quantity: i.quantity,
        notes: i.notes,
      })),
      shipping_address: nacional ? destino.calle : shippingAddress,
      payment_method: nacional ? 'bold' : paymentMethod,
      general_notes: generalNotes || undefined,
      ...(nacional && tarifa ? {
        shipping_mode: 'national' as const,
        destino: { ...destino, email: destino.email.trim() },
        envio: { carrier: tarifa.carrier, service: tarifa.service, precio: tarifa.precio },
      } : {}),
    });
  }

  return (
    <div className="flex flex-col min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-teal-600 pt-10 pb-6 px-4">
        <div className="flex items-center gap-3 mb-2">
          <button
            onClick={() => router.back()}
            className="p-2 rounded-xl bg-white/20 text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="font-bold text-xl text-white">Confirmar tu pedido</h1>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-4 flex flex-col gap-5 pb-10">
        {/* Fuera de horario */}
        {isOutOfHours() && !nacional && (
          <div className="flex gap-3 bg-amber-50 border border-amber-200 rounded-2xl p-4 text-sm text-amber-800">
            <Clock className="h-5 w-5 shrink-0 text-amber-600" />
            <span>Estamos cerrados ahora. Tu pedido será procesado el{' '}
            <strong>{nextBusinessDay()}</strong> cuando abramos (10am-7pm L-S). Si necesitas
            algo urgente, escríbenos por WhatsApp.</span>
          </div>
        )}

        {/* Sección 1: Items del carrito */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <h2 className="font-bold text-base mb-3">Tu pedido ({items.length} producto{items.length !== 1 ? 's' : ''})</h2>
          <div className="space-y-3">
            {items.map((item) => (
              <div key={item.product_id} className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-gray-100 overflow-hidden shrink-0">
                  {item.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.image_url} alt={item.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-gray-300"><PawPrint className="h-5 w-5" /></div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium line-clamp-1">{item.name}</p>
                  <p className="text-xs text-gray-500">{item.quantity} × {formatCOP(item.unit_price)}</p>
                </div>
                <p className="text-sm font-bold">{formatCOP(item.unit_price * item.quantity)}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Sección 2: Dirección de entrega */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <Titulo Icono={MapPin}>¿A dónde lo llevamos?</Titulo>
          <div role="radiogroup" aria-label="Destino" className="mb-4 grid grid-cols-2 gap-2">
            {([[false, 'Pereira y Dosquebradas', `Gratis. ${promesaEntrega()}`, MapPin], [true, 'Otra ciudad', 'A todo Colombia', Truck]] as [boolean, string, string, LucideIcon][]).map(([v, t, n, Icono]) => (
              <button key={t} type="button" role="radio" aria-checked={nacional === v} onClick={() => setNacional(v)}
                className={`rounded-xl border p-3 text-left ${nacional === v ? 'border-teal-600 bg-teal-50' : 'border-gray-200'}`}>
                <Icono className={`h-5 w-5 ${nacional === v ? 'text-teal-700' : 'text-gray-500'}`} />
                <span className="mt-1.5 block text-sm font-bold leading-tight">{t}</span>
                <span className="block text-xs text-gray-600">{n}</span>
              </button>
            ))}
          </div>
          {nacional ? (
            <EnvioNacional items={items} tarifa={tarifa} onTarifa={setTarifa} correo={me?.email} onLocal={() => setNacional(false)} />
          ) : (<>
          {recordada && (shippingAddress === recordada ? (
            <p className="mb-2 flex items-center gap-1.5 text-[13px] text-gray-600"><Check className="h-4 w-4 shrink-0 text-teal-700" /> Es la que tenemos guardada. Cámbiala si va para otro lado.</p>
          ) : (
            <button type="button" onClick={() => setShippingAddress(recordada)} className="mb-2 min-h-10 text-left text-[13px] font-semibold text-teal-700 underline underline-offset-4">Volver a {recordada}</button>
          ))}
          <textarea
            required
            value={shippingAddress}
            onChange={(e) => setShippingAddress(e.target.value)}
            aria-label="Dirección de entrega"
            placeholder="Ej: Cra 10 # 20-30, Apto 301, Dosquebradas, Risaralda"
            rows={2}
            className="w-full rounded-xl border border-gray-200 p-3 text-base resize-none focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          </>)}
        </div>

        {/* Sección 3: Método de pago */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <Titulo Icono={Wallet}>Método de pago</Titulo>
          <p className="text-xs text-gray-600 mb-3 leading-relaxed">
            {nacional
              ? 'Los envíos a otras ciudades se pagan en línea con el pedido. Al recibir no pagas nada.'
              : <>Entregamos en la zona urbana de Pereira y Dosquebradas y el <strong>domicilio es gratis siempre</strong>, sin mínimo de compra.</>}
          </p>
          <div className="space-y-2">
            {PAYMENT_METHODS.filter((m) => !nacional || m.value === 'bold').map((pm) => (
              <label
                key={pm.value}
                className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-500 ${metodo === pm.value ? 'border-teal-500 bg-teal-50' : 'border-gray-200 hover:bg-gray-50'}`}
              >
                <input
                  type="radio"
                  name="payment"
                  value={pm.value}
                  checked={metodo === pm.value}
                  onChange={() => setPaymentMethod(pm.value)}
                  className="sr-only"
                />
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${metodo === pm.value ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
                  <pm.Icono className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{pm.label}</span>
                  {pm.nota && (
                    <span className="block text-xs text-gray-500">{pm.nota}</span>
                  )}
                </span>
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${metodo === pm.value ? 'border-teal-600 bg-teal-600 text-white' : 'border-gray-300'}`}>
                  {metodo === pm.value && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
              </label>
            ))}
          </div>
        </div>

        {/* Sección 4: Notas generales */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <Titulo Icono={NotebookPen}>Notas del pedido <span className="font-normal text-gray-400">(opcional)</span></Titulo>
          <textarea
            value={generalNotes}
            onChange={(e) => setGeneralNotes(e.target.value)}
            placeholder="Ej: Tocar el timbre, dejar con el portero, etc."
            rows={2}
            className="w-full rounded-xl border border-gray-200 p-3 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>

        {/* Sección 5: Resumen final */}
        <div className="bg-white rounded-2xl shadow-sm p-4 space-y-2">
          <Titulo Icono={Calculator}>Resumen</Titulo>
          <div className="flex justify-between text-sm text-gray-600">
            <span>Subtotal</span>
            <span>{formatCOP(subtotal)}</span>
          </div>
          <div className="flex justify-between text-sm text-gray-600">
            <span>Envío</span>
            <span>{!nacional ? 'Gratis' : tarifa ? `${tarifa.carrier_nombre} · ${formatCOP(shipping)}` : 'Elige tu ciudad'}</span>
          </div>
          <div className="flex justify-between font-bold text-lg border-t pt-2 mt-2">
            <span>Total</span>
            <span className="text-teal-700">{formatCOP(total)}</span>
          </div>
          <p className="flex items-center justify-center gap-1.5 text-xs text-teal-600 pt-1">
            <Sparkles className="h-3.5 w-3.5" /> Al entregarlo sumas <strong>{pointsToEarn} puntos</strong> para tu snack gratis
          </p>
        </div>

        {/* Siempre a la vista: quien repite no tiene que bajar hasta el final para confirmar. */}
        <div className="flotante sticky bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] z-20 short:bottom-14">
        <button
          type="submit"
          disabled={!canSubmit}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#FBB03F] px-5 font-display text-[16px] font-bold text-[#0d4a45] shadow-[0_8px_24px_rgba(13,74,69,.28)] transition-transform duration-150 active:scale-[0.98] disabled:bg-gray-200 disabled:text-gray-600 disabled:shadow-none"
        >
          {mutation.isPending ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Confirmando pedido...
            </>
          ) : (
            falta || <>{metodo === 'bold' ? `Pagar ${formatCOP(total)}` : `Confirmar pedido · ${formatCOP(total)}`} <Check className="h-5 w-5" /></>
          )}
        </button>
        </div>
      </form>
    </div>
  );
}
