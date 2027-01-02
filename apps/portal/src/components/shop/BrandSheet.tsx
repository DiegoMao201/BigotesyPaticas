'use client';

import { useMemo, useState } from 'react';
import Image from 'next/image';
import { AnimatePresence, motion, useDragControls } from 'framer-motion';
import { Check, Search, X } from 'lucide-react';

export type Marca = { slug: string; name: string; count: number; image_url?: string | null };

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Hoja con TODAS las marcas que tienen producto disponible (28-dic-2026). Angela, la que
 * atiende la tienda, al probar la app: "no tiene las marcas para uno buscar fácilmente qué
 * productos hay de cada marca… es de las cosas más importantes cuando uno busca un alimento".
 * Mismo gesto que el detalle de producto: sube desde abajo y se cierra arrastrando.
 */
export function BrandSheet({
  abierta, marcas, elegida, contexto, onElegir, onClose,
}: {
  abierta: boolean;
  marcas: Marca[];
  elegida: string | null;
  /** Lo que se está mirando: «Concentrado para perros». */
  contexto?: string;
  onElegir: (slug: string | null) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const arrastre = useDragControls();
  const visibles = useMemo(() => {
    const t = plano(q.trim());
    return (t ? marcas.filter((m) => plano(m.name).includes(t)) : [...marcas]).sort((a, b) => Number(a.slug === 'otras') - Number(b.slug === 'otras') || a.name.localeCompare(b.name, 'es'));
  }, [q, marcas]);

  return (
    <AnimatePresence>
      {abierta && (
        <>
          <motion.div
            className="hoja-abierta fixed inset-0 z-[60] touch-none bg-black/40 backdrop-blur-[2px]"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-label="Elegir marca"
            className="fixed inset-x-0 bottom-0 z-[61] mx-auto flex max-h-[86dvh] max-w-[430px] flex-col rounded-t-[1.75rem] bg-white pb-[max(1rem,env(safe-area-inset-bottom))]"
            initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            // Solo desde la agarradera: si no, el iPhone no deja bajar la lista (ver ProductSheet).
            drag="y" dragListener={false} dragControls={arrastre} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) onClose(); }}
          >
            <div onPointerDown={(e) => arrastre.start(e)} className="flex shrink-0 touch-none justify-center pb-2 pt-2.5"><div className="h-1.5 w-10 rounded-full bg-gray-300" /></div>
            <div className="flex items-center justify-between px-5 pb-3 pt-1">
              <div className="min-w-0">
                <h2 className="font-display text-xl font-extrabold tracking-tight">Marcas</h2>
                {contexto && <p className="truncate text-[13px] text-gray-600">{contexto}</p>}
              </div>
              <button onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-100 text-gray-600" aria-label="Cerrar">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative mx-5 mb-2">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Busca una marca"
                inputMode="search"
                className="h-11 w-full rounded-xl bg-gray-100 pl-10 pr-3 text-[15px] outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-primary-700/40"
              />
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-2">
              {elegida && (
                <li>
                  <button onClick={() => { onElegir(null); onClose(); }} className="flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-[15px] font-semibold text-primary-700 active:bg-gray-100">
                    Todas las marcas
                  </button>
                </li>
              )}
              {visibles.map((m) => {
                const activa = m.slug === elegida;
                return (
                  <li key={m.slug}>
                    <button
                      onClick={() => { onElegir(activa ? null : m.slug); onClose(); }}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left active:bg-gray-100 ${activa ? 'bg-primary-700/10' : ''}`}
                    >
                      <span className="relative h-10 w-10 shrink-0">
                        {m.image_url && <Image src={m.image_url} alt="" fill sizes="40px" className="object-contain" />}
                      </span>
                      <span className={`min-w-0 flex-1 text-[15px] ${activa ? 'font-bold text-primary-700' : 'font-medium text-gray-900'}`}>{m.name}</span>
                      <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted">
                        {m.count} {m.count === 1 ? 'producto' : 'productos'}
                        {activa && <Check className="h-4 w-4 text-primary-700" />}
                      </span>
                    </button>
                  </li>
                );
              })}
              {visibles.length === 0 && (
                <li className="px-3 py-8 text-center text-sm text-muted">No tenemos esa marca disponible ahora. Escríbenos por WhatsApp y te la conseguimos.</li>
              )}
            </ul>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
