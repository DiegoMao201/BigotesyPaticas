'use client';

import { Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TbApp, TbAppPersona } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Aviso, CURSOR, EJE, EJE_Y, Globo, Kpi, Lectura, Leyenda, Panel, Vacio, fechaCorta, fechaLarga, num } from './base';

const ORIGENES = [
  { clave: 'app', nombre: 'App de Google Play', color: 'var(--s1)' },
  { clave: 'pwa', nombre: 'Acceso directo instalado', color: 'var(--s2)' },
  { clave: 'web', nombre: 'Navegador', color: 'var(--s3)' },
] as const;

/** «hoy», «ayer» o la fecha: lo que importa es qué tan reciente fue. */
function hace(iso: string | null) {
  if (!iso) return '—';
  const dia = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const d = new Date(iso);
  const hora = d.toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });
  if (dia(d) === dia(new Date())) return `hoy ${hora}`;
  if (dia(d) === dia(new Date(Date.now() - 86_400_000))) return `ayer ${hora}`;
  return fechaCorta(dia(d));
}

export function AppTab({ data }: { data: TbApp }) {
  const k = data.kpis;
  const p = data.prueba;
  const e = data.embudo;
  return (
    <div className="space-y-4">
      <Lectura>{data.lectura}</Lectura>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Personas que abrieron la app" valor={num(k.personas_app.valor)} delta={k.personas_app.delta_pct} nota="con su cuenta, en el período" />
        <Kpi label="Veces que se abrió la app" valor={num(k.aperturas_app.valor)} delta={k.aperturas_app.delta_pct} nota={k.pantallas_por_apertura === null ? undefined : `${num(k.pantallas_por_apertura, 1)} pantallas por apertura`} />
        <Kpi label="Hicieron pedido desde la app" valor={num(e.compraron)} nota={`de ${num(e.abrieron)} que la abrieron`} />
        <Kpi label="Agendaron cita desde la app" valor={num(e.agendaron)} nota={`de ${num(e.abrieron)} que la abrieron`} />
      </div>

      <Panel
        titulo={`Prueba de Google Play: ${p.con_app_14} de ${p.meta} personas usando la app`}
        sub={`Personas distintas que abrieron la app con su cuenta en los últimos ${p.dias} días.`}
      >
        <div className="flex gap-1" role="img" aria-label={`${p.con_app_14} de ${p.meta}`}>
          {Array.from({ length: p.meta }, (_, i) => (
            <span key={i} className={cn('h-3 flex-1 rounded-full', i < p.con_app_14 ? 'bg-brand-600' : 'bg-muted')} />
          ))}
        </div>
        <div className="mt-3">
          <Aviso>
            Google no cuenta aperturas: cuenta cuántos correos <strong>aceptaron ser testers</strong> y siguen inscritos {p.dias} días
            seguidos. Ese número solo sale en Play Console. Esto muestra lo que Google no deja ver: quién de verdad instaló, entró y la
            usa{p.primera_apertura ? `. Primera apertura registrada: ${fechaLarga(p.primera_apertura)}` : ''}.
          </Aviso>
        </div>
      </Panel>

      <Panel
        titulo="Personas por día, según por dónde entraron"
        sub="Cada persona cuenta una vez por día en cada entrada. La app de Play y el acceso directo son los que tienen el icono en el celular."
        derecha={<Leyenda items={ORIGENES.map((o) => ({ nombre: o.nombre, color: o.color }))} />}
      >
        {data.serie.some((d) => d.app + d.pwa + d.web > 0) ? (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.serie} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
                <XAxis dataKey="dia" {...EJE} tickFormatter={fechaCorta} minTickGap={24} />
                <YAxis {...EJE_Y} width={32} allowDecimals={false} tickFormatter={(v: number) => num(v)} />
                <Tooltip
                  cursor={CURSOR}
                  content={
                    <Globo
                      titulo={(d) => fechaLarga(d.dia as string)}
                      filas={(d) => ORIGENES.map((o) => ({ nombre: o.nombre, valor: num(d[o.clave] as number), color: o.color }))}
                    />
                  }
                />
                {ORIGENES.map((o) => (
                  <Bar key={o.clave} dataKey={o.clave} stackId="o" fill={o.color} stroke="hsl(var(--card))" strokeWidth={1} maxBarSize={36} isAnimationActive={false} />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <Vacio>Todavía no hay visitas registradas en estas fechas. El registro empezó el {fechaLarga(data.registro_desde)}.</Vacio>
        )}
      </Panel>

      <Personas personas={data.personas} dias={p.dias} />
      <Comunidad c={data.comunidad} />

      <Aviso>
        Solo aparece quien <strong>inició sesión</strong>: quien instaló la app y no entró con su cuenta no deja rastro. El registro
        empezó el {fechaLarga(data.registro_desde)}; lo anterior no quedó guardado. Un pedido o una cita se cuentan «desde la app» cuando
        esa persona los hizo el mismo día que abrió la app.
      </Aviso>
    </div>
  );
}

function Personas({ personas, dias }: { personas: TbAppPersona[]; dias: number }) {
  return (
    <Panel
      titulo="Quién abrió la app"
      sub={`Ordenado por la visita más reciente. «Días» son los días distintos que la abrió en los últimos ${dias}.`}
    >
      {personas.length ? (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium sm:px-5">Cliente</th>
                <th className="px-2 py-2 font-medium">Última vez</th>
                <th className="px-2 py-2 font-medium">Primera vez</th>
                <th className="px-2 py-2 text-right font-medium">Días</th>
                <th className="px-2 py-2 text-right font-medium">Aperturas</th>
                <th className="px-2 py-2 text-right font-medium">Pedidos</th>
                <th className="px-4 py-2 text-right font-medium sm:px-5">Citas</th>
              </tr>
            </thead>
            <tbody>
              {personas.map((x) => (
                <tr key={x.id} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-2.5 sm:px-5">
                    <div className="font-medium">{x.nombre || 'Sin nombre'}</div>
                    <div className="text-xs text-muted-foreground">{[x.telefono, x.correo].filter(Boolean).join(' · ') || '—'}</div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5">{hace(x.ultima)}</td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-muted-foreground">{fechaCorta(x.primera)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{x.dias_14}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{num(x.aperturas)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{x.pedidos || '—'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums sm:px-5">{x.citas || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Vacio>Nadie ha abierto la app con su cuenta todavía.</Vacio>
      )}
    </Panel>
  );
}

function Comunidad({ c }: { c: TbApp['comunidad'] }) {
  const celdas: [string, number, string][] = [
    ['Perdidos activos', c.perdidos, 'siguen buscando'],
    ['Encontrados activos', c.encontrados, 'esperan a su familia'],
    ['En adopción', c.adopcion, 'buscan hogar'],
    ['Publicaciones nuevas', c.nuevas, 'en el período'],
    ['Comentarios en el foro', c.comentarios, 'en el período'],
    ['Avisos de «lo vi»', c.avistamientos, 'en el período'],
    ['Finales felices', c.finales_felices, 'en el período'],
    ['Reportes por revisar', c.reportes_abiertos, 'pendientes de moderar'],
  ];
  return (
    <Panel titulo="Comunidad" sub="Lo que la gente publica y responde en perdidos, encontrados y adopción.">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
        {celdas.map(([nombre, valor, nota]) => (
          <div key={nombre} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{nombre}</dt>
            <dd className="font-display text-xl font-semibold tabular-nums">{num(valor)}</dd>
            <dd className="text-xs text-muted-foreground">{nota}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
