'use client';

/**
 * Piezas comunes del tablero ejecutivo (/analytics).
 *
 * Reglas de dibujo (las mismas en todas las pestañas):
 * - Un solo eje por gráfico. Nada de tortas: barras ordenadas o barra segmentada.
 * - El color nombra la serie (--s1…--s6, orden fijo); verde/rojo solo dicen bien/mal
 *   y siempre van con flecha o texto.
 * - Los números se escriben con tinta normal, nunca con el color de la serie.
 */

import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';

// ─── Formatos ────────────────────────────────────────────────────────────────

/** $92.643 (sin el espacio que mete es-CO tras el signo, para que case con `corta`). */
export const plata = (v: number) => formatCurrency(Math.round(v)).replace(/\s/g, '').replace('-', '−');

export function num(v: number, decimales = 0) {
  return v.toLocaleString('es-CO', { maximumFractionDigits: decimales });
}

/** Plata para ejes y tarjetas: $32,1 M · $845 mil · $9.500 */
export function corta(v: number) {
  const a = Math.abs(v);
  const signo = v < 0 ? '−' : '';
  // Espacio duro: «$285 mil» nunca se parte en dos renglones (ni en los ejes).
  if (a >= 1_000_000) return `${signo}$${num(a / 1_000_000, a >= 10_000_000 ? 1 : 2)}\u00a0M`;
  if (a >= 10_000) return `${signo}$${num(a / 1000)}\u00a0mil`;
  return `${signo}$${num(a)}`;
}

export const pct = (v: number, decimales = 1) => `${num(v, decimales)}\u00a0%`;

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGO = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];
export const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
export const DIAS_LARGO = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/** '2026-11' → 'nov' */
export const mesCorto = (ym: string) => MESES[Number(ym.slice(5, 7)) - 1] ?? ym;
/** '2026-11' → 'noviembre' */
export const mesLargo = (ym: string) => MESES_LARGO[Number(ym.slice(5, 7)) - 1] ?? ym;
/** '2026-12-05' → '5 dic' */
export const fechaCorta = (iso: string) => `${Number(iso.slice(8, 10))} ${mesCorto(iso)}`;
/** '2026-12-05' → '5 dic 2026' */
export const fechaLarga = (iso: string) => `${fechaCorta(iso)} ${iso.slice(0, 4)}`;

/** Tramo "de 20 a 50 mil", "más de 400 mil" */
export function tramoPlata(desde: number, hasta: number | null) {
  if (hasta === null) return `Más de ${corta(desde)}`;
  if (desde === 0) return `Menos de ${corta(hasta)}`;
  return `${corta(desde)} a ${corta(hasta)}`;
}

export function tramoNumero(desde: number, hasta: number | null, unidad: [string, string]) {
  if (hasta === null) return `${desde} o más ${unidad[1]}`;
  if (desde === hasta) return `${desde} ${desde === 1 ? unidad[0] : unidad[1]}`;
  return `${desde} a ${hasta} ${unidad[1]}`;
}

// ─── Variación ───────────────────────────────────────────────────────────────

export function Delta({
  v, invertir = false, sufijo = '%', className,
}: { v: number | null | undefined; invertir?: boolean; sufijo?: string; className?: string }) {
  if (v === null || v === undefined || Number.isNaN(v)) {
    return <span className={cn('text-xs text-muted-foreground', className)}>sin comparación</span>;
  }
  const plano = Math.abs(v) < 0.05;
  const bien = invertir ? v < 0 : v > 0;
  const Icono = plano ? Minus : v > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn('inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums whitespace-nowrap', className)}
      style={{ color: plano ? 'var(--tb-ink2)' : bien ? 'var(--tb-good)' : 'var(--tb-bad)' }}
    >
      <Icono className="h-3.5 w-3.5" aria-hidden />
      {v > 0 ? '+' : v < 0 ? '−' : ''}{num(Math.abs(v), 1)}{sufijo === '%' ? ' %' : ` ${sufijo}`}
    </span>
  );
}

// ─── Contenedores ────────────────────────────────────────────────────────────

export function Panel({
  titulo, sub, derecha, children, className,
}: { titulo: string; sub?: ReactNode; derecha?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-2xl border border-border bg-card p-4 sm:p-5 min-w-0', className)}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold leading-tight">{titulo}</h2>
          {sub && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{sub}</p>}
        </div>
        {derecha}
      </header>
      {children}
    </section>
  );
}

