'use client';

/**
 * Los pasos para encontrar sin perderse (1-ene-2027, Diego: "mostrar el portafolio por marcas
 * por categoría para perro o gato es guiar al cliente, no confundirlo"). Las categorías van
 * con dibujo propio; las marcas, con su empaque más vendido dentro de lo que se está mirando.
 * Sin precarga en los filtros: 80 marcas a la vista serían 80 páginas pedidas de golpe.
 * Todo lo que aparece lleva al menos a un producto: lo cuenta la API con los filtros puestos.
 */
import Image from 'next/image';
import Link, { useLinkStatus } from 'next/link';
import { Loader2 } from 'lucide-react';

export interface Ficha { clave: string; href: string; nombre: string; imagen: string | null; cuantos?: number; activa?: boolean }

function Cargando() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span className="absolute inset-0 z-10 flex items-center justify-center bg-white/60"><Loader2 className="h-6 w-6 animate-spin text-[#187f77]" /></span>
  ) : null;
}

const productos = (n: number) => `${n} ${n === 1 ? 'producto' : 'productos'}`;
const BASE = 'relative block h-full overflow-hidden rounded-2xl bg-white text-center ring-1 transition-[transform,box-shadow] duration-200 active:scale-[0.97] hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#187f77]';
const anillo = (activa?: boolean) => (activa ? 'ring-2 ring-[#187f77]' : 'ring-black/5');

/** Categorías con dibujo. `filtro`: enlaces con parámetros, que no hace falta que Google recorra. */
export function FichasCategoria({ fichas, filtro, rejilla }: { fichas: Ficha[]; filtro?: boolean; rejilla?: boolean }) {
  return (
    <ul className={rejilla ? 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-4 lg:grid-cols-5' : 'scrollbar-hide -mx-4 flex gap-2.5 overflow-x-auto px-4 py-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0'}>
      {fichas.map((f) => (
        <li key={f.clave} className={rejilla ? '' : 'w-[104px] shrink-0 lg:w-[112px]'}>
          <Link href={f.href} scroll={!filtro} prefetch={filtro ? false : undefined} rel={filtro ? 'nofollow' : undefined} aria-current={f.activa ? 'true' : undefined} className={`${BASE} ${anillo(f.activa)}`}>
            <Cargando />
            <span className="relative block aspect-square bg-gray-100">
              {f.imagen && <Image src={f.imagen} alt="" fill sizes={rejilla ? '(min-width: 1024px) 220px, 33vw' : '112px'} className="object-cover" />}
            </span>
            <span className={`flex min-h-[2.9em] items-center justify-center px-1.5 py-1 font-semibold leading-tight text-gray-900 ${rejilla ? 'text-[13px] sm:text-base' : 'text-[12.5px]'}`}>{f.nombre}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function FichasMarca({ fichas }: { fichas: Ficha[] }) {
  return (
    // La elegida va de primera: al cambiar, la fila vuelve al comienzo para que se vea.
    <ul key={fichas.find((f) => f.activa)?.clave ?? ''} className="scrollbar-hide -mx-4 flex gap-2.5 overflow-x-auto px-4 py-1 lg:mx-0 lg:px-1">
      {fichas.map((f) => (
        <li key={f.clave} className="w-[112px] shrink-0">
          <Link href={f.href} scroll={false} prefetch={false} rel="nofollow" aria-current={f.activa ? 'true' : undefined} className={`${BASE} ${anillo(f.activa)} flex flex-col items-center px-2 pb-2.5 pt-3`}>
            <Cargando />
            <span className="relative block h-[72px] w-full">
              {f.imagen
                ? <Image src={f.imagen} alt="" fill sizes="112px" className="object-contain" />
                : <span className="flex h-full items-center justify-center font-display text-3xl font-extrabold text-[#187f77]">{f.nombre.charAt(0)}</span>}
            </span>
            <span className="mt-1.5 line-clamp-2 flex-1 text-[13px] font-bold leading-tight text-gray-900 [overflow-wrap:anywhere]">{f.nombre}</span>
            {f.cuantos != null && <span className="mt-0.5 text-[11.5px] tabular-nums text-gray-600">{productos(f.cuantos)}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
