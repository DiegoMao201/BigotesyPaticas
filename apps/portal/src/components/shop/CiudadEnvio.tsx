'use client';

import { DEPARTAMENTOS, useDestino } from '@/lib/envio';

const campo = 'h-12 w-full rounded-xl border border-gray-200 bg-white px-3 text-base focus:outline-none focus:ring-2 focus:ring-primary-700';

/** Departamento y municipio: lo único que cambia el precio de un envío. */
export function CiudadEnvio() {
  const { destino, setDestino } = useDestino();
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="text-xs font-medium text-gray-600">
        Departamento
        <select value={destino.departamento} onChange={(e) => setDestino({ departamento: e.target.value, ...(e.target.value === 'DC' ? { ciudad: 'Bogotá' } : {}) })} className={`${campo} mt-1`}>
          <option value="">Elige…</option>
          {DEPARTAMENTOS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
        </select>
      </label>
      <label className="text-xs font-medium text-gray-600">
        Ciudad o municipio
        <input value={destino.ciudad} onChange={(e) => setDestino({ ciudad: e.target.value })} autoComplete="address-level2" maxLength={80} className={`${campo} mt-1`} />
      </label>
    </div>
  );
}
