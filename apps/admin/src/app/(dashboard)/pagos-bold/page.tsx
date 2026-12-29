'use client';

/**
 * Pagos con tarjeta: cada cobro de Bold (datáfono y en línea) y la venta a la que pertenece.
 *
 * Diego (28-dic-2026): "necesitamos que cruces y muestres esos pagos que entran con la tarjeta".
 * El sistema los amarra solo cada 5 minutos (apps/api/app/services/cruce_bold.py) y corrige el
 * medio de pago si la venta quedó mal anotada. Aquí se ve qué hizo y se decide lo dudoso.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import { toast } from 'sonner';
import { sales, type CobroBold } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { cn, formatCurrency } from '@/lib/utils';

const FILTROS = [
  { id: 'revisar', txt: 'Por revisar' },
  { id: 'corregidas', txt: 'Corregidos' },
  { id: '', txt: 'Todos' },
] as const;

const cuando = (f: string) =>
  new Date(f).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function PagosBoldPage() {
  const [dias, setDias] = useState(30);
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]['id']>('');
  const { data, isLoading, error } = useQuery({
    queryKey: ['cobros-bold', dias],
    queryFn: () => sales.cobrosBold(dias),
    refetchInterval: 5 * 60_000,
  });
  const items = (data?.items ?? []).filter((c) =>
    filtro === 'revisar' ? c.estado === 'posible' || c.estado === 'sin_venta' : filtro === 'corregidas' ? c.corrigio : true,
  );

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold font-display flex items-center gap-2">
          <CreditCard className="w-6 h-6 text-brand-600" /> Pagos con tarjeta
        </h1>
        <p className="text-sm text-muted-foreground">
          Todo lo que entra por Bold: datáfono, tarjeta en línea, PSE, QR y enlaces. El sistema busca la venta de cada
          pago y, si quedó anotada en otro medio, la corrige.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[7, 30, 90].map((d) => (
          <Button key={d} size="sm" variant={dias === d ? 'default' : 'outline'} onClick={() => setDias(d)}>
            {d} días
          </Button>
        ))}
        <span className="w-px bg-border mx-1" />
        {FILTROS.map((f) => (
          <Button key={f.id} size="sm" variant={filtro === f.id ? 'default' : 'outline'} onClick={() => setFiltro(f.id)}>
            {f.txt}
          </Button>
        ))}
      </div>

      {data && (
        <dl className="grid gap-3 grid-cols-2 md:grid-cols-4">
          <Dato titulo="Entró por Bold" valor={formatCurrency(data.total)} nota="antes de la comisión de Bold" />
          <Dato titulo="Con su venta" valor={String(data.cruzados)} nota={`${data.corregidas} con el medio de pago corregido`} />
          <Dato titulo="Por revisar" valor={String(data.por_revisar)} nota={formatCurrency(data.monto_por_revisar)} alerta={data.por_revisar > 0} />
          <Dato titulo="Cobrado de más" valor={formatCurrency(data.extra)} nota="ingreso adicional de esas ventas" />
        </dl>
      )}

      {isLoading && <p className="p-8 text-center text-muted-foreground">Cargando…</p>}
      {error && <p className="p-8 text-center text-rose-600">{(error as Error).message}</p>}
      {data && items.length === 0 && <p className="p-8 text-center text-muted-foreground">No hay pagos aquí en estos días.</p>}

      <ul className="space-y-2">
        {items.map((c) => <Cobro key={c.id} c={c} />)}
      </ul>
    </div>
  );
}

function Dato({ titulo, valor, nota, alerta }: { titulo: string; valor: string; nota: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{titulo}</dt>
      <dd className={cn('text-xl font-bold tabular-nums', alerta && 'text-amber-700 dark:text-amber-400')}>{valor}</dd>
      <dd className="text-xs text-muted-foreground">{nota}</dd>
    </div>
  );
}

function Cobro({ c }: { c: CobroBold }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [elegidas, setElegidas] = useState<string[]>([]);
  const listo = (msg: string) => {
    toast.success(msg);
    setAbierto(false);
    setElegidas([]);
    for (const k of ['cobros-bold', 'orders', 'pos-history', 'cash-closing-today', 'cash-closings']) qc.invalidateQueries({ queryKey: [k] });
  };
  const asignar = useMutation({
    mutationFn: (ventas: string[]) => sales.asignarCobroBold(c.id, ventas),
    onSuccess: (r) => listo(`Pago anotado en ${r.ventas.join(', ')}`),
    onError: (e: Error) => toast.error(e.message),
  });
  const quitar = useMutation({
    mutationFn: () => sales.quitarCobroBold(c.id),
    onSuccess: (r) => listo(`${r.ventas.join(', ')} volvió a como estaba`),
    onError: (e: Error) => toast.error(e.message),
  });
  const suma = c.candidatas.filter((v) => elegidas.includes(v.id)).reduce((a, v) => a + v.valor, 0);
  const ocupado = asignar.isPending || quitar.isPending;
  const v = c.ventas[0];

  return (
    <li className="rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="font-semibold tabular-nums">{formatCurrency(c.monto)}</p>
          <p className="text-xs text-muted-foreground">{cuando(c.fecha)} · {c.medio}{c.cliente ? ` · ${c.cliente}` : ''}</p>
        </div>
        <div className="sm:text-right min-w-0">
          {c.estado === 'cruzado' && (
            <>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                ✓ {c.ventas.map((x) => x.order_number).join(', ')}{v?.cliente ? ` · ${v.cliente}` : ''}
              </p>
              <p className="text-xs text-muted-foreground">
                {c.cobro_venta ? 'Estaba por cobrar y quedó pagada' : c.corrigio ? `Decía ${c.corrigio}: corregida` : 'La venta ya decía el medio correcto'}
                {c.extra > 0 && ` · cobraron ${formatCurrency(c.extra)} de más`}
              </p>
              {c.deshacer && (
                <button className="text-xs underline text-muted-foreground hover:text-foreground py-1" disabled={ocupado}
                  onClick={() => { if (confirm('¿Este pago no es de esa venta? La venta vuelve a como estaba antes.')) quitar.mutate(); }}>
                  No es de esta venta
                </button>
              )}
            </>
          )}
          {c.estado === 'anulado' && <p className="font-semibold text-rose-700 dark:text-rose-400">Anulado en Bold</p>}
          {c.estado === 'sin_venta' && <p className="font-semibold text-amber-700 dark:text-amber-400">Sin venta</p>}
          {c.estado === 'posible' && v && (
            <>
              <p className="font-semibold text-amber-700 dark:text-amber-400">¿Es de {v.order_number}{v.cliente ? ` · ${v.cliente}` : ''}?</p>
              <p className="text-xs text-muted-foreground">Venta de {formatCurrency(v.total)} · {c.motivo}</p>
              <div className="mt-1 flex gap-2 sm:justify-end">
                <Button size="sm" disabled={ocupado} onClick={() => asignar.mutate([v.id])}>Sí, es esta</Button>
                <Button size="sm" variant="outline" disabled={ocupado} onClick={() => quitar.mutate()}>No es</Button>
              </div>
            </>
          )}
          {(c.estado === 'sin_venta' || c.estado === 'posible') && c.candidatas.length > 0 && (
            <button className="text-xs underline text-muted-foreground hover:text-foreground py-1" onClick={() => setAbierto(!abierto)}>
              {abierto ? 'Cerrar' : 'Buscar la venta'}
            </button>
          )}
        </div>
      </div>

      {abierto && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="text-xs text-muted-foreground mb-2">Marca la venta de este pago. Si pagó varias juntas, márcalas todas.</p>
          <ul className="space-y-1">
            {c.candidatas.map((x) => (
              <li key={x.id}>
                <label className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted cursor-pointer">
                  <input type="checkbox" checked={elegidas.includes(x.id)}
                    onChange={() => setElegidas((e) => (e.includes(x.id) ? e.filter((i) => i !== x.id) : [...e, x.id]))} />
                  <span className="font-semibold tabular-nums w-24">{formatCurrency(x.valor)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{x.cliente ?? 'Sin cliente'} · {x.order_number}</span>
                    <span className="block text-xs text-muted-foreground">{cuando(x.fecha)} · {x.metodo ?? 'por cobrar'}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button size="sm" className="mt-2" disabled={!elegidas.length || ocupado} onClick={() => asignar.mutate(elegidas)}>
            {elegidas.length ? `Anotar el pago (ventas: ${formatCurrency(suma)})` : 'Marca una venta'}
          </Button>
        </div>
      )}
    </li>
  );
}
