'use client';

/**
 * Descargar el carné (29-dic-2026). Diego: "si no tiene foto se la pide". Con foto baja de
 * una vez; sin foto sube una hoja para ponerla, y siempre se puede descargar sin ella.
 * El PDF se abre con un enlace y no con window.open: después de subir la foto, el iPhone
 * bloquea las ventanas que no nacen de un toque.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Download, PawPrint, X } from 'lucide-react';
import { pets, type Pet } from '@/lib/api';
import { ElegirFoto } from './ElegirFoto';

export function CarnetBoton({ pet, className, style, children }: { pet: Pet; className?: string; style?: React.CSSProperties; children: React.ReactNode }) {
  const [abierta, setAbierta] = useState(false);
  const [foto, setFoto] = useState<string | null>(null);
  const enlace = { href: pets.carnetUrl(pet.id), target: '_blank', rel: 'noopener noreferrer' };

  if (pet.photo_url && !abierta) {
    return <a {...enlace} onClick={(e) => e.stopPropagation()} aria-label={`Descargar el carné de ${pet.name}`} className={className} style={style}>{children}</a>;
  }
  return (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); setFoto(null); setAbierta(true); }} aria-label={`Descargar el carné de ${pet.name}`} className={className} style={style}>
        {children}
      </button>
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {abierta && (
            <motion.div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) setAbierta(false); }}>
              <motion.div
                role="dialog" aria-modal="true" aria-label={`Carné de ${pet.name}`}
                className="relative w-full max-w-[430px] rounded-t-[1.75rem] bg-white p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center"
                initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}
              >
                <button type="button" onClick={() => setAbierta(false)} aria-label="Cerrar" className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full bg-gray-100 text-gray-600"><X className="h-4 w-4" /></button>
                <div className="mx-auto flex h-28 w-28 items-center justify-center overflow-hidden rounded-3xl bg-primary-50 text-primary-700">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {foto ? <img src={foto} alt={pet.name} className="h-full w-full object-cover" /> : <PawPrint className="h-12 w-12" />}
                </div>
                <h2 className="mt-4 font-display text-xl font-bold">{foto ? '¡Quedó con su foto!' : `Ponle foto al carné de ${pet.name}`}</h2>
                <p className="mx-auto mb-5 mt-1.5 max-w-[300px] text-sm text-gray-600">
                  {foto ? 'Ya puedes descargarlo, guardarlo o compartirlo.' : 'Es lo primero que se ve, y ayuda a reconocer a tu mascota si algún día se pierde.'}
                </p>
                {foto ? (
                  <a {...enlace} onClick={() => setAbierta(false)} className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary-700 text-sm font-bold text-white">
                    <Check className="h-4 w-4" /> Descargar el carné
                  </a>
                ) : (
                  <>
                    <ElegirFoto petId={pet.id} onLista={(p) => setFoto(`${p.photo_url}?v=${Date.now()}`)} />
                    <a {...enlace} onClick={() => setAbierta(false)} className="mt-1.5 flex h-12 w-full items-center justify-center gap-1.5 text-sm font-semibold text-gray-600">
                      <Download className="h-4 w-4" /> Descargar sin foto
                    </a>
                  </>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>, document.body)}
    </>
  );
}
