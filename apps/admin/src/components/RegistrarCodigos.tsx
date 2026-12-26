'use client';
// Registrar códigos de barras de todo el catálogo, con la cámara del celular o la pistola.
// Dos formas de trabajar:
//  · "Código primero": tomo un producto de la estantería, lo leo; si es nuevo, busco cuál es.
//  · "Uno por uno": el sistema me pone delante cada producto con stock que aún no tiene código.
//  · "Corregir" (solo quien edita el catálogo): quitar o mover un código que quedó mal.
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ScanLine, SkipForward, Trash2, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, inventory, products, type Product } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Escaner, BotonCamara } from '@/components/Escaner';
import { AsociarCodigo, asociarOMover } from '@/components/CodigosBarras';
import { usePuede } from '@/lib/auth-store';

function CampoPistola({ onLeer, placeholder, deshabilitado, texto }: { onLeer: (c: string) => void; placeholder: string; deshabilitado?: boolean; texto?: boolean }) {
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
            inputMode={texto ? 'text' : 'numeric'}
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
  const puedeCorregir = usePuede()('catalog:write');
  const [modo, setModo] = useState<'codigo' | 'producto' | 'corregir'>('codigo');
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
          {([['codigo', 'Código primero'], ['producto', 'Uno por uno'], ['corregir', 'Corregir']] as const).filter(([id]) => id !== 'corregir' || puedeCorregir).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={modo === id} onClick={() => setModo(id)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium ${modo === id ? 'bg-brand-500 text-white' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>{label}</button>
          ))}
        </div>
      </Card>
      {modo === 'codigo' ? <CodigoPrimero onListo={unoMas} /> : modo === 'producto' ? <UnoPorUno onListo={unoMas} /> : <Corregir />}
    </div>
  );
}

// Leo el empaque: si ya está, digo de quién es; si no, busco el producto y lo asocio.
function CodigoPrimero({ onListo }: { onListo: () => void }) {
  const [sinAsociar, setSinAsociar] = useState<string | null>(null);
  const [ultimo, setUltimo] = useState<{ codigo: string; producto: Product; nuevo: boolean } | null>(null);
  const [corrigiendo, setCorrigiendo] = useState(false);
  const puedeCorregir = usePuede()('catalog:write');
  const leer = (codigo: string) => {
    products.byBarcode(codigo)
      .then((p) => { setSinAsociar(null); setCorrigiendo(false); setUltimo({ codigo, producto: p, nuevo: false }); })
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
          {!ultimo.nuevo && puedeCorregir && !corrigiendo && (
            <button type="button" onClick={() => setCorrigiendo(true)} className="ml-auto shrink-0 text-xs font-medium text-sky-800 underline">No es este producto</button>
          )}
        </div>
      )}
      {ultimo && corrigiendo && (
        <AsociarCodigo key={`corregir-${ultimo.codigo}`} codigo={ultimo.codigo} accion="Pasar aquí" mover
          titulo={<>Busca el producto correcto para <span className="font-mono">{ultimo.codigo}</span></>}
          onCancelar={() => setCorrigiendo(false)}
          onAsociado={(p) => { setUltimo({ codigo: ultimo.codigo, producto: p, nuevo: true }); setCorrigiendo(false); }} />
      )}
    </Card>
  );
}

