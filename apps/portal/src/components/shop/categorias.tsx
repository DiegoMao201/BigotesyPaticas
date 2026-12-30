'use client';

import Image from 'next/image';
import { useQuery } from '@tanstack/react-query';

export const NOMBRE_CATEGORIA: Record<string, string> = {
  'alimento-seco': 'Concentrado',
  'higiene-y-cuidado': 'Arena y aseo',
  snacks: 'Snacks',
  'alimento-medicado': 'Dietas veterinarias',
  medicamentos: 'Salud',
  accesorios: 'Accesorios',
  juguetes: 'Juguetes',
  'alimento-natural': 'Natural',
};

export interface Categoria { slug: string; count: number; image_url: string | null }

/** Categorías con producto disponible; la foto es la del más vendido de cada una. */
export function useCategorias(petType: string | null) {
  return useQuery({
    queryKey: ['tienda-categorias', petType],
    queryFn: async () => {
      const r = await fetch(`/api/v1/products/catalog/categories${petType ? `?pet_type=${petType}` : ''}`);
      if (!r.ok) throw new Error('categorías');
      const d = (await r.json()) as Categoria[];
      const orden = Object.keys(NOMBRE_CATEGORIA);
      return d.filter((c) => NOMBRE_CATEGORIA[c.slug]).sort((a, b) => orden.indexOf(a.slug) - orden.indexOf(b.slug));
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function FichaCategoria({ c, onClick }: { c: Categoria; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full flex-col items-center gap-1.5 rounded-2xl bg-white px-2 pb-2.5 pt-3 shadow-[0_1px_2px_rgba(16,24,40,.05),0_2px_10px_rgba(16,24,40,.05)] transition-transform duration-150 active:scale-[0.97]"
    >
      <span className="relative block h-16 w-full">
        {c.image_url && <Image src={c.image_url} alt="" fill sizes="110px" className="object-contain" />}
      </span>
      <span className="flex min-h-[2.4em] items-center text-center text-[12.5px] font-semibold leading-tight text-foreground">
        {NOMBRE_CATEGORIA[c.slug]}
      </span>
    </button>
  );
}
