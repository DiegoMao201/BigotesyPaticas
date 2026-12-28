'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Search } from 'lucide-react';
import type { TbProducto, TbProductos } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  Aviso, Delta, Divergentes, Filas, Kpi, Lectura, Panel, Segmentada, Vacio, corta, fechaLarga,
  mesCorto, num, pct, plata,
} from './base';

const titulo = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

export function ProductosTab({ data }: { data: TbProductos }) {
  const t = data.totales;
  const inv = data.inventario;
  const costoDia = (t.ventas - t.utilidad) / data.periodo.dias;
  // Clase A: los productos que, sumados de mayor a menor, hacen el 80 % de la venta.
  const abc = useMemo(() => {
    let acumulado = 0;
    const clase = new Map<string, 'A' | 'B' | 'C'>();
    for (const p of data.productos) {
      const antes = t.ventas ? acumulado / t.ventas : 1;
      clase.set(p.id, antes < 0.8 ? 'A' : antes < 0.95 ? 'B' : 'C');
      acumulado += p.ventas;
    }
    return clase;
  }, [data.productos, t.ventas]);

  if (!data.productos.length) {
    return (
      <div className="space-y-4">
        {data.costos_desde && (
          <Aviso>
            El detalle por producto existe desde el {fechaLarga(data.costos_desde)}. En las fechas elegidas no hay líneas de
            venta que mostrar.
          </Aviso>
        )}
        <Inventario data={data} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!data.con_costo && data.costos_desde && (
        <Aviso>
          El período empieza antes del {fechaLarga(data.costos_desde)}, cuando se empezó a guardar el detalle y el costo de
          cada línea. Lo anterior a esa fecha no aparece aquí.
        </Aviso>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi
          label="Productos distintos vendidos"
          valor={num(t.productos)}
          delta={t.productos_ant ? ((t.productos - t.productos_ant) / t.productos_ant) * 100 : null}
        />
        <Kpi label="Unidades" valor={num(t.unidades)} nota={`${num(t.unidades / data.periodo.dias, 1)} por día`} />
        <Kpi label="Utilidad bruta" valor={corta(t.utilidad)} nota={`margen ${pct(t.ventas ? (t.utilidad / t.ventas) * 100 : 0)}`} />
        <Kpi label="Inventario a costo" valor={corta(inv.valor_costo)} nota={`${num(inv.skus_con_stock)} productos con existencias`} />
        <Kpi
          label="Días de inventario"
          valor={costoDia > 0 ? num(inv.valor_costo / costoDia) : '—'}
          nota="lo que duraría al ritmo del período"
        />
        <Kpi
          label="Plata quieta"
          valor={corta(inv.quietos.capital)}
          nota={`${pct(inv.valor_costo ? (inv.quietos.capital / inv.valor_costo) * 100 : 0, 0)} del inventario, +90 días sin venta`}
        />
      </div>

      <Categorias data={data} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Abc data={data} clase={abc} />
        <Cuadrantes data={data} clase={abc} />
      </div>

      <Movimiento data={data} />

      <div className="grid gap-4 lg:grid-cols-12">
        <Marcas data={data} className="lg:col-span-7" />
        <Especies data={data} className="lg:col-span-5" />
      </div>

      <Tendencia data={data} />
      <Inventario data={data} />
      <Tabla data={data} clase={abc} />
    </div>
  );
}

// ─── Categorías ──────────────────────────────────────────────────────────────

function Categorias({ data }: { data: TbProductos }) {
  const cs = data.categorias.filter((c) => c.ventas > 0);
  const tope = Math.max(...cs.map((c) => c.ventas), 1);
  const utilidadTotal = cs.reduce((a, c) => a + c.utilidad, 0) || 1;
  const conPeso = cs.filter((c) => c.pct >= 3);
  const mejorMargen = [...conPeso].sort((a, b) => b.margen_pct - a.margen_pct)[0];
  const peorMargen = [...conPeso].sort((a, b) => a.margen_pct - b.margen_pct)[0];
  const lento = [...cs].filter((c) => (c.dias_inventario ?? 0) > 60).sort((a, b) => (b.inventario ?? 0) - (a.inventario ?? 0))[0];
  return (
    <Panel
      titulo="Qué vende y qué deja cada categoría"
      sub="Venta, cambio frente al período anterior, margen y cuántos días duraría el inventario que hay hoy al ritmo actual."
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="pb-2 pr-3 font-medium">Categoría</th>
              <th className="w-[26%] pb-2 pr-3 font-medium">Ventas</th>
              <th className="pb-2 pr-3 text-right font-medium">vs. anterior</th>
              <th className="pb-2 pr-3 text-right font-medium">Margen</th>
              <th className="pb-2 pr-3 text-right font-medium">Utilidad</th>
              <th className="pb-2 pr-3 text-right font-medium">Parte de la utilidad</th>
              <th className="pb-2 text-right font-medium">Inventario</th>
            </tr>
          </thead>
          <tbody>
            {cs.map((c) => (
              <tr key={c.nombre} className="border-b border-border/60 last:border-0">
                <td className="py-2.5 pr-3 font-medium">{titulo(c.nombre)}</td>
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 rounded-full bg-muted">
                      <div className="h-full rounded-full bg-[var(--s1)]" style={{ width: `${(c.ventas / tope) * 100}%` }} />
                    </div>
                    <span className="w-16 shrink-0 text-right font-semibold tabular-nums">{corta(c.ventas)}</span>
                  </div>
                </td>
                <td className="py-2.5 pr-3 text-right">{c.ventas_ant ? <Delta v={c.delta_pct} /> : <span className="text-xs text-muted-foreground">nueva</span>}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{pct(c.margen_pct)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{corta(c.utilidad)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{pct((c.utilidad / utilidadTotal) * 100, 0)}</td>
                <td className="py-2.5 text-right tabular-nums">
                  {corta(c.inventario ?? 0)}
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    {c.dias_inventario === null || c.dias_inventario === undefined ? '' : `${num(c.dias_inventario)} días`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Lectura className="mt-3">
        {cs[0] && <><strong>{titulo(cs[0].nombre)}</strong> es el {pct(cs[0].pct, 0)} de la venta con margen de {pct(cs[0].margen_pct)}. </>}
        {mejorMargen && peorMargen && mejorMargen.nombre !== peorMargen.nombre && (
          <>La que mejor margen deja es {titulo(mejorMargen.nombre)} ({pct(mejorMargen.margen_pct)}); la de menor, {titulo(peorMargen.nombre)} ({pct(peorMargen.margen_pct)}). </>
        )}
        {lento && <>{titulo(lento.nombre)} tiene {corta(lento.inventario ?? 0)} en estante para {num(lento.dias_inventario ?? 0)} días: es donde más plata está esperando.</>}
      </Lectura>
    </Panel>
  );
}

// ─── ABC ─────────────────────────────────────────────────────────────────────

const CLASES = [
  { id: 'A', nombre: 'A · hacen el 80 % de la venta', color: 'var(--s1)' },
  { id: 'B', nombre: 'B · el siguiente 15 %', color: 'var(--s3)' },
  { id: 'C', nombre: 'C · el último 5 %', color: 'var(--tb-prev)' },
] as const;

function Abc({ data, clase }: { data: TbProductos; clase: Map<string, 'A' | 'B' | 'C'> }) {
  const grupos = CLASES.map((c) => {
    const ps = data.productos.filter((p) => clase.get(p.id) === c.id);
    return { ...c, n: ps.length, ventas: ps.reduce((a, p) => a + p.ventas, 0), enCero: ps.filter((p) => p.stock <= 0).length };
  });
  const total = data.productos.length || 1;
  const a = grupos[0];
  const barra = (valores: number[], rotulo: string) => {
    const suma = valores.reduce((x, y) => x + y, 0) || 1;
    return (
      <div>
        <div className="mb-1 text-xs text-muted-foreground">{rotulo}</div>
        <div className="flex h-7 gap-0.5">
          {valores.map((v, i) => (
            <div
              key={CLASES[i].id}
              className="flex items-center overflow-hidden rounded px-1.5 text-[11px] font-semibold"
              style={{ width: `${(v / suma) * 100}%`, background: CLASES[i].color, color: i === 2 ? 'hsl(var(--foreground))' : '#fff' }}
            >
              {(v / suma) * 100 >= 9 ? pct((v / suma) * 100, 0) : ''}
            </div>
          ))}
        </div>
      </div>
    );
  };
  return (
    <Panel
      titulo="Pocos productos hacen casi toda la venta"
      sub="Los productos vendidos en el período, ordenados de mayor a menor venta y partidos en tres clases."
    >
      <div className="space-y-3">
        {barra(grupos.map((g) => g.n), 'De los productos vendidos')}
        {barra(grupos.map((g) => g.ventas), 'De la venta')}
      </div>
      <ul className="mt-4 space-y-1.5 text-sm">
        {grupos.map((g) => (
          <li key={g.id} className="flex items-baseline justify-between gap-3">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: g.color }} /> {g.nombre}
            </span>
            <span className="tabular-nums"><span className="font-semibold">{num(g.n)}</span> <span className="text-xs text-muted-foreground">productos · {corta(g.ventas)}</span></span>
          </li>
        ))}
      </ul>
      <Lectura className="mt-4">
        <strong>{num(a.n)} productos</strong> ({pct((a.n / total) * 100, 0)} de los que se vendieron) hacen el 80 % de la venta.
        Esos no pueden faltar{a.enCero ? <>: <strong>{num(a.enCero)} están en cero hoy</strong>.</> : ', y hoy todos tienen existencias.'}
      </Lectura>
    </Panel>
  );
}

// ─── Cuadrantes ──────────────────────────────────────────────────────────────

function Cuadrantes({ data, clase }: { data: TbProductos; clase: Map<string, 'A' | 'B' | 'C'> }) {
  const t = data.totales;
  const margen = t.ventas ? (t.utilidad / t.ventas) * 100 : 0;
  const grupo = (alta: boolean, buenMargen: boolean) =>
    data.productos.filter((p) => (clase.get(p.id) === 'A') === alta && (p.margen_pct >= margen) === buenMargen);
  const cuadros = [
    { nombre: 'Estrellas', regla: 'venden mucho y dejan buen margen', accion: 'Que nunca falten.', ps: grupo(true, true) },
    { nombre: 'Ganchos', regla: 'venden mucho con margen bajo', accion: 'Revisar precio o negociar costo: un punto aquí pesa.', ps: grupo(true, false), alerta: true },
    { nombre: 'Joyas escondidas', regla: 'venden poco pero dejan buen margen', accion: 'Exhibir y ofrecer en caja.', ps: grupo(false, true) },
    { nombre: 'Por revisar', regla: 'venden poco y dejan poco', accion: 'No recomprar sin pensarlo.', ps: grupo(false, false) },
  ];
  return (
    <Panel
      titulo="Cuáles cuidar, cuáles subir y cuáles soltar"
      sub={`«Venden mucho» = clase A. «Buen margen» = igual o mejor que el margen del período (${pct(margen)}).`}
    >
      <ul className="grid gap-2 sm:grid-cols-2">
        {cuadros.map((c) => {
          const ventas = c.ps.reduce((a, p) => a + p.ventas, 0);
          const utilidad = c.ps.reduce((a, p) => a + p.utilidad, 0);
          return (
            <li key={c.nombre} className="rounded-xl border border-border p-3" style={c.alerta ? { background: 'var(--tb-warn-bg)' } : undefined}>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">{c.nombre}</h3>
                <span className="text-sm font-semibold tabular-nums">{num(c.ps.length)}</span>
              </div>
              <p className="text-[11px] text-muted-foreground">{c.regla}</p>
              <p className="mt-1.5 text-xs tabular-nums">
                {corta(ventas)} en ventas · {corta(utilidad)} de utilidad · margen {pct(ventas ? (utilidad / ventas) * 100 : 0)}
              </p>
              <p className="mt-1 text-xs font-medium">{c.accion}</p>
              {c.ps.length > 0 && (
                <p className="mt-1.5 truncate text-[11px] text-muted-foreground" title={c.ps.slice(0, 3).map((p) => p.nombre).join(' · ')}>
                  {c.ps.slice(0, 2).map((p) => p.nombre).join(' · ')}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

// ─── Los que subieron, los que bajaron y los que dejaron de venderse ─────────

function Movimiento({ data }: { data: TbProductos }) {
  if (!data.totales.ventas_ant) return null;
  const conCambio = data.productos.map((p) => ({ ...p, cambio: p.ventas - p.ventas_ant }));
  const suben = [...conCambio].sort((a, b) => b.cambio - a.cambio).filter((p) => p.cambio > 0).slice(0, 6);
  const bajan = [...conCambio].sort((a, b) => a.cambio - b.cambio).filter((p) => p.cambio < 0).slice(0, 6);
  const fila = (p: (typeof conCambio)[number]) => ({
    id: p.id,
    nombre: p.nombre,
    valor: p.cambio,
    sub: `${corta(p.ventas)} ahora · ${corta(p.ventas_ant)} antes · ${p.stock > 0 ? `${num(p.stock)} en existencia` : 'sin existencias'}`,
  });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Panel titulo="Los que más subieron" sub="Cambio en ventas frente al período anterior.">
        {suben.length ? <Divergentes filas={suben.map(fila)} /> : <Vacio>Ninguno subió</Vacio>}
      </Panel>
      <Panel titulo="Los que más bajaron" sub="Si está sin existencias, la caída es por agotado, no por demanda.">
        {bajan.length ? <Divergentes filas={bajan.map(fila)} /> : <Vacio>Ninguno bajó</Vacio>}
      </Panel>
      <Panel titulo="Dejaron de venderse" sub="Vendían el período anterior y en este no vendieron nada.">
        {data.desaparecidos.length ? (
          <ul className="divide-y divide-border">
            {data.desaparecidos.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm">{p.nombre}</div>
                  <div className="text-xs text-muted-foreground tabular-nums">vendía {corta(p.ventas_ant)}</div>
                </div>
                <span
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  style={p.stock > 0
                    ? { background: 'var(--tb-warn-bg)', color: 'var(--tb-warn)' }
                    : { background: 'var(--tb-bad-bg)', color: 'var(--tb-bad)' }}
                >
                  {p.stock > 0 ? `hay ${num(p.stock)}, no rota` : 'agotado'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Vacio>Todo lo que vendía sigue vendiendo</Vacio>
        )}
      </Panel>
    </div>
  );
}

// ─── Marcas y especie ────────────────────────────────────────────────────────

function Marcas({ data, className }: { data: TbProductos; className?: string }) {
  const ms = data.marcas.slice(0, 10);
  return (
    <Panel titulo="Las marcas que mueven la tienda" sub="Las 10 con más venta en el período." className={className}>
      <Filas
        filas={ms.map((m) => ({
          id: m.nombre,
          nombre: m.nombre,
          valor: m.ventas,
          texto: corta(m.ventas),
          extra: m.ventas_ant ? <Delta v={m.delta_pct} /> : undefined,
          sub: `margen ${pct(m.margen_pct)} · utilidad ${corta(m.utilidad)} · ${num(m.productos)} productos`,
        }))}
      />
    </Panel>
  );
}

function Especies({ data, className }: { data: TbProductos; className?: string }) {
  const colores: Record<string, string> = { Perro: 'var(--s1)', Gato: 'var(--s2)', 'Perro y gato': 'var(--s3)', Otros: 'var(--tb-prev)' };
  const parte = (campo: 'ventas' | 'utilidad') =>
    data.especies.map((e) => ({ nombre: e.nombre, valor: e[campo], color: colores[e.nombre] }));
  const perro = data.especies.find((e) => e.nombre === 'Perro');
  const gato = data.especies.find((e) => e.nombre === 'Gato');
  const m = (e?: { ventas: number; utilidad: number }) => (e && e.ventas ? (e.utilidad / e.ventas) * 100 : 0);
  return (
    <Panel titulo="Perro y gato" sub="Según la especie marcada en cada producto." className={className}>
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">Ventas</h3>
      <Segmentada partes={parte('ventas')} />
      <h3 className="mb-2 mt-5 text-xs font-medium text-muted-foreground">Utilidad</h3>
      <Segmentada partes={parte('utilidad')} />
      {perro && gato && (
        <Lectura className="mt-4">
          Perro deja margen de {pct(m(perro))} y gato de {pct(m(gato))}; en unidades, gato {num(gato.unidades)} y perro{' '}
          {num(perro.unidades)}.
        </Lectura>
      )}
    </Panel>
  );
}

// ─── Tendencia por categoría ─────────────────────────────────────────────────

function Tendencia({ data }: { data: TbProductos }) {
  const meses = [...new Set(data.tendencia.map((t) => t.mes))].sort();
  if (meses.length < 3) return null;
  const hoyMes = data.periodo.hasta.slice(0, 7);
  const cerrados = meses.filter((m) => m < hoyMes);
  const cats = data.categorias.filter((c) => c.ventas > 0).slice(0, 6).map((c) => c.nombre);
  return (
    <Panel
      titulo="Hacia dónde va cada categoría"
      sub={`Venta mensual de las 6 categorías principales desde ${mesCorto(meses[0])}. Cada una en su propia escala: mire la forma, no la altura. El último mes va en curso.`}
    >
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">
        {cats.map((cat) => {
          const serie = meses.map((mes) => ({
            mes,
            ventas: data.tendencia.find((t) => t.mes === mes && t.categoria === cat)?.ventas ?? 0,
          }));
          const tope = Math.max(...serie.map((s) => s.ventas), 1);
          const c = serie.filter((s) => cerrados.includes(s.mes));
          const ini = c.slice(0, 2).reduce((a, s) => a + s.ventas, 0) / 2;
          const fin = c.slice(-2).reduce((a, s) => a + s.ventas, 0) / 2;
          return (
            <div key={cat}>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="truncate text-sm font-medium">{titulo(cat)}</h3>
                {c.length >= 4 && ini > 0 && <Delta v={((fin - ini) / ini) * 100} />}
              </div>
              <div className="mt-2 flex h-16 items-end gap-1">
                {serie.map((s) => (
                  <div
                    key={s.mes}
                    title={`${mesCorto(s.mes)}: ${plata(s.ventas)}`}
                    className="flex-1 rounded-t"
                    style={{
                      height: `${Math.max((s.ventas / tope) * 100, 2)}%`,
                      background: 'var(--s1)',
                      opacity: s.mes >= hoyMes ? 0.45 : 1,
                    }}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between border-t border-[var(--tb-axis)] pt-1 text-[11px] text-muted-foreground">
                <span>{mesCorto(meses[0])}</span>
                <span className="tabular-nums">{c.length ? `${mesCorto(c[c.length - 1].mes)}: ${corta(c[c.length - 1].ventas)}` : ''}</span>
                <span>{mesCorto(meses[meses.length - 1])}</span>
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">
        El porcentaje compara el promedio de los dos últimos meses cerrados con el de los dos primeros.
      </p>
    </Panel>
  );
}

// ─── Inventario: lo que falta y lo que sobra ─────────────────────────────────

function Inventario({ data }: { data: TbProductos }) {
  const { agotados, quietos, valor_costo } = data.inventario;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel
        titulo={`Rotan y están en cero: ${num(agotados.n)} productos`}
        sub={`Se vendieron en 2 o más días distintos de los últimos 45 y hoy no hay existencias. Venían vendiendo ${corta(agotados.ventas_45 / 45)} por día entre todos.`}
      >
        {agotados.top.length ? (
          <ul className="divide-y divide-border">
            {agotados.top.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm">{p.nombre}</div>
                  <div className="text-xs text-muted-foreground">
                    {num(p.unidades_45)} unidades en {num(p.dias_venta_45)} días distintos · última venta hace {num(p.dias_sin_venta)} {p.dias_sin_venta === 1 ? 'día' : 'días'}
                  </div>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums">{corta(p.ventas_45)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Vacio>Nada de lo que rota está agotado.</Vacio>
        )}
        <Link href="/replenishment" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
          Armar el pedido en Reabastecimiento <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </Panel>
      <Panel
        titulo={`Plata quieta: ${corta(quietos.capital)}`}
        sub={`${num(quietos.n)} productos con existencias que no venden hace más de 90 días (o nunca han vendido). Es el ${pct(valor_costo ? (quietos.capital / valor_costo) * 100 : 0, 0)} del inventario a costo.`}
      >
        {quietos.top.length ? (
          <ul className="divide-y divide-border">
            {quietos.top.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm">{p.nombre}</div>
                  <div className="text-xs text-muted-foreground">
                    {num(p.stock)} en existencia · {p.dias_sin_venta === null ? 'nunca se ha vendido' : `${num(p.dias_sin_venta)} días sin venta`}
                  </div>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums">{corta(p.capital)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Vacio>Todo lo que hay en estante se ha vendido en los últimos 90 días.</Vacio>
        )}
        <Link href="/intelligence" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
          Ver la lista completa en Inteligencia <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </Panel>
    </div>
  );
}

// ─── Tabla de productos ──────────────────────────────────────────────────────

type Orden = 'ventas' | 'utilidad' | 'unidades' | 'margen_pct';
const ORDENES: { id: Orden; nombre: string }[] = [
  { id: 'ventas', nombre: 'Ventas' },
  { id: 'utilidad', nombre: 'Utilidad' },
  { id: 'unidades', nombre: 'Unidades' },
  { id: 'margen_pct', nombre: 'Margen' },
];

function Tabla({ data, clase }: { data: TbProductos; clase: Map<string, 'A' | 'B' | 'C'> }) {
  const [orden, setOrden] = useState<Orden>('ventas');
  const [texto, setTexto] = useState('');
  const [ver, setVer] = useState(15);
  const filas = useMemo(() => {
    const limpio = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const palabras = limpio(texto).split(/\s+/).filter(Boolean);
    return data.productos
      .filter((p) => {
        const donde = limpio(`${p.nombre} ${p.categoria} ${p.marca} ${p.sku ?? ''}`);
        return palabras.every((w) => donde.includes(w));
      })
      .sort((a, b) => b[orden] - a[orden]);
  }, [data.productos, orden, texto]);
  const th = (o: Orden, extra = '') => (
    <th className={cn('pb-2 pr-3 text-right font-medium', extra)}>
      <button type="button" onClick={() => setOrden(o)} className={cn('hover:text-foreground', orden === o && 'font-semibold text-foreground underline underline-offset-4')}>
        {ORDENES.find((x) => x.id === o)?.nombre}
      </button>
    </th>
  );
  return (
    <Panel
      titulo="Todos los productos vendidos"
      sub={`${num(filas.length)} productos. Toque el título de una columna para ordenar.`}
      derecha={
        <label className="relative block w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            value={texto}
            onChange={(e) => { setTexto(e.target.value); setVer(15); }}
            placeholder="Buscar producto, marca o categoría"
            aria-label="Buscar producto"
            className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="pb-2 pr-3 font-medium">Producto</th>
              {th('ventas')}
              <th className="hidden pb-2 pr-3 text-right font-medium sm:table-cell">vs. anterior</th>
              {th('unidades', 'hidden sm:table-cell')}
              {th('margen_pct', 'hidden md:table-cell')}
              {th('utilidad')}
              <th className="hidden pb-2 text-right font-medium md:table-cell">Existencia</th>
            </tr>
          </thead>
          <tbody>
            {filas.slice(0, ver).map((p: TbProducto) => (
              <tr key={p.id} className="border-b border-border/60 last:border-0">
                <td className="max-w-[14rem] py-2 pr-3 sm:max-w-xs">
                  <div className="truncate font-medium" title={p.nombre}>{p.nombre}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    Clase {clase.get(p.id)} · {titulo(p.categoria)} · {p.marca}
                  </div>
                </td>
                <td className="py-2 pr-3 text-right font-semibold tabular-nums">{corta(p.ventas)}</td>
                <td className="hidden py-2 pr-3 text-right sm:table-cell">
                  {p.ventas_ant ? <Delta v={((p.ventas - p.ventas_ant) / p.ventas_ant) * 100} /> : <span className="text-xs text-muted-foreground">no vendía</span>}
                </td>
                <td className="hidden py-2 pr-3 text-right tabular-nums sm:table-cell">{num(p.unidades)}</td>
                <td className="hidden py-2 pr-3 text-right tabular-nums md:table-cell">{pct(p.margen_pct)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{corta(p.utilidad)}</td>
                <td className="hidden py-2 text-right tabular-nums md:table-cell">
                  {p.stock > 0 ? num(p.stock) : <span className="font-semibold" style={{ color: 'var(--tb-bad)' }}>0</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!filas.length && <Vacio>Ningún producto coincide con «{texto}»</Vacio>}
      {filas.length > ver && (
        <button type="button" onClick={() => setVer((v) => v + 30)} className="mt-3 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
          Ver 30 más
        </button>
      )}
      <div className="mt-3">
        <Link href="/below-cost" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
          Ver las líneas vendidas por debajo del costo <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
    </Panel>
  );
}
