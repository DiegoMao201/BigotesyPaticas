'use client';

/**
 * Pagos con tarjeta: cada cobro de Bold (datáfono y en línea) y la venta a la que pertenece.
 *
 * Diego (28-dic-2026): "necesitamos que cruces y muestres esos pagos que entran con la tarjeta" y
 * "la mayor información para identificar si es producto sin facturar". El sistema los amarra solo
 * cada 5 minutos (services/cruce_bold.py); a los que quedan sin venta les busca pistas
 * (services/pistas_bold.py) y aquí se decide con un toque.
 */

import { useDeferredValue, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CreditCard, MessageCircle, Package, Receipt, Search, User } from 'lucide-react';
import { toast } from 'sonner';
import { sales, type CobroBold, type CobrosBold, type PistaBold } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, formatCurrency } from '@/lib/utils';

const VERDE = 'text-emerald-700 dark:text-emerald-400';
const AMBAR = 'text-amber-700 dark:text-amber-400';
const ROJO = 'text-rose-700 dark:text-rose-400';

const hoyISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
function haceDias(n: number) {
  const d = new Date(hoyISO() + 'T12:00:00');
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}
const RANGOS: { txt: string; calc: () => [string, string] }[] = [
  { txt: 'Hoy', calc: () => [hoyISO(), hoyISO()] },
  { txt: '7 días', calc: () => [haceDias(6), hoyISO()] },
  { txt: 'Este mes', calc: () => [hoyISO().slice(0, 8) + '01', hoyISO()] },
  { txt: '30 días', calc: () => [haceDias(30), hoyISO()] },
  // El primer cobro de Bold que tiene el sistema es del 12 de septiembre de 2026
  { txt: 'Todo', calc: () => ['2026-09-12', hoyISO()] },
];

const cuando = (f: string) =>
  new Date(f).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const revisar = (c: CobroBold) => ['posible', 'sin_venta', 'incompleto'].includes(c.estado);
const sinFactura = (c: CobroBold) =>
  c.falta > 0 || (revisar(c) && ['incompleta', 'sin_facturar'].includes(c.investigacion?.tipo ?? ''));

const FILTROS: { id: string; txt: string; sirve: (c: CobroBold) => boolean }[] = [
  { id: 'revisar', txt: 'Por revisar', sirve: revisar },
  { id: 'falta', txt: 'Falta facturar', sirve: sinFactura },
  { id: 'corregidas', txt: 'Corregidos', sirve: (c) => !!c.corrigio },
  { id: 'todos', txt: 'Todos', sirve: () => true },
];

/** Busca por valor (89500, 89.500), nombre, tarjeta (4 últimos), aprobación o número de venta. */
function coincide(c: CobroBold, q: string) {
  if (!q) return true;
  const i = c.investigacion;
  const soloNumero = /^[\s$\d.,]+$/.test(q);
  const n = q.replace(/\D/g, '');
  if (soloNumero && n) {
    const valores = [c.monto, c.falta, i?.falta ?? 0, ...c.ventas.map((v) => Math.round(v.total))];
    return valores.some((v) => String(v).startsWith(n)) || c.medio.endsWith(n) || (c.aprobacion ?? '').includes(n);
  }
  const todo = [
    c.medio, c.cliente, c.correo, c.nota, c.id, i?.persona?.nombre, i?.conclusion,
    ...c.ventas.flatMap((v) => [v.order_number, v.cliente]),
    ...(i?.pistas.map((p) => `${p.texto} ${p.detalle ?? ''}`) ?? []),
    ...(i?.productos.map((p) => p.nombre) ?? []),
  ].filter(Boolean).join(' ');
  return sinTildes(q).split(/\s+/).every((p) => sinTildes(todo).includes(p));
}

