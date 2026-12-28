'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bar, CartesianGrid, Cell, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight } from 'lucide-react';
import type { TbClientes } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  CURSOR, Delta, EJE, EJE_Y, Globo, Kpi, Lectura, Leyenda, Panel, Selector, Vacio, corta, fechaCorta,
  mesCorto, mesLargo, num, pct, plata, tramoNumero,
} from './base';

const delta = (a: number, b: number) => (b ? ((a - b) / b) * 100 : null);

export function ClientesTab({ data }: { data: TbClientes }) {
  const a = data.actual;
  const b = data.anterior;
  const identificada = a.ventas_nuevos + a.ventas_recurrentes;
  const r = data.recompra;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Clientes que compraron" valor={num(a.clientes)} delta={delta(a.clientes, b.clientes)} />
        <Kpi label="Clientes nuevos" valor={num(a.nuevos)} delta={delta(a.nuevos, b.nuevos)} nota={`dejaron ${corta(a.ventas_nuevos)}`} />
        <Kpi
          label="Clientes que ya compraban"
          valor={num(a.recurrentes)}
          delta={delta(a.recurrentes, b.recurrentes)}
          nota={`${pct(identificada ? (a.ventas_recurrentes / identificada) * 100 : 0, 0)} de la venta`}
        />
        <Kpi
          label="Venta por cliente en el período"
          valor={plata(a.clientes ? identificada / a.clientes : 0)}
          delta={delta(
            a.clientes ? identificada / a.clientes : 0,
            b.clientes ? (b.ventas_nuevos + b.ventas_recurrentes) / b.clientes : 0,
          )}
        />
        <Kpi
          label="Nuevos que vuelven en 60 días"
          valor={pct(r.pct_60, 0)}
          nota={`${pct(r.pct_30, 0)} en 30 días · ${pct(r.pct_90, 0)} en 90`}
        />
        <Kpi
          label="Días entre una compra y la siguiente"
          valor={r.mediana_dias_entre_compras === null ? '—' : num(r.mediana_dias_entre_compras)}
          nota="mediana de todos los clientes"
        />
        <Kpi
          label="Lo que ha dejado un cliente"
          valor={corta(data.base.venta_promedio_por_cliente)}
          nota={`en ${num(data.base.compras_promedio, 1)} compras, promedio histórico`}
        />
        <Kpi
          label="Clientes con compras"
          valor={num(data.base.clientes)}
          nota={`${num(data.base.activos_90d)} compraron en los últimos 90 días`}
        />
      </div>

      <NuevosVsRecurrentes data={data} />
      <Cohortes data={data} />

      <div className="grid gap-4 lg:grid-cols-12">
        <Matriz data={data} className="lg:col-span-7" />
        <Enfriando data={data} className="lg:col-span-5" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Concentracion data={data} />
        <Frecuencia data={data} />
      </div>

      <Top data={data} />
    </div>
  );
}

// ─── Nuevos contra los que ya compraban ──────────────────────────────────────

