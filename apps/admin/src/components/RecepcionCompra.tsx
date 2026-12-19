'use client';
// Recibir la mercancía de una compra contándola con el lector (19-dic-2026).
// La factura dice qué debió llegar; aquí se cuenta lo que de verdad llegó, producto por
// producto con la pistola o la cámara. Al confirmar entra al inventario lo contado y las
// diferencias quedan escritas en la compra para reclamarle al proveedor.
// Lo contado se guarda en el navegador: si el celular se bloquea, no se pierde.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Minus, PackageCheck, Plus, ScanLine } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, products, purchases, type PurchaseOut } from '@/lib/api';
import { useBorrador, descartarBorrador } from '@/lib/borradores';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogBody, DialogFooter } from '@/components/ui/dialog';
import { Escaner, BotonCamara } from '@/components/Escaner';
import { AsociarCodigo } from '@/components/CodigosBarras';

const esperadas = (it: PurchaseOut['items'][number]) => it.quantity * Math.max(1, it.factor_pack || 1);

export function RecepcionCompra({ compra, onClose }: { compra: PurchaseOut; onClose: () => void }) {
  const qc = useQueryClient();
  const clave = `recepcion:${compra.id}`;
  const [contado, setContado] = useBorrador<Record<string, number>>(clave, {});
  const [codigo, setCodigo] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [camara, setCamara] = useState(false);
  const [sinAsociar, setSinAsociar] = useState<string | null>(null);
  const [ultima, setUltima] = useState<string | null>(null);
  const [notas, setNotas] = useState('');
  const n = Math.max(1, parseInt(cantidad) || 1);

  const lineas = compra.items.filter((it) => it.product_id);
  const sinProducto = compra.items.filter((it) => !it.product_id);
  const sumar = (itemId: string, k: number) => setContado((c) => ({ ...c, [itemId]: Math.max(0, (c[itemId] ?? 0) + k) }));

  // Un producto puede venir en varias líneas: se llena primero la que aún no completa.
  const sumarProducto = (productId: string, nombre: string) => {
    const suyas = lineas.filter((it) => it.product_id === productId);
    if (!suyas.length) { toast.error(`${nombre} no viene en esta factura`, { duration: 4000 }); return; }
    const destino = suyas.find((it) => (contado[it.id] ?? 0) < esperadas(it)) ?? suyas[0];
    sumar(destino.id, n);
    setUltima(destino.id);
    setCantidad('1');
    toast.success(`+${n} ${destino.product_name}`, { duration: 1200 });
  };

  const leer = (c: string) => {
    products.byBarcode(c)
      .then((p) => { setSinAsociar(null); sumarProducto(p.id, p.name); })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) setSinAsociar(c);
        else toast.error((e as Error).message);
      });
  };

  const totalEsperado = lineas.reduce((s, it) => s + esperadas(it), 0);
  const totalContado = lineas.reduce((s, it) => s + (contado[it.id] ?? 0), 0);
  const diferencias = lineas.filter((it) => (contado[it.id] ?? 0) !== esperadas(it));

  const recibir = useMutation({
    mutationFn: () => purchases.receive(compra.id, {
      recibidos: Object.fromEntries(lineas.map((it) => [it.id, contado[it.id] ?? 0])),
      notas: notas.trim() || undefined,
    }),
    onSuccess: () => {
      descartarBorrador(clave);
      toast.success(diferencias.length ? `Recibida con ${diferencias.length} diferencia(s): quedaron escritas en la compra` : 'Recibida completa');
      qc.invalidateQueries({ queryKey: ['purchase', compra.id] });
      qc.invalidateQueries({ queryKey: ['purchases'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open onClose={onClose} title={`Recibir mercancía · ${compra.supplier_name}`} size="lg">
      <DialogBody className="space-y-4 text-sm">
        <div className="flex gap-2 items-end flex-wrap">
          <label className="text-xs font-medium">
            Cantidad
            <Input type="number" min={1} value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="w-20 h-12 text-lg text-center mt-1" />
          </label>
          <div className="flex-1 min-w-[200px]">
            <label className="text-xs font-medium">Código de barras</label>
            <div className="relative mt-1">
              <ScanLine className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-brand-500" />
              <input
                autoFocus autoComplete="off" inputMode="numeric" value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && codigo.trim()) { e.preventDefault(); leer(codigo.trim()); setCodigo(''); } }}
                placeholder="Pasa la pistola por cada producto"
                className="w-full h-12 pl-10 pr-3 rounded-lg border-2 border-brand-300 bg-brand-50/30 text-base focus:outline-none focus:ring-2 focus:ring-brand-400"
              />
            </div>
          </div>
          <BotonCamara abierta={camara} onClick={() => setCamara((c) => !c)} className="h-12" />
        </div>
        <p className="text-xs text-muted-foreground -mt-2">Si llegan varias iguales, escribe la cantidad (ej. 12) y lee el código una vez. Las cantidades son en unidades, no en cajas.</p>
        {camara && <Escaner alCerrar={() => setCamara(false)} alLeer={leer} />}
        {sinAsociar && (
          <AsociarCodigo key={sinAsociar} codigo={sinAsociar} accion="Asociar y contar"
            onCancelar={() => setSinAsociar(null)}
            onAsociado={(p) => { setSinAsociar(null); sumarProducto(p.id, p.name); }} />
        )}

        <div className="flex items-center justify-between">
          <span className="font-medium">Contadas {totalContado} de {totalEsperado} unidades</span>
          <button type="button" className="text-xs text-brand-700 inline-flex items-center gap-1"
            onClick={() => setContado(Object.fromEntries(lineas.map((it) => [it.id, esperadas(it)])))}>
            <CheckCheck className="w-4 h-4" /> Todo llegó completo
          </button>
        </div>

        <div className="rounded-xl border border-border divide-y divide-border max-h-[45svh] overflow-y-auto">
          {lineas.map((it) => {
            const esp = esperadas(it);
            const c = contado[it.id] ?? 0;
            const color = c === esp ? 'bg-emerald-50 dark:bg-emerald-950/40' : c > esp ? 'bg-sky-50 dark:bg-sky-950/40' : c > 0 ? 'bg-amber-50 dark:bg-amber-950/40' : '';
            return (
              <div key={it.id} className={`p-3 flex items-center gap-3 ${color} ${ultima === it.id ? 'ring-2 ring-inset ring-brand-400' : ''}`}>
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{it.product_name}</div>
                  <div className="text-xs text-muted-foreground">
                    Factura: {esp} {it.factor_pack > 1 ? `(${it.quantity} × ${it.factor_pack})` : ''}
                    {c !== esp && c > 0 && <b className={c < esp ? ' text-amber-700 dark:text-amber-300' : ' text-sky-700'}> · {c < esp ? `faltan ${esp - c}` : `sobran ${c - esp}`}</b>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" aria-label="Menos" onClick={() => sumar(it.id, -1)} className="w-8 h-8 rounded-lg border border-border bg-white dark:bg-background grid place-items-center"><Minus className="w-4 h-4" /></button>
                  <span className="w-10 text-center text-lg font-bold">{c}</span>
                  <button type="button" aria-label="Más" onClick={() => sumar(it.id, 1)} className="w-8 h-8 rounded-lg border border-border bg-white dark:bg-background grid place-items-center"><Plus className="w-4 h-4" /></button>
                </div>
              </div>
            );
          })}
        </div>
        {!!sinProducto.length && (
          <p className="text-xs text-amber-700 dark:text-amber-300">{sinProducto.length} línea(s) de la factura no están enlazadas a un producto y no entran al inventario: {sinProducto.map((it) => it.product_name).join(', ')}.</p>
        )}
        <label className="block text-xs font-medium">
          Observaciones (opcional)
          <Input value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Ej: caja golpeada, vencen en marzo" className="mt-1" maxLength={300} />
        </label>
        {diferencias.length > 0 && totalContado > 0 && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs space-y-0.5">
            <p className="font-medium">Diferencias que quedarán escritas en la compra:</p>
            {diferencias.map((it) => {
              const c = contado[it.id] ?? 0, e = esperadas(it);
              return <div key={it.id}>{it.product_name}: factura {e}, llegaron {c} ({c < e ? `faltan ${e - c}` : `sobran ${c - e}`})</div>;
            })}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Seguir después</Button>
        <Button disabled={recibir.isPending || totalContado === 0} onClick={() => {
          if (diferencias.length && !confirm(`Hay ${diferencias.length} producto(s) con diferencia. Entra al inventario solo lo contado. ¿Confirmas?`)) return;
          recibir.mutate();
        }}>
          <PackageCheck className="w-4 h-4 mr-1" /> {recibir.isPending ? 'Recibiendo…' : `Recibir ${totalContado} unidades`}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
