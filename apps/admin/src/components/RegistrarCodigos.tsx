'use client';
// Registrar códigos de barras de todo el catálogo, con la cámara del celular o la pistola.
// Dos formas de trabajar:
//  · "Código primero": tomo un producto de la estantería, lo leo; si es nuevo, busco cuál es.
//  · "Uno por uno": el sistema me pone delante cada producto con stock que aún no tiene código.
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ScanLine, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, inventory, products, type Product } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Escaner, BotonCamara } from '@/components/Escaner';
import { AsociarCodigo } from '@/components/CodigosBarras';

function CampoPistola({ onLeer, placeholder, deshabilitado }: { onLeer: (c: string) => void; placeholder: string; deshabilitado?: boolean }) {
  const [v, setV] = useState('');
  const [camara, setCamara] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <ScanLine className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-brand-500" />
          <input
            autoFocus
            autoComplete="off"
            inputMode="numeric"
            value={v}
            disabled={deshabilitado}
            onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !v.trim()) return;
              e.preventDefault();
              onLeer(v.trim());
              setV('');
            }}
            placeholder={placeholder}
            className="w-full h-12 pl-10 pr-3 rounded-lg border-2 border-brand-300 bg-brand-50/30 text-base focus:outline-none focus:ring-2 focus:ring-brand-400"
          />
        </div>
        <BotonCamara abierta={camara} onClick={() => setCamara((c) => !c)} className="h-12" />
      </div>
      {camara && <Escaner alCerrar={() => setCamara(false)} alLeer={onLeer} />}
    </div>
  );
}

export function RegistrarCodigos() {
  const qc = useQueryClient();
  const [modo, setModo] = useState<'codigo' | 'producto'>('codigo');
  const [hechos, setHechos] = useState(0);

  // Avance: cuántos productos con stock faltan por código.
  const { data: conStock } = useQuery({ queryKey: ['codigos-avance', 'todos'], queryFn: () => inventory.list({ only_in_stock: true, page_size: 1 }) });
  const { data: faltan } = useQuery({ queryKey: ['codigos-avance', 'faltan', hechos], queryFn: () => inventory.list({ only_in_stock: true, without_barcode: true, page_size: 1 }) });
  const total = conStock?.total ?? 0;
  const listos = total - (faltan?.total ?? total);
  const pct = total ? Math.round((listos / total) * 100) : 0;
  const unoMas = () => { setHechos((h) => h + 1); qc.invalidateQueries({ queryKey: ['inventory-stock'] }); };

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-semibold flex items-center gap-2"><ScanLine className="w-5 h-5 text-brand-600" /> Registrar códigos de barras</h2>
          <span className="text-sm text-muted-foreground">{listos} de {total} productos con stock tienen código ({pct}%)</span>
        </div>
        <div className="h-2 rounded-full bg-muted overflow-hidden"><div className="h-full bg-brand-500 transition-[width] duration-500" style={{ width: `${pct}%` }} /></div>
        <div className="flex gap-1 pt-1" role="tablist">
          {([['codigo', 'Código primero'], ['producto', 'Uno por uno']] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={modo === id} onClick={() => setModo(id)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium ${modo === id ? 'bg-brand-500 text-white' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>{label}</button>
          ))}
        </div>
      </Card>
      {modo === 'codigo' ? <CodigoPrimero onListo={unoMas} /> : <UnoPorUno onListo={unoMas} />}
    </div>
  );
}