function NuevosVsRecurrentes({ data }: { data: TbClientes }) {
  const [medida, setMedida] = useState<'clientes' | 'plata'>('clientes');
  const filas = data.mensual.map((m) => ({
    ...m,
    a: medida === 'clientes' ? m.clientes - m.nuevos : m.ventas - m.ventas_nuevos,
    b: medida === 'clientes' ? m.nuevos : m.ventas_nuevos,
  }));
  const fmt = medida === 'clientes' ? (v: number) => num(v) : plata;
  const cerrados = data.mensual.filter((m) => !m.en_curso);
  const prom = (xs: typeof cerrados) => (xs.length ? xs.reduce((s, m) => s + m.nuevos, 0) / xs.length : 0);
  const n3 = prom(cerrados.slice(-3));
  const n3prev = prom(cerrados.slice(-6, -3));
  return (
    <Panel
      titulo="Clientes nuevos y clientes que vuelven, mes a mes"
      sub="Un negocio crece cuando llegan nuevos y además los de antes siguen viniendo. Aquí se ven las dos cosas."
      derecha={
        <div className="flex flex-wrap items-center gap-3">
          <Leyenda items={[{ nombre: 'Ya compraban', color: 'var(--s1)' }, { nombre: 'Nuevos', color: 'var(--s2)' }]} />
          <Selector valor={medida} onChange={setMedida} opciones={[{ id: 'clientes', nombre: 'Clientes' }, { id: 'plata', nombre: 'Plata' }]} />
        </div>
      }
    >
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="mes" {...EJE} tickFormatter={(m: string) => mesCorto(m)} interval={0} />
            <YAxis {...EJE_Y} tickFormatter={medida === 'clientes' ? (v: number) => num(v) : EJE_Y.tickFormatter} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={(d) => `${mesLargo(d.mes as string)} ${(d.mes as string).slice(0, 4)}${d.en_curso ? ` · va al día ${d.dias}` : ''}`}
                  filas={(d) => [
                    { nombre: 'Ya compraban', valor: fmt(d.a as number), color: 'var(--s1)' },
                    { nombre: 'Nuevos', valor: fmt(d.b as number), color: 'var(--s2)' },
                    { nombre: 'Total', valor: fmt((d.a as number) + (d.b as number)) },
                  ]}
                />
              }
            />
            {[['a', 'var(--s1)'], ['b', 'var(--s2)']].map(([clave, color]) => (
              <Bar key={clave} dataKey={clave} stackId="c" fill={color} stroke="hsl(var(--card))" strokeWidth={1} maxBarSize={44} isAnimationActive={false}>
                {filas.map((f) => <Cell key={f.mes} fillOpacity={f.en_curso ? 0.55 : 1} />)}
              </Bar>
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Lectura className="mt-3">
        En los últimos 3 meses cerrados llegaron en promedio <strong>{num(n3)} clientes nuevos al mes</strong>
        {n3prev > 0 && <> contra {num(n3prev)} en los 3 anteriores (<Delta v={delta(n3, n3prev)} />)</>}.
        {medida === 'plata' && ' En plata, «ya compraban» incluye las pocas ventas sin cliente registrado.'}
      </Lectura>
    </Panel>
  );
}

// ─── Cohortes ────────────────────────────────────────────────────────────────

function Cohortes({ data }: { data: TbClientes }) {
  const cs = data.cohortes;
  const meses = Math.max(...cs.map((c) => c.retencion.length), 0);
  if (!meses) return null;
  const promedio = (k: number) => {
    const con = cs.filter((c) => c.retencion.length > k && c.clientes >= 10);
    return con.length ? con.reduce((a, c) => a + c.retencion[k], 0) / con.length : null;
  };
  const m1 = promedio(0);
  const m3 = promedio(2);
  const m6 = promedio(5);
  return (
    <Panel
      titulo="¿Los clientes que llegan, se quedan?"
      sub="Cada fila es el grupo de clientes que compró por primera vez ese mes. Cada casilla dice qué porcentaje de ese grupo volvió a comprar 1, 2, 3… meses después."
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-separate border-spacing-0.5 text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="pb-1 pr-2 text-left font-medium">Llegaron en</th>
              <th className="pb-1 pr-2 text-right font-medium">Clientes</th>
              {Array.from({ length: meses }, (_, k) => (
                <th key={k} className="pb-1 text-center font-medium">Mes {k + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cs.map((c) => (
              <tr key={c.cohorte}>
                <td className="whitespace-nowrap pr-2 capitalize">{mesCorto(c.cohorte)} {c.cohorte.slice(2, 4)}</td>
                <td className="pr-2 text-right font-semibold tabular-nums">{num(c.clientes)}</td>
                {Array.from({ length: meses }, (_, k) => {
                  const v = c.retencion[k];
                  if (v === undefined) return <td key={k} />;
                  const fuerza = Math.min(v / 60, 1);
                  return (
                    <td
                      key={k}
                      title={`De los ${c.clientes} que llegaron en ${mesLargo(c.cohorte)}, ${Math.round((v / 100) * c.clientes)} compraron ${k + 1} ${k ? 'meses' : 'mes'} después`}
                      className="h-7 rounded text-center font-medium tabular-nums"
                      style={{
                        background: `rgba(var(--tb-seq), ${0.08 + fuerza * 0.92})`,
                        color: fuerza > 0.5 ? '#fff' : 'hsl(var(--foreground))',
                      }}
                    >
                      {num(v, 0)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Lectura className="mt-3">
        De cada 100 clientes nuevos, en promedio <strong>{m1 === null ? '—' : num(m1, 0)} compran al mes siguiente</strong>
        {m3 !== null && <>, {num(m3, 0)} siguen comprando al tercer mes</>}
        {m6 !== null && <> y {num(m6, 0)} al sexto</>}. Si una fila reciente es más clara que las de arriba, ese grupo se está
        yendo más rápido que los anteriores.
      </Lectura>
    </Panel>
  );
}

// ─── Recencia × frecuencia ───────────────────────────────────────────────────

function Matriz({ data, className }: { data: TbClientes; className?: string }) {
  const { recencia, frecuencia, celdas } = data.matriz;
  const tope = Math.max(...celdas.flat().map((c) => c.ventas_12m), 1);
  const suma = (filtro: (f: number, r: number) => boolean) => {
    let clientes = 0;
    let ventas = 0;
    celdas.forEach((fila, f) => fila.forEach((c, r) => {
      if (filtro(f, r)) { clientes += c.clientes; ventas += c.ventas_12m; }
    }));
    return { clientes, ventas };
  };
  const zonas = [
    { nombre: 'Fieles al día', regla: '5 compras o más, vinieron hace 60 días o menos', accion: 'Cuidarlos: son el piso del negocio.', urgente: false, ...suma((f, r) => f >= 2 && r <= 1) },
    { nombre: 'Fieles que se enfrían', regla: '5 compras o más, llevan 61 a 120 días sin venir', accion: 'Escribirles ya: todavía se recuperan.', urgente: true, ...suma((f, r) => f >= 2 && r === 2) },
    { nombre: 'Recién llegados', regla: '1 a 4 compras, vinieron hace 60 días o menos', accion: 'Lograr la siguiente compra.', urgente: false, ...suma((f, r) => f <= 1 && r <= 1) },
    { nombre: 'Se fueron', regla: 'más de 120 días sin comprar', accion: 'Campaña de regreso, sin esperar mucho.', urgente: false, ...suma((_, r) => r === 3) },
  ];
  return (
    <Panel
      titulo="Cómo está la base de clientes hoy"
      sub="Filas: cuántas veces ha comprado. Columnas: hace cuánto vino por última vez. Entre más oscuro, más plata dejó ese grupo en los últimos 12 meses."
      className={className}
    >
      <div className="overflow-x-auto">
        <div className="grid min-w-[440px] grid-cols-[6.5rem_repeat(4,minmax(0,1fr))] gap-1 text-xs">
          <span />
          {recencia.map((r) => (
            <span key={r.desde} className="pb-1 text-center text-muted-foreground">
              {r.hasta === null ? `Más de ${r.desde - 1} días` : `${r.desde} a ${r.hasta} días`}
            </span>
          ))}
          {[...frecuencia.keys()].reverse().map((f) => (
            <div key={f} className="contents">
              <span className="flex items-center text-muted-foreground">
                {tramoNumero(frecuencia[f].desde, frecuencia[f].hasta, ['compra', 'compras'])}
              </span>
              {celdas[f].map((c, r) => {
                const fuerza = c.ventas_12m / tope;
                const urgente = f >= 2 && r === 2;
                return (
                  <div
                    key={r}
                    className={cn('rounded-lg px-2 py-2.5 text-center', urgente && 'ring-2 ring-[var(--tb-bad)] ring-offset-1 ring-offset-card')}
                    style={{
                      background: `rgba(var(--tb-seq), ${0.07 + fuerza * 0.93})`,
                      color: fuerza > 0.45 ? '#fff' : 'hsl(var(--foreground))',
                    }}
                  >
                    <div className="text-base font-semibold tabular-nums leading-tight">{num(c.clientes)}</div>
                    <div className="text-[11px] tabular-nums opacity-80">{corta(c.ventas_12m)}</div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {zonas.map((z) => (
          <li
            key={z.nombre}
            className="rounded-xl border border-border p-3"
            style={z.urgente ? { borderColor: 'var(--tb-bad)', background: 'var(--tb-bad-bg)' } : undefined}
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{z.nombre}</h3>
              <span className="text-sm font-semibold tabular-nums">{num(z.clientes)}</span>
            </div>
            <p className="text-[11px] text-muted-foreground">{z.regla} · {corta(z.ventas)} en 12 meses</p>
            <p className="mt-1 text-xs">{z.accion}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Enfriando({ data, className }: { data: TbClientes; className?: string }) {
  return (
    <Panel
      titulo="Clientes valiosos que dejaron de venir"
      sub="5 compras o más y entre 46 y 150 días sin comprar, ordenados por lo que dejaron en 12 meses."
      className={className}
    >
      {data.enfriando.length ? (
        <ul className="divide-y divide-border">
          {data.enfriando.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{c.nombre}</div>
                <div className="text-xs text-muted-foreground">{num(c.n)} compras · {corta(c.ventas_12m)} en 12 meses</div>
              </div>
              <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums" style={{ background: 'var(--tb-warn-bg)', color: 'var(--tb-warn)' }}>
                {num(c.dias)} días
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Vacio>Ningún cliente frecuente lleva más de 45 días sin venir.</Vacio>
      )}
      <Link href="/intelligence" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
        Escribirles por WhatsApp desde Inteligencia <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </Panel>
  );
}

// ─── Concentración y frecuencia ──────────────────────────────────────────────

function Concentracion({ data }: { data: TbClientes }) {
  const d = data.deciles;
  if (!d.length) return <Panel titulo="De cuántos clientes depende la venta"><Vacio>Sin clientes en el período</Vacio></Panel>;
  const p10 = d[0]?.pct ?? 0;
  const p20 = p10 + (d[1]?.pct ?? 0);
  const mitadAbajo = d.slice(5).reduce((a, x) => a + x.pct, 0);
  return (
    <Panel
      titulo="De cuántos clientes depende la venta"
      sub="Los clientes del período, del que más compró al que menos, en 10 grupos iguales. Cada barra es la parte de la venta que hizo ese grupo."
    >
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={d} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="decil" {...EJE} tickFormatter={(v: number) => `${v}.º`} interval={0} />
            <YAxis {...EJE_Y} width={48} tickFormatter={(v: number) => `${v} %`} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={(x) => `Grupo ${x.decil} de 10 · ${x.clientes} clientes`}
                  filas={(x) => [
                    { nombre: 'Parte de la venta', valor: pct(x.pct as number), color: 'var(--s1)' },
                    { nombre: 'Compraron', valor: plata(x.ventas as number) },
                    { nombre: 'Promedio por cliente', valor: plata((x.ventas as number) / (x.clientes as number)) },
                  ]}
                />
              }
            />
            <Bar dataKey="pct" fill="var(--s1)" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Lectura className="mt-3">
        El 10 % que más compra ({num(d[0].clientes)} clientes) hace el <strong>{pct(p10, 0)}</strong> de la venta, y el 20 %
        hace el {pct(p20, 0)}. La mitad que menos compra apenas suma el {pct(mitadAbajo, 0)}.
      </Lectura>
    </Panel>
  );
}

function Frecuencia({ data }: { data: TbClientes }) {
  const f = data.frecuencia;
  const una = f[0];
  const fieles = f[f.length - 1];
  return (
    <Panel
      titulo="Cuántas veces compra un cliente"
      sub="Toda la historia. Para cada grupo: qué parte de los clientes es y qué parte de la plata ha dejado."
      derecha={<Leyenda items={[{ nombre: '% de los clientes', color: 'var(--s1)' }, { nombre: '% de la plata', color: 'var(--s2)' }]} />}
    >
      <ul className="space-y-3.5">
        {f.map((x) => (
          <li key={x.desde}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>{tramoNumero(x.desde, x.hasta, ['compra', 'compras'])}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{num(x.clientes)} clientes · {corta(x.ventas)}</span>
            </div>
            {[[x.pct_clientes, 'var(--s1)'], [x.pct_ventas, 'var(--s2)']].map(([v, color]) => (
              <div key={color as string} className="mt-1 flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-muted">
                  <div className="h-full rounded-full" style={{ width: `${v}%`, background: color as string }} />
                </div>
                <span className="w-11 text-right text-xs font-semibold tabular-nums">{pct(v as number, 0)}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
      {una && fieles && (
        <Lectura className="mt-4">
          El <strong>{pct(una.pct_clientes, 0)}</strong> de los clientes compró una sola vez y dejó el {pct(una.pct_ventas, 0)} de
          la plata. El {pct(fieles.pct_clientes, 0)} que lleva {fieles.desde} compras o más dejó el{' '}
          <strong>{pct(fieles.pct_ventas, 0)}</strong>.
        </Lectura>
      )}
    </Panel>
  );
}

// ─── Los que más compran ─────────────────────────────────────────────────────

function Top({ data }: { data: TbClientes }) {
  const [todos, setTodos] = useState(false);
  const filas = todos ? data.top : data.top.slice(0, 10);
  if (!data.top.length) return null;
  return (
    <Panel titulo="Los clientes que más compraron en el período" sub="Con su historia completa al lado, para saber si es un cliente de siempre o uno que apenas llega.">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="pb-2 pr-3 font-medium">Cliente</th>
              <th className="pb-2 pr-3 text-right font-medium">Compró</th>
              <th className="hidden pb-2 pr-3 text-right font-medium sm:table-cell">Compras</th>
              <th className="pb-2 pr-3 text-right font-medium">vs. anterior</th>
              <th className="hidden pb-2 pr-3 text-right font-medium md:table-cell">Historia</th>
              <th className="hidden pb-2 pr-3 text-right font-medium lg:table-cell">Cliente desde</th>
              <th className="hidden pb-2 text-right font-medium md:table-cell">Última compra</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((c, i) => (
              <tr key={c.id} className="border-b border-border/60 last:border-0">
                <td className="max-w-[11rem] py-2 pr-3">
                  <div className="flex items-center gap-2">
                    <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                    <span className="truncate font-medium">{c.nombre}</span>
                  </div>
                </td>
                <td className="py-2 pr-3 text-right font-semibold tabular-nums whitespace-nowrap">{corta(c.ventas)}</td>
                <td className="hidden py-2 pr-3 text-right tabular-nums sm:table-cell">{num(c.n)}</td>
                <td className="py-2 pr-3 text-right">
                  {c.ventas_ant ? <Delta v={delta(c.ventas, c.ventas_ant)} /> : <span className="text-xs text-muted-foreground">no compró</span>}
                </td>
                <td className="hidden py-2 pr-3 text-right text-xs text-muted-foreground tabular-nums md:table-cell">
                  {corta(c.total_hist)} en {num(c.n_hist)}
                </td>
                <td className="hidden py-2 pr-3 text-right text-xs text-muted-foreground lg:table-cell">
                  {fechaCorta(c.primera)} {c.primera.slice(0, 4)}
                </td>
                <td className="hidden py-2 text-right text-xs text-muted-foreground tabular-nums md:table-cell">
                  {c.dias_sin_comprar === 0 ? 'hoy' : `hace ${num(c.dias_sin_comprar)} ${c.dias_sin_comprar === 1 ? 'día' : 'días'}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.top.length > 10 && (
        <button type="button" onClick={() => setTodos((v) => !v)} className="mt-3 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
          {todos ? 'Ver solo 10' : `Ver los ${data.top.length}`}
        </button>
      )}
    </Panel>
  );
}
