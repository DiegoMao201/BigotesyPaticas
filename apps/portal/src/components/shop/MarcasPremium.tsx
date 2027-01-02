'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Truck } from 'lucide-react';

// Las escoge la tienda; si una se queda sin existencias, desaparece sola.
const MARCAS = ['royal-canin', 'hills-v2', 'pro-plan', 'monge', 'br-for-cat', 'br-for-dog'];

interface Vitrina { slug: string; nombre: string; total: number; foto: string }

export function MarcasPremium({ petType }: { petType: string | null }) {
  const { data = [] } = useQuery({
    queryKey: ['marcas-premium', petType],
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      const filas = await Promise.all(MARCAS.map(async (slug): Promise<Vitrina | null> => {
        const qs = new URLSearchParams({ in_stock: 'true', page_size: '6', sort: 'popular', brand: slug });
        if (petType) qs.set('pet_type', petType);
        const r = await fetch(`/api/v1/products/catalog?${qs}`);
        if (!r.ok) return null;
        const d = await r.json();
        const p = d.items?.find((x: { image_url?: string; primary_image_url?: string }) => x.image_url ?? x.primary_image_url);
        return p ? { slug, nombre: p.brand?.name ?? p.brand ?? slug, total: d.total, foto: p.image_url ?? p.primary_image_url } : null;
      }));
      return filas.filter((f): f is Vitrina => !!f);
    },
  });
  if (data.length < 2) return null;
  return (
    <section aria-labelledby="premium">
      <h2 id="premium" className="font-display text-[17px] font-bold leading-tight text-foreground">Alimento premium</h2>
      <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-gray-600"><Truck className="h-4 w-4 shrink-0 text-primary-700" /> También te lo enviamos a otra ciudad de Colombia</p>
      <div className="-mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
        {data.map((m) => (
          <Link key={m.slug} href={`/orders/new?marca=${m.slug}${petType ? `&para=${petType}` : ''}`} className="flex w-[124px] shrink-0 flex-col rounded-[1.35rem] bg-white p-3 shadow-card transition-transform duration-150 active:scale-[0.97]">
            <span className="relative block h-24"><Image src={m.foto} alt="" fill sizes="110px" className="object-contain" /></span>
            <span className="mt-2 font-display text-[15px] font-bold leading-tight text-gray-900">{m.nombre}</span>
            <span className="text-[12px] text-gray-600">{m.total} {m.total === 1 ? 'producto' : 'productos'}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