// Leo el empaque: si ya está, digo de quién es; si no, busco el producto y lo asocio.
function CodigoPrimero({ onListo }: { onListo: () => void }) {
  const [sinAsociar, setSinAsociar] = useState<string | null>(null);
  const [ultimo, setUltimo] = useState<{ codigo: string; producto: Product; nuevo: boolean } | null>(null);
  const leer = (codigo: string) => {
    products.byBarcode(codigo)
      .then((p) => { setSinAsociar(null); setUltimo({ codigo, producto: p, nuevo: false }); })
      .catch((e) => { if (e instanceof ApiError && e.status === 404) setSinAsociar(codigo); else toast.error((e as Error).message); });
  };
  return (
    <Card className="p-4 space-y-3">
      <p className="text-sm text-muted-foreground">Toma un producto, lee su código. Si ya está registrado te digo cuál es; si no, lo buscas por nombre y queda asociado.</p>
      <CampoPistola onLeer={leer} placeholder="Pasa la pistola o abre la cámara" />
      {sinAsociar && (
        <AsociarCodigo key={sinAsociar} codigo={sinAsociar} onCancelar={() => setSinAsociar(null)}
          onAsociado={(p) => { setUltimo({ codigo: sinAsociar, producto: p, nuevo: true }); setSinAsociar(null); onListo(); }} />
      )}
      {ultimo && !sinAsociar && (
        <div className={`rounded-xl border-2 p-3 flex items-center gap-3 ${ultimo.nuevo ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40' : 'border-sky-200 bg-sky-50 dark:bg-sky-950/40'}`}>
          {ultimo.producto.primary_image_url
            ? <img src={ultimo.producto.primary_image_url} alt="" className="w-14 h-14 rounded object-cover shrink-0" />
            : <div className="w-14 h-14 rounded bg-muted shrink-0" />}
          <div className="min-w-0">
            <div className="text-xs font-medium">{ultimo.nuevo ? 'Asociado ahora' : 'Ya estaba registrado'} · <span className="font-mono">{ultimo.codigo}</span></div>
            <div className="font-semibold truncate">{ultimo.producto.name}</div>
            <div className="text-xs text-muted-foreground font-mono">{ultimo.producto.sku} · stock {ultimo.producto.stock_qty}</div>
          </div>
          {ultimo.nuevo && <CheckCircle2 className="w-6 h-6 text-emerald-600 ml-auto shrink-0" />}
        </div>
      )}
    </Card>
  );
}

// El sistema me pone delante cada producto con stock sin código, de más unidades a menos.
function UnoPorUno({ onListo }: { onListo: () => void }) {
  const [saltados, setSaltados] = useState<string[]>([]);
  const { data, refetch, isFetching } = useQuery({
    queryKey: ['codigos-uno-por-uno'],
    queryFn: () => inventory.list({ only_in_stock: true, without_barcode: true, sort_by: 'quantity', sort_dir: 'desc', page_size: 100 }),
  });
  const actual = data?.items.find((r) => !saltados.includes(r.product_id));
  const guardar = useMutation({
    mutationFn: (codigo: string) => products.addBarcode(actual!.product_id, codigo),
    onSuccess: (r) => { toast.success(`${r.code} → ${actual?.name}`); onListo(); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!data) return <Card className="p-6 text-center text-sm text-muted-foreground">Cargando…</Card>;
  if (!actual) {
    return (
      <Card className="p-6 text-center space-y-2">
        <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-600" />
        <p className="font-semibold">{saltados.length ? 'Solo quedan los que saltaste' : 'Todos los productos con stock tienen código'}</p>
        {!!saltados.length && <button className="text-sm text-brand-700 underline" onClick={() => setSaltados([])}>Volver a mostrarlos ({saltados.length})</button>}
      </Card>
    );
  }
  return (
    <Card className="p-4 space-y-3">
      <div className="rounded-xl border-2 border-brand-200 bg-brand-50/40 p-4">
        <div className="text-xs text-muted-foreground">{actual.category_name ?? 'Sin categoría'} · {actual.quantity} en stock</div>
        <div className="text-lg font-semibold leading-tight">{actual.name}</div>
        <div className="text-xs font-mono text-muted-foreground">{actual.sku}</div>
      </div>
      <CampoPistola onLeer={(c) => !guardar.isPending && !isFetching && guardar.mutate(c)} deshabilitado={guardar.isPending}
        placeholder="Lee el código de este producto" />
      <div className="flex justify-between items-center text-sm">
        <span className="text-muted-foreground">Faltan {(data.total ?? 0) - saltados.length} por registrar</span>
        <button onClick={() => setSaltados((s) => [...s, actual.product_id])} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
          <SkipForward className="w-4 h-4" /> No lo encuentro, saltar
        </button>
      </div>
    </Card>
  );
}