// El sistema me pone delante cada producto con stock sin código, de más unidades a menos.
function UnoPorUno({ onListo }: { onListo: () => void }) {
  const [saltados, setSaltados] = useState<string[]>([]);
  const puedeMover = usePuede()('catalog:write');
  const { data, refetch, isFetching } = useQuery({
    queryKey: ['codigos-uno-por-uno'],
    queryFn: () => inventory.list({ only_in_stock: true, without_barcode: true, sort_by: 'quantity', sort_dir: 'desc', page_size: 100 }),
  });
  const actual = data?.items.find((r) => !saltados.includes(r.product_id));
  const guardar = useMutation({
    mutationFn: (codigo: string) => asociarOMover(actual!.product_id, codigo, puedeMover),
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

// Un código quedó mal (la cámara leyó el QR, la pistola leyó a medias, se asoció al
// producto equivocado). Sin buscar nada muestra los sospechosos: los que no son un
// código de barras de producto válido. Quitar lo deja libre para registrarlo bien.
function Corregir() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [mover, setMover] = useState<{ code: string; desde: string } | null>(null);
  const { data, isFetching } = useQuery({
    queryKey: ['codigos-revisar', q],
    queryFn: () => products.reviewBarcodes(q),
  });
  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['codigos-revisar'] });
    qc.invalidateQueries({ queryKey: ['codigos-avance'] });
    qc.invalidateQueries({ queryKey: ['product-barcodes'] });
    qc.invalidateQueries({ queryKey: ['inventory-stock'] });
    qc.invalidateQueries({ queryKey: ['products'] });
  };
  const quitar = useMutation({
    mutationFn: ({ productId, code }: { productId: string; code: string }) => products.deleteBarcode(productId, code),
    onSuccess: (_, v) => { toast.success(`Código ${v.code} quitado`); refrescar(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Card className="p-4 space-y-3">
      <p className="text-sm text-muted-foreground">Lee el código, escríbelo o busca el producto. Quitar deja el código libre para registrarlo en el producto correcto; Mover lo pasa de una vez.</p>
      <CampoPistola onLeer={setQ} placeholder="Código o nombre del producto" texto />
      {q && (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Buscando <span className="font-mono">{q}</span></span>
          <button type="button" className="text-brand-700 underline" onClick={() => setQ('')}>Ver los sospechosos</button>
        </div>
      )}
      {mover && (
        <AsociarCodigo key={`mover-${mover.code}`} codigo={mover.code} accion="Pasar aquí" mover
          titulo={<>¿A qué producto pertenece <span className="font-mono">{mover.code}</span>? (hoy está en {mover.desde})</>}
          onCancelar={() => setMover(null)} onAsociado={() => { setMover(null); refrescar(); }} />
      )}
      {!data && isFetching && <div className="text-sm text-muted-foreground">Cargando…</div>}
      {data && !data.length && (
        <div className="text-sm text-muted-foreground py-4 text-center">{q ? 'Ningún código ni producto coincide.' : 'No hay códigos sospechosos.'}</div>
      )}
      {!!data?.length && (
        <div className="rounded-lg border border-border divide-y divide-border">
          {!q && <div className="px-3 py-2 text-xs font-medium bg-amber-50 dark:bg-amber-950/40">{data.length} sospechosos: no son un código de barras de producto (QR, lectura a medias o código interno)</div>}
          {data.map((c) => (
            <div key={c.code} className="px-3 py-2 flex items-center gap-3 flex-wrap">
              <div className="min-w-0 flex-1">
                <div className="font-mono text-sm break-all">{c.code}{c.sospechoso && <span className="ml-2 font-sans text-[11px] rounded bg-amber-100 text-amber-800 px-1.5 py-0.5">revisar</span>}</div>
                <div className="text-xs text-muted-foreground truncate">{c.name} · <span className="font-mono">{c.sku}</span> · {new Date(c.created_at).toLocaleDateString('es-CO')}</div>
              </div>
              <button type="button" onClick={() => setMover({ code: c.code, desde: c.name })}
                className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-md border border-border hover:bg-muted">
                <Wrench className="w-3.5 h-3.5" /> Mover
              </button>
              <button type="button" disabled={quitar.isPending}
                onClick={() => confirm(`¿Quitar ${c.code} de ${c.name}?`) && quitar.mutate({ productId: c.product_id, code: c.code })}
                className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-md border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50">
                <Trash2 className="w-3.5 h-3.5" /> Quitar
              </button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
