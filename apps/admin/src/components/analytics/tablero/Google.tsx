'use client';

import { useState, type ReactNode } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, CheckCircle2, Globe, Info, MapPin, Search, ShoppingBag, Star, TrendingDown } from 'lucide-react';
import type { TbGoogle, TbGoogleFila, TbKpi } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  Aviso, CURSOR, Delta, EJE, EJE_Y, Filas, Globo, Kpi, Leyenda, Panel, Selector, Vacio,
  fechaCorta, fechaLarga, mesCorto, mesLargo, num, pct,
} from './base';

const delta = (a: number, b: number) => (b ? ((a - b) / b) * 100 : null);

const TONO = {
  bueno: { fondo: 'var(--tb-good-bg)', color: 'var(--tb-good)', Icono: CheckCircle2 },
  malo: { fondo: 'var(--tb-bad-bg)', color: 'var(--tb-bad)', Icono: TrendingDown },
  alerta: { fondo: 'var(--tb-warn-bg)', color: 'var(--tb-warn)', Icono: AlertTriangle },
  info: { fondo: 'var(--tb-info-bg)', color: 'var(--s3)', Icono: Info },
} as const;

function cuando(iso: string | null) {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  const dia = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const hora = d.toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });
  if (dia(d) === dia(new Date())) return `hoy a las ${hora}`;
  if (dia(d) === dia(new Date(Date.now() - 86_400_000))) return `ayer a las ${hora}`;
  return `el ${fechaLarga(dia(d))}`;
}

