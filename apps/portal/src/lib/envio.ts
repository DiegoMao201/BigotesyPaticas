/**
 * Envío a otra ciudad de Colombia desde la app (1-ene-2027). Las mismas transportadoras,
 * tarifas y reglas de la tienda web: cotiza /v1/public/shipping/quote y al crear el pedido
 * el servidor vuelve a confirmar la tarifa.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface Tarifa {
  carrier: string;
  carrier_nombre: string;
  service: string;
  service_nombre: string;
  precio: number;
  dias: string;
}

export interface Destino {
  departamento: string;
  ciudad: string;
  calle: string;
  barrio: string;
  referencia: string;
  recibe: string;
  email: string;
  cedula: string;
}

/** Copia de la lista de Envia (`GET /state?country_code=CO`, 16-oct-2026). */
export const DEPARTAMENTOS: [string, string][] = [
  ['AM', 'Amazonas'], ['AN', 'Antioquia'], ['AR', 'Arauca'], ['AT', 'Atlántico'], ['DC', 'Bogotá D.C.'],
  ['BL', 'Bolívar'], ['BY', 'Boyacá'], ['CL', 'Caldas'], ['CA', 'Caquetá'], ['CS', 'Casanare'],
  ['CU', 'Cauca'], ['CE', 'Cesar'], ['CH', 'Chocó'], ['CO', 'Córdoba'], ['CN', 'Cundinamarca'],
  ['GU', 'Guainía'], ['GA', 'Guaviare'], ['HU', 'Huila'], ['LG', 'La Guajira'], ['MA', 'Magdalena'],
  ['ME', 'Meta'], ['NA', 'Nariño'], ['NS', 'Norte de Santander'], ['PU', 'Putumayo'], ['QU', 'Quindío'],
  ['RI', 'Risaralda'], ['SA', 'San Andrés y Providencia'], ['SN', 'Santander'], ['SU', 'Sucre'],
  ['TO', 'Tolima'], ['VC', 'Valle del Cauca'], ['VA', 'Vaupés'], ['VI', 'Vichada'],
];

const VACIO: Destino = { departamento: '', ciudad: '', calle: '', barrio: '', referencia: '', recibe: '', email: '', cedula: '' };

/** La ciudad y la dirección se recuerdan en el celular; las tarifas no, porque caducan. */
export const useDestino = create<{ destino: Destino; setDestino: (d: Partial<Destino>) => void }>()(
  persist(
    (set) => ({ destino: VACIO, setDestino: (d) => set((s) => ({ destino: { ...s.destino, ...d } })) }),
    { name: 'bp_envio_app' },
  ),
);

export interface Cotizacion {
  local: boolean;
  ciudad: string;
  tarifas: Tarifa[];
  mensaje: string | null;
}

export async function cotizarEnvio(items: { product_id: string; quantity: number }[], d: Destino): Promise<Cotizacion> {
  const r = await fetch('/api/v1/public/shipping/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: items.map(({ product_id, quantity }) => ({ product_id, quantity })),
      destino: { departamento: d.departamento, ciudad: d.ciudad.trim() },
    }),
  }).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!r || !j) throw new Error('No pudimos conectar con las transportadoras. Revisa tu conexión e intenta de nuevo.');
  if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'No pudimos cotizar el envío. Intenta de nuevo.');
  return { local: !!j.local, ciudad: j.destino?.ciudad ?? d.ciudad, tarifas: j.tarifas ?? [], mensaje: j.mensaje ?? null };
}
