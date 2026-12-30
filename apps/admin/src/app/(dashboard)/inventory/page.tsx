'use client';

import { useState, useCallback, useMemo, useRef } from 'react';
import { useBorrador } from '@/lib/borradores';
import { BorradorAviso } from '@/components/BorradorAviso';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
} from 'recharts';
import {
  Boxes, AlertTriangle, Search, Package, History, ArrowUpDown,
  ArrowUp, ArrowDown, Edit2, Check, X, RefreshCw, TrendingUp,
  DollarSign, ShoppingBag, Plus, Minus, Sparkles, Download, ShoppingCart,
  ClipboardList, Upload, ChevronRight, Trash2, PlayCircle, Eye, FileSpreadsheet, SlidersHorizontal,
  Copy, MessageCircle, ScanLine,
} from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, api, inventory, products, analytics, inventoryCounts, sales, type StockRow, type CountSessionOut, type CountSessionDetail, type UploadPreviewRow, type Order } from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { Dialog, DialogBody, DialogFooter } from '@/components/ui/dialog';
import { CodigosBarras, AsociarCodigo } from '@/components/CodigosBarras';
import { Escaner, BotonCamara } from '@/components/Escaner';
import { RegistrarCodigos } from '@/components/RegistrarCodigos';
import { usePuede } from '@/lib/auth-store';

type SortField = 'quantity' | 'cost' | 'price' | 'margin_pct' | 'stock_value_price' | 'stock_value_cost' | 'name';
type SortDir = 'asc' | 'desc';

interface EditingPrice {
  product_id: string;
  cost: string;
  price: string;
}

function SortTh({
  field, label, current, dir, onSort, className = '',
}: {
  field: SortField; label: string; current: SortField; dir: SortDir; onSort: (f: SortField) => void; className?: string;
}) {
  const active = current === field;
  const Icon = active ? (dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th className={`px-3 py-3 cursor-pointer select-none hover:bg-muted/60 transition-colors ${className}`} onClick={() => onSort(field)}>
      <span className="flex items-center gap-1 justify-end">
        <span className={active ? 'text-brand-600 font-semibold' : ''}>{label}</span>
        <Icon className={`w-3 h-3 ${active ? 'text-brand-600' : 'text-muted-foreground/50'}`} />
      </span>
    </th>
  );
}

