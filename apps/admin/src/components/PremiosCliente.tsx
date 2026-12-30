'use client';

/**
 * Puntos y premios de un cliente (29-dic-2026). Sale en el Punto de Venta y en el pedido del
 * portal: quien atiende ve el saldo, entrega lo que el cliente ya reclamó y, si le alcanza,
 * le canjea un snack ahí mismo.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Gift } from 'lucide-react';
import { premios } from '@/lib/api';
import { Button } from '@/components/ui/button';

export function PremiosCliente({ customerId, soloPendientes = false }: { customerId: string; soloPendientes?: boolean }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [elegido, setElegido] = useState('');
  const { data } = useQuery({ queryKey: ['premios-cliente', customerId], queryFn: () => premios.cliente(customerId) });

  const alTerminar = {
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['premios-cliente', customerId] });
      qc.invalidateQueries({ queryKey: ['premios-reclamos'] });
    },
    onError: (e: Error) => toast.error(e.message),
  };
  const entregar = useMutation({
    mutationFn: (id: string) => premios.entregar(id),
    onSuccess: (r) => toast.success(`Entregado: ${r.producto}`),
    ...alTerminar,
  });
  const canjear = useMutation({
    mutationFn: () => premios.canjear(customerId, elegido),
    onSuccess: (r) => { toast.success(`Entrégale ${r.producto}. Le quedan ${r.saldo} puntos.`, { duration: 10_000 }); setElegido(''); setAbierto(false); },
    ...alTerminar,
  });

  if (!data || (soloPendientes && data.pendientes.length === 0)) return null;
  const alcanza = data.alcanza.length > 0;

  return (
    <div className={`mt-2 space-y-2 rounded-lg border p-3 text-sm ${data.pendientes.length || alcanza ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-border bg-muted/40'}`}>
      {!soloPendientes && (
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5"><Gift className="h-4 w-4" /> <b>{data.saldo.toLocaleString('es-CO')}</b> Puntos Bigotes</span>
          {alcanza ? (
            <button type="button" onClick={() => setAbierto((v) => !v)} className="font-semibold underline underline-offset-2">{abierto ? 'Cerrar' : 'Canjear un snack'}</button>
          ) : data.siguiente ? (
            <span className="text-xs opacity-80">le faltan {(data.siguiente - data.saldo).toLocaleString('es-CO')} para un snack</span>
          ) : null}
        </div>
      )}
      {data.pendientes.map((p) => (
        <div key={p.id} className="flex items-center justify-between gap-2 rounded-md bg-white p-2 text-stone-900">
          <span className="min-w-0">
            <span className="block truncate font-medium">{p.producto}</span>
            <span className="text-xs text-stone-600">Premio {p.codigo} · {p.entrega === 'tienda' ? 'lo recoge en la tienda' : 'va con su pedido'}</span>
          </span>
          <Button size="sm" disabled={entregar.isPending} onClick={() => entregar.mutate(p.id)}>Entregar</Button>
        </div>
      ))}
      {abierto && alcanza && (
        <div className="flex gap-2">
          <select value={elegido} onChange={(e) => setElegido(e.target.value)} aria-label="Snack" className="min-w-0 flex-1 rounded-md border border-border bg-white px-2 py-1.5 text-stone-900">
            <option value="">Escoge el snack…</option>
            {data.alcanza.map((n) => (
              <optgroup key={n.puntos} label={`${n.nombre} · ${n.puntos} puntos`}>
                {n.premios.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </optgroup>
            ))}
          </select>
          <Button size="sm" disabled={!elegido || canjear.isPending} onClick={() => canjear.mutate()}>{canjear.isPending ? 'Canjeando…' : 'Entregar'}</Button>
        </div>
      )}
    </div>
  );
}
