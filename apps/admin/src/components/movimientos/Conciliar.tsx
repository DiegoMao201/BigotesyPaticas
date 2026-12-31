'use client';

/** La venta de una transferencia que avisó el banco (30-dic-2026): la que el sistema amarró, la que
 *  propone, o las herramientas para encontrarla. */

import { useDeferredValue, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type CobroBold } from '@/lib/api';
import { cn, formatCurrency } from '@/lib/utils';
import { BASE, NO, SI, TEXTO } from './tipos';

export interface VentaLibre {
  id: string;
  order_number: string;
  cliente: string | null;
  valor: number;
  fecha: string;
  metodo: string | null;
}
export type Conciliacion =
  | {
      estado: 'con_venta' | 'incompleta';
      falta: number;
      motivo: string | null;
      por: string | null;
      corrigio: string | null;
      extra: number;
      ventas: { id: string; order_number: string; cliente: string | null; total: number }[];
    }
  | { estado: 'no_venta'; nota: string; mia: boolean }
  | {
      estado: 'posible' | 'sin_venta';
      propuesta: {
        ventas: string[];
        confianza: 'alta' | 'media' | 'baja';
        fecha: string;
        venta_id: string;
        order_number: string;
        cliente: string | null;
        valor: number;
        motivo: string;
        falta: number;
        confirmar: boolean;
        parte: boolean;
      } | null;
    };

type Investigacion = NonNullable<CobroBold['investigacion']>;
interface Asignar { ventas: string[]; falta_facturar?: boolean; parcial?: boolean }

export const asignarVenta = (id: number, b: Asignar) =>
  api<{ ventas: string[]; falta: number }>(`${BASE}/${id}/asignar`, { method: 'POST', body: JSON.stringify(b) });

const cuando = (f: string) =>
  new Date(f).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** `varios`: esa persona tiene más pagos sin venta, así que lo normal es decidirlos juntos */
