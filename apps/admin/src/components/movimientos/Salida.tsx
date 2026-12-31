'use client';

/** Qué fue un pago que salió del banco: la compra que pagó, o los botones para decirlo una vez. */

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { BASE, CATEGORIAS, NO, SI, TEXTO, type Clase, type Mov } from './tipos';

interface Cuerpo { clase: Clase | ''; nota?: string; siempre?: boolean; registrar?: boolean }
export const guardarSalida = (id: number, b: Cuerpo) =>
  api(`${BASE}/${id}/salida`, { method: 'POST', body: JSON.stringify(b) });

const OPCIONES: { id: Clase; txt: string }[] = [
  { id: 'proveedor', txt: 'Proveedor' },
  { id: 'gasto', txt: 'Gasto del negocio' },
  { id: 'personal', txt: 'Personal' },
  { id: 'deuda', txt: 'Tarjeta o crédito' },
  { id: 'interna', txt: 'Es otra cuenta mía' },
];

function useGuardar(id: number, alTerminar?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Cuerpo) => guardarSalida(id, b),
    onSuccess: (_, b) => {
      toast.success(!b.clase ? 'Volvió a "Por decidir"' : b.registrar ? 'Gasto registrado' : 'Quedó clasificado');
      alTerminar?.();
      for (const k of ['movimientos-correo', 'expenses', 'finance']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Una línea debajo del pago: qué compra o gasto fue */
export function DetalleSalida({ m }: { m: Mov }) {
  const guardar = useGuardar(m.id);
  const s = m.salida;
  if (!s || s.grupo === 'decidir') return null;
  return (
    <p className="text-xs text-gray-600 text-pretty">
      {s.compras?.length ? (
        <span className="font-medium text-emerald-700">
          ✓ {s.motivo}: {s.compras.map((c) => c.folio).join(', ')}
        </span>
      ) : s.grupo === 'proveedores' ? (
        <span className="text-amber-800">{s.motivo}</span>
      ) : s.registrado ? (
        <span className="font-medium text-emerald-700">✓ En Gastos: {s.categoria}{s.nota ? ` · ${s.nota}` : ''}</span>
      ) : (
        s.nota
      )}
      {s.mia && (
        <button className={`${TEXTO} ml-2`} disabled={guardar.isPending}
          onClick={() => {
            if (confirm(s.registrado ? '¿Quitar este gasto y volver a decidir?' : '¿Volver a decidir qué es este pago?')) guardar.mutate({ clase: '' });
          }}>
          Cambiar
        </button>
      )}
    </p>
  );
}

/** `ms`: los pagos a la misma cuenta. Se decide una vez y sirve para todos. */
export function DecidirSalida({ ms, proveedores }: { ms: Mov[]; proveedores: string[] }) {
  const m = ms[0];
  const s = m.salida ?? null;
  const esGasto = m.tipo === 'gasto';
  const [clase, setClase] = useState<Clase | ''>(esGasto ? 'gasto' : '');
  const [nota, setNota] = useState(esGasto ? s?.categoria ?? 'Servicios' : '');
  const [siempre, setSiempre] = useState(!m.generico);
  const guardar = useGuardar(m.id, () => setClase(''));
  const elegir = (c: Clase) => {
    setClase(clase === c ? '' : c);
    setNota(c === 'proveedor' ? s?.sugerencia ?? '' : c === 'gasto' ? s?.categoria ?? 'Servicios' : '');
  };
  const falta = (clase === 'proveedor' || clase === 'gasto') && !nota.trim();

  return (
    <div className="space-y-2">
      {s?.sugerencia && <p className="text-xs text-gray-600">Vale lo mismo que una compra a {s.sugerencia} de esos días.</p>}
      {s?.de_la_tienda && <p className="text-xs text-gray-600">Es el celular de la tienda: puede ser tu propio Nequi.</p>}
      <div className="flex flex-wrap gap-2">
        {OPCIONES.map((o) => (
          <button key={o.id} className={clase === o.id ? SI : NO} aria-pressed={clase === o.id} onClick={() => elegir(o.id)}>{o.txt}</button>
        ))}
      </div>
      {clase && (
        <form className="space-y-2 rounded-xl border border-gray-200 p-3"
          onSubmit={(e) => { e.preventDefault(); if (!falta) guardar.mutate({ clase, nota: nota.trim(), siempre, registrar: clase === 'gasto' }); }}>
          {clase === 'proveedor' && (
            <select value={nota} onChange={(e) => setNota(e.target.value)} aria-label="Cuál proveedor"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
              <option value="">¿Cuál proveedor?</option>
              {[...new Set([...(nota ? [nota] : []), ...proveedores])].map((p) => <option key={p}>{p}</option>)}
            </select>
          )}
          {clase === 'gasto' && (
            <select value={nota} onChange={(e) => setNota(e.target.value)} aria-label="Clase de gasto"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
              {CATEGORIAS.map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
          {clase !== 'proveedor' && clase !== 'gasto' && (
            <input value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} aria-label="Nota"
              placeholder="Nota (opcional)" className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          )}
          {!m.generico && (
            <label className="flex items-start gap-2 text-xs text-gray-700">
              <input type="checkbox" checked={siempre} onChange={(e) => setSiempre(e.target.checked)} className="mt-0.5" />
              <span>Lo mismo para todos los pagos a {m.contraparte}, también los que lleguen</span>
            </label>
          )}
          {clase === 'gasto' && (
            <p className="text-xs text-gray-600">
              Se anota en Finanzas → Gastos por {formatCurrency(m.monto)}.
              {siempre && ms.length > 1 && ' Los otros quedan listos en "Gastos sin registrar".'}
            </p>
          )}
          <button className={SI} disabled={falta || guardar.isPending}>{clase === 'gasto' ? 'Registrar gasto' : 'Guardar'}</button>
        </form>
      )}
    </div>
  );
}