/** La frase que resume el gráfico: lo que hay que leer si no se mira nada más. */
export function Lectura({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('rounded-lg bg-muted/60 px-3 py-2 text-[13px] leading-relaxed text-foreground/90', className)}>
      {children}
    </p>
  );
}

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px] leading-relaxed"
      style={{ background: 'var(--tb-info-bg)' }}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function Cargando() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Cargando">
      <div className="h-40 animate-pulse rounded-2xl bg-muted/60" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-muted/60" />)}
      </div>
      <div className="h-72 animate-pulse rounded-2xl bg-muted/60" />
    </div>
  );
}

export function Vacio({ children }: { children: ReactNode }) {
  return <div className="flex h-28 items-center justify-center text-sm text-muted-foreground">{children}</div>;
}

// ─── Tarjeta de indicador ────────────────────────────────────────────────────

export function Spark({ data, color = 'var(--s1)' }: { data: number[]; color?: string }) {
  if (data.length < 2) return null;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const alto = max - min || 1;
  const puntos = data
    .map((v, i) => `${(i / (data.length - 1)) * 100},${26 - ((v - min) / alto) * 24}`)
    .join(' ');
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="h-7 w-full" aria-hidden>
      <polyline
        points={puntos}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function Kpi({
  label, valor, delta, deltaSufijo, invertir, nota, serie, className,
}: {
  label: string; valor: string; delta?: number | null; deltaSufijo?: string; invertir?: boolean;
  nota?: ReactNode; serie?: number[]; className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col rounded-2xl border border-border bg-card p-3.5 sm:p-4', className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="mt-1 truncate font-display text-xl font-semibold tracking-tight sm:text-2xl">{valor}</span>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {delta !== undefined && <Delta v={delta} sufijo={deltaSufijo} invertir={invertir} />}
        {nota && <span className="text-xs text-muted-foreground">{nota}</span>}
      </div>
      {serie && serie.length > 1 && <div className="mt-auto pt-2"><Spark data={serie} /></div>}
    </div>
  );
}

// ─── Barras ordenadas ────────────────────────────────────────────────────────

export interface Fila {
  id: string;
  nombre: ReactNode;
  valor: number;
  texto: string;
  sub?: ReactNode;
  extra?: ReactNode;
  color?: string;
}

/** Lista ordenada: nombre y valor arriba, barra fina abajo. Sirve igual en celular. */
export function Filas({ filas, color = 'var(--s1)', max }: { filas: Fila[]; color?: string; max?: number }) {
  const tope = max ?? Math.max(...filas.map((f) => f.valor), 1);
  return (
    <ul className="space-y-3">
      {filas.map((f) => (
        <li key={f.id} className="min-w-0">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-sm">{f.nombre}</span>
            <span className="flex shrink-0 items-baseline gap-2">
              {f.extra}
              <span className="text-sm font-semibold tabular-nums">{f.texto}</span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.max((f.valor / tope) * 100, f.valor > 0 ? 1 : 0)}%`, background: f.color ?? color }}
            />
          </div>
          {f.sub && <div className="mt-1 text-xs text-muted-foreground">{f.sub}</div>}
        </li>
      ))}
    </ul>
  );
}

/** Barras que salen del centro: a la derecha lo que sumó, a la izquierda lo que restó. */
export function Divergentes({
  filas, formato = corta,
}: { filas: { id: string; nombre: ReactNode; valor: number; sub?: ReactNode }[]; formato?: (v: number) => string }) {
  const tope = Math.max(...filas.map((f) => Math.abs(f.valor)), 1);
  return (
    <ul className="space-y-2.5">
      {filas.map((f) => {
        const ancho = (Math.abs(f.valor) / tope) * 50;
        const sube = f.valor >= 0;
        return (
          <li key={f.id} className="min-w-0">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm">{f.nombre}</span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">
                {sube ? '+' : ''}{formato(f.valor)}
              </span>
            </div>
            <div className="relative mt-1.5 h-2 w-full rounded-full bg-muted">
              <div className="absolute inset-y-0 left-1/2 w-px bg-[var(--tb-axis)]" />
              <div
                className="absolute inset-y-0 rounded-full"
                style={{
                  width: `${ancho}%`,
                  left: sube ? '50%' : `${50 - ancho}%`,
                  background: sube ? 'var(--tb-good)' : 'var(--tb-bad)',
                }}
              />
            </div>
            {f.sub && <div className="mt-1 text-xs text-muted-foreground">{f.sub}</div>}
          </li>
        );
      })}
    </ul>
  );
}

// ─── Barra segmentada (partes de un todo) ────────────────────────────────────

export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)'];
/** Texto dentro de un bloque de color: blanco, salvo sobre el amarillo. */
const tintaSobre = (color: string) => (color === 'var(--s4)' ? '#0b0b0b' : '#ffffff');

export function Segmentada({
  partes, formato = corta,
}: { partes: { nombre: string; valor: number; color?: string; nota?: ReactNode }[]; formato?: (v: number) => string }) {
  const total = partes.reduce((a, p) => a + Math.max(p.valor, 0), 0) || 1;
  const visibles = partes.filter((p) => p.valor > 0);
  return (
    <div>
      <div className="flex h-7 w-full gap-0.5" role="img" aria-label={visibles.map((p) => `${p.nombre} ${pct((p.valor / total) * 100, 0)}`).join(', ')}>
        {visibles.map((p, i) => {
          const parte = (p.valor / total) * 100;
          const color = p.color ?? SERIES[i % SERIES.length];
          return (
            <div
              key={p.nombre}
              title={`${p.nombre}: ${formato(p.valor)} (${pct(parte)})`}
              className="flex items-center overflow-hidden rounded px-1.5 text-[11px] font-semibold"
              style={{ width: `${parte}%`, background: color, color: tintaSobre(color) }}
            >
              {parte >= 9 ? pct(parte, 0) : ''}
            </div>
          );
        })}
      </div>
      <ul className="mt-3 space-y-1.5">
        {partes.map((p, i) => (
          <li key={p.nombre} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color ?? SERIES[i % SERIES.length] }} />
              <span className="truncate">{p.nombre}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold">{formato(p.valor)}</span>
              <span className="ml-1.5 text-xs text-muted-foreground">{pct((p.valor / total) * 100)}</span>
              {p.nota && <span className="ml-1.5">{p.nota}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Leyenda y globo de los gráficos ─────────────────────────────────────────

export function Leyenda({ items }: { items: { nombre: string; color: string; linea?: boolean; punteada?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((it) => (
        <li key={it.nombre} className="flex items-center gap-1.5">
          {it.linea ? (
            <span
              className="w-4 border-t-2"
              style={{ borderColor: it.color, borderStyle: it.punteada ? 'dashed' : 'solid' }}
            />
          ) : (
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: it.color }} />
          )}
          {it.nombre}
        </li>
      ))}
    </ul>
  );
}

interface TipItem { name?: string | number; value?: number | string | null; color?: string; dataKey?: string | number; payload?: Record<string, unknown> }

/** Globo común de Recharts. `filas` decide qué se muestra a partir del dato de ese punto. */
export function Globo({
  active, payload, titulo, filas,
}: {
  active?: boolean;
  payload?: TipItem[];
  titulo: (d: Record<string, unknown>) => string;
  filas: (d: Record<string, unknown>) => { nombre: string; valor: string; color?: string }[];
}) {
  const d = payload?.[0]?.payload;
  if (!active || !d) return null;
  return (
    <div className="rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-semibold">{titulo(d)}</div>
      <ul className="space-y-0.5">
        {filas(d).map((f) => (
          <li key={f.nombre} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {f.color && <span className="h-2 w-2 rounded-sm" style={{ background: f.color }} />}
              {f.nombre}
            </span>
            <span className="font-semibold tabular-nums">{f.valor}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Props comunes de los ejes de Recharts. */
export const EJE = { tickLine: false, axisLine: { stroke: 'var(--tb-axis)' }, tickMargin: 6 } as const;
export const EJE_Y = { tickLine: false, axisLine: false, width: 64, tickFormatter: (v: number) => corta(v) } as const;
export const CURSOR = { fill: 'hsl(var(--muted))', opacity: 0.6 } as const;

/** Media móvil simple; los primeros puntos promedian lo que haya. */
export function mediaMovil(valores: number[], ventana: number) {
  return valores.map((_, i) => {
    const tramo = valores.slice(Math.max(0, i - ventana + 1), i + 1);
    return tramo.reduce((a, b) => a + b, 0) / tramo.length;
  });
}

/** Píldoras para cambiar la medida de un gráfico. */
export function Selector<T extends string>({
  valor, opciones, onChange,
}: { valor: T; opciones: { id: T; nombre: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex shrink-0 rounded-lg border border-border bg-background p-0.5 text-xs">
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          aria-pressed={valor === o.id}
          className={cn(
            'rounded-md px-2.5 py-1 font-medium transition-colors',
            valor === o.id ? 'bg-brand-700 text-white' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.nombre}
        </button>
      ))}
    </div>
  );
}
