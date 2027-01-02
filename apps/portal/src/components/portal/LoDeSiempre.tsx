'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Minus, Plus } from 'lucide-react';
import { orders, type TopProduct } from '@/lib/api';
import { usePortalCart } from '@/lib/cart-store';
import { formatCOP } from '@/lib/utils';
import { promesaEntrega } from '@/components/shop/entrega';

const DIA = 86_400_000;
const diasDesde = (iso: string) => {
  const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10); // hora de Bogotá
  return Math.max(0, Math.round((Date.parse(hoy) - Date.parse(iso)) / DIA));
};

function cuando(p: TopProduct): string {
  if (!p.ultima) return '';
  const d = diasDesde(p.ultima);
  const hace = d === 0 ? 'Lo llevaste hoy' : d === 1 ? 'Lo llevaste ayer' : d < 60 ? `Lo llevaste hace ${d} días` : `Lo llevaste hace ${Math.round(d / 30)} meses`;
  return p.cada_dias ? `${hace}. Sueles pedirlo cada ${p.cada_dias}.` : hace;
}

/** Cuánto le falta para volver a necesitarlo: negativo es que ya se pasó de su costumbre. */
const faltan = (p: TopProduct) => (p.cada_dias && p.ultima ? p.cada_dias - diasDesde(p.ultima) : 999);

/** Lo que esta persona ya compró y hay en la tienda, primero lo que ya le toca. */
export function useLoDeSiempre() {
  const { data = [], isLoading } = useQuery({ queryKey: ['top-products'], queryFn: () => orders.topProducts(8), staleTime: 5 * 60 * 1000 });
  const lista = data
    .filter((p) => p.propio && p.image_url && p.price > 0 && p.in_stock !== false && !/baño|peluquer/i.test(p.name))
    .sort((a, b) => Number(faltan(b) <= 5 && faltan(b) > -60) - Number(faltan(a) <= 5 && faltan(a) > -60));
  return { lista, isLoading };
}

/**
 * El pedido en dos toques (1-ene-2027, Diego: "enfocar la app en pedidos rápidos"). Llega
 * marcado el producto que más repite, con la cantidad de la última vez; el botón lo lleva
 * directo a confirmar, sin pasar por la tienda.
 */
export function LoDeSiempre() {
  const router = useRouter();
  const { lista } = useLoDeSiempre();
  const addItem = usePortalCart((s) => s.addItem);
  const updateQuantity = usePortalCart((s) => s.updateQuantity);
  const [cantidades, setCantidades] = useState<Record<string, number> | null>(null);
  const visibles = lista.slice(0, 3);
  const primero = visibles[0];

  useEffect(() => {
    if (primero && !cantidades) setCantidades({ [primero.id]: Math.min(primero.cantidad ?? 1, 10) });
  }, [primero, cantidades]);

  if (!primero || !cantidades) return null;
  const elegidos = visibles.filter((p) => cantidades[p.id] > 0);
  const total = elegidos.reduce((s, p) => s + p.price * cantidades[p.id], 0);
  const poner = (id: string, n: number) => setCantidades((c) => ({ ...c, [id]: Math.max(0, Math.min(10, n)) }));

  function pedir() {
    const enCarrito = usePortalCart.getState().items;
    for (const p of elegidos) {
      // Si ya estaba en el carrito se deja en la cantidad elegida: tocar dos veces no duplica.
      if (enCarrito.some((i) => i.product_id === p.id)) updateQuantity(p.id, cantidades![p.id]);
      else addItem({ product_id: p.id, sku: p.sku ?? '', name: p.name, image_url: p.image_url, unit_price: p.price, quantity: cantidades![p.id] });
    }
    router.push('/pedido');
  }

  return (
    <section aria-labelledby="lo-de-siempre" className="overflow-hidden rounded-[1.6rem] bg-white shadow-card">
      <div className="px-4 pb-1 pt-4">
        <h2 id="lo-de-siempre" className="font-display text-[21px] font-extrabold leading-tight tracking-tight text-[#0d4a45]">Pide lo de siempre</h2>
        <p className="text-[13px] text-gray-600">{promesaEntrega()}, sin costo en Pereira y Dosquebradas</p>
      </div>
      <ul className="divide-y divide-gray-100 px-4">
        {visibles.map((p) => {
          const n = cantidades[p.id] ?? 0;
          return (
            <li key={p.id} className="flex items-center gap-3 py-3">
              <button type="button" onClick={() => poner(p.id, n ? 0 : p.cantidad ?? 1)} aria-pressed={n > 0} aria-label={`${n ? 'Quitar' : 'Incluir'} ${p.name}`} className="relative h-16 w-16 shrink-0">
                <Image src={p.image_url!} alt="" fill sizes="64px" className="object-contain" />
                <span className={`absolute -left-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full ring-2 ring-white ${n ? 'bg-primary-700 text-white' : 'bg-gray-200 text-transparent'}`}>
                  <Check className="h-3 w-3" strokeWidth={3.5} />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[14px] font-semibold leading-snug text-gray-900">{p.name}</p>
                <p className="mt-0.5 text-[12px] leading-snug text-gray-600">{cuando(p)}</p>
                <p className="mt-0.5 text-[14px] font-bold text-[#0d4a45]">{formatCOP(p.price)}</p>
              </div>
              {n > 0 ? (
                <div className="flex h-10 shrink-0 items-center rounded-full bg-primary-50">
                  <button type="button" onClick={() => poner(p.id, n - 1)} aria-label={`Quitar uno de ${p.name}`} className="flex h-10 w-9 items-center justify-center text-primary-800"><Minus className="h-4 w-4" /></button>
                  <span className="min-w-4 text-center text-sm font-bold tabular-nums" aria-live="polite">{n}</span>
                  <button type="button" onClick={() => poner(p.id, n + 1)} aria-label={`Agregar uno de ${p.name}`} className="flex h-10 w-9 items-center justify-center text-primary-800"><Plus className="h-4 w-4" /></button>
                </div>
              ) : (
                <button type="button" onClick={() => poner(p.id, p.cantidad ?? 1)} aria-label={`Incluir ${p.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-800"><Plus className="h-4 w-4" /></button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="p-3 pt-1">
        <button type="button" onClick={pedir} disabled={!elegidos.length} className="flex h-[52px] w-full items-center justify-between rounded-2xl bg-[#FBB03F] px-5 font-display text-[16px] font-bold text-[#0d4a45] transition-transform duration-150 active:scale-[0.98] disabled:bg-gray-100 disabled:text-gray-500">
          <span>{elegidos.length ? 'Pedir ahora' : 'Escoge qué quieres pedir'}</span>
          {elegidos.length > 0 && <span className="flex items-center gap-2 tabular-nums">{formatCOP(total)} <ArrowRight className="h-5 w-5" /></span>}
        </button>
      </div>
    </section>
  );
}
