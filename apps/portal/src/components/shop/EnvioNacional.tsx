'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, Truck } from 'lucide-react';
import { cotizarEnvio, useDestino, type Tarifa } from '@/lib/envio';
import { formatCOP } from '@/lib/utils';
import { CiudadEnvio } from './CiudadEnvio';

const campo = 'mt-1 h-12 w-full rounded-xl border border-gray-200 px-3 text-base focus:outline-none focus:ring-2 focus:ring-teal-600';

/** La dirección en otra ciudad y con quién llega. `onTarifa(null)` = aún no se puede pagar. */
export function EnvioNacional({ items, tarifa, onTarifa, correo, onLocal }: {
  items: { product_id: string; quantity: number }[];
  tarifa: Tarifa | null;
  onTarifa: (t: Tarifa | null) => void;
  correo?: string | null;
  onLocal: () => void;
}) {
  const { destino, setDestino } = useDestino();
  const [tarifas, setTarifas] = useState<Tarifa[]>([]);
  const [cargando, setCargando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; local?: boolean } | null>(null);
  const listo = !!destino.departamento && destino.ciudad.trim().length > 2;
  const ruta = JSON.stringify([destino.departamento, destino.ciudad.trim().toLowerCase(), items.map((i) => [i.product_id, i.quantity])]);

  useEffect(() => { if (correo && !useDestino.getState().destino.email) setDestino({ email: correo }); }, [correo, setDestino]);

  // Se cotiza solo, medio segundo después de tener la ciudad: un botón menos antes de pagar.
  useEffect(() => {
    setTarifas([]); setAviso(null); onTarifa(null);
    if (!listo) return;
    let vigente = true;
    setCargando(true);
    const t = setTimeout(async () => {
      try {
        const c = await cotizarEnvio(items, useDestino.getState().destino);
        if (!vigente) return;
        setTarifas(c.tarifas);
        onTarifa(c.tarifas[0] ?? null);
        if (c.local || !c.tarifas.length) setAviso({ texto: c.mensaje ?? 'Ninguna transportadora cotizó esa ciudad.', local: c.local });
      } catch (e) {
        if (vigente) setAviso({ texto: (e as Error).message });
      } finally {
        if (vigente) setCargando(false);
      }
    }, 700);
    return () => { vigente = false; clearTimeout(t); setCargando(false); };
  }, [ruta]); // eslint-disable-line react-hooks/exhaustive-deps

  const texto = (k: 'calle' | 'barrio' | 'referencia' | 'recibe' | 'cedula' | 'email', label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <input value={destino[k]} onChange={(e) => setDestino({ [k]: e.target.value })} className={campo} {...extra} />
    </label>
  );

  return (
    <div className="space-y-3">
      <CiudadEnvio />
      <div aria-live="polite" className="space-y-2">
        {cargando && <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Preguntando a las transportadoras…</p>}
        {aviso && (
          <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            {aviso.texto}
            {aviso.local && <button type="button" onClick={onLocal} className="mt-1 block min-h-11 font-bold underline">Usar el domicilio gratis</button>}
          </div>
        )}
        {tarifas.length > 0 && (
          <div role="radiogroup" aria-label="Transportadora" className="space-y-2">
            {tarifas.map((t) => {
              const activa = tarifa?.carrier === t.carrier;
              return (
                <button key={t.carrier} type="button" role="radio" aria-checked={activa} onClick={() => onTarifa(t)} className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left ${activa ? 'border-teal-600 bg-teal-50' : 'border-gray-200'}`}>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${activa ? 'bg-teal-600 text-white' : 'bg-gray-100 text-gray-500'}`}>{activa ? <Check className="h-4 w-4" /> : <Truck className="h-4 w-4" />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t.carrier_nombre}</span>
                    <span className="block text-xs text-gray-600">{t.dias ? `Llega en ${t.dias}` : 'Tiempo por confirmar'}</span>
                  </span>
                  <span className="text-sm font-bold tabular-nums">{formatCOP(t.precio)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {texto('calle', 'Dirección', { placeholder: 'Calle 100 # 15-20', autoComplete: 'street-address', maxLength: 160 })}
      <div className="grid grid-cols-2 gap-2">
        {texto('barrio', 'Barrio', { maxLength: 80 })}
        {texto('referencia', 'Apto, torre o indicaciones', { maxLength: 160 })}
      </div>
      {texto('email', 'Correo (ahí te llega la guía)', { type: 'email', autoComplete: 'email', maxLength: 120 })}
      <div className="grid grid-cols-2 gap-2">
        {texto('recibe', 'Quién recibe, si no eres tú', { maxLength: 120 })}
        {texto('cedula', 'Cédula de quien recibe', { inputMode: 'numeric', maxLength: 20 })}
      </div>
      <p className="text-xs leading-relaxed text-gray-600">
        Nosotros respondemos por el producto y el empaque. El transporte lo hace la transportadora que elijas,
        contratada por Envia.com. Si hay un retraso o un daño, escríbenos y gestionamos la reclamación contigo.
      </p>
    </div>
  );
}
