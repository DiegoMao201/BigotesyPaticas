'use client';

import {
  Bar, CartesianGrid, Cell, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  ArrowRight, CheckCircle2, CircleAlert, Info, Minus, OctagonAlert, TrendingDown, TrendingUp,
} from 'lucide-react';
import type { TbHallazgo, TbPestana, TbResumen } from '@/lib/api';
import {
  Aviso, CURSOR, Delta, Divergentes, EJE, EJE_Y, Globo, Kpi, Lectura, Leyenda, Panel, corta,
  fechaCorta, fechaLarga, mesCorto, mesLargo, num, pct, plata,
} from './base';

const NOMBRE_PESTANA: Record<TbPestana, string> = {
  resumen: 'Resumen', ventas: 'Ventas', clientes: 'Clientes', productos: 'Productos', rentabilidad: 'Rentabilidad', app: 'App', google: 'Google',
};

const ESTADO = {
  creciendo: { Icono: TrendingUp, etiqueta: 'Creciendo', color: 'var(--tb-good)', fondo: 'var(--tb-good-bg)' },
  estable: { Icono: Minus, etiqueta: 'Estancado', color: 'var(--tb-warn)', fondo: 'var(--tb-warn-bg)' },
  cayendo: { Icono: TrendingDown, etiqueta: 'Cayendo', color: 'var(--tb-bad)', fondo: 'var(--tb-bad-bg)' },
} as const;

const TONO = {
  bueno: { Icono: CheckCircle2, color: 'var(--tb-good)', fondo: 'var(--tb-good-bg)' },
  alerta: { Icono: CircleAlert, color: 'var(--tb-warn)', fondo: 'var(--tb-warn-bg)' },
  malo: { Icono: OctagonAlert, color: 'var(--tb-bad)', fondo: 'var(--tb-bad-bg)' },
  info: { Icono: Info, color: 'var(--tb-ink2)', fondo: 'var(--tb-info-bg)' },
} as const;

export function ResumenTab({ data, irA }: { data: TbResumen; irA: (p: TbPestana) => void }) {
  const k = data.kpis;
  const diario = (campo: 'ventas' | 'n' | 'utilidad' | 'ticket') =>
    data.serie
      .filter((d) => d.n > 0)
      .map((d) => (campo === 'utilidad' ? d.ventas - d.costo : campo === 'ticket' ? d.ventas / d.n : d[campo]));

  return (
    <div className="space-y-4">
      <Diagnostico d={data.diagnostico} />

      <div>
        <p className="mb-2 text-xs text-muted-foreground">
          {fechaCorta(data.periodo.desde)} – {fechaLarga(data.periodo.hasta)}, comparado con los {data.periodo.dias} días
          anteriores ({fechaCorta(data.periodo.anterior_desde)} – {fechaCorta(data.periodo.anterior_hasta)})
        </p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Ventas" valor={corta(k.ventas.valor)} delta={k.ventas.delta_pct} serie={diario('ventas')} />
          <Kpi
            label="Utilidad bruta"
            valor={data.con_costo || k.utilidad_bruta.valor ? corta(k.utilidad_bruta.valor) : '—'}
            delta={data.con_costo ? k.utilidad_bruta.delta_pct : undefined}
            nota={data.con_costo ? 'lo que queda tras pagar la mercancía' : 'sin costo completo para comparar'}
            serie={diario('utilidad')}
          />
          <Kpi
            label="Margen bruto"
            valor={pct(k.margen_pct.valor)}
            delta={data.con_costo ? k.margen_pct.delta_pts : undefined}
            deltaSufijo="pts"
            nota={`antes ${pct(k.margen_pct.anterior)}`}
          />
          <Kpi
            label="Utilidad neta"
            valor={corta(k.utilidad_neta.valor)}
            nota={`tras ${corta(k.gastos.valor)} de gastos (antes ${corta(k.gastos.anterior)})`}
          />
          <Kpi label="Número de ventas" valor={num(k.n_ventas.valor)} delta={k.n_ventas.delta_pct} serie={diario('n')} />
          <Kpi label="Ticket promedio" valor={plata(k.ticket.valor)} delta={k.ticket.delta_pct} serie={diario('ticket')} />
          <Kpi
            label="Clientes que compraron"
            valor={num(k.clientes.valor)}
            delta={k.clientes.delta_pct}
            nota={`${num(data.clientes.recurrentes)} ya eran clientes`}
          />
          <Kpi
            label="Clientes nuevos"
            valor={num(k.nuevos.valor)}
            delta={k.nuevos.delta_pct}
            nota={`antes ${num(k.nuevos.anterior)}`}
          />
        </div>
      </div>

      <Hallazgos lista={data.hallazgos} irA={irA} />

      <div className="grid gap-4 lg:grid-cols-12">
        <Ritmo r={data.ritmo} className="lg:col-span-7" />
        <Puente data={data} className="lg:col-span-5" />
      </div>

      <Diario data={data} />
      <Mensual data={data} />
    </div>
  );
}

