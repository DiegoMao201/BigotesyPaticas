'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Favoritos de la web (31-dic-2026): viven en este navegador, como el carrito, para que
 * guardar no exija una cuenta. Desde /favoritos se llevan a la cuenta del portal, que es la
 * que los muestra en cualquier celular y avisa si vuelven o bajan de precio.
 */
export interface Favorito {
  id: string;
  slug: string;
  name: string;
  /** Precio del día en que se guardó. */
  price: number;
  image: string | null;
}

/** El mismo máximo que aceptan la consulta por ids y el portal en un solo envío. */
export const TOPE_FAVORITOS = 100;

interface FavoritosState {
  items: Favorito[];
  /** Devuelve false si ya no caben más. */
  guardar: (f: Favorito) => boolean;
  quitar: (id: string) => void;
}

export const useFavoritos = create<FavoritosState>()(
  persist(
    (set, get) => ({
      items: [],
      guardar: (f) => {
        const { items } = get();
        if (items.some((i) => i.id === f.id)) return true;
        if (items.length >= TOPE_FAVORITOS) return false;
        set({ items: [f, ...items] });
        return true;
      },
      quitar: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
    }),
    { name: 'bp_store_favoritos' },
  ),
);
