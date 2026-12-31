'use client';

/** Favoritos del portal (31-dic-2026): la lista vive en la cuenta. Un solo `useQuery` compartido
 *  por todos los corazones de la pantalla; el toque se pinta al instante y se corrige si falla. */
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { favoritos, type FavoritoApi } from './api';
import { useAuthStore } from './auth-store';
import { trackEvent } from './analytics';
import { toShop, type ShopProduct } from '@/components/shop/types';

export interface Favorito extends ShopProduct { precio_guardado: number }

export const CLAVE_FAVORITOS = ['favoritos'];
const aFavorito = (f: FavoritoApi): Favorito => ({ ...toShop(f as unknown as Record<string, unknown>), precio_guardado: Number(f.precio_guardado) });

export function useMisFavoritos() {
  const customer = useAuthStore((s) => s.customer);
  return useQuery({
    queryKey: CLAVE_FAVORITOS,
    queryFn: async () => (await favoritos.lista()).map(aFavorito),
    enabled: !!customer,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAlternarFavorito() {
  const qc = useQueryClient();
  const router = useRouter();
  const customer = useAuthStore((s) => s.customer);
  const { mutate } = useMutation({
    mutationKey: CLAVE_FAVORITOS,
    scope: { id: 'favoritos' }, // dos toques seguidos llegan a la API en orden
    networkMode: 'always', // sin señal, que falle y lo diga: en espera se perdería al cerrar la app
    mutationFn: async ({ p, poner }: { p: ShopProduct; poner: boolean }) => {
      if (poner) await favoritos.guardar([p.id]);
      else await favoritos.quitar(p.id);
    },
    onMutate: async ({ p, poner }) => {
      await qc.cancelQueries({ queryKey: CLAVE_FAVORITOS });
      const antes = qc.getQueryData<Favorito[]>(CLAVE_FAVORITOS)?.find((f) => f.id === p.id);
      qc.setQueryData<Favorito[]>(CLAVE_FAVORITOS, (l = []) => {
        const sin = l.filter((f) => f.id !== p.id);
        return poner ? [{ ...p, precio_guardado: p.price }, ...sin] : sin;
      });
      return { antes };
    },
    // Sin conexión no se puede volver a consultar: este corazón se devuelve aquí mismo.
    onError: (e: Error, { p }, ctx) => {
      qc.setQueryData<Favorito[]>(CLAVE_FAVORITOS, (l = []) => {
        const sin = l.filter((f) => f.id !== p.id);
        return ctx?.antes ? [ctx.antes, ...sin] : sin;
      });
      toast.error(e.message);
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: CLAVE_FAVORITOS }) === 1) qc.invalidateQueries({ queryKey: CLAVE_FAVORITOS });
    },
  });

  return (p: ShopProduct, poner: boolean) => {
    if (!customer) {
      // App de iPhone: la tienda se mira sin cuenta.
      toast('Entra a tu cuenta para guardar favoritos', { action: { label: 'Entrar', onClick: () => router.push('/login?next=/orders/new') } });
      return;
    }
    mutate({ p, poner });
    if (poner) {
      trackEvent('add_to_wishlist', { currency: 'COP', value: p.price, items: [{ item_id: p.id, item_name: p.name, price: p.price, quantity: 1 }] });
      navigator.vibrate?.(8);
    } else {
      toast('Quitado de tus favoritos', { action: { label: 'Deshacer', onClick: () => mutate({ p, poner: true }) } });
    }
  };
}
