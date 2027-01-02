'use client';

import Image from 'next/image';
import { useQuery } from '@tanstack/react-query';

export const NOMBRE_CATEGORIA: Record<string, string> = {
  'alimento-seco': 'Concentrado',
  'alimento-humedo': 'Comida húmeda',
  snacks: 'Snacks',
  'higiene-y-cuidado': 'Arena y aseo',
  medicamentos: 'Medicamentos',
  'alimento-medicado': 'Dietas veterinarias',
  accesorios: 'Accesorios',
  juguetes: 'Juguetes',
  'alimento-natural': 'Comida natural',
  'otras-mascotas': 'Otras mascotas',
};
const ORDEN = Object.keys(NOMBRE_CATEGORIA);

export interface Categoria { slug: string; count: number }

/** La foto propia de cada categoría (estudio, ~/Aplicaciones IA/dibujo/categorias2): con perrito, con gatica o con los dos. */
export function dibujo(slug: string, petType: string | null) {
  const quien = slug !== 'otras-mascotas' && (petType === 'dog' || petType === 'cat') ? petType : 'both';
  return `/tienda/categorias/${slug}-${quien}.webp?v=2`;
}

/** Solo las que conocemos, siempre en el mismo orden. */
export function ordenarCategorias(l: Categoria[]) {
  return l.filter((c) => NOMBRE_CATEGORIA[c.slug]).sort((a, b) => ORDEN.indexOf(a.slug) - ORDEN.indexOf(b.slug));
}

/** Categorías con producto disponible para esa mascota. */
export function useCategorias(petType: string | null) {
  return useQuery({
    queryKey: ['tienda-categorias', petType],
    queryFn: async () => {
      const r = await fetch(`/api/v1/products/catalog/categories${petType ? `?pet_type=${petType}` : ''}`);
      if (!r.ok) throw new Error('categorías');
      return ordenarCategorias((await r.json()) as Categoria[]);
    },
    staleTime: 5 * 60 * 1000,
  });
}

export const FICHA = 'flex w-full flex-col overflow-hidden rounded-2xl bg-white text-center shadow-[0_1px_2px_rgba(16,24,40,.05),0_2px_10px_rgba(16,24,40,.05)] transition-transform duration-150 active:scale-[0.97]';

export function CaraCategoria({ src, nombre }: { src: string; nombre: string }) {
  return (
    <>
      {/* 1-ene-2027 (Diego): foto propia y no de producto, que hacía creer que la categoría era esa marca. */}
      <span className="relative block aspect-square w-full bg-gray-100"><Image src={src} alt="" fill sizes="(min-width: 640px) 240px, 33vw" className="object-cover" /></span>
      <span className="flex min-h-[2.9em] items-center justify-center px-1.5 py-1 text-[12.5px] font-semibold leading-tight text-foreground">{nombre}</span>
    </>
  );
}

export function FichaCategoria({ c, petType, onClick }: { c: Categoria; petType: string | null; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={FICHA}>
      <CaraCategoria src={dibujo(c.slug, petType)} nombre={NOMBRE_CATEGORIA[c.slug]} />
    </button>
  );
}
