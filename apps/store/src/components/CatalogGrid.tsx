'use client';

import { useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import type { Product } from '@/lib/api';
import { ProductTile } from '@/components/catalog/ProductTile';

interface CatalogGridProps {
  initialItems: Product[];
  totalCount: number;
  /** Los MISMOS filtros con que el servidor armó la primera página (1-ene-2027): "cargar más"
      pedía sin especie ni marca y en Perros iba mezclando productos de gato. */
  apiQuery: string;
  orden: string;
}

const PER_PAGE = 40;

export function CatalogGrid({ initialItems, totalCount, apiQuery, orden }: CatalogGridProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [items, setItems] = useState<Product[]>(initialItems);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [cambiando, cambiar] = useTransition();
  const hayMas = page * PER_PAGE < totalCount;

  async function cargarMas() {
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/products/catalog?${apiQuery}&facets=false&page_size=${PER_PAGE}&page=${page + 1}`);
      if (!res.ok) throw new Error(String(res.status));
      const nuevos = ((await res.json()).items ?? []) as Product[];
      setItems((prev) => {
        const ya = new Set(prev.map((p) => p.id));
        return [...prev, ...nuevos.filter((p) => !ya.has(p.id))];
      });
      setPage(page + 1);
    } catch {
      toast.error('No pudimos cargar más productos. Intenta otra vez.');
    } finally {
      setLoading(false);
    }
  }

  function ordenar(v: string) {
    const qs = new URLSearchParams(searchParams.toString());
    if (v === 'popular') qs.delete('orden');
    else qs.set('orden', v);
    cambiar(() => router.push(`${pathname}${qs.size ? `?${qs}` : ''}`, { scroll: false }));
  }

  return (
    <div aria-busy={cambiando} className={`transition-opacity duration-150 ${cambiando ? 'opacity-50' : ''}`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-gray-900 tabular-nums">{totalCount} {totalCount === 1 ? 'producto' : 'productos'}</p>
        <label className="relative shrink-0">
          <span className="sr-only">Ordenar</span>
          <select
            value={orden}
            onChange={(e) => ordenar(e.target.value)}
            className="h-10 appearance-none rounded-full border border-gray-200 bg-white pl-4 pr-9 text-base font-semibold text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-600 md:text-sm"
          >
            <option value="popular">Más vendidos</option>
            <option value="price_asc">Menor precio</option>
            <option value="price_desc">Mayor precio</option>
            <option value="newest">Nuevos</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 xl:grid-cols-5">
        {items.map((p) => <ProductTile key={p.id} p={p} />)}
      </div>

      {hayMas && (
        <div className="mt-10 flex flex-col items-center gap-2">
          <p className="text-xs text-gray-600">Mostrando {items.length} de {totalCount} productos</p>
          <button
            onClick={cargarMas}
            disabled={loading}
            className="rounded-full border-2 border-[#187f77]/30 px-8 py-3 text-sm font-semibold text-[#187f77] transition-colors duration-200 hover:border-[#187f77] hover:bg-[#187f77] hover:text-white disabled:opacity-50"
          >
            {loading ? 'Cargando…' : 'Cargar más productos'}
          </button>
        </div>
      )}
    </div>
  );
}
