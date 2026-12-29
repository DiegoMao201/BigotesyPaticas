'use client';

/**
 * Analítica ejecutiva: siete pestañas, cada una con su propia consulta
 * (`/v1/analytics/tablero/<pestaña>`), que solo se pide cuando se abre.
 * Los cálculos viven en la API (app/services/tablero.py); aquí solo se dibuja.
 */

import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Activity, BarChart3, DollarSign, Package, RefreshCw, Search, Smartphone, TrendingUp, Users } from 'lucide-react';
import { finance, tablero, type TbPestana } from '@/lib/api';
import { cn } from '@/lib/utils';
import { DateRangePicker, defaultDateRange, type DateRange } from '@/components/analytics/DateRangePicker';
import { Cargando, fechaCorta, fechaLarga } from '@/components/analytics/tablero/base';
import { ResumenTab } from '@/components/analytics/tablero/Resumen';
import { VentasTab } from '@/components/analytics/tablero/Ventas';
import { ClientesTab } from '@/components/analytics/tablero/Clientes';
import { ProductosTab } from '@/components/analytics/tablero/Productos';
import { RentabilidadTab } from '@/components/analytics/tablero/Rentabilidad';
import { AppTab } from '@/components/analytics/tablero/App';
import { GoogleTab } from '@/components/analytics/tablero/Google';

const PESTANAS: { id: TbPestana; nombre: string; Icono: typeof Activity; pregunta: string }[] = [
  { id: 'resumen', nombre: 'Resumen', Icono: Activity, pregunta: '¿Crecemos, nos estancamos o caemos?' },
  { id: 'ventas', nombre: 'Ventas', Icono: TrendingUp, pregunta: '¿Cuándo, cuánto y cómo se vende?' },
  { id: 'clientes', nombre: 'Clientes', Icono: Users, pregunta: '¿Llegan, vuelven o se van?' },
  { id: 'productos', nombre: 'Productos', Icono: Package, pregunta: '¿Qué deja plata, qué falta y qué sobra?' },
  { id: 'rentabilidad', nombre: 'Rentabilidad', Icono: DollarSign, pregunta: '¿Cuánto queda después de pagar todo?' },
  { id: 'google', nombre: 'Google', Icono: Search, pregunta: '¿Nos encuentran en Google y qué hacen después?' },
  { id: 'app', nombre: 'App', Icono: Smartphone, pregunta: '¿Quién abre la app, cuándo y qué hace en ella?' },
];

const MINUTOS_2 = 2 * 60_000;

