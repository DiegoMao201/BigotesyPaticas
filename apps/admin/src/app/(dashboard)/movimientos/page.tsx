'use client';

/**
 * Movimientos del correo: lo que me pagan y lo que pago, cada cosa en su bandeja.
 *
 * Diego (10-dic-2026): *"cada vez que llegue un correo de notificación de pago necesito ver
 * qué me pagan cada día… y un total por día, con filtros"*. (30-dic): *"necesito que las concilies
 * con las ventas"*. (31-dic): *"clasificar las notificaciones, separarlas para que no salgan todas
 * en la misma vista… métele mucha inteligencia"*.
 *
 * La API dice en qué bandeja va cada aviso (`grupo`) y qué falta preguntar (`tipo`):
 * lo que entra, services/conciliar.py; lo que sale, services/clasificar.py.
 *
 * "Mis cuentas" (lo que Diego se pasa a sí mismo y el abono de Bold, cuyas ventas ya se contaron
 * una por una) se muestra pero NO suma: si sumara, la misma plata entraría dos veces.
 */

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Landmark, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { cn, formatCurrency } from '@/lib/utils';
import { Decidir } from '@/components/movimientos/Decidir';
import { Fila, hora } from '@/components/movimientos/Fila';
import { BASE, agrupar, suma, type Grupo, type Mov, type Resp } from '@/components/movimientos/tipos';

const hoyISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
function sumarDias(iso: string, n: number) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
const RANGOS: { id: string; txt: string; calc: () => [string, string] }[] = [
  { id: 'hoy', txt: 'Hoy', calc: () => [hoyISO(), hoyISO()] },
  { id: 'ayer', txt: 'Ayer', calc: () => [sumarDias(hoyISO(), -1), sumarDias(hoyISO(), -1)] },
  { id: '7', txt: '7 días', calc: () => [sumarDias(hoyISO(), -6), hoyISO()] },
  { id: 'mes', txt: 'Este mes', calc: () => [hoyISO().slice(0, 8) + '01', hoyISO()] },
  {
    id: 'mes_pasado',
    txt: 'Mes pasado',
    calc: () => {
      const finAnt = sumarDias(hoyISO().slice(0, 8) + '01', -1);
      return [finAnt.slice(0, 8) + '01', finAnt];
    },
  },
  { id: '90', txt: '90 días', calc: () => [sumarDias(hoyISO(), -89), hoyISO()] },
];

type Vista = Grupo | 'sin_aviso' | 'dias';
const VISTAS: { id: Vista; txt: string; nota: string }[] = [
  { id: 'decidir', txt: 'Por decidir', nota: '' },
  { id: 'ventas', txt: 'Ventas', nota: 'Transferencias que ya tienen su venta.' },
  { id: 'tarjeta', txt: 'Tarjeta', nota: 'Datáfono y pagos en línea de Bold.' },
  { id: 'proveedores', txt: 'Proveedores', nota: 'Lo que le pagaste a cada proveedor y qué compra fue.' },
  { id: 'gastos', txt: 'Gastos', nota: 'Gastos ya registrados, y pagos de tarjetas y créditos.' },
  { id: 'no_ventas', txt: 'Personal y otros', nota: 'Nómina, familia y lo demás que no es del negocio.' },
  { id: 'internas', txt: 'Mis cuentas', nota: 'Plata que pasó de una cuenta tuya a otra. No suma.' },
  { id: 'sin_aviso', txt: 'Ventas sin aviso', nota: 'Dicen Transferencia y ningún banco avisó por correo. Es normal cuando pagan al número de Nequi, que no manda aviso. Si no fue así, mira que la plata sí haya entrado.' },
  { id: 'dias', txt: 'Día por día', nota: '' },
];

const diaLargo = (iso: string) =>
  new Date(iso + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });

const CAMPO = 'rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm';

