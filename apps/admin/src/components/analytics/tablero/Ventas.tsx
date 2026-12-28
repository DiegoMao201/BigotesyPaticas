'use client';

import { useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TbVentas } from '@/lib/api';
import {
  CURSOR, DIAS, DIAS_LARGO, Delta, EJE, EJE_Y, Filas, Globo, Kpi, Lectura, Leyenda, Panel, Segmentada,
  Selector, Vacio, corta, fechaCorta, fechaLarga, mediaMovil, mesCorto, mesLargo, num, pct, plata, tramoPlata,
} from './base';

export function VentasTab({ data }: { data: TbVentas }) {
  const k = data.kpis;
  const c = data.canasta;
  const ca = data.canasta_anterior;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi
          label="Venta por día abierto"
          valor={corta(k.venta_por_dia.valor)}
          delta={k.venta_por_dia.delta_pct}
          nota={`${k.dias_abiertos} días con venta`}
        />
        <Kpi label="Ventas por día" valor={num(k.ventas_por_dia.valor, 1)} delta={k.ventas_por_dia.delta_pct} />
        <Kpi label="Ticket promedio" valor={plata(k.ticket.valor)} delta={k.ticket.delta_pct} />
        <Kpi label="Venta típica (mediana)" valor={plata(data.tickets.mediana)} nota={`1 de cada 10 pasa de ${corta(data.tickets.p90)}`} />
        <Kpi
          label="Productos por venta"
          valor={num(c.productos_por_venta, 2)}
          delta={ca.productos_por_venta ? ((c.productos_por_venta - ca.productos_por_venta) / ca.productos_por_venta) * 100 : null}
          nota={`${num(c.unidades_por_venta, 2)} unidades`}
        />
        <Kpi
          label="Ventas de un solo producto"
          valor={pct(c.pct_un_solo_producto, 0)}
          delta={ca.pct_un_solo_producto ? c.pct_un_solo_producto - ca.pct_un_solo_producto : null}
          deltaSufijo="pts"
          invertir
        />
      </div>

      <Semanas data={data} />

      <div className="grid gap-4 lg:grid-cols-12">
        <DiaSemana data={data} className="lg:col-span-5" />
        <Calor data={data} className="lg:col-span-7" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Tamano data={data} />
        <Pagos data={data} />
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <EnLinea data={data} className="lg:col-span-7" />
        <Extremos data={data} className="lg:col-span-5" />
      </div>
    </div>
  );
}

// ─── Semana a semana ─────────────────────────────────────────────────────────

function Semanas({ data }: { data: TbVentas }) {
  const cerradas = data.semanal.filter((s) => !s.en_curso);
  const media = mediaMovil(cerradas.map((s) => s.ventas), 4);
  const filas = data.semanal.map((s, i) => ({ ...s, media: s.en_curso ? null : media[i] }));
  const prom = (xs: typeof cerradas) => (xs.length ? xs.reduce((a, s) => a + s.ventas, 0) / xs.length : 0);
  const ult4 = prom(cerradas.slice(-4));
  const prev4 = prom(cerradas.slice(-8, -4));
  const mejor = cerradas.reduce<typeof cerradas[number] | null>((a, s) => (!a || s.ventas > a.ventas ? s : a), null);
  return (
    <Panel
      titulo="Semana a semana (26 semanas)"
      sub="De lunes a domingo. Un estancamiento se ve aquí semanas antes de que aparezca en el mes. No depende del filtro de fechas."
      derecha={
        <Leyenda
          items={[
            { nombre: 'Venta de la semana', color: 'var(--s1)' },
            { nombre: 'Promedio de 4 semanas', color: 'var(--tb-ink2)', linea: true },
          ]}
        />
      }
    >
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="semana" {...EJE} tickFormatter={fechaCorta} minTickGap={24} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={(d) => `Semana del ${fechaLarga(d.semana as string)}${d.en_curso ? ' · en curso' : ''}`}
                  filas={(d) => [
                    { nombre: 'Ventas', valor: plata(d.ventas as number), color: 'var(--s1)' },
                    { nombre: 'Número de ventas', valor: num(d.n as number) },
                    ...(d.media !== null ? [{ nombre: 'Promedio 4 semanas', valor: plata(d.media as number), color: 'var(--tb-ink2)' }] : []),
                  ]}
                />
              }
            />
            <Bar dataKey="ventas" fill="var(--s1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
              {filas.map((f) => <Cell key={f.semana} fillOpacity={f.en_curso ? 0.45 : 1} />)}
            </Bar>
            <Line dataKey="media" stroke="var(--tb-ink2)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Lectura className="mt-3">
        Las últimas 4 semanas cerradas promedian <strong>{corta(ult4)}</strong>
        {prev4 > 0 && <> contra {corta(prev4)} las 4 anteriores (<Delta v={((ult4 - prev4) / prev4) * 100} />)</>}.
        {mejor && <> La mejor semana fue la del {fechaCorta(mejor.semana)}: {corta(mejor.ventas)}.</>}
      </Lectura>
    </Panel>
  );
}