export default function InventoryPage() {
  const qc = useQueryClient();
  const puede = usePuede();
  const verCosto = puede('catalog:write'); // costos y márgenes: solo quien pone precios
  const ajusta = puede('inventory:adjust'); // ajustar stock, análisis y Excel con costos
  const puedeAsociar = puede('catalog:write') || puede('catalog:barcode'); // registrar códigos de barras
  // la vista (pestaña, búsqueda) se recuerda; el ajuste a medias cuenta como borrador
  const [tab, setTab] = useBorrador<'stock' | 'movements' | 'alerts' | 'analytics' | 'conteo' | 'ajustes' | 'codigos'>('vista:inventario:tab', 'stock');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useBorrador('vista:inventario:buscar', '');
  const [filter, setFilter] = useState<{ only_in_stock?: boolean; only_low_stock?: boolean }>({});
  const [sinCodigo, setSinCodigo] = useState(false);
  const [escanear, setEscanear] = useState<StockRow | null>(null);
  const [sortBy, setSortBy] = useState<SortField>('quantity');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [adjustRow, setAdjustRow] = useBorrador<StockRow | null>('inventario:rapido:fila', null);
  const [adjustDelta, setAdjustDelta] = useBorrador('inventario:rapido:cantidad', '');
  const [adjustNotes, setAdjustNotes] = useBorrador('inventario:rapido:notas', '');
  const [editing, setEditing] = useState<EditingPrice | null>(null);
  const editCostRef = useRef<HTMLInputElement>(null);

  // Movements tab — product filter
  const [movProdSearch, setMovProdSearch] = useState('');
  const [movProdId, setMovProdId] = useState<string | null>(null);
  const [movProdName, setMovProdName] = useState<string | null>(null);
  const [movDropOpen, setMovDropOpen] = useState(false);

  // Movements tab — order quick-view modal
  const [previewOrderNum, setPreviewOrderNum] = useState<string | null>(null);

  const handleSort = useCallback((field: SortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
    setPage(1);
  }, [sortBy]);

  const { data: stockData, isLoading: loadingStock } = useQuery({
    queryKey: ['inventory-stock', page, search, filter, sinCodigo, sortBy, sortDir],
    queryFn: () => inventory.list({ page, page_size: 50, q: search || undefined, sort_by: sortBy, sort_dir: sortDir, ...filter, without_barcode: sinCodigo || undefined }),
    enabled: tab === 'stock',
    staleTime: 30_000,
  });

  const { data: alerts } = useQuery({
    queryKey: ['stock-alerts', 15],
    queryFn: () => analytics.stockAlerts(15),
    staleTime: 60_000,
  });

  const { data: movProdResults } = useQuery({
    queryKey: ['mov-prod-search', movProdSearch],
    queryFn: () => inventory.list({ q: movProdSearch, page_size: 8 }),
    enabled: tab === 'movements' && movProdSearch.length >= 2 && !movProdId,
    staleTime: 30_000,
  });

  const { data: movements, isLoading: loadingMovements } = useQuery({
    queryKey: ['inventory-movements', movProdId],
    queryFn: () => inventory.movements({ product_id: movProdId ?? undefined, limit: 500 }),
    enabled: tab === 'movements',
  });

  const { data: previewOrderData, isLoading: loadingPreviewOrder } = useQuery({
    queryKey: ['order-preview', previewOrderNum],
    queryFn: () => sales.list({ q: previewOrderNum!, page_size: 1 }),
    enabled: !!previewOrderNum,
    staleTime: 60_000,
  });
  const previewOrder: Order | null = previewOrderData?.items?.[0] ?? null;

  const adjustMut = useMutation({
    mutationFn: inventory.adjust,
    onSuccess: () => {
      toast.success('Ajuste aplicado');
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      qc.invalidateQueries({ queryKey: ['inventory-movements'] });
      qc.invalidateQueries({ queryKey: ['stock-alerts'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setAdjustRow(null);
      setAdjustDelta('');
      setAdjustNotes('');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pricingMut = useMutation({
    mutationFn: ({ product_id, cost, price }: { product_id: string; cost?: number; price?: number }) =>
      api(`/v1/inventory/stock/${product_id}/pricing`, {
        method: 'PATCH',
        body: JSON.stringify({ cost, price }),
      }),
    onSuccess: () => {
      toast.success('Precios actualizados');
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setEditing(null);
    },
    onError: (e: Error) => toast.error('Error: ' + e.message),
  });

  const startEdit = (row: StockRow) => {
    setEditing({ product_id: row.product_id, cost: String(row.cost), price: String(row.price) });
    setTimeout(() => editCostRef.current?.focus(), 50);
  };

  const saveEdit = () => {
    if (!editing) return;
    const cost = parseFloat(editing.cost.replace(/[^0-9.]/g, ''));
    const price = parseFloat(editing.price.replace(/[^0-9.]/g, ''));
    if (isNaN(cost) || isNaN(price)) { toast.error('Valores inválidos'); return; }
    pricingMut.mutate({ product_id: editing.product_id, cost, price });
  };

  const critical = alerts?.filter((a) => a.level === 'critical') ?? [];
  const low = alerts?.filter((a) => a.level === 'low') ?? [];
  const totalCost = stockData?.total_value_cost ?? 0;
  const totalPrice = stockData?.total_value_price ?? 0;
  const potentialMargin = totalPrice > 0 ? ((totalPrice - totalCost) / totalPrice * 100).toFixed(1) : '0.0';
  const marginColor = (m: number) => m >= 40 ? 'text-emerald-600 font-semibold' : m >= 20 ? 'text-brand-600' : m >= 0 ? 'text-amber-600' : 'text-rose-600 font-semibold';

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold font-display flex items-center gap-2">
            <Boxes className="w-6 h-6 text-brand-600" /> Inventario
          </h1>
          <p className="text-sm text-muted-foreground">Stock, precios, márgenes y movimientos · Clic en columna para ordenar</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => qc.invalidateQueries({ queryKey: ['inventory-stock'] })}>
          <RefreshCw className="w-4 h-4 mr-1" /> Actualizar
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Productos</span><Package className="w-4 h-4 text-muted-foreground" /></div>
          <div className="text-2xl font-bold font-display">{stockData?.total || 0}</div>
          <div className="text-xs text-muted-foreground mt-1">{stockData?.out_of_stock ?? 0} sin stock · {stockData?.low_stock ?? 0} bajo</div>
        </Card>
        {verCosto && <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Valor costo</span><DollarSign className="w-4 h-4 text-muted-foreground" /></div>
          <div className="text-2xl font-bold font-display">{formatCurrency(totalCost)}</div>
          <div className="text-xs text-muted-foreground mt-1">Capital invertido</div>
        </Card>}
        <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Valor venta</span><ShoppingBag className="w-4 h-4 text-emerald-600" /></div>
          <div className="text-2xl font-bold font-display text-emerald-600">{formatCurrency(totalPrice)}</div>
          <div className="text-xs text-muted-foreground mt-1">Si se vende todo</div>
        </Card>
        {verCosto && <Card className="p-4">
          <div className="flex items-center justify-between mb-1"><span className="text-xs text-muted-foreground uppercase">Margen global</span><TrendingUp className="w-4 h-4 text-brand-600" /></div>
          <div className={`text-2xl font-bold font-display ${Number(potentialMargin) >= 30 ? 'text-emerald-600' : 'text-amber-600'}`}>{potentialMargin}%</div>
          <div className="text-xs text-muted-foreground mt-1">Margen portafolio</div>
        </Card>}
      </div>

      <div className="flex gap-1 border-b border-border overflow-x-auto">
        {[{ id: 'stock', label: 'Stock & Precios', icon: Package }, { id: 'alerts', label: `Alertas (${critical.length + low.length})`, icon: AlertTriangle }, { id: 'movements', label: 'Movimientos', icon: History }, { id: 'analytics', label: 'Análisis IA', icon: Sparkles }, { id: 'ajustes', label: 'Ajustes', icon: SlidersHorizontal }, { id: 'conteo', label: 'Conteo Físico', icon: ClipboardList }, { id: 'codigos', label: 'Registrar códigos', icon: ScanLine }].filter((t) => (ajusta || !['analytics', 'ajustes'].includes(t.id)) && (t.id !== 'codigos' || puedeAsociar)).map((t) => (
          <button key={t.id} onClick={() => setTab(t.id as typeof tab)} className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap ${tab === t.id ? 'border-brand-500 text-brand-600' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            <t.icon className="w-4 h-4" /> {t.label}
          </button>
        ))}
        {ajusta && <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={async () => {
            try {
              const blob = await inventory.exportExcel();
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `inventario_${new Date().toISOString().slice(0, 10)}.xlsx`;
              a.click();
              URL.revokeObjectURL(url);
              toast.success('Excel descargado');
            } catch (e) {
              toast.error((e as Error).message);
            }
          }}
        >
          <Download className="w-4 h-4 mr-1" />Excel
        </Button>}
      </div>

      {tab === 'stock' && (
        <>
          <Card className="p-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Buscar SKU o nombre…" className="pl-9" />
              </div>
              <div className="flex gap-2">
                <Button variant={filter.only_in_stock ? 'default' : 'outline'} size="sm" onClick={() => { setFilter({ only_in_stock: !filter.only_in_stock }); setPage(1); }}>Con stock</Button>
                <Button variant={filter.only_low_stock ? 'default' : 'outline'} size="sm" onClick={() => { setFilter({ only_low_stock: !filter.only_low_stock }); setPage(1); }}>Stock bajo</Button>
                <Button variant={sinCodigo ? 'default' : 'outline'} size="sm" onClick={() => { setSinCodigo(!sinCodigo); setPage(1); }}><ScanLine className="w-4 h-4 mr-1" /> Sin código de barras</Button>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="text-left px-3 py-3 min-w-[80px]">SKU</th>
                    <SortTh field="name" label="Producto" current={sortBy} dir={sortDir} onSort={handleSort} className="text-left min-w-[180px]" />
                    <SortTh field="quantity" label="Stock" current={sortBy} dir={sortDir} onSort={handleSort} className="text-right" />
                    <th className="text-right px-3 py-3">Disp.</th>
                    {verCosto && <SortTh field="cost" label="Costo" current={sortBy} dir={sortDir} onSort={handleSort} className="text-right" />}
                    <SortTh field="price" label="Precio V." current={sortBy} dir={sortDir} onSort={handleSort} className="text-right" />
                    {verCosto && <SortTh field="margin_pct" label="Margen" current={sortBy} dir={sortDir} onSort={handleSort} className="text-right" />}
                    <SortTh field="stock_value_price" label="Val. Stock" current={sortBy} dir={sortDir} onSort={handleSort} className="text-right" />
                    <th className="text-center px-3 py-3 min-w-[90px]">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingStock ? Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i} className="border-t border-border"><td colSpan={9} className="px-3 py-3"><div className="h-4 bg-muted/40 rounded animate-pulse" /></td></tr>
                  )) : stockData?.items.length === 0 ? (
                    <tr><td colSpan={9} className="text-center py-12 text-muted-foreground"><Package className="w-10 h-10 mx-auto mb-2 opacity-30" /><p>Sin productos</p></td></tr>
                  ) : stockData?.items.map((s) => {
                    const isEditing = editing?.product_id === s.product_id;
                    const liveMargin = isEditing && editing
                      ? (() => { const c = parseFloat(editing.cost) || 0; const p = parseFloat(editing.price) || 0; return p > 0 ? ((p - c) / p * 100) : 0; })()
                      : (s as any).margin_pct ?? 0;
                    return (
                      <tr key={s.product_id} className={`border-t border-border transition-colors ${isEditing ? 'bg-brand-50/60' : 'hover:bg-muted/20'}`}>
                        <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{s.sku}</td>
                        <td className="px-3 py-2 max-w-[200px]"><span className="font-medium text-sm leading-tight block truncate" title={s.name}>{s.name}</span></td>
                        <td className="px-3 py-2 text-right">
                          <Badge variant={s.quantity <= 0 ? 'danger' : s.quantity < 5 ? 'warning' : 'success'}>{s.quantity}</Badge>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold">{s.available}</td>
                        {verCosto && <td className="px-3 py-2 text-right">
                          {isEditing ? (
                            <input ref={editCostRef} type="number" className="w-28 text-right border border-brand-400 rounded px-2 py-1 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-400" value={editing!.cost} onChange={(e) => setEditing({ ...editing!, cost: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditing(null); }} />
                          ) : <span className="text-muted-foreground">{formatCurrency(s.cost)}</span>}
                        </td>}
                        <td className="px-3 py-2 text-right">
                          {isEditing ? (
                            <input type="number" className="w-28 text-right border border-brand-400 rounded px-2 py-1 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-400" value={editing!.price} onChange={(e) => setEditing({ ...editing!, price: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditing(null); }} />
                          ) : <span className="font-semibold">{formatCurrency(s.price)}</span>}
                        </td>
                        {verCosto && <td className="px-3 py-2 text-right">
                          <span className={`text-xs ${marginColor(liveMargin)}`}>{liveMargin !== null ? `${Number(liveMargin).toFixed(1)}%` : '—'}</span>
                        </td>}
                        <td className="px-3 py-2 text-right text-emerald-700 font-semibold text-xs">{formatCurrency(s.stock_value_price)}</td>
                        <td className="px-3 py-2 text-center">
                          {isEditing ? (
                            <div className="flex items-center justify-center gap-1">
                              <button onClick={saveEdit} disabled={pricingMut.isPending} className="p-1.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 transition" title="Guardar"><Check className="w-3.5 h-3.5" /></button>
                              <button onClick={() => setEditing(null)} className="p-1.5 rounded bg-muted text-muted-foreground hover:bg-muted/70 transition" title="Cancelar"><X className="w-3.5 h-3.5" /></button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center gap-1">
                              <button onClick={() => setEscanear(s)} className="p-1.5 rounded text-muted-foreground hover:text-brand-600 hover:bg-brand-50 transition" title="Código de barras"><ScanLine className="w-3.5 h-3.5" /></button>
                              {puede('inventory:write') && <button onClick={() => startEdit(s)} className="p-1.5 rounded text-muted-foreground hover:text-brand-600 hover:bg-brand-50 transition" title="Editar precios"><Edit2 className="w-3.5 h-3.5" /></button>}
                              {ajusta && <button onClick={() => { setAdjustRow(s); setAdjustDelta(''); setAdjustNotes(''); }} className="p-1.5 rounded text-muted-foreground hover:text-amber-600 hover:bg-amber-50 transition" title="Ajustar stock"><ArrowUpDown className="w-3.5 h-3.5" /></button>}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-4 border-t border-border">
              {stockData && <Pagination page={page} pageSize={stockData.page_size} total={stockData.total} onPageChange={setPage} />}
            </div>
          </Card>
        </>
      )}

      {tab === 'alerts' && (
        <div className="space-y-4">
          {critical.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-rose-700 flex items-center gap-2 mb-2"><AlertTriangle className="w-4 h-4" /> Sin stock ({critical.length})</h3>
              <Card className="overflow-hidden"><table className="w-full text-sm"><thead className="bg-rose-50 text-xs uppercase text-rose-700"><tr><th className="text-left px-4 py-3">SKU</th><th className="text-left px-4 py-3">Producto</th><th className="text-right px-4 py-3">Disponible</th></tr></thead><tbody>{critical.map((a) => (<tr key={a.product_id} className="border-t border-rose-100"><td className="px-4 py-2 font-mono text-xs">{a.sku}</td><td className="px-4 py-2">{a.name}</td><td className="px-4 py-2 text-right"><Badge variant="danger">{a.available}</Badge></td></tr>))}</tbody></table></Card>
            </div>
          )}
          {low.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-amber-700 flex items-center gap-2 mb-2"><AlertTriangle className="w-4 h-4" /> Stock bajo ({low.length})</h3>
              <Card className="overflow-hidden"><table className="w-full text-sm"><thead className="bg-amber-50 text-xs uppercase text-amber-700"><tr><th className="text-left px-4 py-3">SKU</th><th className="text-left px-4 py-3">Producto</th><th className="text-right px-4 py-3">Disponible</th></tr></thead><tbody>{low.map((a) => (<tr key={a.product_id} className="border-t border-amber-100"><td className="px-4 py-2 font-mono text-xs">{a.sku}</td><td className="px-4 py-2">{a.name}</td><td className="px-4 py-2 text-right"><Badge variant="warning">{a.available}</Badge></td></tr>))}</tbody></table></Card>
            </div>
          )}
          {critical.length === 0 && low.length === 0 && (
            <div className="text-center py-16 text-muted-foreground"><Package className="w-12 h-12 mx-auto mb-3 opacity-20" /><p className="font-medium">Todo el inventario está bien abastecido 🎉</p></div>
          )}
        </div>
      )}

      {tab === 'movements' && (() => {
        const items = movements?.items ?? [];
        const totalSold = items.filter(m => m.movement_type === 'SALE').reduce((s, m) => s + Math.abs(m.quantity_delta), 0);
        const totalIn   = items.filter(m => m.movement_type === 'PURCHASE').reduce((s, m) => s + m.quantity_delta, 0);
        const totalAdj  = items.filter(m => m.movement_type === 'ADJUSTMENT').reduce((s, m) => s + m.quantity_delta, 0);
        const currentStock = items.length > 0 ? items[0].quantity_after : null;

        function movTypeLabel(t: string) {
          return t === 'PURCHASE' ? 'Compra' : t === 'PURCHASE_CANCEL' ? 'Compra anulada' : t === 'SALE' ? 'Venta' : t === 'ADJUSTMENT' ? 'Ajuste' : t === 'RETURN' ? 'Devolución' : t === 'COUNT_ADJUST' ? 'Conteo' : t === 'REWARD' ? 'Premio por puntos' : t === 'OPENING' ? 'Stock inicial' : t;
        }
        function movTypeCls(t: string) {
          return t === 'PURCHASE' ? 'bg-emerald-100 text-emerald-700' : t === 'SALE' ? 'bg-blue-100 text-blue-700' : t === 'ADJUSTMENT' ? 'bg-amber-100 text-amber-700' : t === 'RETURN' ? 'bg-purple-100 text-purple-700' : 'bg-muted text-muted-foreground';
        }

        return (
          <div className="space-y-4">
            {/* Product search */}
            <Card className="p-4">
              <div className="flex items-center gap-3">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Buscar producto para ver su historial…"
                    className="pl-9"
                    value={movProdName ?? movProdSearch}
                    onChange={(e) => {
                      if (movProdId) { setMovProdId(null); setMovProdName(null); }
                      setMovProdSearch(e.target.value);
                      setMovDropOpen(true);
                    }}
                    onFocus={() => setMovDropOpen(true)}
                  />
                  {/* Dropdown */}
                  {movDropOpen && !movProdId && (movProdResults?.items ?? []).length > 0 && (
                    <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white border border-border rounded-xl shadow-lg overflow-hidden">
                      {movProdResults!.items.map((p) => (
                        <button
                          key={p.product_id}
                          className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-muted/60 text-left transition-colors"
                          onMouseDown={(e) => { e.preventDefault(); setMovProdId(p.product_id); setMovProdName(p.name); setMovProdSearch(''); setMovDropOpen(false); }}
                        >
                          <Package className="h-4 w-4 text-muted-foreground shrink-0" />
                          <div>
                            <div className="text-sm font-medium">{p.name}</div>
                            <div className="text-xs text-muted-foreground font-mono">{p.sku}</div>
                          </div>
                          <span className={`ml-auto text-xs font-semibold px-2 py-0.5 rounded-full ${p.quantity > 5 ? 'bg-emerald-100 text-emerald-700' : p.quantity > 0 ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>
                            {p.quantity} uds
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {movProdId && (
                  <button
                    onClick={() => { setMovProdId(null); setMovProdName(null); setMovProdSearch(''); }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs text-muted-foreground hover:bg-muted/60 transition-colors whitespace-nowrap"
                  >
                    <X className="h-3 w-3" /> Ver todos
                  </button>
                )}
              </div>

              {/* Summary cards — solo cuando hay producto seleccionado */}
              {movProdId && items.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
                  <div className="bg-muted/40 rounded-xl p-3 text-center">
                    <div className="text-xl font-extrabold text-foreground">{currentStock ?? '—'}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">Stock actual</div>
                  </div>
                  <div className="bg-rose-50 rounded-xl p-3 text-center">
                    <div className="text-xl font-extrabold text-rose-600">−{totalSold}</div>
                    <div className="text-xs text-rose-500 mt-0.5">Vendido</div>
                  </div>
                  <div className="bg-emerald-50 rounded-xl p-3 text-center">
                    <div className="text-xl font-extrabold text-emerald-600">+{totalIn}</div>
                    <div className="text-xs text-emerald-600 mt-0.5">Entradas (compras)</div>
                  </div>
                  <div className="bg-amber-50 rounded-xl p-3 text-center">
                    <div className={`text-xl font-extrabold ${totalAdj >= 0 ? 'text-amber-600' : 'text-rose-600'}`}>{totalAdj >= 0 ? '+' : ''}{totalAdj}</div>
                    <div className="text-xs text-amber-600 mt-0.5">Ajustes / Conteo</div>
                  </div>
                </div>
              )}
            </Card>

            {/* Table */}
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-3">Fecha</th>
                      {!movProdId && <th className="text-left px-4 py-3">Producto</th>}
                      <th className="text-left px-4 py-3">Tipo</th>
                      <th className="text-right px-4 py-3">Delta</th>
                      <th className="text-right px-4 py-3">Stock resultante</th>
                      <th className="text-left px-4 py-3">Referencia / Notas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingMovements ? (
                      <tr><td colSpan={6} className="text-center py-8 text-muted-foreground">Cargando…</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={6} className="text-center py-10 text-muted-foreground text-sm">
                        {movProdId ? 'Sin movimientos registrados para este producto' : 'Sin movimientos'}
                      </td></tr>
                    ) : items.map((m) => (
                      <tr key={m.id} className="border-t border-border hover:bg-muted/20">
                        <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">{formatDate(m.occurred_at)}</td>
                        {!movProdId && (
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-xs">{m.product_name}</div>
                            <div className="text-xs text-muted-foreground font-mono">{m.product_sku}</div>
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${movTypeCls(m.movement_type)}`}>
                            {movTypeLabel(m.movement_type)}
                          </span>
                        </td>
                        <td className={`px-4 py-2.5 text-right font-bold tabular-nums ${m.quantity_delta > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {m.quantity_delta > 0 ? '+' : ''}{m.quantity_delta}
                        </td>
                        <td className="px-4 py-2.5 text-right text-muted-foreground tabular-nums font-medium">{m.quantity_after}</td>
                        <td className="px-4 py-2.5 text-xs max-w-xs">
                          {m.order_number ? (
                            <button
                              onClick={() => setPreviewOrderNum(m.order_number)}
                              className="inline-flex items-center gap-1 font-mono font-bold text-brand-700 hover:text-brand-900 hover:underline"
                              title="Ver detalle de la venta"
                            >
                              #{m.order_number}
                            </button>
                          ) : m.movement_type === 'SALE' ? (
                            <span className="text-muted-foreground italic text-[11px]">venta histórica</span>
                          ) : (
                            <span className="text-muted-foreground">
                              {m.notes}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!movProdId && items.length > 0 && (
                <div className="px-4 py-2 border-t border-border bg-muted/20 text-xs text-muted-foreground">
                  Mostrando los últimos {items.length} movimientos · Buscá un producto para ver su historial completo
                </div>
              )}
            </Card>
          </div>
        );
      })()}

      {tab === 'analytics' && ajusta && <AnalyticsTab />}

      {tab === 'ajustes' && ajusta && <AjustesTab />}

      {tab === 'codigos' && puedeAsociar && <RegistrarCodigos />}

      {tab === 'conteo' && <div className="space-y-6"><ConteoColaborador />{ajusta && <ConteoTab />}</div>}

      {/* Modal vista rápida de venta desde movimientos */}
      {previewOrderNum && (
        <Dialog open onClose={() => setPreviewOrderNum(null)}>
          <div className="p-6 space-y-4 w-full max-w-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-lg">
                Venta <span className="font-mono text-brand-700">#{previewOrderNum}</span>
              </h3>
              <Button variant="outline" size="sm" onClick={() => setPreviewOrderNum(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            {loadingPreviewOrder && (
              <div className="text-center py-8 text-muted-foreground">Cargando…</div>
            )}

            {!loadingPreviewOrder && !previewOrder && (
              <div className="text-center py-8 text-muted-foreground text-sm">
                No se encontró la orden <span className="font-mono">#{previewOrderNum}</span>
              </div>
            )}

            {previewOrder && (
              <>
                {/* Cliente */}
                <div className={`rounded-xl p-3 text-sm flex items-center gap-3 ${previewOrder.customer_name ? 'bg-brand-50 border border-brand-200' : 'bg-muted/30'}`}>
                  <div className="w-8 h-8 rounded-full bg-brand-100 flex items-center justify-center shrink-0 text-brand-700 font-bold text-sm">
                    {previewOrder.customer_name ? previewOrder.customer_name.charAt(0).toUpperCase() : '?'}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground truncate">
                      {previewOrder.customer_name ?? <span className="text-muted-foreground font-normal italic">Sin cliente registrado</span>}
                    </p>
                    {previewOrder.customer_phone && (
                      <p className="text-xs text-muted-foreground">{previewOrder.customer_phone}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm bg-muted/30 rounded-xl p-4">
                  <div><span className="text-muted-foreground">Canal:</span> <span className="font-medium">{previewOrder.channel}</span></div>
                  <div><span className="text-muted-foreground">Fecha:</span> <span className="font-medium">{formatDate(previewOrder.occurred_at)}</span></div>
                  <div><span className="text-muted-foreground">Pago:</span> <span className={`ml-1 font-semibold ${previewOrder.payment_status === 'Pagado' ? 'text-emerald-600' : 'text-amber-600'}`}>{previewOrder.payment_status}</span></div>
                  <div><span className="text-muted-foreground">Estado:</span> <span className={`ml-1 font-semibold ${previewOrder.status === 'cancelled' ? 'text-rose-600' : 'text-emerald-600'}`}>{previewOrder.status}</span></div>
                  {previewOrder.notes && <div className="col-span-2 text-muted-foreground">📝 {previewOrder.notes}</div>}
                </div>

                <table className="w-full text-sm rounded-xl border border-border overflow-hidden">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="text-left px-3 py-2">Producto</th>
                      <th className="text-right px-3 py-2">Cant.</th>
                      <th className="text-right px-3 py-2">Precio</th>
                      <th className="text-right px-3 py-2">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewOrder.items.map((it) => (
                      <tr key={it.id} className="border-t border-border">
                        <td className="px-3 py-2">
                          <div className="font-medium">{it.name_snapshot}</div>
                          {it.sku_snapshot && !/^[0-9a-f]{32}$/i.test(it.sku_snapshot) && (
                            <div className="text-xs text-muted-foreground font-mono">{it.sku_snapshot}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">{it.quantity}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(Number(it.unit_price))}</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatCurrency(Number(it.line_total))}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-muted/30 border-t-2 border-border font-bold text-sm">
                    {Number(previewOrder.discount_total) > 0 && (
                      <tr>
                        <td colSpan={3} className="px-3 py-1 text-right text-rose-500 font-normal text-xs">Descuentos</td>
                        <td className="px-3 py-1 text-right text-rose-500">-{formatCurrency(Number(previewOrder.discount_total))}</td>
                      </tr>
                    )}
                    <tr>
                      <td colSpan={3} className="px-3 py-2 text-right">Total</td>
                      <td className="px-3 py-2 text-right text-emerald-700 text-base">{formatCurrency(Number(previewOrder.grand_total))}</td>
                    </tr>
                  </tfoot>
                </table>

                {previewOrder.payments.length > 0 && (
                  <div className="text-sm">
                    <p className="text-xs font-medium text-muted-foreground uppercase mb-1">Pagos recibidos</p>
                    {previewOrder.payments.map((p) => (
                      <div key={p.id} className="flex justify-between py-0.5">
                        <span className="text-muted-foreground">{p.method}</span>
                        <span className="font-semibold text-emerald-600">{formatCurrency(Number(p.amount))}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <a href={`/sales?q=${encodeURIComponent(previewOrder.order_number)}`}>
                    <Button variant="outline" size="sm">
                      Ver venta completa →
                    </Button>
                  </a>
                </div>
              </>
            )}
          </div>
        </Dialog>
      )}

      {escanear && (
        <Dialog open onClose={() => setEscanear(null)} title={escanear.name}>
          <div className="pb-6"><CodigosBarras productId={escanear.product_id} autoFocus onSaved={() => sinCodigo && setEscanear(null)} /></div>
        </Dialog>
      )}

      {adjustRow && (
        <Dialog open onClose={() => setAdjustRow(null)}>
          <div className="p-6 space-y-4 max-w-sm">
            <h3 className="font-semibold text-lg">Ajustar Stock</h3>
            <p className="text-sm text-muted-foreground">{adjustRow.name} · <span className="font-mono">{adjustRow.sku}</span></p>
            <div className="flex items-center gap-2 p-3 bg-muted/40 rounded-lg">
              <span className="text-sm text-muted-foreground">Stock actual:</span>
              <span className="font-bold text-lg">{adjustRow.quantity}</span>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase mb-1 block">Cantidad (+ entrada / − salida)</label>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setAdjustDelta(String((parseInt(adjustDelta) || 0) - 1))}><Minus className="w-3 h-3" /></Button>
                <Input type="number" value={adjustDelta} onChange={(e) => setAdjustDelta(e.target.value)} className="text-center" autoFocus />
                <Button type="button" variant="outline" size="sm" onClick={() => setAdjustDelta(String((parseInt(adjustDelta) || 0) + 1))}><Plus className="w-3 h-3" /></Button>
              </div>
              {adjustDelta && <p className="text-xs mt-1 text-muted-foreground">Resultado: <strong>{adjustRow.quantity + (parseInt(adjustDelta) || 0)}</strong> unidades</p>}
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase mb-1 block">Notas</label>
              <Input value={adjustNotes} onChange={(e) => setAdjustNotes(e.target.value)} placeholder="Motivo del ajuste…" />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAdjustRow(null)}>Cancelar</Button>
              <Button onClick={() => {
                const delta = parseInt(adjustDelta);
                if (isNaN(delta) || delta === 0) return toast.error('Cantidad inválida');
                adjustMut.mutate({ product_id: adjustRow.product_id as any, quantity_delta: delta, notes: adjustNotes || undefined });
              }} disabled={adjustMut.isPending || !adjustDelta}>
                {adjustMut.isPending ? 'Aplicando…' : 'Aplicar ajuste'}
              </Button>
            </DialogFooter>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function AnalyticsTab() {
  const [daysShort, setDaysShort] = useState(30);
  const [daysLong, setDaysLong] = useState(90);
  const [filter, setFilter] = useState<'all' | 'comprar' | 'agotado' | 'sobrestock'>('comprar');
  const [classFilter, setClassFilter] = useState<'all' | 'A' | 'B' | 'C'>('all');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [planDays, setPlanDays] = useState(8);
  const [subTab, setSubTab] = useState<'tabla' | 'velocidad' | 'plan'>('tabla');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['velocity-analysis', daysShort, daysLong],
    queryFn: () => inventory.velocityAnalysis(daysShort, daysLong),
    staleTime: 5 * 60_000,
  });

  // IMPORTANTE: todos los hooks (useMemo) deben ejecutarse SIEMPRE en el mismo
  // orden y ANTES de cualquier return condicional. Por eso derivamos de un
  // arreglo seguro y dejamos los early-returns más abajo.
  const allProducts = data?.products ?? [];

  const supplierOptions = useMemo(() => {
    const vals = new Set<string>();
    for (const p of allProducts) {
      vals.add(p.supplier_name || '__none__');
    }
    return Array.from(vals).sort((a, b) => a.localeCompare(b, 'es'));
  }, [allProducts]);

  const categoryOptions = useMemo(() => {
    const vals = new Set<string>();
    for (const p of allProducts) {
      vals.add(p.category_name || '__none__');
    }
    return Array.from(vals).sort((a, b) => a.localeCompare(b, 'es'));
  }, [allProducts]);

  const scopedProducts = useMemo(() => allProducts.filter((p) => {
    if (classFilter !== 'all' && p.clase_abc !== classFilter) return false;
    if (supplierFilter !== 'all' && (p.supplier_name || '__none__') !== supplierFilter) return false;
    if (categoryFilter !== 'all' && (p.category_name || '__none__') !== categoryFilter) return false;
    return true;
  }), [allProducts, classFilter, supplierFilter, categoryFilter]);

  const filtered = useMemo(() => scopedProducts.filter((p) => {
    if (filter === 'comprar' && !p.requiere_compra) return false;
    if (filter === 'agotado' && p.estado !== 'AGOTADO') return false;
    if (filter === 'sobrestock' && p.estado !== 'SOBRESTOCK') return false;
    return true;
  }), [scopedProducts, filter]);

  // Plan de compra basado en ROTACIÓN: cubre `planDays` de venta + un colchón de
  // seguridad, descuenta el stock actual y prioriza por urgencia real
  // (agotados y baja cobertura) y por clase ABC (los productos A primero).
  const ABC_RANK: Record<string, number> = { A: 0, B: 1, C: 2 };
  const purchasePlan = useMemo(() => scopedProducts
    .filter((p) => p.requiere_compra || p.estado === 'AGOTADO')
    .map((p) => {
      // Objetivo de cobertura = días de horizonte + lead time implícito de seguridad
      const objetivo = Math.max(p.stock_objetivo, p.velocidad_diaria * planDays);
      const qty_sugerida = Math.max(0, Math.ceil(objetivo - p.stock));
      const costo_estimado = qty_sugerida * (p.cost ?? 0);
      // Prioridad: AGOTADO = 0 (máxima); si no, según días de cobertura restantes
      const prioridad = p.estado === 'AGOTADO'
        ? 0
        : (p.dias_cobertura ?? 999) <= planDays
          ? 1
          : 2;
      return { ...p, qty_sugerida, costo_estimado, prioridad };
    })
    .filter((p) => p.qty_sugerida > 0)
    .sort((a, b) =>
      a.prioridad - b.prioridad ||
      (ABC_RANK[a.clase_abc] ?? 3) - (ABC_RANK[b.clase_abc] ?? 3) ||
      (a.dias_cobertura ?? 9999) - (b.dias_cobertura ?? 9999) ||
      b.qty_sugerida - a.qty_sugerida,
    ), [scopedProducts, planDays]);

  const topVelocity = useMemo(() => [...scopedProducts]
    .sort((a, b) => b.velocidad_diaria - a.velocidad_diaria)
    .slice(0, 20), [scopedProducts]);

  const totalPlanCost = purchasePlan.reduce((s, p) => s + (p.costo_estimado || 0), 0);
  const totalPlanUnits = purchasePlan.reduce((s, p) => s + p.qty_sugerida, 0);

  const purchaseOrderMessage = useMemo(() => {
    const today = new Date().toLocaleDateString('es-CO', { dateStyle: 'medium' });
    if (!purchasePlan.length) {
      return `Orden sugerida ${today}: no hay productos para recompra en horizonte de ${planDays} dias.`;
    }

    const grouped = new Map<string, typeof purchasePlan>();
    for (const row of purchasePlan) {
      const supplier = row.supplier_name || 'SIN PROVEEDOR ASIGNADO';
      if (!grouped.has(supplier)) grouped.set(supplier, []);
      grouped.get(supplier)!.push(row);
    }

    const lines: string[] = [];
    lines.push('ORDEN DE COMPRA SUGERIDA - BIGOTES Y PATICAS');
    lines.push(`Fecha: ${today}`);
    lines.push(`Horizonte de planeacion: ${planDays} dias`);
    lines.push('');

    let grandUnits = 0;
    let grandTotal = 0;
    for (const [supplier, rows] of grouped.entries()) {
      const supplierUnits = rows.reduce((acc, r) => acc + r.qty_sugerida, 0);
      const supplierTotal = rows.reduce((acc, r) => acc + (r.costo_estimado || 0), 0);
      grandUnits += supplierUnits;
      grandTotal += supplierTotal;

      lines.push(`Proveedor: ${supplier}`);
      for (const row of rows) {
        const compactSku = row.sku.length > 16
          ? `REF-${row.sku.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`
          : row.sku;
        lines.push(`- ${compactSku} | ${row.name} | Cant: ${row.qty_sugerida} | Vr. est.: ${formatCurrency(row.costo_estimado || 0)}`);
      }
      lines.push(`Subtotal proveedor: ${supplierUnits} und | ${formatCurrency(supplierTotal)}`);
      lines.push('');
    }

    lines.push(`TOTAL ORDEN: ${grandUnits} und | ${formatCurrency(grandTotal)}`);
    lines.push('Por favor confirmar disponibilidad, tiempos de entrega y condiciones comerciales.');
    lines.push('Gracias. Bigotes y Paticas.');
    return lines.join('\n');
  }, [purchasePlan, planDays]);

  const ESTADO_COLOR: Record<string, string> = {
    AGOTADO: '#ef4444', COMPRAR: '#f97316', SOBRESTOCK: '#3b82f6', OK: '#10b981',
  };

  // Early-returns DESPUÉS de declarar todos los hooks (cumple Rules of Hooks).
  if (isLoading) return <Card className="p-12 text-center text-muted-foreground">Calculando análisis IA…</Card>;
  if (isError) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm text-rose-600">No se pudo cargar el análisis IA: {(error as Error)?.message || 'error desconocido'}</p>
        <Button size="sm" variant="outline" onClick={() => refetch()}>Reintentar</Button>
      </Card>
    );
  }
  if (!data) return <Card className="p-8 text-center text-muted-foreground">Sin datos de análisis por ahora.</Card>;

  return (
    <div className="space-y-4">
      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Total productos</p>
          <p className="text-2xl font-bold">{data.summary.total_productos}</p>
        </Card>
        <Card className="p-3 border-red-200">
          <p className="text-xs text-red-600">💀 Agotados</p>
          <p className="text-2xl font-bold text-red-600">{data.summary.agotados}</p>
        </Card>
        <Card className="p-3 border-orange-200">
          <p className="text-xs text-orange-600">🛒 Requieren compra</p>
          <p className="text-2xl font-bold text-orange-600">{data.summary.requieren_compra}</p>
        </Card>
        <Card className="p-3 border-blue-200">
          <p className="text-xs text-blue-600">🧊 Sobre-stock</p>
          <p className="text-2xl font-bold text-blue-600">{data.summary.sobrestock}</p>
        </Card>
        <Card className="p-3 border-emerald-200">
          <p className="text-xs text-emerald-600">💰 Valor inventario</p>
          <p className="text-xl font-bold text-emerald-700">{formatCurrency(data.summary.valor_inventario)}</p>
        </Card>
      </div>

      {/* Controls */}
      <Card className="p-4 flex flex-wrap items-center gap-3">
        <div className="text-sm font-medium">Ventana:</div>
        <select className="border rounded px-2 py-1 text-sm" value={daysShort} onChange={(e) => setDaysShort(Number(e.target.value))}>
          <option value={7}>7d corto</option>
          <option value={14}>14d corto</option>
          <option value={30}>30d corto</option>
        </select>
        <select className="border rounded px-2 py-1 text-sm" value={daysLong} onChange={(e) => setDaysLong(Number(e.target.value))}>
          <option value={30}>30d largo</option>
          <option value={60}>60d largo</option>
          <option value={90}>90d largo</option>
          <option value={180}>180d largo</option>
        </select>
        <div className="ml-4 flex gap-1">
          {(['comprar', 'agotado', 'sobrestock', 'all'] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
              {f === 'comprar' ? '🛒 Comprar' : f === 'agotado' ? '💀 Agotados' : f === 'sobrestock' ? '🧊 Sobre-stock' : 'Todos'}
            </Button>
          ))}
        </div>
        <div className="flex gap-1">
          {(['all', 'A', 'B', 'C'] as const).map((c) => (
            <Button key={c} size="sm" variant={classFilter === c ? 'default' : 'outline'} onClick={() => setClassFilter(c)}>
              {c === 'all' ? 'ABC' : c}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <span className="text-xs text-muted-foreground">Proveedor</span>
          <select className="border rounded px-2 py-1 text-sm" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)}>
            <option value="all">Todos</option>
            {supplierOptions.map((s) => (
              <option key={s} value={s}>{s === '__none__' ? 'Sin proveedor' : s}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Categoria</span>
          <select className="border rounded px-2 py-1 text-sm" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="all">Todas</option>
            {categoryOptions.map((c) => (
              <option key={c} value={c}>{c === '__none__' ? 'Sin categoria' : c}</option>
            ))}
          </select>
        </div>
      </Card>

      {/* Sub-tabs */}
      <div className="flex gap-1 border-b border-border">
        {([
          { id: 'tabla', label: '📋 Tabla' },
          { id: 'velocidad', label: '⚡ Top Velocidad' },
          { id: 'plan', label: `🛒 Plan Compra (${planDays}d)` },
        ] as { id: typeof subTab; label: string }[]).map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors
              ${subTab === t.id ? 'border-brand-500 text-brand-600' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TABLA SUB-TAB */}
      {subTab === 'tabla' && (
        <Card className="overflow-hidden">
          <div className="overflow-auto max-h-[600px]">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left p-2">Producto</th>
                  <th className="text-center p-2">ABC</th>
                  <th className="text-right p-2">Stock</th>
                  <th className="text-right p-2">V/día</th>
                  <th className="text-right p-2">Días cob.</th>
                  <th className="text-right p-2">Reorden</th>
                  <th className="text-right p-2">Faltante</th>
                  <th className="text-center p-2">Estado</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const estadoCls = p.estado === 'AGOTADO' ? 'bg-red-100 text-red-800' :
                                    p.estado === 'COMPRAR' ? 'bg-orange-100 text-orange-800' :
                                    p.estado === 'SOBRESTOCK' ? 'bg-blue-100 text-blue-800' :
                                    'bg-green-100 text-green-800';
                  const estadoLabel = p.estado === 'AGOTADO' ? '💀 Agotado' :
                                      p.estado === 'COMPRAR' ? '🛒 Comprar' :
                                      p.estado === 'SOBRESTOCK' ? '🧊 Sobre-stock' : '✅ OK';
                  const abcCls = p.clase_abc === 'A' ? 'bg-green-100 text-green-800' :
                                 p.clase_abc === 'B' ? 'bg-yellow-100 text-yellow-800' :
                                 'bg-gray-100 text-gray-800';
                  return (
                    <tr key={p.product_id} className="border-t hover:bg-muted/20">
                      <td className="p-2">
                        <p className="font-medium">{p.name}</p>
                        <p className="text-muted-foreground font-mono">{p.sku}</p>
                        <p className="text-[11px] text-muted-foreground">{p.category_name || 'Sin categoria'} · {p.supplier_name || 'Sin proveedor'}</p>
                      </td>
                      <td className="p-2 text-center">
                        <span className={`px-2 py-0.5 rounded ${abcCls}`}>{p.clase_abc}</span>
                      </td>
                      <td className="p-2 text-right font-bold">{p.stock}</td>
                      <td className="p-2 text-right">{p.velocidad_diaria.toFixed(2)}</td>
                      <td className="p-2 text-right">{p.dias_cobertura !== null ? p.dias_cobertura : '∞'}</td>
                      <td className="p-2 text-right">{p.punto_reorden.toFixed(0)}</td>
                      <td className="p-2 text-right font-bold text-orange-600">{p.faltante.toFixed(0)}</td>
                      <td className="p-2 text-center">
                        <span className={`px-2 py-0.5 rounded text-xs ${estadoCls}`}>{estadoLabel}</span>
                      </td>
                    </tr>
                  );
                })}
                {!filtered.length && (
                  <tr><td colSpan={8} className="text-center p-8 text-muted-foreground">Sin resultados con los filtros aplicados</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* VELOCIDAD SUB-TAB */}
      {subTab === 'velocidad' && (
        <Card className="p-6">
          <h3 className="text-base font-bold mb-4">Top 20 Productos por Velocidad de Venta</h3>
          <div className="h-96">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topVelocity} layout="vertical" margin={{ left: 8 }}>
                <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" />
                <XAxis type="number" tick={{ fontSize: 10 }} label={{ value: 'unidades/día', position: 'insideBottomRight', fontSize: 10 }} />
                <YAxis type="category" dataKey="sku" tick={{ fontSize: 9 }} width={90} />
                <Tooltip
                  formatter={(v: number) => [`${v.toFixed(3)} u/día`, 'Velocidad']}
                  labelFormatter={(l) => topVelocity.find((p) => p.sku === l)?.name ?? l}
                />
                <Bar dataKey="velocidad_diaria" name="Velocidad" radius={[0, 6, 6, 0]}>
                  {topVelocity.map((p, i) => (
                    <Cell key={i} fill={ESTADO_COLOR[p.estado] ?? '#6b7280'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex gap-4 mt-3 text-xs flex-wrap">
            {Object.entries(ESTADO_COLOR).map(([estado, color]) => (
              <span key={estado} className="flex items-center gap-1">
                <span className="w-3 h-3 rounded-full inline-block" style={{ backgroundColor: color }} />
                {estado}
              </span>
            ))}
          </div>
        </Card>
      )}

      {/* PLAN DE COMPRA SUB-TAB */}
      {subTab === 'plan' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Horizonte:</span>
              <select className="border rounded px-2 py-1 text-sm" value={planDays} onChange={(e) => setPlanDays(Number(e.target.value))}>
                <option value={8}>8 días</option>
                <option value={15}>15 días</option>
                <option value={20}>20 días</option>
              </select>
            </div>
            <div className="flex gap-4">
              <div>
                <span className="text-xs text-muted-foreground">Productos a comprar</span>
                <p className="text-xl font-bold text-orange-600">{purchasePlan.length}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Unidades totales</span>
                <p className="text-xl font-bold">{totalPlanUnits.toLocaleString('es-CO')}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Costo est. total</span>
                <p className="text-xl font-bold text-emerald-700">{formatCurrency(totalPlanCost)}</p>
              </div>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(purchaseOrderMessage);
                  toast.success('Mensaje de orden copiado');
                }}
              >
                <Copy className="w-4 h-4 mr-1" /> Copiar mensaje OC
              </Button>
              <a href={`https://wa.me/?text=${encodeURIComponent(purchaseOrderMessage)}`} target="_blank" rel="noopener noreferrer">
                <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  <MessageCircle className="w-4 h-4 mr-1" /> Enviar por WhatsApp
                </Button>
              </a>
            </div>
          </Card>

          <Card className="p-4">
            <div className="text-sm font-semibold mb-2">Mensaje profesional de orden de compra</div>
            <textarea
              className="w-full min-h-[220px] rounded-md border border-border p-3 text-xs font-mono bg-background"
              value={purchaseOrderMessage}
              readOnly
            />
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-auto max-h-[580px]">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>
                    <th className="text-left p-2">Producto</th>
                    <th className="text-center p-2">Prioridad</th>
                    <th className="text-center p-2">ABC</th>
                    <th className="text-right p-2">Stock actual</th>
                    <th className="text-right p-2">V/día</th>
                    <th className="text-right p-2">Días cob.</th>
                    <th className="text-right p-2 text-orange-700 font-bold">Cant. sugerida ({planDays}d)</th>
                    <th className="text-right p-2">Costo est.</th>
                    <th className="text-center p-2">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {purchasePlan.map((p) => {
                    const abcCls = p.clase_abc === 'A' ? 'bg-green-100 text-green-800' : p.clase_abc === 'B' ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-100 text-gray-800';
                    const estadoCls = p.estado === 'AGOTADO' ? 'bg-red-100 text-red-800' : 'bg-orange-100 text-orange-800';
                    const prioCls = p.prioridad === 0 ? 'bg-red-100 text-red-800' : p.prioridad === 1 ? 'bg-orange-100 text-orange-800' : 'bg-slate-100 text-slate-700';
                    const prioLabel = p.prioridad === 0 ? '🔴 Crítica' : p.prioridad === 1 ? '🟠 Alta' : '🟡 Normal';
                    return (
                      <tr key={p.product_id} className={`border-t hover:bg-muted/20 ${p.clase_abc === 'A' ? 'bg-yellow-50/40' : ''}`}>
                        <td className="p-2">
                          <p className="font-medium">{p.name}</p>
                          <p className="text-muted-foreground font-mono">{p.sku}</p>
                          <p className="text-[11px] text-muted-foreground">{p.category_name || 'Sin categoria'} · {p.supplier_name || 'Sin proveedor'}</p>
                        </td>
                        <td className="p-2 text-center">
                          <span className={`px-2 py-0.5 rounded text-xs font-medium ${prioCls}`}>{prioLabel}</span>
                        </td>
                        <td className="p-2 text-center">
                          <span className={`px-2 py-0.5 rounded font-bold ${abcCls}`}>{p.clase_abc}</span>
                        </td>
                        <td className="p-2 text-right font-bold">{p.stock}</td>
                        <td className="p-2 text-right">{p.velocidad_diaria.toFixed(3)}</td>
                        <td className="p-2 text-right">
                          <span className={p.dias_cobertura !== null && p.dias_cobertura < planDays ? 'text-rose-600 font-bold' : ''}>
                            {p.dias_cobertura !== null ? p.dias_cobertura : '∞'}
                          </span>
                        </td>
                        <td className="p-2 text-right font-bold text-orange-700 text-sm">{p.qty_sugerida}</td>
                        <td className="p-2 text-right text-emerald-700 font-medium">{formatCurrency(p.costo_estimado || 0)}</td>
                        <td className="p-2 text-center">
                          <span className={`px-2 py-0.5 rounded text-xs ${estadoCls}`}>{p.estado}</span>
                        </td>
                      </tr>
                    );
                  })}
                  {!purchasePlan.length && (
                    <tr><td colSpan={9} className="text-center p-8 text-muted-foreground">✅ Sin productos que requieran compra en este período</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Contar con la pistola — lo que usa el colaborador (y Diego si quiere) en la tienda.
// A ciegas: no muestra cuánto dice el sistema, así se cuenta de verdad. Diego ve las
// diferencias en la sesión de abajo y las aplica; el colaborador no puede aplicar.
// ─────────────────────────────────────────────────────────────
function ConteoColaborador() {
  const qc = useQueryClient();
  const [cantidad, setCantidad] = useState('1');
  const [codigo, setCodigo] = useState('');
  const [buscar, setBuscar] = useState('');
  const [ultimo, setUltimo] = useState<{ sku: string; nombre: string; contado: number } | null>(null);
  const [corregir, setCorregir] = useState('');
  const [camara, setCamara] = useState(false);
  const [sinAsociar, setSinAsociar] = useState<{ codigo: string; cantidad: number } | null>(null);
  const pistolaRef = useRef<HTMLInputElement>(null);
  const puede = usePuede();
  const puedeAsociar = puede('catalog:write') || puede('catalog:barcode');

  const { data: sesiones } = useQuery({ queryKey: ['inventory-counts'], queryFn: () => inventoryCounts.list() });
  const abierta = sesiones?.items.find((s) => s.status === 'draft' || s.status === 'in_progress');
  const { data: detalle } = useQuery({
    queryKey: ['inventory-counts', abierta?.id],
    queryFn: () => inventoryCounts.get(abierta!.id),
    enabled: !!abierta,
  });
  const { data: encontrados } = useQuery({
    queryKey: ['conteo-buscar', buscar],
    queryFn: () => inventory.list({ q: buscar, page_size: 8 }),
    enabled: buscar.trim().length >= 2,
  });

  const empezar = useMutation({
    mutationFn: () => inventoryCounts.create({ name: `Conteo ${new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })}` }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inventory-counts'] }); toast.success('Conteo abierto: ya puedes pasar la pistola'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const contar = useMutation({
    mutationFn: (p: { codigo: string; cantidad: number; sumar: boolean }) => inventoryCounts.contar(abierta!.id, p),
    onSuccess: (r) => {
      setUltimo({ sku: r.sku, nombre: r.nombre, contado: r.contado });
      setCodigo(''); setCantidad('1'); setBuscar(''); setCorregir(''); setSinAsociar(null);
      qc.invalidateQueries({ queryKey: ['inventory-counts', abierta?.id] });
      qc.invalidateQueries({ queryKey: ['inventory-counts'] });
      pistolaRef.current?.focus();
    },
    onError: (e: Error, p) => {
      // Código que nadie conoce: se asocia aquí mismo y se cuenta con la misma cantidad.
      if (e instanceof ApiError && e.status === 404 && p.sumar && puedeAsociar) setSinAsociar({ codigo: p.codigo, cantidad: p.cantidad });
      else toast.error(e.message);
      setCodigo(''); pistolaRef.current?.focus();
    },
  });
  const n = Math.max(1, parseInt(cantidad) || 1);
  const leerCamara = (c: string) => { if (!contar.isPending) contar.mutate({ codigo: c, cantidad: n, sumar: true }); };

  if (!abierta) {
    return (
      <Card className="p-6 text-center space-y-3">
        <ScanLine className="w-10 h-10 mx-auto text-brand-500" />
        <p className="font-semibold">No hay un conteo abierto</p>
        <p className="text-sm text-muted-foreground">Ábrelo y pasa la pistola por cada producto de la estantería. Puedes contar por partes, varios días.</p>
        <Button onClick={() => empezar.mutate()} disabled={empezar.isPending}>
          <PlayCircle className="w-4 h-4 mr-1" /> {empezar.isPending ? 'Abriendo…' : 'Empezar conteo'}
        </Button>
      </Card>
    );
  }

  const contados = (detalle?.items ?? []).filter((i) => i.counted_qty !== null);
  return (
    <Card className="p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold flex items-center gap-2"><ScanLine className="w-5 h-5 text-brand-600" /> Contar con la pistola</h2>
        <span className="text-xs text-muted-foreground">{abierta.name} · {contados.length} productos contados</span>
      </div>

      <div className="flex gap-2 items-end flex-wrap">
        <label className="text-xs font-medium">
          Cantidad
          <Input type="number" min={1} value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="w-20 h-12 text-lg text-center mt-1" />
        </label>
        <div className="flex-1 min-w-[220px]">
          <label className="text-xs font-medium">Código de barras</label>
          <input
            ref={pistolaRef}
            autoFocus
            autoComplete="off"
            inputMode="numeric"
            value={codigo}
            disabled={contar.isPending}
            onChange={(e) => setCodigo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !codigo.trim()) return;
              e.preventDefault();
              contar.mutate({ codigo: codigo.trim(), cantidad: n, sumar: true });
            }}
            placeholder="Pasa la pistola: suma la cantidad de la izquierda"
            className="w-full h-12 mt-1 px-3 rounded-lg border-2 border-brand-300 bg-brand-50/30 text-lg focus:outline-none focus:ring-2 focus:ring-brand-400"
          />
        </div>
        <BotonCamara abierta={camara} onClick={() => setCamara((c) => !c)} className="h-12" />
      </div>
      {camara && <Escaner alCerrar={() => setCamara(false)} alLeer={leerCamara} />}
      {sinAsociar && (
        <AsociarCodigo
          key={sinAsociar.codigo}
          codigo={sinAsociar.codigo}
          accion={`Asociar y contar ${sinAsociar.cantidad}`}
          onCancelar={() => setSinAsociar(null)}
          onAsociado={() => contar.mutate({ codigo: sinAsociar.codigo, cantidad: sinAsociar.cantidad, sumar: true })}
        />
      )}
      <p className="text-xs text-muted-foreground -mt-2">Si son varias unidades iguales, escribe la cantidad (ej. 12) y pasa la pistola una sola vez.</p>

      {ultimo && (
        <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="font-semibold truncate">{ultimo.nombre}</div>
            <div className="text-xs text-muted-foreground font-mono">{ultimo.sku}</div>
          </div>
          <div className="text-3xl font-bold text-emerald-700">{ultimo.contado}</div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Input type="number" min={0} value={corregir} onChange={(e) => setCorregir(e.target.value)} placeholder="Total real" className="w-28" />
            <Button variant="outline" size="sm" disabled={corregir === '' || contar.isPending}
              onClick={() => contar.mutate({ codigo: ultimo.sku, cantidad: Math.max(0, parseInt(corregir) || 0), sumar: false })}>
              Corregir total
            </Button>
          </div>
        </div>
      )}

      <div>
        <label className="text-xs font-medium">¿No tiene código o no lo lee? Búscalo por nombre</label>
        <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Ej: churu atún" className="mt-1" />
        {!!encontrados?.items.length && buscar.trim().length >= 2 && (
          <div className="mt-1 rounded-lg border border-border divide-y divide-border">
            {encontrados.items.map((p) => (
              <button key={p.product_id} type="button" disabled={contar.isPending}
                onClick={() => contar.mutate({ codigo: p.sku, cantidad: n, sumar: true })}
                className="w-full text-left px-3 py-2 text-sm hover:bg-brand-50 flex justify-between gap-2">
                <span className="truncate">{p.name}</span>
                <span className="text-xs text-brand-600 shrink-0">+{n}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {contados.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Lo que llevas contado ({contados.length})</summary>
          <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-border rounded-lg border border-border">
            {contados.map((i) => (
              <div key={i.id} className="px-3 py-1.5 flex justify-between gap-2">
                <span className="truncate">{i.product_name}</span>
                <span className="font-semibold">{i.counted_qty}</span>
              </div>
            ))}
          </div>
        </details>
      )}
      <p className="text-xs text-muted-foreground">Cuando termines, avísale a Diego: él revisa las diferencias y las aplica al inventario.</p>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────
// Conteo Físico Tab
// ─────────────────────────────────────────────────────────────────────────────

type ConteoView = 'list' | 'detail';

function statusLabel(status: string) {
  switch (status) {
    case 'draft': return { label: 'Borrador', className: 'bg-muted text-muted-foreground' };
    case 'in_progress': return { label: 'En progreso', className: 'bg-amber-100 text-amber-700' };
    case 'applied': return { label: 'Aplicado', className: 'bg-emerald-100 text-emerald-700' };
    case 'cancelled': return { label: 'Cancelado', className: 'bg-rose-100 text-rose-700' };
    default: return { label: status, className: 'bg-muted text-muted-foreground' };
  }
}

function ConteoTab() {
  const qc = useQueryClient();
  const [view, setView] = useState<ConteoView>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [previewRows, setPreviewRows] = useState<UploadPreviewRow[] | null>(null);
  const [previewStats, setPreviewStats] = useState<{ matched: number; not_found: number; with_difference: number; total_value_impact: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: sessionsData, isLoading } = useQuery({
    queryKey: ['inventory-counts'],
    queryFn: () => inventoryCounts.list(),
    staleTime: 30_000,
  });

  const { data: detail, isLoading: loadingDetail } = useQuery({
    queryKey: ['inventory-counts', selectedId],
    queryFn: () => inventoryCounts.get(selectedId!),
    enabled: !!selectedId && view === 'detail',
    staleTime: 15_000,
  });

  const createMut = useMutation({
    mutationFn: () => inventoryCounts.create({ name: newName.trim(), notes: newNotes.trim() || undefined }),
    onSuccess: (session) => {
      toast.success(`Sesión "${session.name}" creada con ${session.items_count} productos`);
      qc.invalidateQueries({ queryKey: ['inventory-counts'] });
      setCreating(false);
      setNewName('');
      setNewNotes('');
      setSelectedId(session.id);
      setView('detail');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: inventoryCounts.delete,
    onSuccess: () => {
      toast.success('Sesión eliminada');
      qc.invalidateQueries({ queryKey: ['inventory-counts'] });
      setView('list');
      setSelectedId(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const applyMut = useMutation({
    mutationFn: inventoryCounts.apply,
    onSuccess: (res) => {
      toast.success(
        `Conteo aplicado: ${res.products_adjusted} productos ajustados · Impacto ${res.total_value_impact >= 0 ? '+' : ''}${formatCurrency(res.total_value_impact)}`
      );
      qc.invalidateQueries({ queryKey: ['inventory-counts'] });
      qc.invalidateQueries({ queryKey: ['inventory-counts', selectedId] });
      qc.invalidateQueries({ queryKey: ['inventory-stock'] });
      setPreviewRows(null);
      setPreviewStats(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleUpload = async (file: File) => {
    if (!selectedId) return;
    setUploading(true);
    setPreviewRows(null);
    setPreviewStats(null);
    try {
      const res = await inventoryCounts.uploadExcel(selectedId, file);
      setPreviewRows(res.rows);
      setPreviewStats({ matched: res.matched, not_found: res.not_found, with_difference: res.with_difference, total_value_impact: res.total_value_impact });
      toast.success(`Excel procesado: ${res.matched} productos encontrados, ${res.with_difference} con diferencia`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  // ─── LIST VIEW ───────────────────────────────────────────────────────────

  if (view === 'list') {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2"><ClipboardList className="w-5 h-5 text-brand-600" /> Conteo Físico de Inventario</h2>
            <p className="text-sm text-muted-foreground">Descarga plantilla Excel → llena cantidades → sube → aplica ajustes</p>
          </div>
          <Button onClick={() => setCreating(true)}>
            <Plus className="w-4 h-4 mr-1" /> Nueva sesión
          </Button>
        </div>

        {isLoading ? (
          <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-16 bg-muted/40 rounded animate-pulse" />)}</div>
        ) : sessionsData?.items.length === 0 ? (
          <Card className="p-12 text-center text-muted-foreground">
            <ClipboardList className="w-12 h-12 mx-auto mb-3 opacity-20" />
            <p className="font-medium">No hay sesiones de conteo</p>
            <p className="text-sm mt-1">Crea una nueva sesión para iniciar el conteo físico</p>
            <Button className="mt-4" onClick={() => setCreating(true)}><Plus className="w-4 h-4 mr-1" /> Nueva sesión</Button>
          </Card>
        ) : (
          <div className="space-y-2">
            {sessionsData?.items.map((s) => {
              const st = statusLabel(s.status);
              return (
                <Card key={s.id} className="p-4 hover:shadow-md transition-shadow">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm">{s.name}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${st.className}`}>{st.label}</span>
                        {s.status === 'applied' && (
                          <span className="text-xs text-muted-foreground">por {s.applied_by} · {s.applied_at ? formatDate(s.applied_at) : ''}</span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                        <span>{s.items_count} productos</span>
                        {s.status !== 'draft' && (
                          <>
                            <span className="text-emerald-600">+{s.total_positive_delta} sobrantes</span>
                            <span className="text-rose-600">-{s.total_negative_delta} faltantes</span>
                            <span className={s.total_value_impact >= 0 ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                              Impacto: {s.total_value_impact >= 0 ? '+' : ''}{formatCurrency(s.total_value_impact)}
                            </span>
                          </>
                        )}
                        <span>{formatDate(s.created_at)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {s.status === 'applied' && (
                        <Button variant="outline" size="sm" onClick={() => inventoryCounts.downloadReport(s.id)} title="Descargar reporte">
                          <FileSpreadsheet className="w-4 h-4" />
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => { setSelectedId(s.id); setView('detail'); setPreviewRows(null); setPreviewStats(null); }}>
                        <Eye className="w-4 h-4 mr-1" /> Abrir
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {/* Create modal */}
        {creating && (
          <Dialog open onClose={() => setCreating(false)}>
            <div className="p-6 space-y-4 max-w-md">
              <h3 className="font-semibold text-lg flex items-center gap-2"><ClipboardList className="w-5 h-5" /> Nueva sesión de conteo</h3>
              <p className="text-sm text-muted-foreground">Se tomará un snapshot del stock actual de todos los productos activos.</p>
              <div>
                <label className="text-xs font-medium uppercase mb-1 block">Nombre de la sesión *</label>
                <Input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ej: Conteo mensual Mayo 2026"
                  onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim().length >= 2) createMut.mutate(); }}
                />
              </div>
              <div>
                <label className="text-xs font-medium uppercase mb-1 block">Notas (opcional)</label>
                <Input value={newNotes} onChange={(e) => setNewNotes(e.target.value)} placeholder="Bodega principal, turno mañana…" />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreating(false)}>Cancelar</Button>
                <Button onClick={() => createMut.mutate()} disabled={newName.trim().length < 2 || createMut.isPending}>
                  {createMut.isPending ? 'Creando…' : 'Crear sesión'}
                </Button>
              </DialogFooter>
            </div>
          </Dialog>
        )}
      </div>
    );
  }

  // ─── DETAIL VIEW ─────────────────────────────────────────────────────────

  const st = detail ? statusLabel(detail.status) : null;
  const canApply = detail?.status === 'in_progress' || (previewRows && detail?.status !== 'applied');
  const canDelete = detail?.status === 'draft' || detail?.status === 'in_progress';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={() => { setView('list'); setSelectedId(null); setPreviewRows(null); setPreviewStats(null); }} className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1">
          <ClipboardList className="w-4 h-4" /> Conteos
        </button>
        <ChevronRight className="w-4 h-4 text-muted-foreground" />
        <span className="text-sm font-medium">{detail?.name ?? 'Cargando…'}</span>
        {st && <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${st.className}`}>{st.label}</span>}
      </div>

      {loadingDetail && !detail ? (
        <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-10 bg-muted/40 rounded animate-pulse" />)}</div>
      ) : detail ? (
        <>
          {/* Progress bar (in_progress only) */}
          {detail.status === 'in_progress' && (
            <Card className="p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium">Progreso de conteo</span>
                <span className="text-sm font-bold text-brand-600">
                  {detail.items.filter(i => i.counted_qty !== null).length} / {detail.items.length} productos
                  {' '}({detail.items.length > 0 ? Math.round(detail.items.filter(i => i.counted_qty !== null).length / detail.items.length * 100) : 0}%)
                </span>
              </div>
              <div className="w-full bg-muted rounded-full h-2">
                <div
                  className="bg-brand-500 h-2 rounded-full transition-all"
                  style={{ width: `${detail.items.length > 0 ? Math.round(detail.items.filter(i => i.counted_qty !== null).length / detail.items.length * 100) : 0}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Puedes subir múltiples lotes parciales — solo se ajustarán los productos con conteo registrado.
              </p>
            </Card>
          )}

          {/* Summary cards */}
          {detail.status !== 'draft' && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-4">
                <div className="text-xs text-muted-foreground uppercase mb-1">Contados</div>
                <div className="text-2xl font-bold">{detail.total_products_counted}</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground uppercase mb-1">Con diferencia</div>
                <div className="text-2xl font-bold text-amber-600">{detail.total_with_difference}</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground uppercase mb-1">Sobrantes / Faltantes</div>
                <div className="text-lg font-bold">
                  <span className="text-emerald-600">+{detail.total_positive_delta}</span>
                  {' / '}
                  <span className="text-rose-600">-{detail.total_negative_delta}</span>
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground uppercase mb-1">Impacto valor</div>
                <div className={`text-2xl font-bold ${detail.total_value_impact >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {detail.total_value_impact >= 0 ? '+' : ''}{formatCurrency(detail.total_value_impact)}
                </div>
              </Card>
            </div>
          )}

          {/* Actions bar */}
          {detail.status !== 'applied' && (
            <Card className="p-4">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">
                    {detail.status === 'draft'
                      ? '1️⃣ Descarga la plantilla → 2️⃣ Llena el conteo → 3️⃣ Sube el archivo → 4️⃣ Aplica ajustes'
                      : '✅ Conteo en progreso. Puedes subir más lotes parciales. Solo se ajustan los productos con conteo registrado.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => inventoryCounts.downloadTemplate(detail.id)}
                  >
                    <Download className="w-4 h-4 mr-1" /> Descargar plantilla
                  </Button>

                  <input
                    ref={fileRef}
                    type="file"
                    accept=".xlsx,.xls"
                    className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) { handleUpload(f); e.target.value = ''; } }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                  >
                    <Upload className="w-4 h-4 mr-1" />
                    {uploading ? 'Procesando…' : 'Subir conteo'}
                  </Button>

                  {canApply && (
                    <Button
                      size="sm"
                      onClick={() => {
                        if (!confirm('¿Aplicar ajustes al stock? Esta acción no se puede deshacer.')) return;
                        applyMut.mutate(detail.id);
                      }}
                      disabled={applyMut.isPending}
                      className="bg-emerald-600 hover:bg-emerald-700"
                    >
                      <PlayCircle className="w-4 h-4 mr-1" />
                      {applyMut.isPending ? 'Aplicando…' : 'Aplicar ajustes'}
                    </Button>
                  )}

                  {canDelete && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => { if (confirm('¿Eliminar esta sesión?')) deleteMut.mutate(detail.id); }}
                      disabled={deleteMut.isPending}
                      className="text-rose-600 hover:text-rose-700 border-rose-200 hover:border-rose-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          )}

          {detail.status === 'applied' && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => inventoryCounts.downloadReport(detail.id)}>
                <FileSpreadsheet className="w-4 h-4 mr-1" /> Descargar reporte
              </Button>
            </div>
          )}

          {/* Preview from upload */}
          {previewRows && previewRows.length > 0 && previewStats && (
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-border bg-amber-50 flex items-center gap-3 flex-wrap">
                <span className="font-semibold text-sm text-amber-700">Vista previa de diferencias</span>
                <span className="text-xs text-muted-foreground">{previewStats.matched} encontrados · {previewStats.not_found} no encontrados · {previewStats.with_difference} con diferencia</span>
                <span className={`text-sm font-bold ml-auto ${previewStats.total_value_impact >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  Impacto: {previewStats.total_value_impact >= 0 ? '+' : ''}{formatCurrency(previewStats.total_value_impact)}
                </span>
              </div>
              <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground sticky top-0">
                    <tr>
                      <th className="text-left px-4 py-2">SKU</th>
                      <th className="text-left px-4 py-2">Producto</th>
                      <th className="text-right px-4 py-2">Sistema</th>
                      <th className="text-right px-4 py-2">Contado</th>
                      <th className="text-right px-4 py-2">Diferencia</th>
                      <th className="text-right px-4 py-2">Impacto $</th>
                      <th className="text-center px-4 py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, i) => (
                      <tr key={i} className={`border-t border-border ${row.status === 'surplus' ? 'bg-emerald-50/60' : row.status === 'shortage' ? 'bg-rose-50/60' : row.status === 'not_found' ? 'bg-amber-50/60' : ''}`}>
                        <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{row.sku}</td>
                        <td className="px-4 py-2 text-xs max-w-[200px] truncate">{row.product_name}</td>
                        <td className="px-4 py-2 text-right">{row.system_qty}</td>
                        <td className="px-4 py-2 text-right font-semibold">{row.counted_qty}</td>
                        <td className={`px-4 py-2 text-right font-bold ${row.delta > 0 ? 'text-emerald-700' : row.delta < 0 ? 'text-rose-700' : 'text-muted-foreground'}`}>
                          {row.delta > 0 ? '+' : ''}{row.delta}
                        </td>
                        <td className={`px-4 py-2 text-right text-xs ${row.value_impact >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {row.value_impact >= 0 ? '+' : ''}{formatCurrency(row.value_impact)}
                        </td>
                        <td className="px-4 py-2 text-center">
                          <span className={`text-xs px-2 py-0.5 rounded-full ${row.status === 'ok' ? 'bg-muted text-muted-foreground' : row.status === 'surplus' ? 'bg-emerald-100 text-emerald-700' : row.status === 'shortage' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>
                            {row.status === 'ok' ? 'OK' : row.status === 'surplus' ? 'Sobrante' : row.status === 'shortage' ? 'Faltante' : 'No encontrado'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* Full items table (applied session) */}
          {detail.status === 'applied' && detail.items.filter(i => i.counted_qty !== null).length > 0 && (
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-border">
                <span className="font-semibold text-sm">Detalle del conteo aplicado ({detail.items.filter(i => i.counted_qty !== null).length} productos)</span>
              </div>
              <div className="overflow-x-auto max-h-[450px] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground sticky top-0">
                    <tr>
                      <th className="text-left px-4 py-2">SKU</th>
                      <th className="text-left px-4 py-2">Producto</th>
                      <th className="text-left px-4 py-2">Categoría</th>
                      <th className="text-right px-4 py-2">Sistema</th>
                      <th className="text-right px-4 py-2">Contado</th>
                      <th className="text-right px-4 py-2">Delta</th>
                      <th className="text-right px-4 py-2">Impacto $</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.items.filter(i => i.counted_qty !== null).map((item) => (
                      <tr key={item.id} className={`border-t border-border ${(item.delta ?? 0) > 0 ? 'bg-emerald-50/40' : (item.delta ?? 0) < 0 ? 'bg-rose-50/40' : ''}`}>
                        <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{item.sku}</td>
                        <td className="px-4 py-2 text-xs">{item.product_name}</td>
                        <td className="px-4 py-2 text-xs text-muted-foreground">{item.category_name ?? '—'}</td>
                        <td className="px-4 py-2 text-right">{item.system_qty}</td>
                        <td className="px-4 py-2 text-right font-semibold">{item.counted_qty}</td>
                        <td className={`px-4 py-2 text-right font-bold text-xs ${(item.delta ?? 0) > 0 ? 'text-emerald-700' : (item.delta ?? 0) < 0 ? 'text-rose-700' : 'text-muted-foreground'}`}>
                          {(item.delta ?? 0) > 0 ? '+' : ''}{item.delta ?? 0}
                        </td>
                        <td className={`px-4 py-2 text-right text-xs ${(item.value_impact ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {(item.value_impact ?? 0) >= 0 ? '+' : ''}{formatCurrency(item.value_impact ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* In-progress: show already-counted items when no fresh preview */}
          {detail.status === 'in_progress' && previewRows === null && detail.items.some(i => i.counted_qty !== null) && (
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                <span className="font-semibold text-sm">Productos ya contados en esta sesión</span>
                <span className="text-xs text-muted-foreground">{detail.items.filter(i => i.counted_qty !== null).length} de {detail.items.length}</span>
              </div>
              <div className="overflow-x-auto max-h-[350px] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground sticky top-0">
                    <tr>
                      <th className="text-left px-4 py-2">SKU</th>
                      <th className="text-left px-4 py-2">Producto</th>
                      <th className="text-left px-4 py-2">Categoría</th>
                      <th className="text-right px-4 py-2">Sistema</th>
                      <th className="text-right px-4 py-2">Contado</th>
                      <th className="text-right px-4 py-2">Diferencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.items.filter(i => i.counted_qty !== null).sort((a, b) => (a.category_name ?? '').localeCompare(b.category_name ?? '') || a.product_name.localeCompare(b.product_name)).map((item) => (
                      <tr key={item.id} className={`border-t border-border ${(item.delta ?? 0) > 0 ? 'bg-emerald-50/40' : (item.delta ?? 0) < 0 ? 'bg-rose-50/40' : ''}`}>
                        <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{item.sku}</td>
                        <td className="px-4 py-2 text-xs">{item.product_name}</td>
                        <td className="px-4 py-2 text-xs text-muted-foreground">{item.category_name ?? '—'}</td>
                        <td className="px-4 py-2 text-right text-muted-foreground">{item.system_qty}</td>
                        <td className="px-4 py-2 text-right font-semibold">{item.counted_qty}</td>
                        <td className={`px-4 py-2 text-right font-bold text-xs ${(item.delta ?? 0) > 0 ? 'text-emerald-700' : (item.delta ?? 0) < 0 ? 'text-rose-700' : 'text-muted-foreground'}`}>
                          {(item.delta ?? 0) > 0 ? '+' : ''}{item.delta ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* Draft: show product snapshot */}
          {detail.status === 'draft' && previewRows === null && (
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-border">
                <span className="font-semibold text-sm">Snapshot de productos ({detail.items.length})</span>
                <span className="text-xs text-muted-foreground ml-2">Descarga la plantilla para ver con formato Excel</span>
              </div>
              <div className="overflow-x-auto max-h-[350px] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs uppercase text-muted-foreground sticky top-0">
                    <tr>
                      <th className="text-left px-4 py-2">SKU</th>
                      <th className="text-left px-4 py-2">Producto</th>
                      <th className="text-left px-4 py-2">Categoría</th>
                      <th className="text-right px-4 py-2">Stock al momento</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.items.map((item) => (
                      <tr key={item.id} className="border-t border-border hover:bg-muted/20">
                        <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{item.sku}</td>
                        <td className="px-4 py-2 text-xs">{item.product_name}</td>
                        <td className="px-4 py-2 text-xs text-muted-foreground">{item.category_name ?? '—'}</td>
                        <td className="px-4 py-2 text-right font-semibold">{item.system_qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}

// Cargar inventario con el lector (19-dic-2026): cada lectura suma la cantidad al lote de
// abajo; nada cambia hasta "Aplicar". Código desconocido → se asocia ahí mismo.
function CargaConLector({ onLeido }: { onLeido: (row: StockRow, n: number) => void }) {
  const [cantidad, setCantidad] = useState('1');
  const [codigo, setCodigo] = useState('');
  const [camara, setCamara] = useState(false);
  const [sinAsociar, setSinAsociar] = useState<string | null>(null);
  const n = parseInt(cantidad) || 1;
  const porCodigo = async (c: string) => {
    const r = await inventory.list({ q: c, page_size: 5 });
    return r.items.find((x) => x.sku.toLowerCase() === c.toLowerCase()); // solo exacto: nunca "el que se parezca"
  };
  const leer = async (c: string) => {
    try {
      const p = await products.byBarcode(c).catch(() => null);
      const row = p ? (await inventory.list({ q: p.sku, page_size: 5 })).items.find((x) => x.product_id === p.id) : await porCodigo(c);
      if (!row) { setSinAsociar(c); return; }
      setSinAsociar(null);
      onLeido(row, n);
      toast.success(`${n > 0 ? '+' : ''}${n} ${row.name}`, { duration: 1200 });
      setCantidad('1');
    } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="rounded-xl border-2 border-brand-200 bg-brand-50/30 p-3 space-y-2">
      <p className="text-sm font-medium flex items-center gap-2"><ScanLine className="w-4 h-4 text-brand-600" /> Cargar con el lector</p>
      <div className="flex gap-2 items-end">
        <label className="text-xs font-medium">Cantidad
          <Input type="number" value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="w-20 h-10 text-center mt-1" />
        </label>
        <input
          autoComplete="off" inputMode="numeric" value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && codigo.trim()) { e.preventDefault(); leer(codigo.trim()); setCodigo(''); } }}
          placeholder="Pistola: suma la cantidad al lote"
          className="flex-1 min-w-0 h-10 px-3 rounded-lg border-2 border-brand-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-400"
        />
        <BotonCamara abierta={camara} onClick={() => setCamara((c) => !c)} className="h-10" />
      </div>
      <p className="text-xs text-muted-foreground">Usa cantidad negativa (ej. -1) para sacar unidades. Nada cambia hasta que apliques el lote.</p>
      {camara && <Escaner alCerrar={() => setCamara(false)} alLeer={leer} />}
      {sinAsociar && (
        <AsociarCodigo key={sinAsociar} codigo={sinAsociar} accion="Asociar y cargar" onCancelar={() => setSinAsociar(null)}
          onAsociado={() => { const c = sinAsociar; setSinAsociar(null); leer(c); }} />
      )}
    </div>
  );
}

function AjustesTab() {
  const qc = useQueryClient();
  const [searchQ, setSearchQ] = useBorrador('inventario:ajustes:buscar', '');
  const [selected, setSelected] = useBorrador<StockRow | null>('inventario:ajustes:producto', null);
  const [delta, setDelta] = useBorrador('inventario:ajustes:cantidad', '');
  const [notes, setNotes] = useBorrador('inventario:ajustes:notas', '');
  const [batch, setBatch] = useBorrador<{ product_id: string; name: string; sku: string; current: number; delta: number; notes: string }[]>('inventario:ajustes:lote', []);

  const { data: searchData, isLoading: searching } = useQuery({
    queryKey: ['inventory-search-ajuste', searchQ],
    queryFn: () => inventory.list({ q: searchQ || undefined, page_size: 10, page: 1 }),
    enabled: searchQ.length >= 2,
    staleTime: 10_000,
  });

  const { data: adjHistory, isLoading: loadingHistory } = useQuery({
    queryKey: ['inventory-adjustments'],
    queryFn: () => inventory.movements({ movement_type: 'ADJUSTMENT', limit: 100 }),
    staleTime: 30_000,
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['inventory-stock'] });
    qc.invalidateQueries({ queryKey: ['inventory-movements'] });
    qc.invalidateQueries({ queryKey: ['inventory-adjustments'] });
    qc.invalidateQueries({ queryKey: ['stock-alerts'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const adjustMut = useMutation({
    mutationFn: inventory.adjust,
    onSuccess: () => {
      toast.success('Ajuste guardado');
      invalidateAll();
      setDelta('');
      setNotes('');
      setSelected(null);
      setSearchQ('');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const batchMut = useMutation({
    mutationFn: () => inventory.adjustBatch({
      items: batch.map((b) => ({ product_id: b.product_id, quantity_delta: b.delta, notes: b.notes || undefined })),
    }),
    onSuccess: (res) => {
      toast.success(`${res.applied} ajuste${res.applied !== 1 ? 's' : ''} aplicado${res.applied !== 1 ? 's' : ''}`);
      invalidateAll();
      setBatch([]);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deltaNum = parseInt(delta) || 0;

  const addToBatch = () => {
    if (!selected) return;
    if (!deltaNum) { toast.error('La cantidad no puede ser cero'); return; }
    setBatch((prev) => {
      const idx = prev.findIndex((b) => b.product_id === selected.product_id);
      const entry = {
        product_id: selected.product_id,
        name: selected.name,
        sku: selected.sku,
        current: selected.quantity,
        delta: deltaNum,
        notes,
      };
      if (idx >= 0) { const copy = [...prev]; copy[idx] = entry; return copy; }
      return [...prev, entry];
    });
    setSelected(null);
    setSearchQ('');
    setDelta('');
    setNotes('');
  };

  const batchTotalDelta = batch.reduce((s, b) => s + b.delta, 0);

  return (
    <div className="space-y-5">
      <BorradorAviso prefijo="inventario:ajustes" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Form */}
        <Card className="p-5 space-y-4">
          <div>
            <h2 className="font-semibold text-base flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-brand-600" /> Ajustes de stock por lote
            </h2>
            <p className="text-sm text-muted-foreground mt-1">Agrega varios productos a la lista y aplica todos los ajustes de una sola vez. Quedan registrados en el historial.</p>
          </div>
          <CargaConLector onLeido={(row, n) => setBatch((prev) => {
            const i = prev.findIndex((b) => b.product_id === row.product_id);
            if (i >= 0) { const c = [...prev]; c[i] = { ...c[i], delta: c[i].delta + n }; return c; }
            return [...prev, { product_id: row.product_id, name: row.name, sku: row.sku, current: row.quantity, delta: n, notes: 'Carga con lector' }];
          })} />

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
            <Input
              value={searchQ}
              onChange={(e) => { setSearchQ(e.target.value); setSelected(null); }}
              placeholder="Buscar por SKU o nombre…"
              className="pl-9"
            />
          </div>

          {searchQ.length >= 2 && !selected && (
            <div className="border border-border rounded-lg overflow-hidden shadow-sm">
              {searching ? (
                <div className="p-3 text-sm text-muted-foreground text-center">Buscando…</div>
              ) : (searchData?.items.length ?? 0) === 0 ? (
                <div className="p-3 text-sm text-muted-foreground text-center">Sin resultados para "{searchQ}"</div>
              ) : (
                <div className="max-h-52 overflow-y-auto divide-y divide-border">
                  {searchData?.items.map((s) => (
                    <button
                      key={s.product_id}
                      className="w-full text-left px-4 py-2.5 hover:bg-muted/40 transition-colors flex items-center justify-between gap-2"
                      onClick={() => { setSelected(s); setSearchQ(s.name); }}
                    >
                      <div>
                        <div className="text-sm font-medium">{s.name}</div>
                        <div className="text-xs text-muted-foreground font-mono">{s.sku}</div>
                      </div>
                      <Badge variant={s.quantity <= 0 ? 'danger' : s.quantity < 5 ? 'warning' : 'success'}>{s.quantity}</Badge>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selected && (
            <div className="bg-muted/40 rounded-lg p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium text-sm truncate">{selected.name}</div>
                <div className="text-xs text-muted-foreground font-mono">{selected.sku}</div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <div className="text-right">
                  <div className="text-xs text-muted-foreground">Stock actual</div>
                  <div className="font-bold text-xl">{selected.quantity}</div>
                </div>
                <button onClick={() => { setSelected(null); setSearchQ(''); setDelta(''); }} className="p-1 text-muted-foreground hover:text-foreground">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {selected && (
            <>
              <div>
                <label className="text-xs font-medium text-muted-foreground uppercase mb-1.5 block">Cantidad (+ entrada / − salida)</label>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setDelta(String(deltaNum - 1))}><Minus className="w-3 h-3" /></Button>
                  <Input type="number" value={delta} onChange={(e) => setDelta(e.target.value)} className="text-center" autoFocus placeholder="0" />
                  <Button type="button" variant="outline" size="sm" onClick={() => setDelta(String(deltaNum + 1))}><Plus className="w-3 h-3" /></Button>
                </div>
                {deltaNum !== 0 && (
                  <p className="text-xs mt-1.5 text-muted-foreground">
                    Stock resultante: <strong className={deltaNum > 0 ? 'text-emerald-600' : 'text-rose-600'}>{selected.quantity + deltaNum}</strong> unidades
                    <span className={`ml-1 ${deltaNum > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>({deltaNum > 0 ? '+' : ''}{deltaNum})</span>
                  </p>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground uppercase mb-1.5 block">Motivo / Notas</label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej: Merma, devolución, corrección…" />
              </div>
              <div className="flex gap-2">
                <Button className="flex-1" onClick={addToBatch} disabled={!deltaNum}>
                  <Plus className="w-4 h-4 mr-1" /> Añadir a la lista
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (!deltaNum) return toast.error('La cantidad no puede ser cero');
                    adjustMut.mutate({ product_id: selected.product_id as any, quantity_delta: deltaNum, notes: notes || undefined });
                  }}
                  disabled={adjustMut.isPending || !deltaNum}
                  title="Aplicar solo este ajuste de inmediato"
                >
                  {adjustMut.isPending ? 'Guardando…' : 'Guardar ahora'}
                </Button>
              </div>
            </>
          )}

          {!selected && searchQ.length < 2 && batch.length === 0 && (
            <div className="text-center py-8 text-muted-foreground">
              <SlidersHorizontal className="w-10 h-10 mx-auto mb-2 opacity-20" />
              <p className="text-sm">Escribe al menos 2 caracteres para buscar un producto</p>
            </div>
          )}

          {/* Lista de ajustes pendientes (lote) */}
          {batch.length > 0 && (
            <div className="border-t border-border pt-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold flex items-center gap-1.5">
                  <ClipboardList className="w-4 h-4 text-brand-600" /> Lista de ajustes ({batch.length})
                </span>
                <button onClick={() => setBatch([])} className="text-xs text-muted-foreground hover:text-rose-600">Vaciar lista</button>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-border border border-border rounded-lg">
                {batch.map((b) => (
                  <div key={b.product_id} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{b.name}</div>
                      <div className="text-xs text-muted-foreground font-mono">{b.sku} · {b.current} → {b.current + b.delta}</div>
                      {b.notes && <div className="text-[11px] text-muted-foreground truncate">📝 {b.notes}</div>}
                    </div>
                    <span className={`font-bold text-sm ${b.delta > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{b.delta > 0 ? '+' : ''}{b.delta}</span>
                    <button
                      onClick={() => setBatch((prev) => prev.filter((x) => x.product_id !== b.product_id))}
                      className="p-1 text-muted-foreground hover:text-rose-600"
                      title="Quitar"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Neto del lote:</span>
                <span className={`font-bold ${batchTotalDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{batchTotalDelta > 0 ? '+' : ''}{batchTotalDelta} uds</span>
              </div>
              <Button className="w-full" onClick={() => batchMut.mutate()} disabled={batchMut.isPending}>
                {batchMut.isPending ? 'Aplicando…' : `Aplicar ${batch.length} ajuste${batch.length !== 1 ? 's' : ''}`}
              </Button>
            </div>
          )}
        </Card>

        {/* Stats */}
        <Card className="p-5">
          <h3 className="font-semibold text-sm mb-3 flex items-center gap-2"><History className="w-4 h-4 text-brand-600" /> Resumen de ajustes</h3>
          {loadingHistory ? (
            <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-10 bg-muted/40 rounded animate-pulse" />)}</div>
          ) : (() => {
            const items = adjHistory?.items ?? [];
            const entradas = items.filter(m => m.quantity_delta > 0);
            const salidas = items.filter(m => m.quantity_delta < 0);
            const totalEntrada = entradas.reduce((s, m) => s + m.quantity_delta, 0);
            const totalSalida = salidas.reduce((s, m) => s + m.quantity_delta, 0);
            return (
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3 bg-emerald-50 rounded-lg">
                  <span className="text-sm text-emerald-700">Entradas (+)</span>
                  <span className="font-bold text-emerald-700">+{totalEntrada} uds · {entradas.length} ajustes</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-rose-50 rounded-lg">
                  <span className="text-sm text-rose-700">Salidas (−)</span>
                  <span className="font-bold text-rose-700">{totalSalida} uds · {salidas.length} ajustes</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-muted/40 rounded-lg">
                  <span className="text-sm text-muted-foreground">Total registrados</span>
                  <span className="font-bold">{items.length} movimientos</span>
                </div>
              </div>
            );
          })()}
        </Card>
      </div>

      {/* History table */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-3">
          <span className="font-semibold text-sm">Historial de ajustes</span>
          <span className="text-xs text-muted-foreground">Últimos 100 ajustes manuales</span>
          <Button variant="outline" size="sm" className="ml-auto" onClick={() => qc.invalidateQueries({ queryKey: ['inventory-adjustments'] })}>
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left px-4 py-3">Fecha</th>
                <th className="text-left px-4 py-3">Producto</th>
                <th className="text-right px-4 py-3">Delta</th>
                <th className="text-right px-4 py-3">Stock resultante</th>
                <th className="text-left px-4 py-3">Notas</th>
                <th className="text-left px-4 py-3">Usuario</th>
              </tr>
            </thead>
            <tbody>
              {loadingHistory ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-t border-border">
                    <td colSpan={6}><div className="h-8 bg-muted/40 animate-pulse mx-4 my-2 rounded" /></td>
                  </tr>
                ))
              ) : (adjHistory?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-12 text-muted-foreground">
                    <SlidersHorizontal className="w-10 h-10 mx-auto mb-2 opacity-20" />
                    <p className="text-sm">No hay ajustes registrados aún</p>
                  </td>
                </tr>
              ) : adjHistory?.items.map((m) => (
                <tr key={m.id} className={`border-t border-border hover:bg-muted/20 ${m.quantity_delta > 0 ? 'bg-emerald-50/30' : 'bg-rose-50/30'}`}>
                  <td className="px-4 py-2 text-xs text-muted-foreground whitespace-nowrap">{formatDate(m.occurred_at)}</td>
                  <td className="px-4 py-2">
                    <div className="font-medium text-xs">{m.product_name}</div>
                    <div className="text-xs text-muted-foreground font-mono">{m.product_sku}</div>
                  </td>
                  <td className={`px-4 py-2 text-right font-bold text-sm ${m.quantity_delta > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {m.quantity_delta > 0 ? '+' : ''}{m.quantity_delta}
                  </td>
                  <td className="px-4 py-2 text-right text-muted-foreground">{m.quantity_after}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground max-w-xs truncate">{m.notes ?? '—'}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{m.created_by ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

