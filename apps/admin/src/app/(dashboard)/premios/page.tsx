'use client';

/** Premios por puntos (29-dic-2026): lo que hay que entregar y la escala de la campaña. */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Gift, MessageCircle } from 'lucide-react';
import { premios, type NivelAdmin, type ReclamoPremio } from '@/lib/api';
import { usePuede } from '@/lib/auth-store';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const ESTADO: Record<ReclamoPremio['estado'], string> = {
  pendiente: 'Por entregar', entregado: 'Entregado', cancelado: 'Cancelado', vencido: 'Venció sin recoger',
};

function Foto({ src }: { src: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" className="h-14 w-14 shrink-0 rounded-lg bg-white object-contain" /> : <span className="h-14 w-14 shrink-0 rounded-lg bg-muted" />;
}

function Reclamo({ r }: { r: ReclamoPremio }) {
  const qc = useQueryClient();
  const [seguro, setSeguro] = useState(false);
  const opciones = {
    onSettled: () => qc.invalidateQueries({ queryKey: ['premios-reclamos'] }),
    onError: (e: Error) => toast.error(e.message),
  };
  const entregar = useMutation({ mutationFn: () => premios.entregar(r.id), onSuccess: () => toast.success('Premio entregado'), ...opciones });
  const cancelar = useMutation({ mutationFn: () => premios.cancelar(r.id), onSuccess: () => toast.success('Cancelado: volvieron los puntos y el inventario'), ...opciones });
  const tel = (r.telefono ?? '').replace(/\D/g, '');
  const pendiente = r.estado === 'pendiente';
  return (
    <Card className="flex flex-wrap items-center gap-4 p-4">
      <Foto src={r.imagen} />
      <div className="min-w-[200px] flex-1">
        <p className="font-semibold">{r.producto}</p>
        <p className="text-sm text-muted-foreground">{r.cliente} · {r.puntos} puntos · código <b className="font-mono text-foreground">{r.codigo}</b></p>
        <p className="text-xs text-muted-foreground">
          {pendiente
            ? `${r.entrega === 'tienda' ? 'Lo recoge en la tienda' : 'Llévaselo con su próximo pedido'} · hasta el ${formatDate(r.vence)}`
            : `${ESTADO[r.estado]}${r.cerrado ? ` el ${formatDate(r.cerrado)}` : ''}`}
        </p>
      </div>
      {pendiente && (
        <div className="flex flex-wrap gap-2">
          {tel.length >= 10 && (
            <a href={`https://wa.me/${tel.length === 10 ? `57${tel}` : tel}?text=${encodeURIComponent(`¡Hola! 🐾 Tu premio de Puntos Bigotes está listo: ${r.producto}. Tu código es ${r.codigo}.`)}`} target="_blank" rel="noopener noreferrer">
              <Button variant="outline" size="sm"><MessageCircle className="h-4 w-4" /> Escribirle</Button>
            </a>
          )}
          <Button variant="outline" size="sm" disabled={cancelar.isPending} onClick={() => (seguro ? cancelar.mutate() : setSeguro(true))} className={seguro ? 'border-rose-300 text-rose-700' : ''}>
            {seguro ? 'Sí, cancelar y devolver puntos' : 'Cancelar'}
          </Button>
          <Button size="sm" disabled={entregar.isPending} onClick={() => entregar.mutate()}>Entregar</Button>
        </div>
      )}
    </Card>
  );
}

function Nivel({ nivel }: { nivel: NivelAdmin }) {
  const qc = useQueryClient();
  const [f, setF] = useState(nivel);
  useEffect(() => setF(nivel), [nivel]);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['premios-niveles'] });
  const guardar = useMutation({
    mutationFn: () => premios.editarNivel(nivel.id, { nombre: f.nombre, puntos: f.puntos, precio_min: f.precio_min, precio_max: f.precio_max, activo: f.activo }),
    onSuccess: () => { toast.success('Escala guardada: ya se ve en la web y las apps'); refrescar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const excluir = useMutation({
    mutationFn: (p: { id: string; excluido: boolean }) => premios.excluir(nivel.id, p.id, p.excluido),
    onError: (e: Error) => toast.error(e.message),
    onSettled: refrescar,
  });
  const usados = nivel.productos.filter((p) => !p.excluido);
  const costo = usados.length ? Math.max(...usados.map((p) => p.costo)) : 0;
  const cambio = (['nombre', 'puntos', 'precio_min', 'precio_max', 'activo'] as const).some((k) => f[k] !== nivel[k]);
  const numero = (k: 'puntos' | 'precio_min' | 'precio_max', etiqueta: string) => (
    <label className="text-xs font-medium text-muted-foreground">{etiqueta}
      <Input type="number" min={0} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} className="mt-1" />
    </label>
  );
  return (
    <Card className="space-y-4 p-5">
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-xs font-medium text-muted-foreground">Nombre
          <Input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} className="mt-1" />
        </label>
        {numero('puntos', 'Puntos')}
        {numero('precio_min', 'Snacks desde ($)')}
        {numero('precio_max', 'hasta ($)')}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          El cliente compra {formatCurrency(nivel.puntos * 1000)}
          {costo > 0 && <> y te cuesta máximo {formatCurrency(costo)} (<b className="text-foreground">{((costo / (nivel.puntos * 1000)) * 100).toFixed(1).replace('.', ',')} %</b> de lo que compró)</>}.
        </p>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /> Activo</label>
          <Button size="sm" disabled={!cambio || guardar.isPending} onClick={() => guardar.mutate()}>Guardar</Button>
        </div>
      </div>
      {nivel.productos.length === 0 ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No hay snacks con existencias en este rango. El cliente ve «Estamos reponiendo los premios de este nivel».</p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {nivel.productos.map((p) => (
            <li key={p.id} className={`flex items-center gap-3 rounded-lg border border-border p-2 ${p.excluido ? 'opacity-50' : ''}`}>
              <Foto src={p.imagen} />
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate font-medium">{p.nombre}</p>
                <p className="text-xs text-muted-foreground">Vende {formatCurrency(p.precio)} · cuesta {formatCurrency(p.costo)} · hay {p.stock}</p>
              </div>
              <button type="button" onClick={() => excluir.mutate({ id: p.id, excluido: !p.excluido })} className="shrink-0 px-2 py-1 text-xs font-semibold text-brand-700 underline underline-offset-2">
                {p.excluido ? 'Volver a ofrecer' : 'No ofrecer'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function PremiosPage() {
  const jefe = usePuede()('catalog:write');
  const { data } = useQuery({ queryKey: ['premios-reclamos'], queryFn: premios.reclamos, refetchInterval: 60_000 });
  const { data: niveles } = useQuery({ queryKey: ['premios-niveles'], queryFn: premios.niveles, enabled: jefe });
  const pendientes = data?.items.filter((r) => r.estado === 'pendiente') ?? [];
  const cerrados = data?.items.filter((r) => r.estado !== 'pendiente') ?? [];
  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6">
      <header>
        <h1 className="flex items-center gap-2 font-display text-2xl font-bold"><Gift className="h-6 w-6 text-brand-600" /> Premios por puntos</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          1 punto por cada $1.000, en el mostrador, la web y las apps. El snack sale del inventario cuando lo reclaman; si se cancela o nadie lo recoge en 30 días, vuelve solo.
        </p>
        {data && jefe && <p className="mt-2 text-sm">Últimos 30 días: <b>{data.entregados_30d}</b> entregados, con un costo de <b>{formatCurrency(data.costo_30d)}</b> (queda en Gastos como Fidelización).</p>}
      </header>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">Por entregar {pendientes.length > 0 && <Badge>{pendientes.length}</Badge>}</h2>
        {data && pendientes.length === 0 && <p className="text-sm text-muted-foreground">Nadie tiene premios por recibir. Cuando alguien reclame uno, sale aquí, en el Punto de Venta y en su pedido.</p>}
        {pendientes.map((r) => <Reclamo key={r.id} r={r} />)}
      </section>

      {jefe && niveles && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">La escala</h2>
          <p className="text-sm text-muted-foreground">Cada nivel ofrece solo los snacks con foto y existencias de su rango de precio.</p>
          {niveles.map((x) => <Nivel key={x.id} nivel={x} />)}
        </section>
      )}

      {cerrados.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Anteriores</h2>
          {cerrados.map((r) => <Reclamo key={r.id} r={r} />)}
        </section>
      )}
    </div>
  );
}
