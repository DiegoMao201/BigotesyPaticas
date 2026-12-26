'use client';

import { useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link2, Search, ScanLine, X } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, products, type Product } from '@/lib/api';
import { Escaner, BotonCamara } from '@/components/Escaner';
import { usePuede } from '@/lib/auth-store';
// Códigos de barras del producto: se pasa la pistola una vez y queda guardado.
// Va fuera del <form> del producto: la pistola termina con Enter y ahí guardaría
// la ficha entera.
const ORIGEN: Record<string, string> = { lector: 'lector', xml: 'factura', ficha: 'ficha' };

// Asocia el código; si ya es de otro producto, quien puede corregir (catalog:write)
// decide si estaba mal y lo pasa a este. 26-dic-2026: el QR de las bolsas BR For Cat
// quedó en un producto y los demás de la marca no se dejaban registrar.
export async function asociarOMover(productId: string, code: string, puedeMover: boolean) {
  try {
    return await products.addBarcode(productId, code);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) throw e;
    if (!puedeMover) throw new Error(`${e.message}. Si está mal, se corrige en Inventario → Registrar códigos → Corregir.`);
    if (!confirm(`${e.message}.\n\n¿Está mal? Aceptar lo pasa a este producto.`)) throw new Error('El código se dejó donde estaba');
    return products.moveBarcode(productId, code);
  }
}

export function CodigosBarras({ productId, autoFocus, onSaved }: { productId: string; autoFocus?: boolean; onSaved?: () => void }) {
  const qc = useQueryClient();
  const puedeQuitar = usePuede()('catalog:write'); // el colaborador agrega, no quita
  const [code, setCode] = useState('');
  const [camara, setCamara] = useState(false);
  const key = ['product-barcodes', productId];
  const { data: codigos } = useQuery({ queryKey: key, queryFn: () => products.barcodes(productId) });
  // las listas filtradas por "sin código" también cambian
  const refrescar = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['products'] });
    qc.invalidateQueries({ queryKey: ['inventory-stock'] });
  };
  const addMut = useMutation({
    mutationFn: (c: string) => asociarOMover(productId, c, puedeQuitar),
    onSuccess: (r) => {
      toast.success(`Código ${r.code} guardado`);
      setCode('');
      refrescar();
      onSaved?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const delMut = useMutation({
    mutationFn: (c: string) => products.deleteBarcode(productId, c),
    onSuccess: refrescar,
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="px-6 pt-6">
      <label className="text-xs font-medium mb-1 block">Código de barras</label>
      <div className="flex gap-2">
      <div className="relative flex-1">
        <ScanLine className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-500" />
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder="Pasa la pistola por el empaque y se guarda solo"
          value={code}
          disabled={addMut.isPending}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (code.trim()) addMut.mutate(code.trim());
          }}
          className="w-full pl-9 pr-3 h-9 rounded-lg border-2 border-brand-300 bg-brand-50/30 text-sm focus:outline-none focus:ring-2 focus:ring-brand-400 placeholder:text-brand-400"
        />
      </div>
      <BotonCamara abierta={camara} onClick={() => setCamara((c) => !c)} className="h-9" />
      </div>
      {camara && (
        <div className="mt-2">
          <Escaner alCerrar={() => setCamara(false)} alLeer={(c) => { if (!addMut.isPending) addMut.mutate(c); }} />
        </div>
      )}
      {!!codigos?.length && (
        <div className="flex flex-wrap gap-2 mt-2">
          {codigos.map((c) => (
            <span key={c.code} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 pl-2 pr-1 py-0.5 text-xs font-mono">
              {c.code}
              <span className="font-sans text-muted-foreground">· {ORIGEN[c.source] ?? c.source}</span>
              {puedeQuitar && <button
                type="button"
                aria-label={`Quitar ${c.code}`}
                onClick={() => confirm(`¿Quitar el código ${c.code}?`) && delMut.mutate(c.code)}
                className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Un código que nadie conoce todavía: se busca el producto y se toca. Desde ese
// momento la pistola o la cámara lo encuentran en el POS, el conteo y las compras.
// Prioriza los productos que aún no tienen código (los más probables).
// ─────────────────────────────────────────────────────────────────────────────
export function AsociarCodigo({ codigo, onAsociado, onCancelar, accion = 'Asociar', titulo, mover }: {
  codigo: string;
  titulo?: ReactNode;
  mover?: boolean; // el código ya es de otro producto y se corrige: pasa al que se toque
  onAsociado: (p: Product) => void;
  onCancelar: () => void;
  accion?: string;
}) {
  const qc = useQueryClient();
  const puedeMover = usePuede()('catalog:write');
  const [q, setQ] = useState('');
  const buscando = q.trim().length >= 2;
  const { data, isFetching } = useQuery({
    queryKey: ['asociar-codigo', q],
    queryFn: () => products.list({ q: q.trim(), page_size: 8 }),
    enabled: buscando,
  });
  const asociar = useMutation({
    mutationFn: async (p: Product) => { await (mover ? products.moveBarcode(p.id, codigo) : asociarOMover(p.id, codigo, puedeMover)); return p; },
    onSuccess: (p) => {
      toast.success(`${codigo} quedó ${mover ? 'en' : 'asociado a'} ${p.name}`);
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      qc.invalidateQueries({ queryKey: ['product-barcodes', p.id] });
      onAsociado(p);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="rounded-xl border-2 border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm">
          <span className="font-semibold">{titulo ?? <>El código <span className="font-mono">{codigo}</span> no está registrado.</>}</span>
          <span className="block text-xs text-muted-foreground">Busca el producto y tócalo: queda asociado para siempre.</span>
        </div>
        <button type="button" onClick={onCancelar} aria-label="Cancelar" className="p-1 rounded hover:bg-amber-100"><X className="w-4 h-4" /></button>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Nombre del producto, ej: churu atún"
          className="w-full pl-9 pr-3 h-10 rounded-lg border border-border bg-white dark:bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand-400"
        />
      </div>
      {buscando && (
        <div className="rounded-lg border border-border bg-white dark:bg-background divide-y divide-border max-h-72 overflow-y-auto">
          {isFetching && !data && <div className="px-3 py-2 text-sm text-muted-foreground">Buscando…</div>}
          {data && !data.items.length && <div className="px-3 py-2 text-sm text-muted-foreground">Nada con ese nombre.</div>}
          {data?.items.map((p) => (
            <button key={p.id} type="button" disabled={asociar.isPending} onClick={() => asociar.mutate(p)}
              className="w-full text-left px-3 py-2 flex items-center gap-3 hover:bg-brand-50 disabled:opacity-50">
              {p.primary_image_url
                ? <img src={p.primary_image_url} alt="" className="w-10 h-10 rounded object-cover shrink-0" />
                : <div className="w-10 h-10 rounded bg-muted shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className="block text-sm truncate">{p.name}</span>
                <span className="block text-xs text-muted-foreground font-mono">{p.sku} · stock {p.stock_qty}</span>
              </span>
              <span className="text-xs text-brand-700 font-medium inline-flex items-center gap-1 shrink-0"><Link2 className="w-3.5 h-3.5" />{accion}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
