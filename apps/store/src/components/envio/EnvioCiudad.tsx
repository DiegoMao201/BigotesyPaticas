'use client';

import { useEffect, useState } from 'react';
import { Loader2, Truck } from 'lucide-react';
import { DEPARTAMENTOS, useEnvioNacional, type TarifaEnvio } from '@/lib/envio-nacional';
import { formatCurrency } from '@/lib/utils';

/**
 * Cuánto cuesta el envío a otra ciudad, dicho en la ficha y antes de agregar (1-ene-2027).
 * En Ferreinox se midió que la gente de otras ciudades se iba sin llegar a ver el costo.
 * La ciudad queda guardada y es la misma que aparece después en el checkout.
 */
export function EnvioCiudad({ productId }: { productId: string }) {
  const { destino, setDestino } = useEnvioNacional();
  const [abierto, setAbierto] = useState(false);
  const [montado, setMontado] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [r, setR] = useState<{ ciudad: string; tarifas: TarifaEnvio[]; mensaje?: string | null } | null>(null);
  useEffect(() => setMontado(true), []);
  const listo = !!destino.departamento && destino.ciudad.trim().length > 2;

  async function cotizar() {
    if (!listo) return;
    setCargando(true);
    try {
      const x = await fetch('/api/v1/public/shipping/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ product_id: productId, quantity: 1 }], destino: { departamento: destino.departamento, ciudad: destino.ciudad.trim() } }),
      });
      const d = await x.json();
      setR({ ciudad: d.destino?.ciudad ?? destino.ciudad, tarifas: d.tarifas ?? [], mensaje: x.ok ? d.mensaje : typeof d.detail === 'string' ? d.detail : 'No pudimos cotizar. Intenta de nuevo.' });
    } catch {
      setR({ ciudad: '', tarifas: [], mensaje: 'No pudimos conectar con las transportadoras. Intenta de nuevo.' });
    } finally {
      setCargando(false);
    }
  }

  const campo = 'mt-1 h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-teal-600';
  if (!abierto || !montado) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="flex w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-teal-500 py-3 text-sm font-semibold text-teal-700 transition-colors hover:bg-teal-50">
        <Truck className="h-4 w-4" /> ¿Otra ciudad? Mira cuánto cuesta el envío
      </button>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void cotizar(); }} className="space-y-3 rounded-2xl bg-teal-50 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold"><Truck className="h-4 w-4 text-teal-700" /> Envío a tu ciudad</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs font-medium text-gray-700">
          Departamento
          <select value={destino.departamento} className={campo} onChange={(e) => {
            const d = DEPARTAMENTOS.find((x) => x.codigo === e.target.value);
            setDestino({ departamento: d?.codigo ?? '', departamento_nombre: d?.nombre ?? '', ...(d?.codigo === 'DC' ? { ciudad: 'Bogotá' } : {}) });
            setR(null);
          }}>
            <option value="">Elige…</option>
            {DEPARTAMENTOS.map((d) => <option key={d.codigo} value={d.codigo}>{d.nombre}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-gray-700">
          Ciudad o municipio
          <input value={destino.ciudad} onChange={(e) => { setDestino({ ciudad: e.target.value }); setR(null); }} autoComplete="address-level2" maxLength={80} className={campo} />
        </label>
      </div>
      <button type="submit" disabled={!listo || cargando} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 text-sm font-bold text-white disabled:opacity-50">
        {cargando && <Loader2 className="h-4 w-4 animate-spin" />}{cargando ? 'Preguntando a las transportadoras…' : 'Ver costo de envío'}
      </button>
      <div aria-live="polite" className="space-y-1.5 text-sm">
        {r?.mensaje && <p className="text-amber-800">{r.mensaje}</p>}
        {r?.tarifas.map((t) => (
          <p key={t.carrier} className="flex justify-between gap-3">
            <span>{t.carrier_nombre}{t.dias ? `, llega en ${t.dias}` : ''}</span>
            <strong className="tabular-nums">{formatCurrency(t.precio)}</strong>
          </p>
        ))}
        {!!r?.tarifas.length && <p className="text-xs text-gray-600">Precio de hoy para una unidad a {r.ciudad}. Se paga en línea con el pedido.</p>}
      </div>
    </form>
  );
}