// ─── ¿Crece o se estanca? ────────────────────────────────────────────────────

function Diagnostico({ d }: { d: TbResumen['diagnostico'] }) {
  const e = ESTADO[d.estado];
  const tope = Math.max(...d.bloques.map((b) => b.ventas), 1);
  const [, anterior, reciente] = d.bloques;
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="grid lg:grid-cols-[1.35fr_1fr]">
        <div className="p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold"
              style={{ background: e.fondo, color: e.color }}
            >
              <e.Icono className="h-3.5 w-3.5" aria-hidden /> {e.etiqueta}
            </span>
            <span className="text-xs text-muted-foreground">
              Estado de hoy · últimos 28 días contra los 28 anteriores · no depende del filtro de fechas
            </span>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-1">
            <span className="font-display text-5xl font-semibold leading-none tracking-tight sm:text-6xl">
              {d.delta_pct === null ? '—' : `${d.delta_pct > 0 ? '+' : d.delta_pct < 0 ? '−' : ''}${num(Math.abs(d.delta_pct), 1)} %`}
            </span>
            <h2 className="max-w-md pb-1 text-lg font-semibold leading-snug sm:text-xl">{d.titulo}</h2>
          </div>
          <ul className="mt-4 space-y-1.5 text-sm leading-relaxed text-foreground/85">
            {d.razones.slice(1).map((r) => (
              <li key={r} className="flex gap-2">
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-foreground/40" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="border-t border-border bg-muted/30 p-4 sm:p-6 lg:border-l lg:border-t-0">
          <h3 className="text-xs font-medium text-muted-foreground">Ventas en bloques de 28 días</h3>
          <div className="mt-3 flex h-36 items-end gap-3">
            {d.bloques.map((b, i) => (
              <div key={b.desde} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                <span className="mb-1 text-center text-sm font-semibold tabular-nums">{corta(b.ventas)}</span>
                <div
                  className="w-full rounded-t"
                  style={{
                    height: `${Math.max((b.ventas / tope) * 72, 2)}%`,
                    background: i === d.bloques.length - 1 ? 'var(--s1)' : 'var(--tb-prev)',
                  }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-3 border-t border-[var(--tb-axis)] pt-1.5">
            {d.bloques.map((b) => (
              <span key={b.desde} className="flex-1 text-center text-[11px] leading-tight text-muted-foreground">
                {fechaCorta(b.desde)} – {fechaCorta(b.hasta)}
              </span>
            ))}
          </div>
          {anterior && reciente && (
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              {([
                ['Ventas', reciente.n, anterior.n, num(reciente.n)],
                ['Ticket', reciente.ticket, anterior.ticket, corta(reciente.ticket)],
                ['Clientes', reciente.clientes, anterior.clientes, num(reciente.clientes)],
              ] as const).map(([nombre, a, b, texto]) => (
                <div key={nombre} className="rounded-lg bg-card px-1 py-2">
                  <dt className="text-[11px] text-muted-foreground">{nombre}</dt>
                  <dd className="text-sm font-semibold tabular-nums">{texto}</dd>
                  <Delta v={b ? ((a - b) / b) * 100 : null} />
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </section>
  );
}

// ─── Hallazgos ───────────────────────────────────────────────────────────────

function Hallazgos({ lista, irA }: { lista: TbHallazgo[]; irA: (p: TbPestana) => void }) {
  if (!lista.length) return null;
  return (
    <Panel
      titulo="Lo que hay que saber hoy"
      sub="Sale de reglas sobre los números de la base, no de estimaciones. Primero lo que más plata mueve."
    >
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {lista.map((h) => {
          const t = TONO[h.tono];
          return (
            <li key={h.titulo} className="flex flex-col rounded-xl border border-border p-3.5">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full" style={{ background: t.fondo }}>
                  <t.Icono className="h-3.5 w-3.5" style={{ color: t.color }} aria-hidden />
                </span>
                <h3 className="text-sm font-semibold leading-snug">{h.titulo}</h3>
              </div>
              <p className="mt-2 flex-1 text-[13px] leading-relaxed text-muted-foreground">{h.detalle}</p>
              <button
                type="button"
                onClick={() => irA(h.pestana)}
                className="mt-3 inline-flex items-center gap-1 self-start text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300"
              >
                Ver en {NOMBRE_PESTANA[h.pestana]} <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

// ─── Ritmo del mes ───────────────────────────────────────────────────────────

function Ritmo({ r, className }: { r: TbResumen['ritmo']; className?: string }) {
  const vsCorte = r.mismo_corte_mes_anterior
    ? ((r.ventas_mtd - r.mismo_corte_mes_anterior) / r.mismo_corte_mes_anterior) * 100
    : null;
  const vsMes = r.mes_anterior_total ? ((r.proyeccion - r.mes_anterior_total) / r.mes_anterior_total) * 100 : null;
  const faltaEquilibrio = r.punto_equilibrio - r.ventas_mtd;
  return (
    <Panel
      titulo={`Cómo va ${mesLargo(r.mes)}`}
      sub={`Día ${r.dia} de ${r.dias_mes}. La proyección usa el promedio de cada día de la semana en las últimas 8 semanas.`}
      className={className}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Dato nombre="Lleva vendido" valor={corta(r.ventas_mtd)}>
          <Delta v={vsCorte} /> <span className="text-xs text-muted-foreground">vs. mismo día de {mesCorto(r.equilibrio_mes_base)}</span>
        </Dato>
        <Dato nombre="Cerraría en" valor={corta(r.proyeccion)}>
          <Delta v={vsMes} /> <span className="text-xs text-muted-foreground">vs. {mesCorto(r.equilibrio_mes_base)} completo</span>
        </Dato>
        <Dato nombre="Punto de equilibrio" valor={corta(r.punto_equilibrio)}>
          <span className="text-xs text-muted-foreground">
            {faltaEquilibrio > 0 ? `faltan ${corta(faltaEquilibrio)}` : 'ya se pasó'} · con los gastos de {mesCorto(r.equilibrio_mes_base)}
          </span>
        </Dato>
        {r.mejor_mes && (
          <Dato nombre={`Mejor mes (${mesCorto(r.mejor_mes.mes)})`} valor={corta(r.mejor_mes.ventas)}>
            <span className="text-xs text-muted-foreground">
              {r.proyeccion >= r.mejor_mes.ventas
                ? 'la proyección lo supera'
                : `la proyección queda ${corta(r.mejor_mes.ventas - r.proyeccion)} abajo`}
            </span>
          </Dato>
        )}
      </dl>
      <div className="mt-4 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={r.acumulado} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="dia" {...EJE} interval="preserveStartEnd" minTickGap={18} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={{ stroke: 'var(--tb-axis)' }}
              content={
                <Globo
                  titulo={(d) => `Día ${d.dia}`}
                  filas={(d) => [
                    d.real !== null
                      ? { nombre: 'Acumulado', valor: plata(d.real as number), color: 'var(--s1)' }
                      : { nombre: 'Proyectado', valor: plata(d.proyectado as number), color: 'var(--s1)' },
                  ]}
                />
              }
            />
            <ReferenceLine
              y={r.punto_equilibrio}
              ifOverflow="extendDomain"
              stroke="var(--tb-ink2)"
              strokeDasharray="6 4"
              strokeWidth={1.5}
              label={{ value: `Equilibrio ${corta(r.punto_equilibrio)}`, position: 'insideBottomLeft', fontSize: 11, fill: 'var(--tb-ink2)' }}
            />
            <ReferenceLine
              y={r.mes_anterior_total}
              ifOverflow="extendDomain"
              stroke="var(--tb-ink2)"
              strokeDasharray="6 4"
              strokeWidth={1.5}
              label={{ value: `${mesCorto(r.equilibrio_mes_base)} completo ${corta(r.mes_anterior_total)}`, position: 'insideBottomLeft', fontSize: 11, fill: 'var(--tb-ink2)' }}
            />
            <Line dataKey="proyectado" stroke="var(--s1)" strokeWidth={2} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
            <Line dataKey="real" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2">
        <Leyenda
          items={[
            { nombre: 'Venta acumulada del mes', color: 'var(--s1)', linea: true },
            { nombre: 'Proyección', color: 'var(--s1)', linea: true, punteada: true },
          ]}
        />
      </div>
    </Panel>
  );
}

function Dato({ nombre, valor, children }: { nombre: string; valor: string; children?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{nombre}</dt>
      <dd className="font-display text-lg font-semibold tabular-nums tracking-tight">{valor}</dd>
      <div className="leading-tight">{children}</div>
    </div>
  );
}

// ─── De dónde sale el cambio ─────────────────────────────────────────────────

function Puente({ data, className }: { data: TbResumen; className?: string }) {
  const p = data.puente;
  const cambio = p.actual - p.anterior;
  const k = data.kpis;
  const porTipo = [
    { id: 'nuevos', nombre: 'Clientes nuevos', valor: p.nuevos },
    { id: 'recurrentes', nombre: 'Clientes que ya compraban', valor: p.recurrentes },
    { id: 'sin', nombre: 'Ventas sin cliente registrado', valor: p.sin_cliente },
  ];
  const mayor = [...porTipo].sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor))[0];
  const palanca = Math.abs(p.efecto_numero) >= Math.abs(p.efecto_ticket) ? 'la cantidad de ventas' : 'el valor de cada venta';
  return (
    <Panel
      titulo="De dónde sale el cambio"
      sub={`${corta(p.anterior)} el período anterior → ${corta(p.actual)} ahora (${cambio >= 0 ? '+' : ''}${corta(cambio)})`}
      className={className}
    >
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">Por cantidad o por tamaño</h3>
      <Divergentes
        filas={[
          {
            id: 'n',
            nombre: p.efecto_numero >= 0 ? 'Más ventas' : 'Menos ventas',
            valor: p.efecto_numero,
            sub: `${num(k.n_ventas.valor)} ventas contra ${num(k.n_ventas.anterior)}`,
          },
          {
            id: 't',
            nombre: p.efecto_ticket >= 0 ? 'Ventas más grandes' : 'Ventas más pequeñas',
            valor: p.efecto_ticket,
            sub: `ticket de ${plata(k.ticket.valor)} contra ${plata(k.ticket.anterior)}`,
          },
        ]}
      />
      <h3 className="mb-2 mt-5 text-xs font-medium text-muted-foreground">Por tipo de cliente</h3>
      <Divergentes filas={porTipo} />
      <Lectura className="mt-4">
        El cambio lo explica sobre todo {palanca}
        {mayor && Math.abs(mayor.valor) > 0
          ? `, y por tipo de cliente lo que más pesa son ${mayor.nombre.toLowerCase()} (${mayor.valor >= 0 ? '+' : ''}${corta(mayor.valor)}).`
          : '.'}
      </Lectura>
    </Panel>
  );
}

// ─── Día a día ───────────────────────────────────────────────────────────────

function Diario({ data }: { data: TbResumen }) {
  const filas = data.serie.map((d, i) => ({
    ...d,
    anterior: data.serie_anterior[i]?.ventas ?? null,
    fecha_anterior: data.serie_anterior[i]?.fecha ?? null,
  }));
  return (
    <Panel
      titulo="Ventas día a día"
      sub="Cada barra es un día del período; la línea es el mismo día del período anterior."
      derecha={
        <Leyenda
          items={[
            { nombre: 'Este período', color: 'var(--s1)' },
            { nombre: 'Período anterior', color: 'var(--tb-ink2)', linea: true },
          ]}
        />
      }
    >
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={filas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
            <XAxis dataKey="fecha" {...EJE} tickFormatter={fechaCorta} minTickGap={28} />
            <YAxis {...EJE_Y} />
            <Tooltip
              cursor={CURSOR}
              content={
                <Globo
                  titulo={(d) => fechaLarga(d.fecha as string)}
                  filas={(d) => [
                    { nombre: 'Ventas', valor: plata(d.ventas as number), color: 'var(--s1)' },
                    { nombre: 'Número de ventas', valor: num(d.n as number) },
                    ...(d.anterior !== null
                      ? [{ nombre: fechaCorta(d.fecha_anterior as string), valor: plata(d.anterior as number), color: 'var(--tb-ink2)' }]
                      : []),
                  ]}
                />
              }
            />
            <Bar dataKey="ventas" fill="var(--s1)" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
            <Line dataKey="anterior" stroke="var(--tb-ink2)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

// ─── 12 meses ────────────────────────────────────────────────────────────────

function Mensual({ data }: { data: TbResumen }) {
  const filas = data.mensual.map((m) => ({
    ...m,
    utilidad: m.utilidad_bruta ?? 0,
    costo: m.utilidad_bruta === null ? 0 : m.ventas - m.utilidad_bruta,
    sin_costo: m.utilidad_bruta === null ? m.ventas : 0,
  }));
  const cerrados = data.mensual.filter((m) => !m.en_curso);
  const ult3 = cerrados.slice(-3).reduce((a, m) => a + m.ventas, 0) / 3;
  const mejor = cerrados.reduce<typeof cerrados[number] | null>((a, m) => (!a || m.ventas > a.ventas ? m : a), null);
  const enCurso = data.mensual.find((m) => m.en_curso);
  const haySinCosto = filas.some((f) => f.sin_costo > 0);
  return (
    <Panel
      titulo="Los últimos 12 meses"
      sub="La altura es la venta del mes. Lo oscuro es lo que quedó después de pagar la mercancía."
      derecha={
        <Leyenda
          items={[
            { nombre: 'Utilidad bruta', color: 'var(--s1)' },
            { nombre: 'Costo de la mercancía', color: 'var(--tb-prev)' },
            ...(haySinCosto ? [{ nombre: 'Venta sin costo registrado', color: 'var(--s3)' }] : []),
          ]}
        />
      }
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
                  titulo={(d) => `${mesLargo(d.mes as string)} ${(d.mes as string).slice(0, 4)}${d.en_curso ? ` · va al día ${d.dias}` : ''}`}
                  filas={(d) => [
                    { nombre: 'Ventas', valor: plata(d.ventas as number) },
                    ...(d.utilidad_bruta !== null
                      ? [
                          { nombre: 'Utilidad bruta', valor: plata(d.utilidad_bruta as number), color: 'var(--s1)' },
                          { nombre: 'Margen', valor: pct(d.margen_pct as number) },
                        ]
                      : [{ nombre: 'Utilidad', valor: 'sin costo registrado' }]),
                    { nombre: 'Número de ventas', valor: num(d.n as number) },
                    { nombre: 'Ticket', valor: plata(d.ticket as number) },
                    { nombre: 'Clientes', valor: `${num(d.clientes as number)} (${num(d.nuevos as number)} nuevos)` },
                  ]}
                />
              }
            />
            {[
              ['utilidad', 'var(--s1)'],
              ['costo', 'var(--tb-prev)'],
              ['sin_costo', 'var(--s3)'],
            ].map(([clave, color]) => (
              <Bar key={clave} dataKey={clave} stackId="a" fill={color} stroke="hsl(var(--card))" strokeWidth={1} maxBarSize={44} isAnimationActive={false}>
                {filas.map((f) => <Cell key={f.mes} fillOpacity={f.en_curso ? 0.55 : 1} />)}
              </Bar>
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 space-y-2">
        <Lectura>
          {mejor && <>Mejor mes: <strong>{mesLargo(mejor.mes)}</strong> con {corta(mejor.ventas)}. </>}
          Promedio de los últimos 3 meses cerrados: <strong>{corta(ult3)}</strong>
          {data.diagnostico.delta_trimestre_pct !== null && (
            <> ({data.diagnostico.delta_trimestre_pct > 0 ? '+' : ''}{num(data.diagnostico.delta_trimestre_pct, 1)} % contra los 3 anteriores)</>
          )}
          .{enCurso && <> {mesLargo(enCurso.mes)[0].toUpperCase() + mesLargo(enCurso.mes).slice(1)} va al día {enCurso.dias} y se ve más claro por eso.</>}
        </Lectura>
        {haySinCosto && data.costos_desde && (
          <Aviso>
            El costo de cada línea se guarda desde el {fechaLarga(data.costos_desde)}. De ahí hacia atrás hay venta pero no
            utilidad, y no se inventa.
          </Aviso>
        )}
      </div>
    </Panel>
  );
}