export default function AnalyticsPage() {
  const [tab, setTab] = useState<TbPestana>('resumen');
  const [range, setRange] = useState<DateRange>(defaultDateRange);

  // La pestaña vive en la URL (?tab=) para poder compartir o recargar sin perderla.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (PESTANAS.some((p) => p.id === t)) setTab(t as TbPestana);
  }, []);
  const irA = (t: TbPestana) => {
    setTab(t);
    window.history.replaceState(null, '', `?tab=${t}`);
    window.scrollTo({ top: 0 });
  };

  const comun = { staleTime: MINUTOS_2, placeholderData: keepPreviousData } as const;
  const clave = [range.start, range.end];
  const resumen = useQuery({ queryKey: ['tb-resumen', ...clave], queryFn: () => tablero.resumen(range), enabled: tab === 'resumen', ...comun });
  const ventas = useQuery({ queryKey: ['tb-ventas', ...clave], queryFn: () => tablero.ventas(range), enabled: tab === 'ventas', ...comun });
  const clientes = useQuery({ queryKey: ['tb-clientes', ...clave], queryFn: () => tablero.clientes(range), enabled: tab === 'clientes', ...comun });
  const productos = useQuery({ queryKey: ['tb-productos', ...clave], queryFn: () => tablero.productos(range), enabled: tab === 'productos', ...comun });
  const renta = useQuery({ queryKey: ['tb-rentabilidad', ...clave], queryFn: () => tablero.rentabilidad(range), enabled: tab === 'rentabilidad', ...comun });
  const app = useQuery({ queryKey: ['tb-app', ...clave], queryFn: () => tablero.app(range), enabled: tab === 'app', ...comun });
  const google = useQuery({ queryKey: ['tb-google', ...clave], queryFn: () => tablero.google(range), enabled: tab === 'google', ...comun });
  const estados = useQuery({ queryKey: ['finance-estados', ...clave], queryFn: () => finance.estados(range), enabled: tab === 'rentabilidad', ...comun });
  const datafono = useQuery({ queryKey: ['datafono-impact', ...clave], queryFn: () => finance.datafonoImpact(range), enabled: tab === 'rentabilidad', ...comun });

  const activas: Record<TbPestana, UseQueryResult<unknown>[]> = {
    resumen: [resumen], ventas: [ventas], clientes: [clientes], productos: [productos], rentabilidad: [renta, estados], app: [app], google: [google],
  };
  const qs = activas[tab];
  const cargando = qs.some((q) => q.isLoading);
  const refrescando = qs.some((q) => q.isFetching);
  const error = qs.find((q) => q.isError)?.error;
  const actual = PESTANAS.find((p) => p.id === tab)!;

  return (
    <div className="tablero space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 font-display text-2xl font-bold">
            <BarChart3 className="h-6 w-6 shrink-0 text-brand-600" aria-hidden /> Analítica ejecutiva
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {actual.pregunta} · {range.label}
            {range.start !== range.end ? ` (${fechaCorta(range.start)} – ${fechaLarga(range.end)})` : ` (${fechaLarga(range.start)})`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DateRangePicker value={range} onChange={setRange} />
          <button
            type="button"
            onClick={() => qs.forEach((q) => q.refetch())}
            aria-label="Actualizar"
            className="rounded-lg border border-border bg-card p-2 hover:bg-muted/60"
          >
            <RefreshCw className={cn('h-4 w-4', refrescando && 'animate-spin')} aria-hidden />
          </button>
        </div>
      </div>

      <nav
        aria-label="Secciones de la analítica"
        className="sticky top-[45px] z-20 -mx-3 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-3 backdrop-blur sm:-mx-6 sm:px-6 lg:top-0"
      >
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => irA(p.id)}
            aria-current={tab === p.id ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors sm:px-4',
              tab === p.id
                ? 'border-brand-600 text-brand-700 dark:text-brand-300'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <p.Icono className="h-4 w-4" aria-hidden /> {p.nombre}
          </button>
        ))}
      </nav>

      {error ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center">
          <p className="font-semibold">No se pudo cargar esta sección</p>
          <p className="mt-1 text-sm text-muted-foreground">{String((error as Error).message ?? error)}</p>
          <button type="button" onClick={() => qs.forEach((q) => q.refetch())} className="mt-4 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white">
            Reintentar
          </button>
        </div>
      ) : cargando ? (
        <Cargando />
      ) : (
        // Al cambiar de fechas se deja lo anterior a media luz en vez de saltar a un esqueleto.
        <div className={cn('transition-opacity', refrescando && 'opacity-60')}>
          {tab === 'resumen' && resumen.data && <ResumenTab data={resumen.data} irA={irA} />}
          {tab === 'ventas' && ventas.data && <VentasTab data={ventas.data} />}
          {tab === 'clientes' && clientes.data && <ClientesTab data={clientes.data} />}
          {tab === 'productos' && productos.data && <ProductosTab data={productos.data} />}
          {tab === 'google' && google.data && <GoogleTab data={google.data} />}
          {tab === 'app' && app.data && <AppTab data={app.data} />}
          {tab === 'rentabilidad' && renta.data && estados.data && (
            <RentabilidadTab data={renta.data} estados={estados.data} datafono={datafono.data} />
          )}
        </div>
      )}
    </div>
  );
}
