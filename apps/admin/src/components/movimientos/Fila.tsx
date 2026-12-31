'use client';

/** Un aviso del banco: quién, cuánto y qué se sabe de él. La misma fila en todas las pestañas. */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, EyeOff, Repeat, Search } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn, formatCurrency } from '@/lib/utils';
import { Conciliar } from './Conciliar';
import { DetalleSalida } from './Salida';
import { BASE, type Dir, type Mov } from './tipos';

const DIR: Record<Dir, { txt: string; icon: typeof ArrowDownLeft; cls: string; monto: string; signo: string }> = {
  entra: { txt: 'Me pagan', icon: ArrowDownLeft, cls: 'text-emerald-700 bg-emerald-50', monto: 'text-emerald-700', signo: '+' },
  sale: { txt: 'Pago yo', icon: ArrowUpRight, cls: 'text-rose-700 bg-rose-50', monto: 'text-rose-700', signo: '−' },
  interno: { txt: 'Entre mis cuentas', icon: Repeat, cls: 'text-gray-600 bg-gray-100', monto: 'text-gray-600', signo: '' },
  revisar: { txt: 'Por aclarar', icon: Search, cls: 'text-amber-800 bg-amber-50', monto: 'text-gray-700', signo: '' },
};

export const hora = (f: string) => new Date(f).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
const dia = (f: string) => new Date(f).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });

export function Fila({ m, conFecha, varios }: { m: Mov; conFecha?: boolean; varios?: boolean }) {
  const qc = useQueryClient();
  const cambiar = useMutation({
    mutationFn: (body: { direccion?: Dir; oculto?: boolean }) =>
      api(`${BASE}/${m.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['movimientos-correo'] }),
    onError: () => toast.error('No se pudo guardar'),
  });
  const s = DIR[m.direccion];
  const Icono = s.icon;
  const p = m.persona;
  return (
    <div className="flex gap-3">
      <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full', s.cls)} title={s.txt}>
        <Icono className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-gray-800 break-words">{varios ? dia(m.fecha) : m.contraparte || m.descripcion || m.fuente}</p>
            <p className="text-xs text-gray-600">
              {conFecha && !varios && `${dia(m.fecha)}, `}{hora(m.fecha)} · {m.fuente}{m.descripcion && ` · ${m.descripcion}`}
            </p>
          </div>
          <span className={cn('shrink-0 text-sm font-semibold tabular-nums', s.monto)}>{s.signo}{formatCurrency(m.monto)}</span>
          <button onClick={() => { if (confirm('¿Ocultar este aviso? Deja de sumar.')) cambiar.mutate({ oculto: true }); }}
            className="-my-1.5 shrink-0 rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            aria-label="Ocultar este aviso" title="Ocultar (no es plata real)">
            <EyeOff className="h-4 w-4" />
          </button>
        </div>
        {!varios && p?.cliente && (
          <p className="text-xs text-gray-600">
            Cliente: {p.cliente}{p.pagos > 1 && ` · ha pagado ${p.pagos} veces, ${p.con_venta} con su venta`}
          </p>
        )}
        {m.grupo === 'tarjeta' && (
          m.venta_bold
            ? <p className="text-xs font-medium text-emerald-700">✓ {m.venta_bold}</p>
            : <a href="/pagos-bold" className="text-xs text-amber-800 underline">Sin su venta: míralo en Pagos con tarjeta</a>
        )}
        {m.direccion === 'revisar' && (
          <div className="mt-1.5 flex gap-2">
            <button disabled={cambiar.isPending} onClick={() => cambiar.mutate({ direccion: 'entra' })}
              className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">Entró</button>
            <button disabled={cambiar.isPending} onClick={() => cambiar.mutate({ direccion: 'sale' })}
              className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">Salió</button>
          </div>
        )}
        <DetalleSalida m={m} />
        {m.conciliacion && <Conciliar id={m.id} monto={m.monto} quien={m.contraparte} c={m.conciliacion} varios={varios} generico={m.generico} />}
      </div>
    </div>
  );
}
