'use client';

import Image from 'next/image';
import type { Marca } from './BrandSheet';

/** Una marca con su empaque más vendido DENTRO de lo que se está mirando y cuántos productos tiene. */
export function FichaMarca({ m, onClick }: { m: Marca; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-full w-full flex-col items-center rounded-2xl bg-white px-2 pb-2.5 pt-3 text-center shadow-[0_1px_2px_rgba(16,24,40,.05),0_2px_10px_rgba(16,24,40,.05)] transition-transform duration-150 active:scale-[0.97]"
    >
      <span className="relative block h-[72px] w-full">
        {m.image_url
          ? <Image src={m.image_url} alt="" fill sizes="110px" className="object-contain" />
          : <span className="flex h-full items-center justify-center font-display text-3xl font-extrabold text-primary-700">{m.name.charAt(0)}</span>}
      </span>
      <span className="mt-1.5 line-clamp-2 flex-1 font-display text-[13.5px] font-bold leading-tight text-gray-900 [overflow-wrap:anywhere]">{m.name}</span>
      <span className="mt-0.5 text-[11.5px] tabular-nums text-gray-600">{m.count} {m.count === 1 ? 'producto' : 'productos'}</span>
    </button>
  );
}
