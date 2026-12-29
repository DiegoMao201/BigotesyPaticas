'use client';

import Link from 'next/link';
import {
  Bar, CartesianGrid, Cell, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip,
  XAxis, YAxis,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import type { DatafonoImpact, EstadosFinancieros, TbRentabilidad } from '@/lib/api';
import { AlertasCard, EstadoResultadosCard } from '@/components/finance/EstadosFinancieros';
import {
  Aviso, CURSOR, Delta, EJE, EJE_Y, Filas, Globo, Kpi, Lectura, Leyenda, Panel, SERIES, corta, fechaCorta,
  fechaLarga, mesCorto, mesLargo, num, pct, plata,
} from './base';

export function RentabilidadTab({
  data, estados, datafono,
}: { data: TbRentabilidad; estados: EstadosFinancieros; datafono?: DatafonoImpact }) {
  const r = estados.resultados;
  const v = estados.variacion;
  const gastos = r.gastos_operativos + r.comision_tarjeta;
  return (
    <div className="space-y-4">
      {!data.con_costo && data.costos_desde && (
        <Aviso>
          El período empieza antes del {fechaLarga(data.costos_desde)}, cuando se empezó a guardar el costo de cada línea.
          La utilidad de esos días sale inflada porque les falta el costo.
        </Aviso>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Ventas netas" valor={corta(r.ventas_netas)} delta={v.ventas_netas} />
        <Kpi label="Utilidad bruta" valor={corta(r.utilidad_bruta)} delta={v.utilidad_bruta} nota={`margen ${pct(r.margen_bruto_pct)}`} />
        <Kpi
          label="Gastos del período"
          valor={corta(gastos)}
          delta={v.gastos_operativos}
          invertir
          nota={`${pct(estados.indicadores.gastos_sobre_ventas_pct)} de la venta`}
        />
        <Kpi
          label="Utilidad neta"
          valor={corta(r.utilidad_neta)}
          delta={v.utilidad_neta}
          nota={`margen ${pct(r.margen_neto_pct)}`}
        />
        <Kpi
          label="Punto de equilibrio"
          valor={corta(r.punto_equilibrio)}
          nota={`se vendió el ${pct(r.cobertura_pct, 0)} de eso`}
        />
        <Kpi
          label="De cada $100 vendidos quedan"
          valor={`${r.margen_neto_pct < 0 ? '−' : ''}$${num(Math.abs(r.margen_neto_pct), 1)}`}
          nota={`$${num(r.margen_bruto_pct, 1)} antes de gastos`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <Cascada estados={estados} className="lg:col-span-7" />
        <DiaDeEquilibrio data={data} gastos={gastos} className="lg:col-span-5" />
      </div>

      <Historial data={data} />

      <div className="grid gap-4 lg:grid-cols-2">
        <GastosComparados estados={estados} />
        <GastosMensuales data={data} />
      </div>

      <EstadoResultadosCard r={r} anterior={estados.anterior} />

      <div className="grid gap-4 lg:grid-cols-2">
        <AlertasCard data={estados} />
        {datafono && datafono.ventas_tarjeta_total > 0 && (
          <Panel
            titulo="Lo que cuesta recibir tarjeta"
            sub={`Estimado con la tarifa de ${num(datafono.tasa_pct, 2)} % + ${plata(datafono.fijo_por_txn)} por transacción; no es el extracto real de Bold.`}
          >
            <dl className="grid grid-cols-2 gap-3">
              {[
                ['Ventas con tarjeta', plata(datafono.ventas_tarjeta_total)],
                ['Comisión', plata(datafono.comision_total)],
                ['Comisión sobre lo cobrado', pct(datafono.comision_pct, 2)],
                ['Neto recibido', plata(datafono.neto_recibido_total)],
              ].map(([nombre, valor]) => (
                <div key={nombre}>
                  <dt className="text-xs text-muted-foreground">{nombre}</dt>
                  <dd className="font-display text-lg font-semibold tabular-nums tracking-tight">{valor}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
      </div>

      <Link href="/finance" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
        Balance, flujo de caja y exportar a Excel en Finanzas <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  );
}

// ─── Cascada: de la venta a la utilidad ──────────────────────────────────────

function Cascada({ estados, className }: { estados: EstadosFinancieros; className?: string }) {
  const r = estados.resultados;
  const principales = [...r.gastos_por_categoria].sort((a, b) => b.total - a.total);
  const top = principales.slice(0, 4);
  const otros = principales.slice(4).reduce((a, g) => a + g.total, 0);
  type Paso = { nombre: string; desde: number; hasta: number; valor: number; tipo: 'total' | 'resta' | 'final' };
  const pasos: Paso[] = [{ nombre: 'Ventas netas', desde: 0, hasta: r.ventas_netas, valor: r.ventas_netas, tipo: 'total' }];
  let saldo = r.ventas_netas;
  const resta = (nombre: string, valor: number) => {
    if (valor <= 0) return;
    pasos.push({ nombre, desde: saldo - valor, hasta: saldo, valor: -valor, tipo: 'resta' });
    saldo -= valor;
  };
  resta('Costo de la mercancía', r.costo_ventas);
  saldo += r.ingresos_adicionales || 0; // excedentes que pagaron los clientes
  pasos.push({ nombre: 'Utilidad bruta', desde: 0, hasta: saldo, valor: saldo, tipo: 'total' });
  top.forEach((g) => resta(g.categoria, g.total));
  resta('Otros gastos', otros);
  resta('Comisión del datáfono', r.comision_tarjeta);
  pasos.push({ nombre: 'Utilidad neta', desde: Math.min(0, saldo), hasta: Math.max(0, saldo), valor: saldo, tipo: 'final' });

  const min = Math.min(0, ...pasos.map((p) => p.desde));
  const max = Math.max(r.ventas_netas, 1);
  const pos = (x: number) => ((x - min) / (max - min)) * 100;
  const color = (p: Paso) =>
    p.tipo === 'resta' ? 'var(--tb-prev)' : p.tipo === 'final' ? (p.valor >= 0 ? 'var(--tb-good)' : 'var(--tb-bad)') : 'var(--s1)';
  return (
    <Panel
      titulo="De la venta a la utilidad"
      sub="Cada renglón gris es plata que sale; los de color son lo que va quedando."
      className={className}
    >
      <ul className="space-y-2">
        {pasos.map((p) => (
          <li key={p.nombre} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[10.5rem_1fr_8.5rem]">
            <span className={`truncate text-sm ${p.tipo === 'resta' ? 'text-muted-foreground' : 'font-semibold'}`}>
              {p.tipo === 'resta' ? '− ' : ''}{p.nombre}
            </span>
            <span className="text-right text-sm tabular-nums sm:order-3">
              <span className="font-semibold">{corta(p.valor)}</span>
              <span className="ml-1.5 inline-block w-10 text-xs text-muted-foreground">
                {pct(r.ventas_netas ? ((p.tipo === 'resta' ? -p.valor : p.valor) / r.ventas_netas) * 100 : 0, 0)}
              </span>
            </span>
            <div className="relative col-span-2 h-4 sm:col-span-1 sm:order-2">
              <div className="absolute inset-y-0 w-px bg-[var(--tb-axis)]" style={{ left: `${pos(0)}%` }} />
              <div
                className="absolute inset-y-0.5 rounded-sm"
                style={{ left: `${pos(p.desde)}%`, width: `${Math.max(pos(p.hasta) - pos(p.desde), 0.5)}%`, background: color(p) }}
              />
            </div>
          </li>
        ))}
      </ul>
      <Lectura className="mt-4">
        De cada $100 que entran, ${num(r.ventas_netas ? (r.costo_ventas / r.ventas_netas) * 100 : 0, 0)} se van en mercancía y $
        {num(r.ventas_netas ? ((r.gastos_operativos + r.comision_tarjeta) / r.ventas_netas) * 100 : 0, 0)} en gastos. Queda{' '}
        <strong>{r.utilidad_neta >= 0 ? '' : 'una pérdida de '}{plata(Math.abs(r.utilidad_neta))}</strong>.
      </Lectura>
    </Panel>
  );
}

// ─── ¿Qué día se pagaron los gastos? ─────────────────────────────────────────

function DiaDeEquilibrio({ data, gastos, className }: { data: TbRentabilidad; gastos: number; className?: string }) {
  let suma = 0;
  const filas = data.serie.map((d) => {
    suma += d.ventas - d.costo;
    return { fecha: d.fecha, acumulada: suma };
  });
  const cruce = filas.find((f) => gastos > 0 && f.acumulada >= gastos);
  const total = filas.length ? filas[filas.length - 1].acumulada : 0;
  return (
    <Panel
      titulo="¿Qué día se pagaron los gastos?"
      sub="La utilidad bruta se va acumulando día a día. Cuando cruza la línea de gastos, lo que sigue es ganancia."
      className={className}
    >
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="fecha" {...EJE} tickFormatter={fechaCorta} minTickGap={28} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={{ stroke: 'var(--tb-axis)' }}
              content={
                <Globo
                  titulo={(d) => fechaLarga(d.fecha as string)}
                  filas={(d) => [
                    { nombre: 'Utilidad bruta acumulada', valor: plata(d.acumulada as number), color: 'var(--s1)' },
                    { nombre: 'Gastos del período', valor: plata(gastos) },
                  ]}
                />
              }
            />
            <ReferenceLine
              y={gastos}
              ifOverflow="extendDomain"
              stroke="var(--tb-ink2)"
              strokeDasharray="6 4"
              strokeWidth={1.5}
              label={{ value: `Gastos ${corta(gastos)}`, position: 'insideTopLeft', fontSize: 11, fill: 'var(--tb-ink2)' }}
            />
            <Line dataKey="acumulada" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <Lectura className="mt-3">
        {cruce ? (
          <>Los gastos quedaron pagos el <strong>{fechaCorta(cruce.fecha)}</strong>. De ahí al final del período quedaron {corta(total - gastos)}.</>
        ) : (
          <>La utilidad bruta del período ({corta(total)}) no alcanzó a cubrir los gastos registrados: <strong>faltaron {corta(gastos - total)}</strong>.</>
        )}{' '}
        Los gastos cuentan completos aunque se paguen a fin de mes.
      </Lectura>
    </Panel>
  );
}

// ─── 12 meses ────────────────────────────────────────────────────────────────

function Historial({ data }: { data: TbRentabilidad }) {
  const filas = data.historial.map((h) => ({
    ...h,
    bruta: h.con_costo ? h.utilidad_bruta : null,
    gastos: h.gastos_operativos + h.comision_tarjeta,
    neta: h.con_costo ? h.utilidad_neta : null,
    margen: h.con_costo ? h.margen_bruto_pct : null,
  }));
  const conCosto = filas.filter((f) => f.con_costo);
  const cerrados = conCosto.filter((f) => !f.en_curso);
  const enVerde = cerrados.filter((f) => (f.neta ?? 0) >= 0).length;
  const acumulada = cerrados.reduce((a, f) => a + (f.neta ?? 0), 0);
  const sinCosto = filas.length - conCosto.length;
  const nombre = (d: Record<string, unknown>) =>
    `${mesLargo(d.mes as string)} ${(d.mes as string).slice(0, 4)}${d.en_curso ? ` · va al día ${d.dias}` : ''}`;
  return (
    <Panel
      titulo="Rentabilidad mes a mes"
      sub="Arriba: lo que dejó la mercancía contra lo que costó operar. Abajo: lo que quedó (o faltó) cada mes."
      derecha={<Leyenda items={[{ nombre: 'Utilidad bruta', color: 'var(--s1)' }, { nombre: 'Gastos', color: 'var(--s2)' }]} />}
    >
      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="mes" {...EJE} tickFormatter={(m: string) => mesCorto(m)} interval={0} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={nombre}
                  filas={(d) => [
                    { nombre: 'Ventas', valor: plata(d.ventas_netas as number) },
                    ...(d.bruta !== null
                      ? [
                          { nombre: 'Utilidad bruta', valor: plata(d.bruta as number), color: 'var(--s1)' },
                          { nombre: 'Margen bruto', valor: pct(d.margen as number) },
                        ]
                      : [{ nombre: 'Utilidad bruta', valor: 'sin costo registrado' }]),
                    { nombre: 'Gastos', valor: plata(d.gastos as number), color: 'var(--s2)' },
                    ...(d.neta !== null ? [{ nombre: 'Utilidad neta', valor: plata(d.neta as number) }] : []),
                  ]}
                />
              }
            />
            <Bar dataKey="bruta" fill="var(--s1)" radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false}>
              {filas.map((f) => <Cell key={f.mes} fillOpacity={f.en_curso ? 0.55 : 1} />)}
            </Bar>
            <Bar dataKey="gastos" fill="var(--s2)" radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false}>
              {filas.map((f) => <Cell key={f.mes} fillOpacity={f.en_curso ? 0.55 : 1} />)}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <h3 className="mb-1 mt-4 text-xs font-medium text-muted-foreground">Utilidad neta del mes</h3>
      <div className="h-36">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="mes" {...EJE} tickFormatter={(m: string) => mesCorto(m)} interval={0} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={nombre}
                  filas={(d) => [
                    d.neta !== null
                      ? { nombre: (d.neta as number) >= 0 ? 'Ganancia' : 'Pérdida', valor: plata(Math.abs(d.neta as number)) }
                      : { nombre: 'Utilidad neta', valor: 'sin costo registrado' },
                  ]}
                />
              }
            />
            <ReferenceLine y={0} stroke="var(--tb-axis)" />
            <Bar dataKey="neta" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              {filas.map((f) => (
                <Cell key={f.mes} fill={(f.neta ?? 0) >= 0 ? 'var(--tb-good)' : 'var(--tb-bad)'} fillOpacity={f.en_curso ? 0.55 : 1} />
              ))}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 space-y-2">
        {cerrados.length > 0 && (
          <Lectura>
            De los {cerrados.length} meses cerrados con costo completo, <strong>{enVerde} dieron ganancia</strong> y{' '}
            {cerrados.length - enVerde} pérdida. Sumados dejan {acumulada >= 0 ? 'una ganancia' : 'una pérdida'} de{' '}
            <strong>{corta(Math.abs(acumulada))}</strong>. Hacia arriba es ganancia (verde), hacia abajo pérdida (rojo).
          </Lectura>
        )}
        {sinCosto > 0 && data.costos_desde && (
          <Aviso>
            Los {sinCosto} meses anteriores a {mesLargo(conCosto[0]?.mes ?? data.costos_desde)} solo muestran gastos: el costo de
            cada línea se guarda desde el {fechaLarga(data.costos_desde)}.
          </Aviso>
        )}
      </div>
    </Panel>
  );
}

// ─── Gastos ──────────────────────────────────────────────────────────────────

function GastosComparados({ estados }: { estados: EstadosFinancieros }) {
  const r = estados.resultados;
  const a = estados.anterior;
  const filas = [...r.gastos_por_categoria].sort((x, y) => y.total - x.total);
  return (
    <Panel
      titulo="En qué se fueron los gastos"
      sub={`Fijos ${corta(r.gastos_fijos)} · variables ${corta(r.gastos_variables)}. La flecha compara con el período anterior.`}
    >
      {filas.length ? (
        <Filas
          color="var(--s2)"
          filas={filas.map((g) => {
            const antes = a.gastos_por_categoria.find((x) => x.categoria === g.categoria)?.total ?? 0;
            return {
              id: g.categoria,
              nombre: g.categoria,
              valor: g.total,
              texto: corta(g.total),
              extra: antes ? <Delta v={((g.total - antes) / antes) * 100} invertir /> : <span className="text-xs text-muted-foreground">nuevo</span>,
              sub: `${g.es_fijo ? 'fijo' : 'variable'} · ${num(g.n)} ${g.n === 1 ? 'registro' : 'registros'} · ${pct(r.ventas_netas ? (g.total / r.ventas_netas) * 100 : 0)} de la venta`,
            };
          })}
        />
      ) : (
        <p className="text-sm text-muted-foreground">No hay gastos registrados en el período.</p>
      )}
    </Panel>
  );
}

function GastosMensuales({ data }: { data: TbRentabilidad }) {
  const meses = [...new Set(data.gastos_mensual.map((g) => g.mes))].sort();
  const porCategoria = new Map<string, number>();
  data.gastos_mensual.forEach((g) => porCategoria.set(g.categoria, (porCategoria.get(g.categoria) ?? 0) + g.total));
  const top = [...porCategoria.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c]) => c);
  const hayOtros = porCategoria.size > top.length;
  const claves = hayOtros ? [...top, 'Otras categorías'] : top;
  const filas = meses.map((mes) => {
    const fila: Record<string, number | string> = { mes, total: 0 };
    claves.forEach((c) => { fila[c] = 0; });
    data.gastos_mensual.filter((g) => g.mes === mes).forEach((g) => {
      const clave = top.includes(g.categoria) ? g.categoria : 'Otras categorías';
      fila[clave] = (fila[clave] as number) + g.total;
      fila.total = (fila.total as number) + g.total;
    });
    return fila;
  });
  return (
    <Panel
      titulo="Gastos de los últimos 6 meses"
      sub="Por categoría. Sirve para ver cuál está creciendo."
      derecha={<Leyenda items={claves.map((c, i) => ({ nombre: c, color: SERIES[i] }))} />}
    >
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="mes" {...EJE} tickFormatter={(m: string) => mesCorto(m)} interval={0} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={(d) => `${mesLargo(d.mes as string)} ${(d.mes as string).slice(0, 4)}`}
                  filas={(d) => [
                    ...claves.filter((c) => (d[c] as number) > 0).map((c) => ({ nombre: c, valor: plata(d[c] as number), color: SERIES[claves.indexOf(c)] })),
                    { nombre: 'Total', valor: plata(d.total as number) },
                  ]}
                />
              }
            />
            {claves.map((c, i) => (
              <Bar key={c} dataKey={c} stackId="g" fill={SERIES[i]} stroke="hsl(var(--card))" strokeWidth={1} maxBarSize={44} isAnimationActive={false} />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}