export default function PagosBoldPage() {
  const [[desde, hasta], setFechas] = useState<[string, string]>(RANGOS[3].calc());
  const [rango, setRango] = useState('30 días');
  const [filtro, setFiltro] = useState('revisar');
  const [q, setQ] = useState('');
  const busqueda = useDeferredValue(q.trim());
  const { data, isLoading, error } = useQuery({
    queryKey: ['cobros-bold', desde, hasta],
    queryFn: () => sales.cobrosBold(desde, hasta),
    enabled: !!desde && !!hasta,
    refetchInterval: 5 * 60_000,
  });
  const encontrados = useMemo(() => (data?.items ?? []).filter((c) => coincide(c, busqueda)), [data, busqueda]);
  const f = FILTROS.find((x) => x.id === filtro);
  const items = f ? encontrados.filter(f.sirve) : [];
  const huerfanas = (data?.ventas_sin_cobro ?? []).filter(
    (v) => !busqueda || sinTildes(`${v.order_number} ${v.cliente ?? ''} ${v.valor}`).includes(sinTildes(busqueda.replace(/[$.,]/g, ''))),
  );

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold font-display flex items-center gap-2">
          <CreditCard className="w-6 h-6 text-brand-600" /> Pagos con tarjeta
        </h1>
        <p className="text-sm text-muted-foreground">
          Todo lo que entra por Bold y su venta. Si un pago no tiene venta, el sistema busca de quién es y qué pudo ser.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {RANGOS.map((r) => (
            <Button key={r.txt} size="sm" variant={rango === r.txt ? 'default' : 'outline'}
              onClick={() => { setRango(r.txt); setFechas(r.calc()); }}>
              {r.txt}
            </Button>
          ))}
          <div className="flex items-center gap-1 text-sm">
            <Input type="date" aria-label="Desde" className="w-auto h-9" value={desde} max={hasta}
              onChange={(e) => { if (e.target.value) { setRango(''); setFechas([e.target.value, hasta]); } }} />
            <span className="text-muted-foreground">a</span>
            <Input type="date" aria-label="Hasta" className="w-auto h-9" value={hasta} min={desde}
              onChange={(e) => { if (e.target.value) { setRango(''); setFechas([desde, e.target.value]); } }} />
          </div>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} className="pl-9"
            placeholder="Busca por valor, nombre, últimos 4 de la tarjeta, producto o número de venta" />
        </div>
      </div>

      {data && <Resumen data={data} />}

      <div className="flex flex-wrap gap-2">
        {FILTROS.map((x) => (
          <Button key={x.id} size="sm" variant={filtro === x.id ? 'default' : 'outline'} onClick={() => setFiltro(x.id)}>
            {x.txt} ({encontrados.filter(x.sirve).length})
          </Button>
        ))}
        <Button size="sm" variant={filtro === 'sin_cobro' ? 'default' : 'outline'} onClick={() => setFiltro('sin_cobro')}>
          Ventas sin cobro ({huerfanas.length})
        </Button>
      </div>

      {isLoading && <p className="p-8 text-center text-muted-foreground">Buscando pistas…</p>}
      {error && <p className={cn('p-8 text-center', ROJO)}>{(error as Error).message}</p>}

      {data && filtro === 'sin_cobro' ? (
        <section>
          <p className="text-sm text-muted-foreground mb-2">
            Estas ventas dicen Tarjeta, pero Bold no tiene un cobro que cuadre. Puede que se cobraran por otro valor, por otro medio, o que
            falte cobrarlas.
          </p>
          <ul className="space-y-2">
            {huerfanas.map((v) => (
              <li key={v.id} className="rounded-xl border border-border bg-card p-3 text-sm flex justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-semibold truncate">{v.cliente ?? 'Sin cliente'} · {v.order_number}</span>
                  <span className="block text-xs text-muted-foreground">{cuando(v.fecha)}</span>
                </span>
                <span className="font-semibold tabular-nums">{formatCurrency(v.valor)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <ul className="space-y-3">{items.map((c) => <Cobro key={c.id} c={c} />)}</ul>
      )}
      {data && (filtro === 'sin_cobro' ? huerfanas : items).length === 0 && (
        <p className="p-8 text-center text-muted-foreground">
          {busqueda ? 'Nada coincide con esa búsqueda en estas fechas.' : 'No hay nada aquí en estas fechas.'}
        </p>
      )}
    </div>
  );
}

function Resumen({ data }: { data: CobrosBold }) {
  return (
    <dl className="grid gap-3 grid-cols-2 md:grid-cols-4">
      <Dato titulo="Entró por Bold" valor={formatCurrency(data.total)} nota="antes de la comisión de Bold" />
      <Dato titulo="Con su venta" valor={String(data.cruzados)} nota={`${data.corregidas} con el medio de pago corregido`} />
      <Dato titulo="Por revisar" valor={String(data.por_revisar)} nota={formatCurrency(data.monto_por_revisar)} alerta={data.por_revisar > 0} />
      <Dato titulo="Parece sin facturar" valor={formatCurrency(data.sin_facturar)} nota="según las pistas; confírmalo" alerta={data.sin_facturar > 0} />
    </dl>
  );
}

function Dato({ titulo, valor, nota, alerta }: { titulo: string; valor: string; nota: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{titulo}</dt>
      <dd className={cn('text-xl font-bold tabular-nums', alerta && AMBAR)}>{valor}</dd>
      <dd className="text-xs text-muted-foreground">{nota}</dd>
    </div>
  );
}

const ICONO: Record<PistaBold['tipo'], typeof User> = {
  titular: User, persona: User, whatsapp: MessageCircle, datafono: MessageCircle,
  venta: Receipt, anulada: Receipt, hermano: CreditCard, sin_factura: AlertTriangle,
};
const CONFIANZA = { alta: 'Casi seguro', media: 'Probable', baja: 'Sin certeza' } as const;

function Cobro({ c }: { c: CobroBold }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const i = c.investigacion;
  const listo = (msg: string) => {
    toast.success(msg);
    setAbierto(false);
    for (const k of ['cobros-bold', 'orders', 'pos-history', 'cash-closing-today', 'cash-closings']) qc.invalidateQueries({ queryKey: [k] });
  };
  const fallo = (e: Error) => toast.error(e.message);
  const asignar = useMutation({
    mutationFn: ({ ventas, ...o }: { ventas: string[]; otros?: string[]; falta_facturar?: boolean }) => sales.asignarCobroBold(c.id, ventas, o),
    onSuccess: (r) => listo(`Pago anotado en ${r.ventas.join(', ')}${r.falta ? `. Falta facturar ${formatCurrency(r.falta)}` : ''}`),
    onError: fallo,
  });
  const quitar = useMutation({
    mutationFn: () => sales.quitarCobroBold(c.id),
    onSuccess: (r) => listo(`${r.ventas.join(', ')} volvió a como estaba`),
    onError: fallo,
  });
  const anotar = useMutation({
    mutationFn: (nota: string) => sales.anotarCobroBold(c.id, nota),
    onSuccess: (_, nota) => listo(nota ? 'Quedó revisado' : 'Volvió a "Por revisar"'),
    onError: fallo,
  });
  const ocupado = asignar.isPending || quitar.isPending || anotar.isPending;
  const datos = [
    c.medio, c.cliente, c.correo,
    (c.cuotas ?? 0) > 1 && `${c.cuotas} cuotas`,
    c.aprobacion && `aprobación ${c.aprobacion}`,
  ].filter(Boolean).join(' · ');

  return (
    <li className="rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-lg font-bold tabular-nums leading-tight">{formatCurrency(c.monto)}</p>
          <p className="text-xs text-muted-foreground">{cuando(c.fecha)} · {datos}</p>
        </div>
        <div className="sm:text-right min-w-0">
          {(c.estado === 'cruzado' || c.estado === 'incompleto') && (
            <>
              <p className={cn('font-semibold', VERDE)}>
                ✓ {c.ventas.map((x) => x.order_number).join(', ')}{c.ventas[0]?.cliente ? ` · ${c.ventas[0].cliente}` : ''}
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
          {c.estado === 'anulado' && <p className={cn('font-semibold', ROJO)}>Anulado en Bold</p>}
          {c.estado === 'revisado' && (
            <>
              <p className="font-semibold">No lleva venta</p>
              <p className="text-xs text-muted-foreground">{c.nota}</p>
              <button className="text-xs underline text-muted-foreground hover:text-foreground py-1" disabled={ocupado} onClick={() => anotar.mutate('')}>
                Volver a revisar
              </button>
            </>
          )}
        </div>
      </div>

      {c.estado === 'incompleto' && (
        <div className="mt-3 border-t border-border pt-3">
          <p className={cn('font-semibold', AMBAR)}>Falta facturar {formatCurrency(c.falta)}</p>
          <p className="text-xs text-muted-foreground">Haz la venta de lo que faltó, como Tarjeta, y luego márcala aquí para cerrar el pago.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Link href="/pos"><Button size="sm">Facturar en el POS</Button></Link>
            <Button size="sm" variant="outline" onClick={() => setAbierto(!abierto)}>{abierto ? 'Cerrar' : 'Ya la facturé'}</Button>
          </div>
        </div>
      )}

      {i && (
        <div className="mt-3 border-t border-border pt-3 space-y-3">
          <div>
            <p className={cn('text-xs', i.confianza === 'alta' ? VERDE : i.confianza === 'media' ? AMBAR : 'text-muted-foreground')}>{CONFIANZA[i.confianza]}</p>
            <p className="font-semibold text-base text-pretty">{i.conclusion}</p>
          </div>

          {i.pistas.length > 0 && (
            <ul className="space-y-2">
              {i.pistas.map((p, n) => {
                const Icono = ICONO[p.tipo];
                return (
                  <li key={n} className="flex gap-2">
                    <Icono className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0">
                      {p.texto}
                      {p.detalle && (
                        <span className="block text-xs text-muted-foreground break-words">
                          {p.tipo === 'whatsapp' || p.tipo === 'datafono' ? `“${p.detalle}”` : p.detalle}
                        </span>
                      )}
                      {p.tel && (
                        <a className="text-xs underline text-muted-foreground hover:text-foreground" href={`https://wa.me/57${p.tel}`} target="_blank" rel="noopener noreferrer">
                          Abrir ese chat
                        </a>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {i.productos.length > 0 && (
            <div>
              <p className="flex items-center gap-2 font-medium">
                <Package className="w-4 h-4 text-muted-foreground" /> Qué pudo ser ({formatCurrency(i.falta)})
              </p>
              <ul className="mt-1 pl-6 space-y-1">
                {i.productos.map((p) => (
                  <li key={p.nombre}>
                    {p.nombre} <span className="tabular-nums">{formatCurrency(p.precio)}</span>
                    <span className="text-xs text-muted-foreground"> · {p.por}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {i.venta_id && (
              <Button size="sm" disabled={ocupado}
                onClick={() => asignar.mutate({ ventas: [i.venta_id!], otros: i.otros, falta_facturar: i.falta > 0 })}>
                {i.otros.length ? 'Sí, los dos pagos son de esa venta' : i.falta > 0 ? `Sí, faltó facturar ${formatCurrency(i.falta)}` : 'Sí, es esa venta'}
              </Button>
            )}
            {c.estado === 'posible' && <Button size="sm" variant="outline" disabled={ocupado} onClick={() => quitar.mutate()}>No es esa</Button>}
            {i.tipo === 'sin_facturar' && <Link href="/pos"><Button size="sm">Facturar en el POS</Button></Link>}
            <Button size="sm" variant="outline" onClick={() => setAbierto(!abierto)}>{abierto ? 'Cerrar' : 'Buscar la venta'}</Button>
            <Button size="sm" variant="ghost" disabled={ocupado}
              onClick={() => { const n = prompt('¿Por qué no lleva venta? (una prueba, un abono, otro negocio…)'); if (n?.trim()) anotar.mutate(n.trim()); }}>
              No lleva venta
            </Button>
          </div>
        </div>
      )}

      {abierto && <Buscador c={c} ocupado={ocupado} onElegir={(ventas, falta_facturar) => asignar.mutate({ ventas, falta_facturar })} />}
    </li>
  );
}

/** Elegir a mano la venta (o las ventas) de un pago. Busca en todas las que no tienen su pago identificado. */
function Buscador({ c, ocupado, onElegir }: { c: CobroBold; ocupado: boolean; onElegir: (ventas: string[], falta: boolean) => void }) {
  const [q, setQ] = useState('');
  const [elegidas, setElegidas] = useState<Record<string, number>>({});
  const buscar = useDeferredValue(q.trim());
  const { data, isFetching } = useQuery({
    queryKey: ['cobros-bold', 'ventas', c.id, buscar],
    queryFn: () => sales.ventasParaCobro(c.id, buscar),
    placeholderData: (antes) => antes,
  });
  const total = c.falta || c.monto;
  const suma = Object.values(elegidas).reduce((a, v) => a + v, 0);
  const resto = total - suma;
  const ids = Object.keys(elegidas);
  return (
    <div className="mt-3 border-t border-border pt-3 space-y-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente, número de venta o valor. Sin escribir: las más parecidas" />
      <ul className={cn('space-y-1', isFetching && 'opacity-60')}>
        {(data?.ventas ?? []).map((v) => (
          <li key={v.id}>
            <label className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted cursor-pointer">
              <input type="checkbox" checked={v.id in elegidas}
                onChange={() => setElegidas((e) => { const n = { ...e }; if (v.id in n) delete n[v.id]; else n[v.id] = v.valor; return n; })} />
              <span className="font-semibold tabular-nums w-24 shrink-0">{formatCurrency(v.valor)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{v.cliente ?? 'Sin cliente'} · {v.order_number}</span>
                <span className="block text-xs text-muted-foreground">{cuando(v.fecha)} · {v.metodo ?? 'por cobrar'}</span>
              </span>
            </label>
          </li>
        ))}
        {data?.ventas.length === 0 && <li className="p-3 text-muted-foreground">No hay ventas así sin su pago identificado.</li>}
      </ul>
      {ids.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={ocupado} onClick={() => onElegir(ids, false)}>Anotar el pago ({formatCurrency(suma)})</Button>
          {resto > suma * 0.02 && (
            <Button size="sm" variant="outline" disabled={ocupado} onClick={() => onElegir(ids, true)}>
              Anotar y dejar {formatCurrency(resto)} por facturar
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
