'use client';

/** Favoritos (31-dic-2026): qué están guardando los clientes, para saber qué traer. */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Heart } from 'lucide-react';
import { favoritos, type ProductoFavorito } from '@/lib/api';
import { usePuede } from '@/lib/auth-store';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

function Quienes({ id }: { id: string }) {
  const { data, isError } = useQuery({ queryKey: ['favoritos-quienes', id], queryFn: () => favoritos.quienes(id) });
  if (isError) return <p className="border-t border-border p-4 text-sm text-rose-700">No se pudo cargar la lista de clientes.</p>;
  if (!data) return <p className="border-t border-border p-4 text-sm text-muted-foreground">Cargando…</p>;
  return (
    <ul className="divide-y divide-border border-t border-border px-4">
      {data.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
          <span className="font-medium">{c.nombre}</span>
          <span className="text-muted-foreground">
            {c.telefono ?? 'Sin teléfono'} · lo guardó el {formatDate(c.guardado)} · {c.con_avisos ? 'le avisa la app' : 'sin avisos'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Fila({ p, verClientes }: { p: ProductoFavorito; verClientes: boolean }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-4 p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {p.imagen ? <img src={p.imagen} alt="" className="h-14 w-14 shrink-0 rounded-lg bg-white object-contain" /> : <span className="h-14 w-14 shrink-0 rounded-lg bg-muted" />}
        <div className="min-w-[200px] flex-1">
          <p className="font-semibold">{p.nombre}</p>
          <p className="text-sm text-muted-foreground">
            {formatCurrency(p.precio)} · {p.vendidos_90d.toLocaleString('es-CO')} vendidos en 90 días
          </p>
        </div>
        {!p.publicado && <Badge className="bg-muted text-muted-foreground">Sin publicar</Badge>}
        <Badge className={p.stock > 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}>{p.stock > 0 ? `Hay ${p.stock}` : 'Agotado'}</Badge>
        {verClientes ? (
          <Button variant="outline" size="sm" aria-expanded={abierta} onClick={() => setAbierta((v) => !v)}>
            {p.clientes} {p.clientes === 1 ? 'cliente' : 'clientes'}
            <ChevronDown className={`h-4 w-4 transition-transform ${abierta ? 'rotate-180' : ''}`} />
          </Button>
        ) : (
          <span className="text-sm font-semibold">{p.clientes} {p.clientes === 1 ? 'cliente' : 'clientes'}</span>
        )}
      </div>
      {abierta && <Quienes id={p.id} />}
    </Card>
  );
}

export default function FavoritosPage() {
  const verClientes = usePuede()('customers:read');
  const [soloAgotados, setSoloAgotados] = useState(false);
  const { data, isError, refetch } = useQuery({ queryKey: ['favoritos-ranking'], queryFn: favoritos.ranking });
  const agotados = data?.productos.filter((p) => p.stock <= 0) ?? [];
  const lista = soloAgotados ? agotados : data?.productos ?? [];
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header>
        <h1 className="flex items-center gap-2 font-display text-2xl font-bold"><Heart className="h-6 w-6 text-brand-600" /> Favoritos de los clientes</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Lo que guardan con el corazón en su cuenta (portal y apps). Lo agotado que varios guardaron es lo primero que conviene traer.
          Los corazones de la web sin cuenta quedan en el navegador de cada persona y aquí no salen.
        </p>
        {data && data.guardados > 0 && (
          <p className="mt-2 text-sm">
            <b>{data.clientes}</b> {data.clientes === 1 ? 'cliente tiene' : 'clientes tienen'} <b>{data.guardados}</b> guardados; <b>{data.con_avisos}</b> {data.con_avisos === 1 ? 'pidió' : 'pidieron'} que les avisemos.
          </p>
        )}
      </header>

      {isError && <Card className="p-6 text-center"><p className="mb-3">No se pudieron cargar los favoritos.</p><Button onClick={() => refetch()}>Reintentar</Button></Card>}
      {!data && !isError && <p className="text-sm text-muted-foreground">Cargando…</p>}
      {data && data.productos.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">Todavía nadie guarda favoritos en su cuenta. Cuando alguien toque un corazón, el producto sale aquí.</Card>
      )}
      {data && data.productos.length > 0 && (
        <>
          <div className="flex gap-2" role="group" aria-label="Filtrar">
            <Button size="sm" variant={soloAgotados ? 'outline' : 'default'} aria-pressed={!soloAgotados} onClick={() => setSoloAgotados(false)}>Todos ({data.productos.length})</Button>
            <Button size="sm" variant={soloAgotados ? 'default' : 'outline'} aria-pressed={soloAgotados} onClick={() => setSoloAgotados(true)}>Agotados ({agotados.length})</Button>
          </div>
          {lista.length === 0 && <p className="text-sm text-muted-foreground">Todo lo que guardaron está en existencias.</p>}
          <div className="space-y-3">{lista.map((p) => <Fila key={p.id} p={p} verClientes={verClientes} />)}</div>
        </>
      )}
    </div>
  );
}
