'use client';

/**
 * Movimientos del correo: lo que me pagan y lo que pago, día por día.
 *
 * Diego (10-dic-2026): *"cada vez que llegue un correo de notificación de pago necesito ver
 * qué me pagan cada día… cada transacción y un total por día, con filtros, así como lo que
 * me pagan como lo que yo pago"*. Por ahora la fuente son SOLO los avisos de los bancos que
 * llegan a los dos correos (apps/api/app/services/pagos_correo.py, cada 5 minutos).
 *
 * "Entre mis cuentas" (lo que Diego se pasa a sí mismo y el abono de Bold, cuyas ventas ya se
 * contaron una por una) se muestra pero NO suma: si sumara, la misma plata entraría dos veces.
 *
 * Diego (30-dic-2026): *"solo lo estás mostrando… necesito que las concilies con las ventas"*. Cada
 * entrada trae su venta (apps/api/app/services/conciliar.py); lo que el sistema no puede asegurar
 * se decide aquí con un toque (components/movimientos/Conciliar.tsx).
 */

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, EyeOff, Landmark, Repeat, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { cn, formatCurrency } from '@/lib/utils';
import { Conciliar, porRevisar, type Conciliacion, type VentaLibre } from '@/components/movimientos/Conciliar';

type Dir = 'entra' | 'sale' | 'interno' | 'revisar';

interface Mov {
  id: number;
  cuenta: 'negocio' | 'personal';
  fuente: string;
  direccion: Dir;
  monto: number;
  fecha: string;
  contraparte: string | null;
  descripcion: string | null;
  referencia: string | null;
  asunto: string | null;
  duplicado_de: number | null;
  conciliacion: Conciliacion | null;
}
interface Suma { n: number; monto: number }
interface Dia { dia: string; entra: number; sale: number; neto: number; n_entra: number; n_sale: number }
interface Resp {
  items: Mov[];
  dias: Dia[];
  totales: { entra: number; sale: number; neto: number; interno: number; por_revisar: number };
  conciliacion: { con_venta: Suma; por_revisar: Suma; no_venta: Suma };
  ventas_sin_aviso: VentaLibre[];
  fuentes: string[];
  ultima_lectura: string | null;
}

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
      const ini = hoyISO().slice(0, 8) + '01';
      const finAnt = sumarDias(ini, -1);
      return [finAnt.slice(0, 8) + '01', finAnt];
    },
  },
];

type Ver = 'todo' | 'por_revisar' | 'con_venta' | 'no_venta' | 'sin_aviso';
const SIRVE: Record<Exclude<Ver, 'sin_aviso'>, (m: Mov) => boolean> = {
  todo: () => true,
  por_revisar: (m) => porRevisar(m.conciliacion),
  con_venta: (m) => m.conciliacion?.estado === 'con_venta',
  no_venta: (m) => m.conciliacion?.estado === 'no_venta',
};

const DIR: Record<Dir, { txt: string; icon: typeof ArrowDownLeft; cls: string; signo: string }> = {
  entra: { txt: 'Me pagan', icon: ArrowDownLeft, cls: 'text-emerald-700 bg-emerald-50', signo: '+' },
  sale: { txt: 'Pago yo', icon: ArrowUpRight, cls: 'text-rose-700 bg-rose-50', signo: '−' },
  interno: { txt: 'Entre mis cuentas', icon: Repeat, cls: 'text-gray-600 bg-gray-100', signo: '' },
  revisar: { txt: 'Por revisar', icon: Search, cls: 'text-amber-700 bg-amber-50', signo: '?' },
};

function diaLargo(iso: string) {
  return new Date(iso + 'T12:00:00').toLocaleDateString('es-CO', {
    weekday: 'long', day: 'numeric', month: 'long',
  });
}
const hora = (f: string) =>
  new Date(f).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

