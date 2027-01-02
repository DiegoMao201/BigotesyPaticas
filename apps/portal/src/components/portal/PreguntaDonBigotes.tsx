'use client';

import { Send } from 'lucide-react';
import type { Pet } from '@/lib/api';
import { useLoDeSiempre } from './LoDeSiempre';

/** Abre el chat; con texto, lo envía. Lo escucha DonBigotes.tsx. */
export const preguntarle = (texto?: string) => window.dispatchEvent(new CustomEvent('bp:don-bigotes', { detail: texto ?? '' }));

/** Las preguntas salen de la ficha de la mascota y de lo que ya compra: nada de relleno. */
function preguntas(pet: Pet | null, compra: string | null): string[] {
  const r: string[] = [];
  if (pet) {
    const perroOGato = /^(dog|cat|perro|gato)$/.test(pet.species);
    const come = pet.food_brand?.trim();
    r.push(come ? `¿Cuánto ${come} le doy al día a ${pet.name}?` : `¿Qué comida le sirve a ${pet.name}?`);
    if (perroOGato) r.push(pet.weight_kg ? `Antipulgas para ${pet.name}, pesa ${Number(pet.weight_kg)} kg` : `¿Qué antipulgas le sirve a ${pet.name}?`);
  } else {
    r.push('Ayúdame a escoger su comida');
  }
  if (compra) r.push('Quiero pedir lo de siempre');
  r.push('¿Me lo envían a otra ciudad?');
  return r.slice(0, 4);
}

export function PreguntaDonBigotes({ pet }: { pet: Pet | null }) {
  const { lista } = useLoDeSiempre();
  return (
    <section aria-labelledby="don-bigotes" className="relative overflow-hidden rounded-[1.6rem] bg-[#0d4a45] text-white">
      <div className="flex items-end gap-1 pl-4 pr-2 pt-4">
        <div className="min-w-0 flex-1 pb-3">
          <h2 id="don-bigotes" className="font-display text-[21px] font-extrabold leading-tight tracking-tight">Don Bigotes te asesora</h2>
          <p className="mt-1 text-[13.5px] leading-snug text-white/85">
            {pet ? `Conoce la ficha de ${pet.name} y lo que has comprado.` : 'Cuéntale de tu mascota y te dice qué le sirve.'}
          </p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/don-bigotes.png" alt="" width={104} height={104} className="h-[104px] w-[104px] shrink-0 object-contain" />
      </div>
      <div className="flex flex-col gap-2 bg-[#0a3d39] p-3">
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 py-0.5 scrollbar-hide">
          {preguntas(pet, lista[0]?.name ?? null).map((t) => (
            <button key={t} type="button" onClick={() => preguntarle(t)} className="min-h-10 shrink-0 rounded-full bg-white/10 px-4 text-[13px] font-semibold text-white ring-1 ring-white/20 active:bg-white/20">{t}</button>
          ))}
        </div>
        <button type="button" onClick={() => preguntarle()} className="flex h-12 items-center justify-between rounded-2xl bg-white pl-4 pr-1.5 text-left text-[15px] text-gray-600">
          Escríbele tu pregunta
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FBB03F] text-[#0d4a45]"><Send className="h-4 w-4" /></span>
        </button>
      </div>
    </section>
  );
}
