import { cache } from 'react';

export interface Premio { id: string; nombre: string; slug: string; imagen: string | null; precio: number; especie: string | null }
export interface NivelPremio { nombre: string; puntos: number; premios: Premio[] }

const API = process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000';

/** La escala y los snacks que hay hoy para reclamar. Si la API no responde, vacío: no se inventa nada. */
export const nivelesDePremios = cache(async (): Promise<NivelPremio[]> => {
  try {
    const r = await fetch(`${API}/v1/premios`, { next: { revalidate: 300 } });
    return r.ok ? ((await r.json()).niveles as NivelPremio[]) : [];
  } catch {
    return [];
  }
});