// ─── Día de la semana ────────────────────────────────────────────────────────

function DiaSemana({ data, className }: { data: TbVentas; className?: string }) {
  const abiertos = data.por_dia_semana.filter((d) => d.dias_abiertos > 0);
  if (!abiertos.length) return <Panel titulo="Qué día se vende más" className={className}><Vacio>Sin ventas en el período</Vacio></Panel>;
  const fuerte = [...abiertos].sort((a, b) => b.ventas_promedio - a.ventas_promedio)[0];
  const flojo = [...abiertos].sort((a, b) => a.ventas_promedio - b.ventas_promedio)[0];
  return (
    <Panel
      titulo="Qué día se vende más"
      sub="Promedio por día en que hubo venta dentro del período."
      className={className}
    >
      <Filas
        filas={data.por_dia_semana.map((d) => ({
          id: String(d.dow),
          nombre: <span className="capitalize">{DIAS_LARGO[d.dow]}</span>,
          valor: d.ventas_promedio,
          texto: d.dias_abiertos ? corta(d.ventas_promedio) : 'cerrado',
          sub: d.dias_abiertos
            ? `${num(d.n_promedio, 1)} ventas · ticket ${corta(d.ticket)} · ${d.dias_abiertos} ${d.dias_abiertos === 1 ? 'día' : 'días'}`
            : undefined,
        }))}
      />
      {fuerte.dow !== flojo.dow && flojo.ventas_promedio > 0 && (
        <Lectura className="mt-4">
          El <strong>{DIAS_LARGO[fuerte.dow]}</strong> vende {num(fuerte.ventas_promedio / flojo.ventas_promedio, 1)} veces lo
          que el {DIAS_LARGO[flojo.dow]}, el día más flojo.
        </Lectura>
      )}
    </Panel>
  );
}

// ─── Mapa de calor día × hora ────────────────────────────────────────────────