export default function MovimientosPage() {
  const qc = useQueryClient();
  const [rango, setRango] = useState('7');
  const [[desde, hasta], setFechas] = useState<[string, string]>(RANGOS[2].calc());
  const [cuenta, setCuenta] = useState('');
  const [fuente, setFuente] = useState('');
  const [q, setQ] = useState('');
  const [filtros, setFiltros] = useState(false);
  const [vista, setVista] = useState<Vista>('decidir');

  const params = new URLSearchParams({ desde, hasta });
  if (cuenta) params.set('cuenta', cuenta);
  if (fuente) params.set('fuente', fuente);
  if (q.trim()) params.set('q', q.trim());

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['movimientos-correo', params.toString()],
    queryFn: () => api<Resp>(`${BASE}?${params}`),
    placeholderData: (antes) => antes,
    refetchInterval: 5 * 60_000,
  });

  const leer = useMutation({
    mutationFn: () => api<Record<string, { nuevos: number }>>(`${BASE}/leer`, { method: 'POST', timeoutMs: 120_000 }),
    onSuccess: (r) => {
      const n = Object.values(r).reduce((a, c) => a + (c.nuevos || 0), 0);
      toast.success(n ? `${n} avisos nuevos` : 'No hay avisos nuevos');
      qc.invalidateQueries({ queryKey: ['movimientos-correo'] });
    },
    onError: () => toast.error('No se pudo leer el correo'),
  });

  const porGrupo = useMemo(() => {
    const g: Partial<Record<Grupo, Mov[]>> = {};
    for (const m of data?.items ?? []) (g[m.grupo] ??= []).push(m);
    return g;
  }, [data]);

  if (error instanceof ApiError && error.status === 403)
    return <div className="p-8 text-center text-gray-500">Esta pantalla es solo para el dueño.</div>;

  const t = data?.totales;
  const cuantos = (v: Vista) =>
    v === 'dias' ? undefined : v === 'sin_aviso' ? data?.ventas_sin_aviso.length : porGrupo[v]?.length ?? 0;
  const actual = VISTAS.find((v) => v.id === vista)!;
  const lista = vista === 'dias' ? data?.items ?? [] : vista === 'sin_aviso' ? [] : porGrupo[vista] ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 [color-scheme:light] md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[#0d4a45] dark:text-emerald-200">
            <Landmark className="h-6 w-6" /> Movimientos del correo
          </h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            Cada 5 minutos el sistema lee los avisos de los bancos y busca su venta, su compra o su gasto.
          </p>
        </div>
        <button onClick={() => leer.mutate()} disabled={leer.isPending}
          className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50">
          <RefreshCw className={cn('h-4 w-4', leer.isPending && 'animate-spin')} /> Leer correo ahora
        </button>
      </div>

      {/* Fechas y búsqueda; lo demás, escondido */}
      <div className="space-y-3 rounded-2xl bg-white p-4 text-gray-800 shadow-sm">
        <div className="flex flex-wrap gap-2">
          {RANGOS.map((r) => (
            <button key={r.id} onClick={() => { setRango(r.id); setFechas(r.calc()); }} aria-pressed={rango === r.id}
              className={cn('rounded-full px-3 py-1.5 text-sm font-medium transition-colors',
                rango === r.id ? 'bg-[#187f77] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')}>
              {r.txt}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} type="search" aria-label="Buscar"
            placeholder="Buscar nombre, cuenta o detalle" className={cn(CAMPO, 'min-w-0 flex-1')} />
          <button onClick={() => setFiltros(!filtros)} aria-expanded={filtros}
            className={cn(CAMPO, 'inline-flex shrink-0 items-center gap-2 font-medium', (cuenta || fuente || !rango) && 'border-[#187f77] text-[#187f77]')}>
            <SlidersHorizontal className="h-4 w-4" /> Filtros
          </button>
        </div>
        {filtros && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <input type="date" value={desde} max={hasta} aria-label="Desde" className={CAMPO}
              onChange={(e) => { if (e.target.value) { setRango(''); setFechas([e.target.value, hasta]); } }} />
            <input type="date" value={hasta} min={desde} aria-label="Hasta" className={CAMPO}
              onChange={(e) => { if (e.target.value) { setRango(''); setFechas([desde, e.target.value]); } }} />
            <select value={cuenta} onChange={(e) => setCuenta(e.target.value)} aria-label="Correo" className={CAMPO}>
              <option value="">Los dos correos</option>
              <option value="negocio">Correo del negocio</option>
              <option value="personal">Correo personal</option>
            </select>
            <select value={fuente} onChange={(e) => setFuente(e.target.value)} aria-label="Banco" className={CAMPO}>
              <option value="">Todos los bancos</option>
              {data?.fuentes.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        )}
      </div>

      {data && t && (
        <div className="grid gap-3 md:grid-cols-2">
          <Avance titulo="Te pagaron" total={t.entra} cls="text-emerald-700"
            partes={[
              { txt: 'con su venta', ms: (porGrupo.ventas ?? []), color: 'bg-emerald-600' },
              { txt: 'tarjeta', ms: porGrupo.tarjeta ?? [], color: 'bg-teal-400' },
              { txt: 'no son ventas', ms: (porGrupo.no_ventas ?? []).filter((m) => m.direccion === 'entra'), color: 'bg-gray-400' },
              { txt: 'por decidir', ms: (porGrupo.decidir ?? []).filter((m) => m.direccion === 'entra'), color: 'bg-amber-400' },
            ]} />
          <Avance titulo="Pagaste" total={t.sale} cls="text-rose-700"
            partes={[
              { txt: 'proveedores', ms: porGrupo.proveedores ?? [], color: 'bg-rose-600' },
              { txt: 'gastos y deudas', ms: porGrupo.gastos ?? [], color: 'bg-rose-300' },
              { txt: 'personal', ms: (porGrupo.no_ventas ?? []).filter((m) => m.direccion === 'sale'), color: 'bg-gray-400' },
              { txt: 'por decidir', ms: (porGrupo.decidir ?? []).filter((m) => m.direccion === 'sale'), color: 'bg-amber-400' },
            ]} />
        </div>
      )}

      {/* Las bandejas */}
      <nav aria-label="Bandejas" className="flex flex-wrap gap-2">
        {VISTAS.map((v) => {
          const n = cuantos(v.id);
          return (
            <button key={v.id} onClick={() => setVista(v.id)} aria-current={vista === v.id ? 'page' : undefined}
              className={cn('inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition-colors',
                vista === v.id ? 'bg-[#0d4a45] text-white' : 'bg-white text-gray-700 shadow-sm hover:bg-gray-50')}>
              {v.txt}
              {n !== undefined && (
                <span className={cn('rounded-full px-1.5 text-xs tabular-nums',
                  v.id === 'decidir' && n > 0 ? 'bg-amber-300 text-amber-950' : vista === v.id ? 'bg-white/20' : 'bg-gray-100 text-gray-600')}>
                  {n}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {isLoading && <div className="p-8 text-center text-gray-500 dark:text-gray-300">Leyendo…</div>}
      {data && (
        <div className={cn('space-y-3 transition-opacity', isFetching && 'opacity-70')}>
          {actual.nota && (
            <p className="px-1 text-sm text-gray-600 text-pretty dark:text-gray-300">
              {actual.nota}{lista.length > 0 && <span className="font-semibold tabular-nums"> {formatCurrency(suma(lista))}</span>}
            </p>
          )}
          {vista === 'decidir' && <Decidir items={lista} proveedores={data.proveedores} />}
          {vista === 'proveedores' && <Grupos items={lista} clave={(m) => m.salida?.proveedor ?? 'Proveedor'} />}
          {vista === 'gastos' && <Grupos items={lista} clave={(m) => (m.salida?.clase === 'deuda' ? 'Tarjetas y créditos' : m.salida?.categoria ?? 'Otros')} />}
          {vista === 'no_ventas' && <Grupos items={lista} clave={(m) => (m.conciliacion?.estado === 'no_venta' ? m.conciliacion.nota : m.salida?.nota) || 'Personal'} />}
          {(vista === 'ventas' || vista === 'tarjeta' || vista === 'internas' || vista === 'dias') && (
            <PorDia key={vista} items={lista} dias={data.dias} conTotales={vista === 'dias'} />
          )}
          {vista === 'sin_aviso' && <SinAviso ventas={data.ventas_sin_aviso} />}
        </div>
      )}
    </div>
  );
}

const Vacio = () => <div className="rounded-2xl bg-white p-8 text-center text-gray-600 shadow-sm">No hay nada aquí en estas fechas.</div>;

/** El total y cuánto de esa plata ya tiene explicación */
function Avance({ titulo, total, cls, partes }: { titulo: string; total: number; cls: string; partes: { txt: string; ms: Mov[]; color: string }[] }) {
  const con = partes.map((p) => ({ ...p, monto: suma(p.ms) })).filter((p) => p.monto > 0);
  const todo = suma(con);
  const listo = todo ? Math.floor((1 - (con.find((p) => p.txt === 'por decidir')?.monto ?? 0) / todo) * 100) : 100;
  return (
    <div className="rounded-2xl bg-white p-4 text-gray-800 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-gray-600">{titulo}</p>
        {todo > 0 && <p className="text-xs text-gray-600">{listo} % explicado</p>}
      </div>
      <p className={cn('text-2xl font-bold tabular-nums', cls)}>{formatCurrency(total)}</p>
      <div className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        {con.map((p) => <span key={p.txt} className={p.color} style={{ width: `${(p.monto / todo) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700">
        {con.map((p) => (
          <li key={p.txt} className="inline-flex items-center gap-1.5 tabular-nums">
            <span className={cn('h-2 w-2 rounded-full', p.color)} /> {formatCurrency(p.monto)} {p.txt}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Grupos({ items, clave }: { items: Mov[]; clave: (m: Mov) => string }) {
  if (!items.length) return <Vacio />;
  return (
    <div className="space-y-2">
      {agrupar(items, clave).map(([k, ms]) => {
        const sin = ms.filter((m) => m.grupo === 'proveedores' && !m.salida?.compras?.length).length;
        return (
          <details key={k} className="group overflow-hidden rounded-2xl bg-white text-gray-800 shadow-sm">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 hover:bg-gray-50 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold break-words">{k}</span>
                <span className="block text-xs text-gray-600">
                  {ms.length} {ms.length === 1 ? 'pago' : 'pagos'}
                  {sin > 0 && <span className="text-amber-800"> · {sin} sin su compra</span>}
                </span>
              </span>
              <span className="shrink-0 font-bold tabular-nums">{formatCurrency(suma(ms))}</span>
              <ChevronDown className="h-5 w-5 shrink-0 text-gray-500 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="divide-y divide-gray-100 border-t border-gray-100">
              {ms.map((m) => <li key={m.id} className="px-4 py-3"><Fila m={m} conFecha /></li>)}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

function PorDia({ items, dias, conTotales }: { items: Mov[]; dias: Resp['dias']; conTotales: boolean }) {
  const [ver, setVer] = useState(10);
  const porDia = useMemo(() => {
    const g = new Map<string, Mov[]>();
    for (const m of items) {
      const k = m.fecha.slice(0, 10);
      const ya = g.get(k);
      if (ya) ya.push(m);
      else g.set(k, [m]);
    }
    return [...g];
  }, [items]);
  if (!items.length) return <Vacio />;
  return (
    <>
      {porDia.slice(0, ver).map(([k, ms]) => {
        const d = conTotales ? dias.find((x) => x.dia === k) : undefined;
        return (
          <section key={k} className="overflow-hidden rounded-2xl bg-white text-gray-800 shadow-sm">
            <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 bg-gray-50 px-4 py-3">
              <h2 className="font-semibold first-letter:uppercase">{diaLargo(k)}</h2>
              {d ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
                  <span className="text-emerald-700">+{formatCurrency(d.entra)} ({d.n_entra})</span>
                  <span className="text-rose-700">−{formatCurrency(d.sale)} ({d.n_sale})</span>
                  <span className="font-semibold">Neto {formatCurrency(d.neto)}</span>
                </div>
              ) : (
                <span className="text-sm font-semibold tabular-nums">{formatCurrency(suma(ms))} <span className="font-normal text-gray-600">({ms.length})</span></span>
              )}
            </header>
            <ul className="divide-y divide-gray-100">
              {ms.map((m) => <li key={m.id} className="px-4 py-3"><Fila m={m} /></li>)}
            </ul>
          </section>
        );
      })}
      {porDia.length > ver && (
        <div className="text-center">
          <button onClick={() => setVer(ver + 20)} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50">
            Ver más días ({porDia.length - ver})
          </button>
        </div>
      )}
    </>
  );
}

function SinAviso({ ventas }: { ventas: Resp['ventas_sin_aviso'] }) {
  if (!ventas.length) return <Vacio />;
  return (
    <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl bg-white text-gray-800 shadow-sm">
      {ventas.map((v) => (
        <li key={v.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block truncate font-medium">{v.cliente ?? 'Sin cliente'} · {v.order_number}</span>
            <span className="block text-xs text-gray-600">{diaLargo(v.fecha.slice(0, 10))}, {hora(v.fecha)} · {v.metodo}</span>
          </span>
          <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(v.valor)}</span>
        </li>
      ))}
    </ul>
  );
}
