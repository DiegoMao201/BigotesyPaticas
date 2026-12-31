'use client';

import { useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { toast } from 'sonner';
import { TOPE_FAVORITOS, useFavoritos, type Favorito } from '@/lib/favoritos-store';
import { useMounted } from '@/lib/use-mounted';
import { trackAddToWishlist } from '@/lib/analytics';
import { cn } from '@/lib/utils';

/** El corazón. `conTexto` es el de la ficha del producto; sin él, el redondo de las tarjetas. */
export function FavoritoBoton({ producto, conTexto = false, className }: { producto: Favorito; conTexto?: boolean; className?: string }) {
  const router = useRouter();
  const mounted = useMounted();
  const guardado = useFavoritos((s) => s.items.some((i) => i.id === producto.id)) && mounted;
  const guardar = useFavoritos((s) => s.guardar);
  const quitar = useFavoritos((s) => s.quitar);

  function alternar(e: React.MouseEvent) {
    // En las tarjetas vive dentro del enlace a la ficha.
    e.preventDefault();
    e.stopPropagation();
    if (guardado) {
      quitar(producto.id);
      toast('Quitado de tus favoritos', { duration: 4000, action: { label: 'Deshacer', onClick: () => guardar(producto) } });
      return;
    }
    if (!guardar(producto)) {
      toast.error(`Ya tienes ${TOPE_FAVORITOS} favoritos. Quita alguno para guardar otro.`);
      return;
    }
    trackAddToWishlist(producto);
    toast.success('Guardado en tus favoritos', { duration: 3000, action: { label: 'Ver', onClick: () => router.push('/favoritos') } });
  }

  return (
    <button
      type="button"
      onClick={alternar}
      aria-pressed={guardado}
      aria-label={guardado ? `Quitar ${producto.name} de favoritos` : `Guardar ${producto.name} en favoritos`}
      className={cn(
        'flex items-center justify-center transition-transform duration-150 active:scale-[0.94]',
        conTexto
          ? 'h-11 gap-2 rounded-full border border-border px-5 text-sm font-semibold hover:bg-accent'
          : 'h-11 w-11 rounded-full bg-white shadow-md md:h-9 md:w-9',
        className,
      )}
    >
      <Heart className={cn('h-5 w-5 transition-colors duration-150', !conTexto && 'md:h-4 md:w-4', guardado ? 'fill-[#e05252] text-[#e05252]' : 'text-gray-500')} />
      {conTexto && (guardado ? 'En tus favoritos' : 'Guardar en favoritos')}
    </button>
  );
}
