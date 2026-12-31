'use client';

import { Heart } from 'lucide-react';
import { useAlternarFavorito, useMisFavoritos } from '@/lib/favoritos';
import { cn } from '@/lib/utils';
import { esServicioConCita, type ShopProduct } from './types';

export function FavoritoBoton({ p, className }: { p: ShopProduct; className?: string }) {
  const { data = [] } = useMisFavoritos();
  const alternar = useAlternarFavorito();
  if (esServicioConCita(p)) return null;
  const guardado = data.some((f) => f.id === p.id);
  return (
    <button
      type="button"
      onClick={() => alternar(p, !guardado)}
      aria-pressed={guardado}
      aria-label={guardado ? `Quitar ${p.name} de favoritos` : `Guardar ${p.name} en favoritos`}
      className={cn('flex h-11 w-11 items-center justify-center transition-transform duration-150 active:scale-90', className)}
    >
      <Heart className={cn('h-5 w-5 transition-colors duration-150', guardado ? 'fill-[#e05252] text-[#e05252]' : 'text-gray-400')} />
    </button>
  );
}