export default function MovimientosPage() {
  const qc = useQueryClient();
  const [rango, setRango] = useState('7');
  const [[desde, hasta], setFechas] = useState<[string, string]>(RANGOS[2].calc());
  const [direccion, setDireccion] = useState<'' | Dir>('');
  const [cuenta, setCuenta] = useState('');
  const [fuente, setFuente] = useState('');
  const [q, setQ] = useState('');
  const [ver, setVer] = useState<Ver>('todo');

  const params = new URLSearchParams({ desde, hasta });
  if (direccion) params.set('direccion', direccion);
  if (cuenta) params.set('cuenta', cuenta);
  if (fuente) params.set('fuente', fuente);
  if (q.trim()) params.set('q', q.trim());

  const { data, isLoading, error } = useQuery({
    queryKey: ['movimientos-correo', params.toString()],
    queryFn: () => api<Resp>(`/v1/finance/movimientos-correo?${params}`),
    refetchInterval: 5 * 60_000,
  });

  const leer = useMutation({
    mutationFn: () => api<Record<string, { nuevos: number }>>('/v1/finance/movimientos-correo/leer', { method: 'POST', timeoutMs: 120_000 }),
    onSuccess: (r) => {
      const n = Object.values(r).reduce((a, c) => a + (c.nuevos || 0), 0);
      toast.success(n ? `${n} avisos nuevos` : 'No hay avisos nuevos');
      qc.invalidateQueries({ queryKey: ['movimientos-correo'] });
    },
    onError: () => toast.error('No se pudo leer el correo'),
  });

  const cambiar = useMutation({
    mutationFn: ({ id, ...body }: { id: number; direccion?: Dir; oculto?: boolean }) =>
      api(`/v1/finance/movimientos-correo/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['movimientos-correo'] }),
    onError: () => toast.error('No se pudo guardar'),
  });

  const porDia = useMemo(() => {
    const m = new Map<string, Mov[]>();
    if (ver === 'sin_aviso') return m;
    for (const it of data?.items ?? []) {
      if (!SIRVE[ver](it)) continue;
      const k = it.fecha.slice(0, 10);
      m.set(k, [...(m.get(k) ?? []), it]);
    }
    return m;
  }, [data, ver]);

  if (error instanceof ApiError && error.status === 403)
    return <div className="p-8 text-center text-gray-500">Esta pantalla es solo para el dueño.</div>;

  const t = data?.totales;
  const c = data?.conciliacion;
  const vistas: { id: Ver; txt: string; n?: number }[] = [
    { id: 'todo', txt: 'Todo' },
    { id: 'por_revisar', txt: 'Por revisar', n: c?.por_revisar.n },
    { id: 'con_venta', txt: 'Con su venta', n: c?.con_venta.n },
    { id: 'no_venta', txt: 'No son ventas', n: c?.no_venta.n },
    { id: 'sin_aviso', txt: 'Ventas sin aviso del banco', n: data?.ventas_sin_aviso.length },
  ];

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-5 [color-scheme:light]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#0d4a45] dark:text-emerald-200 flex items-center gap-2">
            <Landmark className="h-6 w-6" /> Movimientos del correo
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-300 mt-1">
            Lo que te pagan y lo que pagas, leído de los avisos de los bancos que llegan a tus dos
            correos. Cada 5 minutos el sistema busca la venta de cada pago.
          </p>
        </div>
        <button
          onClick={() => leer.mutate()}
          disabled={leer.isPending}
          className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white text-gray-800 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className={cn('h-4 w-4', leer.isPending && 'animate-spin')} /> Leer correo ahora
        </button>
      </div>

      {/* Filtros */}
      <div className="bg-white text-gray-800 rounded-2xl shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          {RANGOS.map((r) => (
            <button
              key={r.id}
              onClick={() => { setRango(r.id); setFechas(r.calc()); }}
              className={cn(
                'rounded-full px-3 py-1.5 text-sm font-medium transition-colors',
                rango === r.id ? 'bg-[#187f77] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
              )}
            >
              {r.txt}
            </button>
          ))}
          <div className="flex items-center gap-1 text-sm">
            <input type="date" value={desde} max={hasta}
              onChange={(e) => { setRango(''); setFechas([e.target.value, hasta]); }}
              className="rounded-lg border border-gray-200 px-2 py-1" />
            <span className="text-gray-400">a</span>
            <input type="date" value={hasta} min={desde}
              onChange={(e) => { setRango(''); setFechas([desde, e.target.value]); }}
              className="rounded-lg border border-gray-200 px-2 py-1" />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          <select value={direccion} onChange={(e) => setDireccion(e.target.value as Dir | '')}
            className="rounded-xl border border-gray-200 px-3 py-2 text-sm">
            <option value="">Todo</option>
            <option value="entra">Solo lo que me pagan</option>
            <option value="sale">Solo lo que pago</option>
            <option value="interno">Entre mis cuentas</option>
            <option value="revisar">Por revisar</option>
          </select>
          <select value={cuenta} onChange={(e) => setCuenta(e.target.value)}
            className="rounded-xl border border-gray-200 px-3 py-2 text-sm">
            <option value="">Los dos correos</option>
            <option value="negocio">Correo del negocio</option>
            <option value="personal">Correo personal</option>
          </select>
          <select value={fuente} onChange={(e) => setFuente(e.target.value)}
            className="rounded-xl border border-gray-200 px-3 py-2 text-sm">
            <option value="">Todos los bancos</option>
            {data?.fuentes.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre o detalle"
            className="rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        </div>
      </div>

      {/* Totales del rango */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
        <Tarjeta titulo="Te pagaron" valor={t?.entra} cls="text-emerald-700" />
        <Tarjeta titulo="Pagaste" valor={t?.sale} cls="text-rose-700" />
        <Tarjeta titulo="Neto" valor={t?.neto} cls={(t?.neto ?? 0) >= 0 ? 'text-[#187f77]' : 'text-rose-700'} />
        <Tarjeta titulo="Entre tus cuentas" valor={t?.interno} cls="text-gray-500"
          nota="No suma: es plata que ya contaste" />
      </div>
      {!!t?.por_revisar && (
        <p className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2 text-sm text-amber-900">
          {t.por_revisar} aviso(s) en los que el banco no dice si la plata entró o salió. Están marcados
          “Por revisar” y no suman hasta que los clasifiques.
        </p>
      )}

      {/* Conciliación: cada transferencia que entra, con su venta */}
      {c && (
        <div className="bg-white text-gray-800 rounded-2xl shadow-sm p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="font-semibold text-gray-800">Transferencias y sus ventas</h2>
            <p className="text-sm text-gray-600 tabular-nums">
              <span className="font-semibold text-emerald-700">{formatCurrency(c.con_venta.monto)}</span> con su venta
              {c.por_revisar.n > 0 && <> · <span className="font-semibold text-amber-700">{formatCurrency(c.por_revisar.monto)}</span> por revisar</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {vistas.map((v) => (
              <button key={v.id} onClick={() => setVer(v.id)} aria-pressed={ver === v.id}
                className={cn('rounded-full px-3 py-1.5 text-sm font-medium transition-colors',
                  ver === v.id ? 'bg-[#187f77] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')}>
                {v.txt}{v.n !== undefined && ` (${v.n})`}
              </button>
            ))}
          </div>
        </div>
      )}

      {ver === 'sin_aviso' && data && (
        <section className="bg-white text-gray-800 rounded-2xl shadow-sm overflow-hidden">
          <p className="px-4 py-3 text-sm text-gray-600 border-b border-gray-100">
            Estas ventas dicen Transferencia, pero ningún banco avisó por correo. Es normal cuando pagan al número de Nequi,
            que no manda aviso. Si no fue así, mira que la plata sí haya entrado.
          </p>
          <ul className="divide-y divide-gray-50">
            {data.ventas_sin_aviso.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-gray-800">{v.cliente ?? 'Sin cliente'} · {v.order_number}</span>
                  <span className="block text-xs text-gray-500">{diaLargo(v.fecha.slice(0, 10))}, {hora(v.fecha)} · {v.metodo}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(v.valor)}</span>
              </li>
            ))}
            {!data.ventas_sin_aviso.length && <li className="p-6 text-center text-sm text-gray-500">Todas tienen su aviso.</li>}
          </ul>
        </section>
      )}
      {ver !== 'todo' && ver !== 'sin_aviso' && data && porDia.size === 0 && (
        <div className="bg-white text-gray-800 rounded-2xl shadow-sm p-8 text-center text-gray-500">No hay nada aquí en estas fechas.</div>
      )}

      {isLoading && <div className="p-8 text-center text-gray-400">Leyendo…</div>}
      {data && data.dias.length === 0 && (
        <div className="bg-white text-gray-800 rounded-2xl shadow-sm p-8 text-center text-gray-500">
          No hay avisos de pago en este rango.
        </div>
      )}

      {/* Un bloque por día: total arriba, transacciones abajo */}
      {data?.dias.filter((d) => ver === 'todo' || porDia.has(d.dia)).map((d) => (
        <section key={d.dia} className="bg-white text-gray-800 rounded-2xl shadow-sm overflow-hidden">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 px-4 py-3 bg-gray-50/60">
            <h2 className="font-semibold text-gray-800 first-letter:uppercase">{diaLargo(d.dia)}</h2>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
              <span className="text-emerald-700">+{formatCurrency(d.entra)} <span className="text-gray-400">({d.n_entra})</span></span>
              <span className="text-rose-700">−{formatCurrency(d.sale)} <span className="text-gray-400">({d.n_sale})</span></span>
              <span className={cn('font-semibold', d.neto >= 0 ? 'text-[#187f77]' : 'text-rose-700')}>
                Neto {formatCurrency(d.neto)}
              </span>
            </div>
          </header>
          <ul className="divide-y divide-gray-50">
            {(porDia.get(d.dia) ?? []).map((m) => {
              const s = DIR[m.direccion];
              const Icono = s.icon;
              return (
                <li key={m.id} className="px-4 py-2.5">
                 <div className="flex items-center gap-3">
                  <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full', s.cls)} title={s.txt}>
                    <Icono className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-800">{m.contraparte || m.descripcion || m.fuente}</p>
                    <p className="truncate text-xs text-gray-500">
                      {hora(m.fecha)} · {m.fuente} · {m.descripcion}
                      {m.cuenta === 'negocio' ? ' · correo del negocio' : ''}
                    </p>
                  </div>
                  {m.direccion === 'revisar' ? (
                    <div className="flex gap-1">
                      <button onClick={() => cambiar.mutate({ id: m.id, direccion: 'entra' })}
                        className="rounded-lg bg-emerald-50 px-2 py-1 text-xs text-emerald-700">Entró</button>
                      <button onClick={() => cambiar.mutate({ id: m.id, direccion: 'sale' })}
                        className="rounded-lg bg-rose-50 px-2 py-1 text-xs text-rose-700">Salió</button>
                    </div>
                  ) : null}
                  <span className={cn('shrink-0 text-sm font-semibold tabular-nums',
                    m.direccion === 'entra' ? 'text-emerald-700' : m.direccion === 'sale' ? 'text-rose-700' : 'text-gray-400')}>
                    {s.signo}{formatCurrency(m.monto)}
                  </span>
                  <button
                    onClick={() => { if (confirm('¿Ocultar este aviso? Deja de sumar.')) cambiar.mutate({ id: m.id, oculto: true }); }}
                    className="shrink-0 rounded-lg p-1 text-gray-300 hover:bg-gray-100 hover:text-gray-500"
                    title="Ocultar (no es plata real)"
                  >
                    <EyeOff className="h-4 w-4" />
                  </button>
                 </div>
                 {m.conciliacion && <Conciliar id={m.id} monto={m.monto} quien={m.contraparte} c={m.conciliacion} />}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {data?.ultima_lectura && (
        <p className="text-center text-xs text-gray-400">
          Un mismo pago que llega en dos correos (por ejemplo, el banco y PSE) se cuenta una sola vez.
        </p>
      )}
    </div>
  );
}

function Tarjeta({ titulo, valor, cls, nota }: { titulo: string; valor?: number; cls: string; nota?: string }) {
  return (
    <div className="bg-white text-gray-800 rounded-2xl shadow-sm p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">{titulo}</p>
      <p className={cn('mt-1 text-xl md:text-2xl font-bold tabular-nums', cls)}>
        {valor === undefined ? '—' : formatCurrency(valor)}
      </p>
      {nota && <p className="mt-0.5 text-xs text-gray-400">{nota}</p>}
    </div>
  );
}