/** Título de bloque: separa las cuatro fuentes en una sola página larga. */
function Bloque({ id, Icono, titulo, sub, children }: { id: string; Icono: typeof Search; titulo: string; sub: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-28 space-y-3">
      <header className="flex items-start gap-3 pt-2">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600/10 text-brand-700 dark:text-brand-300">
          <Icono className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold leading-tight">{titulo}</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">{sub}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

const hasta = (v: { hasta: string; dias: number } | null) => (v ? `${v.dias} días, hasta el ${fechaCorta(v.hasta)}` : 'sin datos en estas fechas');

export function GoogleTab({ data }: { data: TbGoogle }) {
  if (!data.hay_datos) {
    return (
      <Vacio>
        Todavía no han llegado datos de Google. Se cargan desde el Mac con <code>tablero_google.py --guardar</code>.
      </Vacio>
    );
  }
  const { buscador: b, web: w, ficha: f, shopping: s } = data;
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">
        Actualizado {cuando(data.estado.corrida)} · Google publica con retraso: cada bloque llega hasta su último día publicado y se
        compara contra el mismo número de días anteriores.
      </p>

      {data.hallazgos.length > 0 && (
        <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {data.hallazgos.map((h) => {
            const t = TONO[h.tono];
            return (
              <li key={h.titulo} className="flex gap-2.5 rounded-2xl border border-border bg-card p-3.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ background: t.fondo, color: t.color }}>
                  <t.Icono className="h-4 w-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug">{h.titulo}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{h.detalle}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <nav aria-label="Fuentes" className="-mx-3 flex gap-2 overflow-x-auto px-3 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
        {[['buscador', 'Buscador'], ['ficha', 'Ficha y mapa'], ['web', 'Dentro de la web'], ['shopping', 'Shopping'], ['largo', '12 meses']].map(([id, n]) => (
          <a key={id} href={`#g-${id}`} className="shrink-0 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted/60">
            {n}
          </a>
        ))}
      </nav>

      <Camino data={data} />

      <Bloque id="g-buscador" Icono={Search} titulo="Buscador de Google" sub={`Cuando alguien busca y aparece bigotesypaticas.com · ${hasta(b.ventana)}`}>
        {b.kpis ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Clics a la web" valor={num(b.kpis.clics.valor)} delta={b.kpis.clics.delta_pct} serie={b.serie.map((d) => d.clics)} />
              <Kpi label="Veces que aparecimos" valor={num(b.kpis.impresiones.valor)} delta={b.kpis.impresiones.delta_pct} serie={b.serie.map((d) => d.impresiones)} />
              <Kpi label="De cada 100 que nos ven, entran" valor={num(b.kpis.ctr.valor, 1)} nota={`antes ${num(b.kpis.ctr.anterior, 1)}`} />
              <Kpi
                label="Puesto promedio"
                valor={b.kpis.posicion.valor === null ? '—' : num(b.kpis.posicion.valor, 1)}
                nota={b.kpis.posicion.anterior === null ? undefined : `antes ${num(b.kpis.posicion.anterior, 1)} · menor es mejor`}
              />
            </div>
            <Panel
              titulo="Clics y apariciones por día"
              derecha={<Leyenda items={[{ nombre: 'Clics', color: 'var(--s1)' }, { nombre: 'Apariciones', color: 'var(--s3)', linea: true }]} />}
            >
              <Grafico datos={b.serie} barras={[['clics', 'Clics', 'var(--s1)']]} linea={['impresiones', 'Apariciones', 'var(--s3)']} />
            </Panel>
          </>
        ) : (
          <SinVentana ultimo={data.estado.ultimo_dia.gsc} />
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Tabla titulo="Lo que la gente busca" unidad="búsquedas" t={b.consultas} conOportunidades />
          <Tabla titulo="Las páginas que reciben los clics" unidad="páginas" t={b.paginas} />
        </div>
        {b.aparatos.length > 0 && (
          <Panel titulo="Desde dónde buscan" sub={`Clics de los últimos 28 días publicados.`}>
            <Filas
              filas={b.aparatos.map((a) => ({
                id: a.clave,
                nombre: { MOBILE: 'Celular', DESKTOP: 'Computador', TABLET: 'Tableta' }[a.clave] ?? a.clave,
                valor: a.clics,
                texto: `${num(a.clics)} clics`,
                sub: `${num(a.impresiones)} apariciones`,
              }))}
            />
          </Panel>
        )}
      </Bloque>

      <Bloque id="g-ficha" Icono={MapPin} titulo="Ficha de Google y mapa" sub={`Cuando ven el negocio en el buscador o en Maps · ${hasta(f.ventana)}`}>
        {f.kpis ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Veces que vieron la ficha" valor={num(f.kpis.vistas.valor)} delta={f.kpis.vistas.delta_pct} nota={`${num(f.kpis.vistas_mapa.valor)} en el mapa`} />
              <Kpi label="Llamadas" valor={num(f.kpis.llamadas.valor)} delta={f.kpis.llamadas.delta_pct} />
              <Kpi label="Pidieron cómo llegar" valor={num(f.kpis.rutas.valor)} delta={f.kpis.rutas.delta_pct} />
              <Kpi label="Clics a la web" valor={num(f.kpis.web.valor)} delta={f.kpis.web.delta_pct} />
            </div>
            <Panel
              titulo="Vistas de la ficha y lo que hicieron después"
              sub="Acciones = llamadas + cómo llegar + clics a la web."
              derecha={<Leyenda items={[{ nombre: 'En el buscador', color: 'var(--s1)' }, { nombre: 'En el mapa', color: 'var(--s2)' }, { nombre: 'Acciones', color: 'var(--s3)', linea: true }]} />}
            >
              <Grafico datos={f.serie} barras={[['busqueda', 'En el buscador', 'var(--s1)'], ['mapa', 'En el mapa', 'var(--s2)']]} linea={['acciones', 'Acciones', 'var(--s3)']} />
            </Panel>
          </>
        ) : (
          <SinVentana ultimo={data.estado.ultimo_dia.ficha} />
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          {f.terminos && (
            <Panel
              titulo={`Qué buscaron al ver la ficha en ${mesLargo(f.terminos.mes)}`}
              sub="Google lo publica por mes completo y no da la cifra cuando son menos de 15."
            >
              <Filas
                filas={f.terminos.filas.map((t) => ({
                  id: t.termino,
                  nombre: t.termino,
                  valor: t.n,
                  texto: num(t.n),
                  extra: f.terminos!.mes_anterior ? (
                    t.antes ? <Delta v={delta(t.n, t.antes)} /> : <span className="text-xs text-muted-foreground">{t.antes === 0 ? 'antes <15' : 'nuevo'}</span>
                  ) : undefined,
                }))}
              />
            </Panel>
          )}
          {f.resenas && <Resenas r={f.resenas} />}
        </div>
      </Bloque>

      <Bloque id="g-web" Icono={Globe} titulo="Dentro de la web" sub={`Qué hace la gente al llegar a bigotesypaticas.com (Google Analytics) · ${hasta(w.ventana)}`}>
        {w.kpis ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Visitas" valor={num(w.kpis.sesiones.valor)} delta={w.kpis.sesiones.delta_pct} serie={w.serie.map((d) => d.sesiones)} />
              <Kpi label="Páginas vistas" valor={num(w.kpis.vistas.valor)} delta={w.kpis.vistas.delta_pct} nota={`${num(w.kpis.sesiones.valor ? w.kpis.vistas.valor / w.kpis.sesiones.valor : 0, 1)} por visita`} />
              {w.embudo.filter((e) => e.clave === 'add_to_cart' || e.clave === 'purchase').map((e) => (
                <Kpi key={e.clave} label={e.nombre} valor={num(e.valor)} delta={delta(e.valor, e.anterior)} />
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Panel titulo="De ver un producto a comprarlo" sub="Cada paso, y cuántos siguen al siguiente.">
                <Embudo pasos={w.embudo} />
              </Panel>
              <Panel titulo="De dónde llegan las visitas">
                <Filas
                  filas={w.canales.slice(0, 8).map((c) => ({
                    id: c.clave,
                    nombre: c.nombre,
                    valor: c.sesiones,
                    texto: num(c.sesiones),
                    extra: <Delta v={delta(c.sesiones, c.anterior)} />,
                  }))}
                />
              </Panel>
            </div>
          </>
        ) : (
          <SinVentana ultimo={data.estado.ultimo_dia.ga4} />
        )}
      </Bloque>

      <Bloque id="g-shopping" Icono={ShoppingBag} titulo="Google Shopping" sub={`Los productos en la pestaña Shopping y en las fichas gratuitas · ${hasta(s.ventana)}`}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {s.kpis && (
            <>
              <Kpi label="Veces que mostraron un producto" valor={num(s.kpis.impresiones.valor)} delta={s.kpis.impresiones.delta_pct} serie={s.serie.map((d) => d.impresiones)} />
              <Kpi label="Clics a un producto" valor={num(s.kpis.clics.valor)} delta={s.kpis.clics.delta_pct} />
            </>
          )}
          {s.estado?.gratis && (
            <Kpi label="Productos aprobados" valor={num(s.estado.gratis.aprobados)} nota={`de ${num(s.estado.productos)} enviados`} />
          )}
          {s.estado?.gratis && <Kpi label="Rechazados" valor={num(s.estado.gratis.rechazados)} nota={`${num(s.estado.gratis.pendientes)} en revisión`} />}
        </div>
        {s.kpis && (
          <Panel
            titulo="Apariciones y clics en Shopping por día"
            derecha={<Leyenda items={[{ nombre: 'Apariciones', color: 'var(--s1)' }, { nombre: 'Clics', color: 'var(--s2)', linea: true }]} />}
          >
            <Grafico datos={s.serie} barras={[['impresiones', 'Apariciones', 'var(--s1)']]} linea={['clics', 'Clics', 'var(--s2)']} />
          </Panel>
        )}
      </Bloque>

      <Bloque id="g-largo" Icono={TrendingDown} titulo="La tendencia de 12 meses" sub="Mes a mes, sin depender del filtro de fechas. El mes en curso va incompleto.">
        <Mensual meses={data.mensual} />
      </Bloque>

      {Object.keys(data.estado.errores).length > 0 && (
        <Aviso>No se pudo leer: {Object.keys(data.estado.errores).join(', ')}. Los demás bloques sí están al día.</Aviso>
      )}
    </div>
  );
}

function SinVentana({ ultimo }: { ultimo?: string }) {
  return (
    <Vacio>
      Google todavía no publica estas fechas{ultimo ? `: el último día disponible es el ${fechaLarga(ultimo)}` : ''}. Elige un rango más largo.
    </Vacio>
  );
}

// ─── El camino completo ──────────────────────────────────────────────────────

function Camino({ data }: { data: TbGoogle }) {
  const { buscador: b, ficha: f, shopping: s, web: w } = data;
  const k = (x: TbKpi | undefined) => x?.valor ?? 0;
  const fuentes = [
    { nombre: 'Buscador', vieron: k(b.kpis?.impresiones), actuaron: k(b.kpis?.clics), que: 'clics', color: 'var(--s1)' },
    { nombre: 'Ficha y mapa', vieron: k(f.kpis?.vistas), actuaron: k(f.kpis?.acciones), que: 'llamadas, rutas y clics', color: 'var(--s2)' },
    { nombre: 'Shopping', vieron: k(s.kpis?.impresiones), actuaron: k(s.kpis?.clics), que: 'clics', color: 'var(--s3)' },
  ];
  const vieron = fuentes.reduce((a, x) => a + x.vieron, 0);
  const actuaron = fuentes.reduce((a, x) => a + x.actuaron, 0);
  if (!vieron) return null;
  const compras = w.embudo.find((e) => e.clave === 'purchase')?.valor ?? 0;
  return (
    <Panel
      titulo="De que nos vean en Google a que actúen"
      sub="Las tres vitrinas de Google juntas. Cada una mide a su manera, así que la suma es una guía, no una cuenta exacta."
    >
      <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-center">
        <Paso n={num(vieron)} t="veces nos vieron" />
        <Flecha texto={pct(vieron ? (actuaron / vieron) * 100 : 0, 1)} />
        <Paso n={num(actuaron)} t="hicieron algo: clic, llamada o ruta" />
        <Flecha />
        <Paso n={num(compras)} t="compras en la web (Analytics)" />
      </div>
      <ul className="mt-4 grid gap-3 sm:grid-cols-3">
        {fuentes.map((x) => (
          <li key={x.nombre} className="rounded-xl bg-muted/50 p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: x.color }} /> {x.nombre}
            </div>
            <div className="mt-1 text-sm">
              <strong className="tabular-nums">{num(x.vieron)}</strong> vistas → <strong className="tabular-nums">{num(x.actuaron)}</strong> {x.que}
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-muted">
              <div className="h-full rounded-full" style={{ width: `${vieron ? Math.max((x.vieron / vieron) * 100, 1) : 0}%`, background: x.color }} />
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Paso({ n, t }: { n: string; t: string }) {
  return (
    <div className="text-center md:text-left">
      <div className="font-display text-3xl font-bold tabular-nums tracking-tight">{n}</div>
      <div className="text-xs text-muted-foreground">{t}</div>
    </div>
  );
}

function Flecha({ texto }: { texto?: string }) {
  return (
    <div className="flex items-center justify-center gap-1 text-xs font-semibold text-muted-foreground">
      {texto && <span className="rounded-full bg-muted px-2 py-0.5 tabular-nums">{texto}</span>}
      <span aria-hidden className="rotate-90 md:rotate-0">→</span>
    </div>
  );
}

// ─── Gráfico diario común ────────────────────────────────────────────────────

function Grafico({
  datos, barras, linea,
}: { datos: object[]; barras: [string, string, string][]; linea?: [string, string, string] }) {
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={datos} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--tb-grid)" />
          <XAxis dataKey="dia" {...EJE} tickFormatter={fechaCorta} minTickGap={28} />
          <YAxis yAxisId="a" {...EJE_Y} width={40} allowDecimals={false} tickFormatter={(v: number) => num(v)} />
          {linea && <YAxis yAxisId="b" orientation="right" {...EJE_Y} width={40} allowDecimals={false} tickFormatter={(v: number) => num(v)} />}
          <Tooltip
            cursor={CURSOR}
            content={
              <Globo
                titulo={(d) => fechaLarga(d.dia as string)}
                filas={(d) => [...barras, ...(linea ? [linea] : [])].map(([c, n, color]) => ({ nombre: n, valor: num((d[c] as number) ?? 0), color }))}
              />
            }
          />
          {barras.map(([c, , color]) => (
            <Bar key={c} yAxisId="a" dataKey={c} stackId="s" fill={color} maxBarSize={28} isAnimationActive={false} />
          ))}
          {linea && <Line yAxisId="b" dataKey={linea[0]} stroke={linea[2]} strokeWidth={2} dot={false} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Búsquedas y páginas ─────────────────────────────────────────────────────

type Vista = 'top' | 'suben' | 'bajan' | 'oportunidades';

function Tabla({ titulo, unidad, t, conOportunidades }: { titulo: string; unidad: string; t: TbGoogle['buscador']['consultas']; conOportunidades?: boolean }) {
  const [vista, setVista] = useState<Vista>('top');
  const [todo, setTodo] = useState(false);
  const filas: TbGoogleFila[] = (vista === 'oportunidades' ? t.oportunidades ?? [] : t[vista]) ?? [];
  const visibles = todo ? filas : filas.slice(0, 8);
  return (
    <Panel
      titulo={titulo}
      sub={t.desde && t.hasta ? `${fechaCorta(t.desde)} – ${fechaCorta(t.hasta)} contra los 28 días anteriores · ${num(t.total)} ${unidad} en total` : undefined}
    >
      <div className="-mx-1 mb-3 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <Selector
          valor={vista}
          onChange={(v) => { setVista(v); setTodo(false); }}
          opciones={[
            { id: 'top', nombre: 'Más clics' },
            { id: 'suben', nombre: 'Suben' },
            { id: 'bajan', nombre: 'Bajan' },
            ...(conOportunidades ? [{ id: 'oportunidades' as const, nombre: 'Casi en primera página' }] : []),
          ]}
        />
      </div>
      {visibles.length ? (
        <ul className="divide-y divide-border/60">
          {visibles.map((r) => (
            <li key={r.clave} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm" title={r.clave}>{r.clave}</div>
                <div className="text-xs text-muted-foreground">
                  {num(r.impresiones)} apariciones{r.posicion !== null && <> · puesto {num(r.posicion, 1)}</>}
                  {r.posicion !== null && r.posicion_antes !== null && Math.abs(r.posicion - r.posicion_antes) >= 0.5 && (
                    <span style={{ color: r.posicion < r.posicion_antes ? 'var(--tb-good)' : 'var(--tb-bad)' }}>
                      {' '}({r.posicion < r.posicion_antes ? 'subió' : 'bajó'} desde {num(r.posicion_antes, 1)})
                    </span>
                  )}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-sm font-semibold tabular-nums">{num(r.clics)}</div>
                <div className={cn('text-xs tabular-nums', r.clics === r.clics_antes && 'text-muted-foreground')} style={r.clics === r.clics_antes ? undefined : { color: r.clics > r.clics_antes ? 'var(--tb-good)' : 'var(--tb-bad)' }}>
                  {r.clics === r.clics_antes ? 'igual' : `${r.clics > r.clics_antes ? '+' : '−'}${num(Math.abs(r.clics - r.clics_antes))}`}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Vacio>Nada que mostrar en esta vista.</Vacio>
      )}
      {filas.length > 8 && (
        <button type="button" onClick={() => setTodo((v) => !v)} className="mt-2 w-full rounded-lg py-2 text-xs font-semibold text-brand-700 hover:bg-muted/60 dark:text-brand-300">
          {todo ? 'Ver menos' : `Ver las ${filas.length}`}
        </button>
      )}
    </Panel>
  );
}

// ─── Reseñas ─────────────────────────────────────────────────────────────────

function Resenas({ r }: { r: NonNullable<TbGoogle['ficha']['resenas']> }) {
  const meses = Object.entries(r.por_mes).slice(-6);
  const tope = Math.max(...meses.map(([, n]) => n), 1);
  return (
    <Panel titulo="Reseñas" sub="Las que Google muestra en la ficha.">
      <div className="flex items-end gap-4">
        <div>
          <div className="flex items-center gap-1.5 font-display text-3xl font-bold tabular-nums">
            {r.promedio === null ? '—' : num(r.promedio, 1)} <Star className="h-6 w-6 fill-[var(--s4)] text-[var(--s4)]" aria-hidden />
          </div>
          <div className="text-xs text-muted-foreground">{num(r.total)} reseñas · {r.sin_responder ? `${r.sin_responder} sin responder` : 'todas respondidas'}</div>
        </div>
        <div className="ml-auto flex h-16 items-end gap-1.5" role="img" aria-label="Reseñas nuevas por mes">
          {meses.map(([m, n]) => (
            <div key={m} className="flex w-7 flex-col items-center gap-1">
              <span className="text-[10px] tabular-nums text-muted-foreground">{n}</span>
              <div className="w-full rounded-t bg-brand-600" style={{ height: `${Math.max((n / tope) * 36, 2)}px` }} />
              <span className="text-[10px] text-muted-foreground">{mesCorto(m)}</span>
            </div>
          ))}
        </div>
      </div>
      <ul className="mt-4 space-y-2.5">
        {r.ultimas.slice(0, 4).map((x, i) => (
          <li key={i} className="rounded-xl bg-muted/50 p-3 text-sm">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{'★'.repeat(x.estrellas)}{'☆'.repeat(5 - x.estrellas)} · {fechaLarga(x.fecha)}</span>
              {!x.respondida && <span className="font-semibold" style={{ color: 'var(--tb-warn)' }}>sin responder</span>}
            </div>
            {x.texto && <p className="mt-1 line-clamp-3 leading-relaxed">{x.texto}</p>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ─── Embudo de la web ────────────────────────────────────────────────────────

function Embudo({ pasos }: { pasos: TbGoogle['web']['embudo'] }) {
  const tope = Math.max(...pasos.map((p) => p.valor), 1);
  return (
    <ol className="space-y-3">
      {pasos.map((p, i) => {
        const previo = i > 0 ? pasos[i - 1].valor : 0;
        return (
          <li key={p.clave}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>{p.nombre}</span>
              <span className="flex items-baseline gap-2">
                <Delta v={delta(p.valor, p.anterior)} />
                <strong className="tabular-nums">{num(p.valor)}</strong>
              </span>
            </div>
            <div className="mt-1.5 h-2.5 rounded-full bg-muted">
              <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max((p.valor / tope) * 100, p.valor ? 1.5 : 0)}%`, opacity: 1 - i * 0.18 }} />
            </div>
            {i > 0 && previo > 0 && <div className="mt-1 text-xs text-muted-foreground">{pct((p.valor / previo) * 100, 0)} de los del paso anterior</div>}
          </li>
        );
      })}
    </ol>
  );
}

// ─── Doce meses ──────────────────────────────────────────────────────────────

function Mensual({ meses }: { meses: TbGoogle['mensual'] }) {
  const columnas: { clave: keyof TbGoogle['mensual'][number]; nombre: string }[] = [
    { clave: 'clics', nombre: 'Clics buscador' },
    { clave: 'impresiones', nombre: 'Apariciones' },
    { clave: 'ficha_vistas', nombre: 'Vistas ficha' },
    { clave: 'ficha_acciones', nombre: 'Acciones ficha' },
    { clave: 'sesiones', nombre: 'Visitas web' },
    { clave: 'shopping_impresiones', nombre: 'Shopping' },
    { clave: 'compras', nombre: 'Compras web' },
  ];
  const tope = Object.fromEntries(columnas.map((c) => [c.clave, Math.max(...meses.map((m) => (m[c.clave] as number | null) ?? 0), 1)]));
  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="sticky left-0 bg-card px-4 py-2.5 text-left font-medium">Mes</th>
              {columnas.map((c) => <th key={c.clave} className="px-3 py-2.5 text-right font-medium">{c.nombre}</th>)}
            </tr>
          </thead>
          <tbody>
            {meses.map((m, i) => (
              <tr key={m.mes} className="border-b border-border/60 last:border-0">
                <td className="sticky left-0 whitespace-nowrap bg-card px-4 py-2 font-medium">
                  {mesCorto(m.mes)} {m.mes.slice(2, 4)}{i === meses.length - 1 && <span className="ml-1 text-xs font-normal text-muted-foreground">en curso</span>}
                </td>
                {columnas.map((c) => {
                  const v = m[c.clave] as number | null;
                  return (
                    <td key={c.clave} className="px-3 py-2 text-right tabular-nums">
                      {v === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className="inline-block rounded px-1.5 py-0.5" style={{ background: `rgba(var(--tb-seq), ${(0.06 + 0.34 * (v / tope[c.clave])).toFixed(2)})` }}>
                          {num(v)}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
        «—» es un mes del que esa fuente no tiene datos guardados: el buscador y Analytics arrancan a finales de junio de 2026, Shopping en agosto.
      </p>
    </section>
  );
}