function Calor({ data, className }: { data: TbVentas; className?: string }) {
  const [medida, setMedida] = useState<'n' | 'ventas'>('n');
  if (!data.calor.length) return <Panel titulo="A qué hora entra la gente" className={className}><Vacio>Sin ventas en el período</Vacio></Panel>;
  const horas = data.calor.map((c) => c.hora);
  const h0 = Math.min(...horas);
  const h1 = Math.max(...horas);
  const rango = Array.from({ length: h1 - h0 + 1 }, (_, i) => h0 + i);
  const dias = [...new Set(data.calor.map((c) => c.dow))].sort((a, b) => a - b);
  const celda = new Map(data.calor.map((c) => [`${c.dow}-${c.hora}`, c]));
  const tope = Math.max(...data.calor.map((c) => c[medida]), 1);
  const total = data.calor.reduce((a, c) => a + c[medida], 0) || 1;
  const picos = [...data.calor].sort((a, b) => b[medida] - a[medida]).slice(0, 3);
  // La franja de 3 horas seguidas que más concentra.
  const porHora = rango.map((h) => data.calor.filter((c) => c.hora === h).reduce((a, c) => a + c[medida], 0));
  let mejorIni = 0;
  let mejorSuma = 0;
  for (let i = 0; i + 3 <= porHora.length; i += 1) {
    const s = porHora[i] + porHora[i + 1] + porHora[i + 2];
    if (s > mejorSuma) { mejorSuma = s; mejorIni = i; }
  }
  return (
    <Panel
      titulo="A qué hora entra la gente"
      sub="Entre más oscuro, más movimiento. Sirve para cuadrar turnos y decidir a qué hora publicar o escribir."
      derecha={<Selector valor={medida} onChange={setMedida} opciones={[{ id: 'n', nombre: 'Ventas' }, { id: 'ventas', nombre: 'Plata' }]} />}
      className={className}
    >
      <div className="overflow-x-auto">
        <div
          className="grid min-w-[420px] gap-0.5 text-[11px]"
          style={{ gridTemplateColumns: `2.25rem repeat(${rango.length}, minmax(0, 1fr))` }}
        >
          <span />
          {rango.map((h) => <span key={h} className="pb-1 text-center text-muted-foreground tabular-nums">{h}</span>)}
          {dias.map((d) => (
            <div key={d} className="contents">
              <span className="flex items-center text-muted-foreground">{DIAS[d]}</span>
              {rango.map((h) => {
                const c = celda.get(`${d}-${h}`);
                const v = c ? c[medida] : 0;
                const fuerza = v / tope;
                return (
                  <div
                    key={h}
                    title={`${DIAS_LARGO[d]} ${h}:00 — ${c ? `${num(c.n)} ventas, ${plata(c.ventas)}` : 'sin ventas'}`}
                    className="flex h-8 items-center justify-center rounded font-medium tabular-nums"
                    style={{
                      background: v ? `rgba(var(--tb-seq), ${0.1 + fuerza * 0.9})` : 'hsl(var(--muted))',
                      color: fuerza > 0.5 ? '#fff' : 'hsl(var(--foreground))',
                    }}
                  >
                    {v ? (medida === 'n' ? v : Math.round(v / 1000)) : ''}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Horas en formato 24 h. {medida === 'n' ? 'Cada casilla es el número de ventas' : 'Cada casilla está en miles de pesos'} en el período.
      </p>
      <Lectura className="mt-3">
        Entre las {rango[mejorIni]}:00 y las {rango[mejorIni] + 3}:00 entra el{' '}
        <strong>{pct((mejorSuma / total) * 100, 0)}</strong> {medida === 'n' ? 'de las ventas' : 'de la plata'}. Las franjas más
        fuertes: {picos.map((p) => `${DIAS_LARGO[p.dow]} ${p.hora}:00`).join(', ')}.
      </Lectura>
    </Panel>
  );
}

// ─── Tamaño de la venta ──────────────────────────────────────────────────────

function Tamano({ data }: { data: TbVentas }) {
  const t = data.tickets.tramos;
  const totalN = t.reduce((a, x) => a + x.n, 0) || 1;
  const totalV = t.reduce((a, x) => a + x.ventas, 0) || 1;
  const grandes = t.filter((x) => x.desde >= 100_000);
  const gN = (grandes.reduce((a, x) => a + x.n, 0) / totalN) * 100;
  const gV = (grandes.reduce((a, x) => a + x.ventas, 0) / totalV) * 100;
  return (
    <Panel
      titulo="De qué tamaño son las ventas"
      sub="Para cada tramo: qué parte de las ventas cae ahí y qué parte de la plata deja."
      derecha={<Leyenda items={[{ nombre: '% de las ventas', color: 'var(--s1)' }, { nombre: '% de la plata', color: 'var(--s2)' }]} />}
    >
      <ul className="space-y-3">
        {t.map((x) => {
          const pn = (x.n / totalN) * 100;
          const pv = (x.ventas / totalV) * 100;
          return (
            <li key={x.desde}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span>{tramoPlata(x.desde, x.hasta)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{num(x.n)} ventas · {corta(x.ventas)}</span>
              </div>
              {[[pn, 'var(--s1)'], [pv, 'var(--s2)']].map(([v, color]) => (
                <div key={color as string} className="mt-1 flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-muted">
                    <div className="h-full rounded-full" style={{ width: `${v}%`, background: color as string }} />
                  </div>
                  <span className="w-11 text-right text-xs font-semibold tabular-nums">{pct(v as number, 0)}</span>
                </div>
              ))}
            </li>
          );
        })}
      </ul>
      <Lectura className="mt-4">
        Las ventas de más de $100 mil son el <strong>{pct(gN, 0)}</strong> de las ventas y dejan el{' '}
        <strong>{pct(gV, 0)}</strong> de la plata. {pct(data.canasta.pct_un_solo_producto, 0)} de las ventas llevan un solo
        producto.
      </Lectura>
    </Panel>
  );
}

// ─── Cómo pagan y cuánto deben ───────────────────────────────────────────────

function Pagos({ data }: { data: TbVentas }) {
  const principales = data.metodos.slice(0, 5);
  const resto = data.metodos.slice(5);
  const partes = [
    ...principales.map((m) => ({
      nombre: m.metodo,
      valor: m.ventas,
      nota: <Delta v={m.pct - m.pct_anterior} sufijo="pts" invertir={m.metodo === 'Por cobrar'} />,
    })),
    ...(resto.length ? [{ nombre: 'Otros', valor: resto.reduce((a, m) => a + m.ventas, 0), nota: undefined }] : []),
  ];
  const pc = data.por_cobrar;
  return (
    <Panel
      titulo="Cómo pagan"
      sub="Parte de la venta del período por medio de pago, y cuánto se movió frente al período anterior."
    >
      {partes.length ? <Segmentada partes={partes} /> : <Vacio>Sin ventas en el período</Vacio>}
      <div className="mt-5 border-t border-border pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Por cobrar hoy</h3>
          <span className="text-xs text-muted-foreground">todas las ventas con saldo, no solo las del período</span>
        </div>
        {pc.valor > 0 ? (
          <>
            <p className="mt-1 font-display text-2xl font-semibold tracking-tight">{plata(pc.valor)}</p>
            <p className="text-xs text-muted-foreground">{num(pc.n)} ventas de {num(pc.clientes)} clientes</p>
            <div className="mt-3">
              <Filas
                max={pc.valor}
                filas={[
                  { id: 'a', nombre: 'Del último mes', valor: pc.hasta_30, texto: corta(pc.hasta_30) },
                  { id: 'b', nombre: 'Entre 31 y 90 días', valor: pc.de_31_a_90, texto: corta(pc.de_31_a_90), color: 'var(--s4)' },
                  { id: 'c', nombre: 'Más de 90 días', valor: pc.mas_de_90, texto: corta(pc.mas_de_90), color: 'var(--s2)' },
                ]}
              />
            </div>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">Nadie debe nada.</p>
        )}
      </div>
    </Panel>
  );
}

// ─── Venta en línea ──────────────────────────────────────────────────────────

function EnLinea({ data, className }: { data: TbVentas; className?: string }) {
  const linea = data.canales.find((c) => c.canal === 'En línea');
  const total = data.canales.reduce((a, c) => a + c.ventas, 0) || 1;
  const filas = data.mensual.map((m) => ({ ...m, parte: m.ventas ? (m.ventas_en_linea / m.ventas) * 100 : 0 }));
  const mejor = filas.reduce<typeof filas[number] | null>((a, m) => (!a || m.ventas_en_linea > a.ventas_en_linea ? m : a), null);
  return (
    <Panel
      titulo="Venta en línea (web y portal)"
      sub="Plata que entró por pedidos de la tienda web y del portal, mes a mes."
      className={className}
    >
      <dl className="grid grid-cols-3 gap-3">
        <div>
          <dt className="text-xs text-muted-foreground">En el período</dt>
          <dd className="font-display text-lg font-semibold tracking-tight">{corta(linea?.ventas ?? 0)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Pedidos</dt>
          <dd className="font-display text-lg font-semibold tracking-tight">{num(linea?.n ?? 0)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Parte de la venta</dt>
          <dd className="font-display text-lg font-semibold tracking-tight">{pct(((linea?.ventas ?? 0) / total) * 100)}</dd>
        </div>
      </dl>
      <div className="mt-4 h-44">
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
                    { nombre: 'En línea', valor: plata(d.ventas_en_linea as number), color: 'var(--s3)' },
                    { nombre: 'Pedidos', valor: num(d.n_en_linea as number) },
                    { nombre: 'Parte de la venta del mes', valor: pct(d.parte as number) },
                  ]}
                />
              }
            />
            <Bar dataKey="ventas_en_linea" fill="var(--s3)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {mejor && mejor.ventas_en_linea > 0 && (
        <Lectura className="mt-3">
          El mejor mes en línea fue {mesLargo(mejor.mes)}: {corta(mejor.ventas_en_linea)} en {num(mejor.n_en_linea)} pedidos,
          el {pct(mejor.parte)} de la venta de ese mes.
        </Lectura>
      )}
    </Panel>
  );
}

// ─── Mejores y peores días ───────────────────────────────────────────────────

function Extremos({ data, className }: { data: TbVentas; className?: string }) {
  const lista = (dias: TbVentas['mejores_dias']) => (
    <ul className="divide-y divide-border">
      {dias.map((d) => (
        <li key={d.fecha} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
          <span><span className="capitalize">{DIAS_LARGO[d.dow]}</span> {fechaCorta(d.fecha)}</span>
          <span className="tabular-nums">
            <span className="font-semibold">{corta(d.ventas)}</span>
            <span className="ml-2 text-xs text-muted-foreground">{num(d.n)} ventas</span>
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <Panel titulo="Los días que marcan el período" className={className}>
      <h3 className="text-xs font-medium text-muted-foreground">Los 5 mejores</h3>
      {data.mejores_dias.length ? lista(data.mejores_dias) : <Vacio>Sin ventas</Vacio>}
      {data.peores_dias.length > 0 && (
        <>
          <h3 className="mt-4 text-xs font-medium text-muted-foreground">Los 5 más flojos (con la tienda abierta)</h3>
          {lista(data.peores_dias)}
        </>
      )}
      <dl className="mt-4 space-y-1.5 border-t border-border pt-3 text-sm">
        {data.record && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">Récord histórico</dt>
            <dd className="tabular-nums"><span className="font-semibold">{corta(data.record.ventas)}</span> · {fechaLarga(data.record.fecha)}</dd>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">Ventas anuladas en el período</dt>
          <dd className="tabular-nums"><span className="font-semibold">{num(data.anuladas.n)}</span> · {corta(data.anuladas.valor)}</dd>
        </div>
      </dl>
    </Panel>
  );
}
