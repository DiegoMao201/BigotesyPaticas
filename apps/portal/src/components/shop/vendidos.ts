import { useQuery } from '@tanstack/react-query';
import { toShop } from './types';

const ESPECIE: Record<string, string> = { perro: 'dog', dog: 'dog', gato: 'cat', cat: 'cat' };

/** 'dog' o 'cat' si todas las mascotas son de la misma especie; si no, null (se muestra todo). */
export function especieUnica(pets: { species?: string | null }[]): string | null {
  const e = new Set(pets.map((p) => ESPECIE[p.species?.toLowerCase() ?? ''] ?? ''));
  return e.size === 1 ? [...e][0] || null : null;
}

/** Lo más vendido de los últimos 90 días que haya en existencia. */
export function useMasVendidos(petType: string | null) {
  return useQuery({
    queryKey: ['mas-vendidos', petType],
    queryFn: async () => {
      const qs = new URLSearchParams({ in_stock: 'true', page_size: '12', sort: 'popular' });
      if (petType) qs.set('pet_type', petType);
      const r = await fetch(`/api/v1/products/catalog?${qs}`);
      if (!r.ok) throw new Error('más vendidos');
      return ((await r.json()).items as Record<string, unknown>[]).map(toShop).filter((p) => p.image_url);
    },
    staleTime: 5 * 60 * 1000,
  });
}
