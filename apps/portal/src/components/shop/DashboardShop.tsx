'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { pets as petsApi } from '@/lib/api';
import { ProductCard, ProductCardSkeleton } from './ProductCard';
import { ProductSheet } from './ProductSheet';
import { FichaCategoria, useCategorias } from './categorias';
import { especieUnica, useMasVendidos } from './vendidos';
import type { ShopProduct } from './types';
import { promesaEntrega } from './entrega';

/**
 * La tienda en el inicio (8-nov-2026). Lo más vendido y debajo las categorías con su
 * dibujo para ir directo; lo que la persona ya compra tiene su propio bloque (LoDeSiempre).
 */
export function DashboardShop() {
  const router = useRouter();
  const [abierto, setAbierto] = useState<ShopProduct | null>(null);
  const { data: misPets = [] } = useQuery({ queryKey: ['portal-pets'], queryFn: petsApi.list });
  const petType = especieUnica(misPets);
  const { data: vendidos = [], isLoading } = useMasVendidos(petType);
  const { data: categorias = [] } = useCategorias(petType);

  // Lo que esta persona ya compra va arriba, en «Pide lo de siempre».
  const lista = vendidos.slice(0, 14);

  return (
    <section className="mt-1">
      <div className="mb-2.5 flex items-end justify-between">
        <div>
          <h2 className="font-display text-[17px] font-bold leading-tight text-foreground">
            Los más vendidos
          </h2>
          <p className="text-xs text-muted">Domicilio gratis · {promesaEntrega()}</p>
        </div>
        <Link href="/orders/new" className="flex items-center gap-0.5 py-2 text-sm font-semibold text-primary-700">
          Ver tienda <ChevronRight className="h-4 w-4" />
        </Link>
      </div>
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
        {isLoading && lista.length === 0
          ? Array.from({ length: 3 }).map((_, i) => <div key={i} className="w-[150px] shrink-0"><ProductCardSkeleton /></div>)
          : lista.map((p) => (
              <div key={p.id} className="w-[150px] shrink-0">
                <ProductCard p={p} onOpen={setAbierto} />
              </div>
            ))}
      </div>
      {categorias.length > 0 && (
        <div className="-mx-4 mt-2 flex gap-2.5 overflow-x-auto px-4 pb-2 scrollbar-hide">
          {categorias.map((c) => (
            <div key={c.slug} className="w-[104px] shrink-0">
              <FichaCategoria c={c} petType={petType} onClick={() => router.push(`/orders/new?cat=${c.slug}${petType ? `&para=${petType}` : ''}`)} />
            </div>
          ))}
        </div>
      )}
      <ProductSheet
        product={abierto}
        pets={misPets.map((p) => ({ id: p.id, name: p.name, species: p.species }))}
        onClose={() => setAbierto(null)}
      />
    </section>
  );
}
