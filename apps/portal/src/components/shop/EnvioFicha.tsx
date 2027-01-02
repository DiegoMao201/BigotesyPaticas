'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Loader2, Truck } from 'lucide-react';
import { cotizarEnvio, useDestino } from '@/lib/envio';
import { formatCOP } from '@/lib/utils';
import { CiudadEnvio } from './CiudadEnvio';
import { promesaEntrega } from './entrega';

/**
 * Cuánto cuesta y cuándo llega, dicho en la ficha y antes de agregar. En Pereira y
 * Dosquebradas es gratis; a cualquier otra ciudad se cotiza en vivo con la ciudad recordada.
 */
export function EnvioFicha({ productId, cantidad }: { productId: string; cantidad: number }) {
  const { destino } = useDestino();
  const [abierto, setAbierto] = useState(false);
  const [pedida, setPedida] = useState<{ departamento: string; ciudad: string } | null>(null);
  const listo = !!destino.departamento && destino.ciudad.trim().length > 2;

  // Con la ciudad ya guardada, la próxima ficha abre con su precio sin volver a preguntar.
  useEffect(() => {
    const { departamento, ciudad } = useDestino.getState().destino;
    setPedida(departamento && ciudad.trim().length > 2 ? { departamento, ciudad } : null);
    setAbierto(false);
  }, [productId]);

  const { data, error, isFetching } = useQuery({
    queryKey: ['envio-ficha', productId, cantidad, pedida],
    queryFn: () => cotizarEnvio([{ product_id: productId, quantity: cantidad }], { ...destino, ...pedida! }),
    enabled: !!pedida,
    staleTime: 15 * 60 * 1000,
    retry: false,
  });
  const mejor = data?.tarifas[0];

  return (
    <div className="rounded-2xl bg-primary-50/70 p-3.5">
      <p className="text-sm font-semibold text-foreground">{promesaEntrega()} gratis en Pereira y Dosquebradas</p>
      <button type="button" onClick={() => setAbierto(!abierto)} aria-expanded={abierto} className="mt-1 flex min-h-11 w-full items-center gap-2 text-left text-sm text-gray-700">
        <Truck className="h-4 w-4 shrink-0 text-primary-700" />
        <span className="min-w-0 flex-1" aria-live="polite">
          {isFetching ? 'Preguntando a las transportadoras…'
            : mejor && !data?.local ? <>A {data!.ciudad}: <strong className="text-foreground">{formatCOP(mejor.precio)}</strong>{mejor.dias ? `, llega en ${mejor.dias}` : ''}</>
            : '¿Vives en otra ciudad? Mira cuánto cuesta el envío'}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <div className="space-y-2.5 pt-1">
          <CiudadEnvio />
          <button type="button" disabled={!listo || isFetching} onClick={() => setPedida({ departamento: destino.departamento, ciudad: destino.ciudad })} className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-primary-700 bg-white text-sm font-bold text-primary-700 disabled:opacity-50">
            {isFetching && <Loader2 className="h-4 w-4 animate-spin" />} Ver costo de envío
          </button>
          {!isFetching && (error || data?.mensaje) && <p className="text-sm text-amber-800">{error?.message ?? data?.mensaje}</p>}
          {!isFetching && data?.tarifas.map((t) => (
            <p key={t.carrier} className="flex justify-between gap-3 text-sm text-gray-700">
              <span>{t.carrier_nombre}{t.dias ? ` · ${t.dias}` : ''}</span><strong className="tabular-nums text-foreground">{formatCOP(t.precio)}</strong>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