export function Conciliar({ id, monto, quien, c, varios, generico }: { id: number; monto: number; quien: string | null; c: Conciliacion; varios?: boolean; generico?: boolean }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState<'' | 'buscar' | 'no'>('');
  const listo = (msg: string) => {
    toast.success(msg);
    setAbierto('');
    for (const k of ['movimientos-correo', 'orders', 'pos-history', 'cash-closing-today', 'cash-closings'])
      qc.invalidateQueries({ queryKey: [k] });
  };
  const onError = (e: Error) => toast.error(e.message);
  const asignar = useMutation({
    mutationFn: (b: Asignar) => asignarVenta(id, b),
    onSuccess: (r) => listo(`Pago anotado en ${r.ventas.join(', ')}${r.falta ? `. Falta facturar ${formatCurrency(r.falta)}` : ''}`),
    onError,
  });
  const quitar = useMutation({
    mutationFn: () => api<{ ventas: string[] }>(`${BASE}/${id}/quitar`, { method: 'POST' }),
    onSuccess: (r) => listo(`${r.ventas.join(', ')} volvió a como estaba`),
    onError,
  });
  const noEs = useMutation({
    mutationFn: (b: { nota: string; siempre?: boolean }) =>
      api(`${BASE}/${id}/no-es-venta`, { method: 'POST', body: JSON.stringify(b) }),
    onSuccess: (_, b) => listo(b.nota ? 'Quedó anotado' : 'Volvió a "Por revisar"'),
    onError,
  });
  const ocupado = asignar.isPending || quitar.isPending || noEs.isPending;

  if (c.estado === 'no_venta')
    return (
      <p className="mt-1 text-xs text-gray-600">
        No es una venta: {c.nota}{' '}
        <button className={TEXTO} disabled={ocupado} onClick={() => noEs.mutate({ nota: '' })}
          hidden={!c.mia}>Volver a revisar</button>
      </p>
    );

  const firme = c.estado === 'con_venta' || c.estado === 'incompleta';
  const p = c.estado === 'posible' || c.estado === 'sin_venta' ? c.propuesta : null;
  return (
    <div className="mt-1 space-y-2 text-sm text-gray-800">
      {firme && (
        <div>
          <p className="font-medium text-emerald-700 break-words">
            ✓ {c.ventas.map((v) => v.order_number).join(', ')}{c.ventas[0]?.cliente ? ` · ${c.ventas[0].cliente}` : ''}
          </p>
          <p className="text-xs text-gray-500">
            {c.motivo}
            {c.corrigio && ` · decía ${c.corrigio}: corregida`}
            {c.extra > 0 && ` · ${formatCurrency(c.extra)} de más`}{' '}
            <button className={TEXTO} disabled={ocupado}
              onClick={() => { if (confirm('¿Este pago no es de esa venta? La venta vuelve a como estaba antes.')) quitar.mutate(); }}>
              No es de esta venta
            </button>
          </p>
        </div>
      )}
      {c.estado === 'incompleta' && (
        <div>
          <p className="font-semibold text-amber-700">Falta facturar {formatCurrency(c.falta)}</p>
          <p className="text-xs text-gray-500">Haz la venta de lo que faltó, como Transferencia, y luego márcala aquí.</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Link href="/pos" className={SI}>Facturar en el POS</Link>
            <button className={NO} onClick={() => setAbierto(abierto === 'buscar' ? '' : 'buscar')}>Ya la facturé</button>
          </div>
        </div>
      )}
      {!firme && (
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">
          {p ? (
            <>
              <p className="font-medium">
                {p.ventas.length > 1 ? '¿Son las ventas' : '¿Es la venta'} {p.order_number} de {p.cliente ?? 'sin cliente'} por {formatCurrency(p.valor)}?
              </p>
              <p className="text-xs">
                {{ alta: 'Muy seguro', media: 'Probable', baja: 'Dudoso' }[p.confianza]} · {p.motivo} · venta del {cuando(p.fecha)}
              </p>
            </>
          ) : (
            <p>No encontré su venta. Puede faltar facturarla, o no ser una venta.</p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {p?.confirmar && (
              <button className={SI} disabled={ocupado} onClick={() => asignar.mutate({ ventas: p.ventas, falta_facturar: p.falta > 0 })}>
                {p.falta > 0 ? `Sí, faltó facturar ${formatCurrency(p.falta)}` : p.ventas.length > 1 ? 'Sí, son esas' : 'Sí, es esa venta'}
              </button>
            )}
            {p?.parte && (
              <button className={SI} disabled={ocupado} onClick={() => asignar.mutate({ ventas: p.ventas, parcial: true })}>
                Sí, pagó una parte por transferencia
              </button>
            )}
            <button className={NO} onClick={() => setAbierto(abierto === 'buscar' ? '' : 'buscar')}>
              {abierto === 'buscar' ? 'Cerrar' : p ? 'Es otra' : 'Buscar la venta'}
            </button>
            <button className={NO} onClick={() => setAbierto(abierto === 'no' ? '' : 'no')}>No es una venta</button>
          </div>
        </div>
      )}
      {abierto === 'no' && <NoEsVenta quien={generico ? null : quien} varios={varios} ocupado={ocupado} onGuardar={(nota, siempre) => noEs.mutate({ nota, siempre })} />}
      {abierto === 'buscar' && (
        <>
          {!firme && <Pistas id={id} />}
          <Buscador id={id} total={c.estado === 'incompleta' ? c.falta : monto} ocupado={ocupado} onElegir={(b) => asignar.mutate(b)} />
        </>
      )}
    </div>
  );
}

function NoEsVenta({ quien, varios, ocupado, onGuardar }: { quien: string | null; varios?: boolean; ocupado: boolean; onGuardar: (nota: string, siempre: boolean) => void }) {
  const [nota, setNota] = useState('');
  const [siempre, setSiempre] = useState(!!varios);
  return (
    <form className="space-y-2 rounded-xl border border-gray-200 p-3"
      onSubmit={(e) => { e.preventDefault(); if (nota.trim()) onGuardar(nota.trim(), siempre); }}>
      <input autoFocus value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} aria-label="Qué es"
        placeholder="¿Qué es? Familia, un préstamo, otro negocio…" className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
      {quien && (
        <label className="flex items-start gap-2 text-xs text-gray-600">
          <input type="checkbox" checked={siempre} onChange={(e) => setSiempre(e.target.checked)} className="mt-0.5" />
          <span>Hacer lo mismo siempre que pague {quien}, salvo que cuadre con una venta</span>
        </label>
      )}
      <button className={SI} disabled={ocupado || !nota.trim()}>Guardar</button>
    </form>
  );
}

function Pistas({ id }: { id: number }) {
  const { data: i, isLoading } = useQuery({
    queryKey: ['movimientos-correo', 'pistas', id],
    queryFn: () => api<Investigacion>(`${BASE}/${id}/pistas`),
    staleTime: 60_000,
  });
  if (isLoading) return <p className="text-xs text-gray-500">Buscando pistas…</p>;
  if (!i) return null;
  return (
    <div className="space-y-1.5 rounded-xl border border-gray-200 p-3">
      <p className="font-semibold text-gray-800 text-pretty">{i.conclusion}</p>
      <ul className="space-y-1 text-xs text-gray-600">
        {i.pistas.map((p, n) => (
          <li key={n}>
            {p.texto}{p.detalle && <span className="text-gray-400"> · {p.detalle}</span>}
            {p.tel && <a className="ml-1 underline" href={`https://wa.me/57${p.tel}`} target="_blank" rel="noopener noreferrer">Abrir el chat</a>}
          </li>
        ))}
      </ul>
      {i.productos.length > 0 && (
        <p className="text-xs text-gray-600">
          <span className="font-semibold">Pudo ser:</span> {i.productos.map((x) => `${x.nombre} (${formatCurrency(x.precio)}, ${x.por})`).join(' · ')}
        </p>
      )}
    </div>
  );
}

function Buscador({ id, total, ocupado, onElegir }: { id: number; total: number; ocupado: boolean; onElegir: (b: Asignar) => void }) {
  const [q, setQ] = useState('');
  const [elegidas, setElegidas] = useState<Record<string, VentaLibre>>({});
  const buscar = useDeferredValue(q.trim());
  const { data, isFetching } = useQuery({
    queryKey: ['movimientos-correo', 'ventas', id, buscar],
    queryFn: () => api<{ ventas: VentaLibre[] }>(`${BASE}/${id}/ventas?${new URLSearchParams({ q: buscar })}`),
    placeholderData: (antes) => antes,
  });
  const ids = Object.keys(elegidas);
  const suma = Object.values(elegidas).reduce((a, v) => a + v.valor, 0);
  const resto = total - suma;
  return (
    <div className="space-y-2 rounded-xl border border-gray-200 p-3">
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar la venta"
        placeholder="Cliente, número de venta o valor" className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
      <ul className={cn('space-y-0.5', isFetching && 'opacity-60')}>
        {(data?.ventas ?? []).map((v) => (
          <li key={v.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-gray-50">
              <input type="checkbox" checked={v.id in elegidas}
                onChange={() => setElegidas((e) => { const n = { ...e }; if (v.id in n) delete n[v.id]; else n[v.id] = v; return n; })} />
              <span className="w-20 shrink-0 font-semibold tabular-nums">{formatCurrency(v.valor)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{v.cliente ?? 'Sin cliente'} · {v.order_number}</span>
                <span className="block text-xs text-gray-500">{cuando(v.fecha)} · {v.metodo ?? 'por cobrar'}</span>
              </span>
            </label>
          </li>
        ))}
        {data?.ventas.length === 0 && <li className="p-2 text-xs text-gray-500">No hay ventas así sin su pago identificado.</li>}
      </ul>
      {ids.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {resto >= -suma * 0.02 && (
            <button className={SI} disabled={ocupado} onClick={() => onElegir({ ventas: ids })}>Anotar el pago ({formatCurrency(suma)})</button>
          )}
          {resto > 0 && (
            <button className={NO} disabled={ocupado} onClick={() => onElegir({ ventas: ids, falta_facturar: true })}>
              Anotar y dejar {formatCurrency(resto)} por facturar
            </button>
          )}
          {resto < 0 && ids.length === 1 && elegidas[ids[0]].metodo && (
            <button className={NO} disabled={ocupado} onClick={() => onElegir({ ventas: ids, parcial: true })}>
              Pagó solo {formatCurrency(total)} por transferencia
            </button>
          )}
        </div>
      )}
    </div>
  );
}
