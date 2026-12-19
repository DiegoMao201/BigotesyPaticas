'use client';

import { useState, useMemo, useEffect } from 'react';
import { useBorrador, descartarBorrador, useHayBorrador, leerBorrador, useClavesConBorrador } from '@/lib/borradores';
import { PendienteAviso } from '@/components/PendienteAviso';
import { BorradorAviso } from '@/components/BorradorAviso';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ShoppingCart, Upload, FileText, Plus, Trash2, Search, Save, Eye, Truck, Sparkles,
  AlertTriangle, CheckCircle2, Package, X, FileUp, Edit2, RefreshCw, Wallet, CalendarClock, Inbox,
  PackageCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Escaner, BotonCamara } from '@/components/Escaner';
import { RecepcionCompra } from '@/components/RecepcionCompra';
import {
  purchases, suppliers as suppliersApi, products as productsApi, adminEtl,
  type ParsedInvoice, type ParsedItem, type Supplier, type SupplierIn,
  type PurchaseSummary, type PurchasePaymentMethod, PURCHASE_PAYMENT_METHOD_LABELS,
  type InboxInvoice, type Product,
} from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogBody, DialogFooter } from '@/components/ui/dialog';
import { Pagination } from '@/components/ui/pagination';

type Tab = 'historial' | 'cartera' | 'correo' | 'nueva-xml' | 'nueva-manual';
/** Factura que viene del correo, ya leída: se abre directo en el paso de revisión */
type DesdeCorreo = { id: string; parsed: ParsedInvoice; etiqueta: string };
type Step = 1 | 2 | 3;

function PaymentMethodSelect({
  value, onChange,
}: { value: PurchasePaymentMethod; onChange: (v: PurchasePaymentMethod) => void }) {
  return (
    <select
      className="w-full border rounded px-3 py-2"
      value={value}
      onChange={(e) => onChange(e.target.value as PurchasePaymentMethod)}
    >
      {(Object.keys(PURCHASE_PAYMENT_METHOD_LABELS) as PurchasePaymentMethod[]).map((m) => (
        <option key={m} value={m}>{PURCHASE_PAYMENT_METHOD_LABELS[m]}</option>
      ))}
    </select>
  );
}

// Contar al recibir (19-dic-2026): la compra queda "Por recibir" y no toca el inventario
// hasta que se cuente con el lector en su detalle (components/RecepcionCompra.tsx).
function ContarAlRecibir({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 rounded-lg border border-brand-200 bg-brand-50/40 p-3 text-sm cursor-pointer">
      <input type="checkbox" className="mt-1" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <b>Contar la mercancía con el lector al recibirla</b>
        <span className="block text-xs text-muted-foreground">Queda &quot;Por recibir&quot; y no suma al inventario hasta que la cuentes en Historial → la compra → Recibir mercancía. Sin marcar, entra lo que dice la factura de una vez.</span>
      </span>
    </label>
  );
}

const ESTADO_COMPRA: Record<string, [string, string]> = {
  received: ['Recibida', 'bg-green-100 text-green-700'],
  confirmed: ['Por recibir', 'bg-amber-100 text-amber-800'],
  draft: ['Borrador', 'bg-yellow-100 text-yellow-700'],
  cancelled: ['Anulada', 'bg-gray-100 text-gray-700'],
};

function PaymentStatusBadge({ status, dueDate }: { status: string; dueDate: string | null }) {
  if (status !== 'pendiente') return <Badge className="bg-green-100 text-green-700">Pagada</Badge>;
  const vencida = dueDate ? new Date(dueDate + 'T23:59:59') < new Date() : false;
  return (
    <Badge className={vencida ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}>
      {vencida ? 'Vencida' : 'Pendiente'}{dueDate ? ` · ${new Date(dueDate + 'T00:00:00').toLocaleDateString('es-CO')}` : ''}
    </Badge>
  );
}

interface EditableItem extends ParsedItem {
  _id: string;
  factor_pack: number;
  margen_pct: number;
}

const DEFAULT_MARGIN = 20;

// ─── Matemática de la factura (26-sep-2026) ─────────────────────────
// Diego: "facturas con descuento al final o por línea… no lo está teniendo en
// cuenta al subir el XML". Una sola fuente de verdad para la grilla, los totales
// y lo que se guarda. Norma DIAN UBL 2.1:
//   neto de línea  = cantidad × costo unitario − descuento $ + cargos
//   IVA de línea   = neto × IVA %
//   total factura  = Σ(neto + IVA) − descuento global + cargos globales
// El descuento global no cambia la base del IVA de cada línea: se reparte al final
// en proporción al valor con IVA de cada producto.
const r2 = (n: number) => Math.round(n * 100) / 100;
const lineaBruta = (it: EditableItem) => it.cantidad * it.costo_base_unitario;
const lineaNeta = (it: EditableItem) => Math.max(0, lineaBruta(it) - (it.descuento || 0) + (it.cargos || 0));
const lineaConIva = (it: EditableItem) => lineaNeta(it) * (1 + (it.iva_pct || 0) / 100);

function totalesFactura(items: EditableItem[], descGlobal: number, cargosGlobal: number) {
  const bruto = items.reduce((s, it) => s + lineaBruta(it), 0);
  const descLineas = items.reduce((s, it) => s + (it.descuento || 0), 0);
  const cargosLineas = items.reduce((s, it) => s + (it.cargos || 0), 0);
  const base = items.reduce((s, it) => s + lineaNeta(it), 0);
  const iva = items.reduce((s, it) => s + lineaNeta(it) * (it.iva_pct || 0) / 100, 0);
  const total = base + iva - (descGlobal || 0) + (cargosGlobal || 0);
  return { bruto, descLineas, cargosLineas, base, iva, total };
}

/** Costo unitario SIN IVA que se guarda: neto de la línea + su parte del descuento/cargo
 *  global + su parte del transporte (todo repartido por valor con IVA). El backend le
 *  suma el IVA (no somos responsables de IVA: es costo real). */
function costoUnitarioFinal(
  it: EditableItem, todos: EditableItem[], descGlobal: number, cargosGlobal: number, transporte: number,
) {
  const baseReparto = todos.reduce((s, x) => s + lineaConIva(x), 0);
  const peso = baseReparto > 0 ? lineaConIva(it) / baseReparto : 0;
  const conIvaFinal = lineaConIva(it) + peso * ((cargosGlobal || 0) - (descGlobal || 0) + (transporte || 0));
  const unidades = it.cantidad || 1;
  return r2(conIvaFinal / (1 + (it.iva_pct || 0) / 100) / unidades);
}

export default function PurchasesPage() {
  // pestaña y factura del correo en curso sobreviven a salir de Compras (lib/borradores.ts)
  const [tab, setTab] = useBorrador<Tab>('vista:compras:tab', 'historial');
  const [desdeCorreo, setDesdeCorreo] = useBorrador<DesdeCorreo | null>('compras:xml:correo', null);
  const xmlEnCurso = useHayBorrador('compras:xml:factura');
  // Qué quedó a medias en las otras pestañas: el menú decía "en curso" y desde el
  // Historial no había cómo verlo (10-nov-2026).
  const xmlPendiente = useClavesConBorrador('compras:xml').length > 0 && tab !== 'nueva-xml';
  const manualPendiente = useClavesConBorrador('compras:manual').length > 0 && tab !== 'nueva-manual';
  const resumen = (pref: string, provClave: string) => {
    const prov = leerBorrador<string>(`${pref}:${provClave}`) || leerBorrador<string>(`${pref}:nombre`);
    const n = leerBorrador<unknown[]>(`${pref}:items`)?.length ?? 0;
    const folio = leerBorrador<string>(`${pref}:folio`);
    return [prov, folio && `factura ${folio}`, n > 0 && `${n} producto${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  };
  const qc = useQueryClient();
  const pendientesQ = useQuery({ queryKey: ['inbox', 'pendiente'], queryFn: () => purchases.inbox.list('pendiente'), refetchInterval: 120_000 });
  const nPendientes = pendientesQ.data?.conteo?.pendiente ?? 0;
  const bootstrapMut = useMutation({
    mutationFn: () => adminEtl.bootstrapSuppliers(),
    onSuccess: (res) => {
      toast.success(`Proveedores creados: ${res.created} nuevos, ${res.skipped} ya existían`);
      qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (e: Error) => toast.error(`Error: ${e.message}`),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <ShoppingCart className="h-8 w-8 text-orange-500" />
            Compras a Proveedores
          </h1>
          <p className="text-gray-600 mt-1">Carga facturas DIAN, asocia productos y genera órdenes</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => bootstrapMut.mutate()}
          disabled={bootstrapMut.isPending}
          className="text-orange-600 border-orange-300 hover:bg-orange-50"
        >
          <RefreshCw className="w-4 h-4 mr-1" />
          {bootstrapMut.isPending ? 'Importando…' : 'Importar proveedores legados'}
        </Button>
      </div>

      {xmlPendiente && (
        <PendienteAviso
          texto={<>Compra con <b>XML DIAN</b> a medio cargar{(desdeCorreo?.etiqueta || resumen('compras:xml', 'proveedorNombre')) ? <>: <b>{desdeCorreo?.etiqueta || resumen('compras:xml', 'proveedorNombre')}</b></> : ''}.</>}
          onContinuar={() => setTab('nueva-xml')}
          onDescartar={() => descartarBorrador('compras:xml')}
        />
      )}
      {manualPendiente && (
        <PendienteAviso
          texto={<>Compra <b>manual</b> a medio hacer{resumen('compras:manual', 'proveedorNombre') ? <>: <b>{resumen('compras:manual', 'proveedorNombre')}</b></> : ''}.</>}
          onContinuar={() => setTab('nueva-manual')}
          onDescartar={() => descartarBorrador('compras:manual')}
        />
      )}

      <div className="flex gap-2 border-b">
        {[
          { id: 'historial', label: 'Historial', icon: FileText },
          { id: 'cartera', label: 'Cartera con proveedores', icon: Wallet },
          { id: 'correo', label: 'Facturas por cargar', icon: Inbox, badge: nPendientes },
          { id: 'nueva-xml', label: 'Nueva con XML DIAN', icon: FileUp },
          { id: 'nueva-manual', label: 'Nueva manual', icon: Edit2 },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => { setTab(t.id as Tab); if (t.id === 'nueva-xml' && !xmlEnCurso) setDesdeCorreo(null); }}
            className={`px-4 py-2 font-medium border-b-2 transition flex items-center gap-2 ${
              tab === t.id ? 'border-orange-500 text-orange-600' : 'border-transparent text-gray-600 hover:text-gray-900'
            }`}
          >
            <t.icon className="h-4 w-4" />{t.label}
            {'badge' in t && (t as { badge?: number }).badge ? (
              <span className="ml-1 min-w-5 h-5 px-1.5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center">
                {(t as { badge?: number }).badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === 'historial' && <HistorialTab />}
      {tab === 'cartera' && <CarteraTab />}
      {tab === 'correo' && (
        <FacturasCorreoTab
          onCargar={(d) => {
            // Otra compra XML a medias: avisar antes de reemplazarla.
            const otra = xmlEnCurso && leerBorrador<string | null>('compras:xml:origen') !== d.id;
            if (otra && !window.confirm(`Tienes otra compra con XML a medio cargar${desdeCorreo?.etiqueta ? ` (${desdeCorreo.etiqueta})` : ''}. ¿La reemplazo por ${d.etiqueta}?`)) return;
            setDesdeCorreo(d);
            setTab('nueva-xml');
          }}
        />
      )}
      {tab === 'nueva-xml' && (
        <NuevaXmlTab
          key={desdeCorreo?.id ?? 'manual'}
          inicial={desdeCorreo}
          onDone={() => {
            const venia = !!desdeCorreo;
            descartarBorrador('compras:xml');
            setTab(venia ? 'correo' : 'historial');
          }}
        />
      )}
      {tab === 'nueva-manual' && <NuevaManualTab onDone={() => { descartarBorrador('compras:manual'); setTab('historial'); }} />}
    </div>
  );
}

// ─── FACTURAS POR CARGAR (bandeja del correo) ─────────────────────
// Las facturas DIAN que llegan a bigotesypaticasdosquebradas@ se leen solas (solo
// lectura) cada 5 min. Aquí se revisan: "Cargar" abre el flujo normal de ingreso
// por XML ya con la factura leída; al guardar queda marcada como cargada.
const FILTROS_CORREO: { id: 'pendiente' | 'ya_ingresada' | 'cargada' | 'descartada' | 'otros' | 'todas'; label: string }[] = [
  { id: 'pendiente', label: 'Por cargar' },
  { id: 'ya_ingresada', label: 'Ya ingresadas a mano' },
  { id: 'cargada', label: 'Cargadas' },
  { id: 'descartada', label: 'Descartadas' },
  { id: 'otros', label: 'No son mercancía' },
  { id: 'todas', label: 'Todas' },
];

function FacturasCorreoTab({ onCargar }: { onCargar: (d: DesdeCorreo) => void }) {
  const qc = useQueryClient();
  const [filtro, setFiltro] = useState<(typeof FILTROS_CORREO)[number]['id']>('pendiente');
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['inbox', filtro], queryFn: () => purchases.inbox.list(filtro) });

  const syncMut = useMutation({
    mutationFn: (dias: number) => purchases.inbox.sync(dias),
    onSuccess: (r) => {
      toast.success(r.nuevos ? `Correo revisado: ${r.nuevos} documento(s) nuevo(s)` : 'Correo revisado: no hay facturas nuevas');
      qc.invalidateQueries({ queryKey: ['inbox'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const estadoMut = useMutation({
    mutationFn: (v: { id: string; estado: 'descartada' | 'pendiente' }) => purchases.inbox.setEstado(v.id, { estado: v.estado }),
    onSuccess: (_r, v) => {
      toast.success(v.estado === 'descartada' ? 'Factura descartada' : 'Factura devuelta a "por cargar"');
      qc.invalidateQueries({ queryKey: ['inbox'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  async function cargar(f: InboxInvoice) {
    setAbriendo(f.id);
    try {
      const parsed = await purchases.inbox.parse(f.id);
      onCargar({ id: f.id, parsed, etiqueta: `${f.supplier_name} · ${f.folio ?? ''}` });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setAbriendo(null);
    }
  }

  const items = q.data?.items ?? [];
  const conteo = q.data?.conteo ?? {};
  const totalPend = items.filter((i) => i.estado === 'pendiente' && i.doc_type === '01').reduce((a, i) => a + (i.total ?? 0), 0);

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold flex items-center gap-2"><Inbox className="h-5 w-5 text-orange-500" /> Facturas que llegaron al correo</p>
          <p className="text-sm text-gray-600">
            Se leen solas cada 5 minutos desde bigotesypaticasdosquebradas@ (solo lectura). Toca <b>Cargar</b> para revisarla y guardarla como compra.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => syncMut.mutate(3)} disabled={syncMut.isPending}>
            <RefreshCw className={`w-4 h-4 mr-1 ${syncMut.isPending ? 'animate-spin' : ''}`} /> Revisar correo ahora
          </Button>
          <Button variant="outline" size="sm" onClick={() => syncMut.mutate(120)} disabled={syncMut.isPending}>
            Traer últimos 4 meses
          </Button>
        </div>
      </Card>

      <div className="flex flex-wrap gap-2">
        {FILTROS_CORREO.map((f) => (
          <button
            key={f.id}
            onClick={() => setFiltro(f.id)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium border transition ${
              filtro === f.id ? 'bg-orange-500 text-white border-orange-500' : 'bg-white text-gray-700 border-gray-200 hover:border-orange-300'
            }`}
          >
            {f.label}{f.id !== 'todas' && conteo[f.id] ? ` (${conteo[f.id]})` : ''}
          </button>
        ))}
      </div>

      {filtro === 'pendiente' && items.length > 0 && (
        <p className="text-sm text-gray-600">
          {items.filter((i) => i.doc_type === '01').length} factura(s) por cargar · total {formatCurrency(totalPend)}
        </p>
      )}

      {q.isLoading ? (
        <Card className="p-8 text-center text-gray-500">Cargando…</Card>
      ) : items.length === 0 ? (
        <Card className="p-10 text-center text-gray-500">
          <CheckCircle2 className="h-10 w-10 mx-auto text-green-500 mb-2" />
          {filtro === 'pendiente' ? 'No hay facturas pendientes por cargar.' : 'No hay documentos en este filtro.'}
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left p-3">Fecha</th>
                <th className="text-left p-3">Proveedor</th>
                <th className="text-left p-3">Factura</th>
                <th className="text-right p-3">Subtotal</th>
                <th className="text-right p-3">IVA</th>
                <th className="text-right p-3">Total</th>
                <th className="text-right p-3"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((f) => (
                <tr key={f.id} className="border-t">
                  <td className="p-3 whitespace-nowrap">{f.issue_date ?? '—'}</td>
                  <td className="p-3">
                    <div className="font-medium">{f.supplier_name}</div>
                    <div className="text-xs text-gray-500 flex flex-wrap gap-1 items-center">
                      NIT {f.nit}
                      {!f.proveedor_registrado && f.estado !== 'otros' && <Badge className="bg-amber-100 text-amber-800 text-[10px]">proveedor nuevo</Badge>}
                    </div>
                  </td>
                  <td className="p-3">
                    <div className="font-mono">{f.folio ?? '—'}</div>
                    {f.doc_type !== '01' && <Badge className="mt-1 bg-purple-100 text-purple-700 text-[10px]">{f.tipo}</Badge>}
                    {f.nota && <div className="text-xs text-gray-500 mt-0.5">{f.nota}</div>}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap">{f.subtotal != null ? formatCurrency(f.subtotal) : '—'}</td>
                  <td className="p-3 text-right whitespace-nowrap">{f.tax_amount != null ? formatCurrency(f.tax_amount) : '—'}</td>
                  <td className="p-3 text-right whitespace-nowrap font-semibold">{f.total != null ? formatCurrency(f.total) : '—'}</td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <div className="flex justify-end gap-2">
                      {f.doc_type === '01' && (f.estado === 'pendiente' || f.estado === 'descartada') && (
                        <Button size="sm" onClick={() => cargar(f)} disabled={abriendo === f.id} className="bg-orange-500 hover:bg-orange-600 text-white">
                          {abriendo === f.id ? 'Abriendo…' : 'Cargar'}
                        </Button>
                      )}
                      {f.estado === 'pendiente' && (
                        <Button size="sm" variant="outline" onClick={() => estadoMut.mutate({ id: f.id, estado: 'descartada' })}>
                          Descartar
                        </Button>
                      )}
                      {f.estado === 'descartada' && (
                        <Button size="sm" variant="outline" onClick={() => estadoMut.mutate({ id: f.id, estado: 'pendiente' })}>
                          Restaurar
                        </Button>
                      )}
                      {(f.estado === 'cargada' || f.estado === 'ya_ingresada') && (
                        <Badge className="bg-green-100 text-green-700">{f.estado === 'cargada' ? 'Cargada' : 'Ya estaba ingresada'}</Badge>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

// ─── HISTORIAL ────────────────────────────────────────────────────
function HistorialTab() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<string | null>(null);

  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['purchases', search, page],
    queryFn: () => purchases.list({ q: search || undefined, page, page_size: 20 }),
  });

  const stats = useQuery({ queryKey: ['purchases-stats'], queryFn: () => purchases.stats() });

  const markPaidMut = useMutation({
    mutationFn: (id: string) => purchases.markPaid(id),
    onSuccess: () => {
      toast.success('Compra marcada como pagada');
      qc.invalidateQueries({ queryKey: ['purchases'] });
      qc.invalidateQueries({ queryKey: ['purchases-cartera'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <p className="text-sm text-gray-500">Gasto del mes</p>
          <p className="text-2xl font-bold">{formatCurrency(stats.data?.total_spend_month || 0)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500">Compras del mes</p>
          <p className="text-2xl font-bold">{stats.data?.total_count_month || 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500">Top proveedor</p>
          <p className="text-lg font-bold truncate">{stats.data?.top_suppliers?.[0]?.supplier_name || '—'}</p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <Input
            placeholder="Buscar por folio o proveedor..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            className="pl-10"
          />
        </div>
      </Card>

      <Card>
        {isLoading ? (
          <div className="p-12 text-center text-gray-500">Cargando...</div>
        ) : !data?.items.length ? (
          <div className="p-12 text-center text-gray-500">No hay compras registradas</div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left p-3">Fecha</th>
                  <th className="text-left p-3">Folio</th>
                  <th className="text-left p-3">Proveedor</th>
                  <th className="text-right p-3">Items</th>
                  <th className="text-right p-3">Total</th>
                  <th className="text-center p-3">Estado</th>
                  <th className="text-center p-3">Pago</th>
                  <th className="text-center p-3"></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p: PurchaseSummary) => (
                  // toda la fila abre la compra: en el celular el botón del ojo queda fuera de la pantalla
                  <tr key={p.id} className="border-t hover:bg-gray-50 dark:hover:bg-muted/40 cursor-pointer" onClick={() => setViewing(p.id)}>
                    <td className="p-3">{new Date(p.purchased_at).toLocaleDateString('es-CO')}</td>
                    <td className="p-3 font-mono text-xs">{p.folio || '—'}</td>
                    <td className="p-3">{p.supplier_name}</td>
                    <td className="p-3 text-right">{p.items_count}</td>
                    <td className="p-3 text-right font-bold">{formatCurrency(p.total)}</td>
                    <td className="p-3 text-center">
                      <Badge className={ESTADO_COMPRA[p.status]?.[1] ?? 'bg-gray-100 text-gray-700'}>{ESTADO_COMPRA[p.status]?.[0] ?? p.status}</Badge>
                    </td>
                    <td className="p-3 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-xs text-gray-500">{PURCHASE_PAYMENT_METHOD_LABELS[p.payment_method]}</span>
                        <PaymentStatusBadge status={p.payment_status} dueDate={p.due_date} />
                        {p.payment_status === 'pendiente' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-green-700 border-green-300 hover:bg-green-50 h-6 px-2 text-xs"
                            disabled={markPaidMut.isPending}
                            onClick={(e) => { e.stopPropagation(); markPaidMut.mutate(p.id); }}
                          >
                            Marcar pagada
                          </Button>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-center">
                      <Button size="sm" variant="outline" onClick={() => setViewing(p.id)}>
                        <Eye className="h-3 w-3" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {data && data.total > data.page_size && (
        <Pagination page={page} pageSize={data.page_size} total={data.total} onPageChange={setPage} />
      )}

      {viewing && <PurchaseDetailDialog id={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function PurchaseDetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['purchase', id], queryFn: () => purchases.get(id) });
  const markPaidMut = useMutation({
    mutationFn: () => purchases.markPaid(id),
    onSuccess: () => {
      toast.success('Compra marcada como pagada');
      qc.invalidateQueries({ queryKey: ['purchase', id] });
      qc.invalidateQueries({ queryKey: ['purchases'] });
      qc.invalidateQueries({ queryKey: ['purchases-cartera'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Anular = devolver al inventario lo que esta compra sumó. Es el arreglo para una
  // factura cargada dos veces: antes no existía y el stock quedaba inflado para siempre.
  const [confirmando, setConfirmando] = useState<'anular' | 'eliminar' | null>(null);
  const [recibiendo, setRecibiendo] = useState(false);
  const [motivo, setMotivo] = useState('');
  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['purchase', id] });
    qc.invalidateQueries({ queryKey: ['purchases'] });
    qc.invalidateQueries({ queryKey: ['purchases-cartera'] });
    qc.invalidateQueries({ queryKey: ['inventory'] });
  };
  const cancelMut = useMutation({
    mutationFn: () => purchases.cancel(id, motivo.trim() || undefined),
    onSuccess: (r) => {
      setConfirmando(null);
      refrescar();
      if (r.stock_revertido) {
        toast.success('Compra anulada y stock devuelto');
      } else {
        toast.success('Compra anulada (no había entrado al stock)');
      }
      // Si de algún producto ya se vendió más de lo que esta compra trajo, el stock se
      // bajó hasta 0 y no más. Hay que decirlo: significa que se vendió mercancía que
      // esta compra nunca trajo.
      for (const a of r.ajustados) {
        toast.error(
          `${a.product_name}: se devolvieron ${a.revertido} de ${a.esperado}; faltaron ${a.faltante} (ya se habían vendido). Cuenta ese producto.`,
          { duration: 12000 },
        );
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const deleteMut = useMutation({
    mutationFn: () => purchases.delete(id),
    onSuccess: () => {
      toast.success('Compra eliminada');
      refrescar();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open onClose={onClose} title={data ? `Compra ${data.folio || data.id.slice(0, 8)}` : 'Compra'} size="lg">
      <DialogBody>
        {isLoading ? (
          <div className="text-center py-8">Cargando...</div>
        ) : data ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><span className="text-gray-500">Proveedor:</span> <strong>{data.supplier_name}</strong></div>
              <div><span className="text-gray-500">Fecha:</span> {new Date(data.purchased_at).toLocaleDateString('es-CO')}</div>
              <div><span className="text-gray-500">Estado:</span> {ESTADO_COMPRA[data.status]?.[0] ?? data.status}</div>
              <div><span className="text-gray-500">Pago:</span> {PURCHASE_PAYMENT_METHOD_LABELS[data.payment_method]}</div>
              <div className="flex items-center gap-2">
                <span className="text-gray-500">Cartera:</span>
                <PaymentStatusBadge status={data.payment_status} dueDate={data.due_date} />
                {data.payment_status === 'pendiente' && (
                  <Button size="sm" variant="outline" className="text-green-700 border-green-300 hover:bg-green-50" disabled={markPaidMut.isPending} onClick={() => markPaidMut.mutate()}>
                    Marcar pagada
                  </Button>
                )}
              </div>
              {data.paid_at && (
                <div><span className="text-gray-500">Pagada el:</span> {new Date(data.paid_at).toLocaleDateString('es-CO')}</div>
              )}
            </div>
            {(data.status === 'confirmed' || data.status === 'draft') && (
              <div className="rounded-lg border-2 border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 p-3 flex items-center justify-between gap-3 flex-wrap text-sm">
                <span>Esta compra <b>todavía no entra al inventario</b>. Cuenta lo que llegó con el lector.</span>
                <Button onClick={() => setRecibiendo(true)} className="bg-brand-600 hover:bg-brand-700"><PackageCheck className="h-4 w-4 mr-1" /> Recibir mercancía</Button>
              </div>
            )}
            {data.notes && <p className="text-xs text-muted-foreground whitespace-pre-line rounded-lg bg-gray-50 p-2">{data.notes}</p>}
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left p-2">Producto</th>
                  <th className="text-right p-2">Cant</th>
                  <th className="text-right p-2">Costo</th>
                  <th className="text-right p-2">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it) => (
                  <tr key={it.id} className="border-t">
                    <td className="p-2">{it.product_name}</td>
                    <td className="p-2 text-right">
                      {it.quantity}
                      {it.received_units != null && it.received_units !== it.quantity * Math.max(1, it.factor_pack) && (
                        <span className="block text-xs text-amber-700">llegaron {it.received_units} und.</span>
                      )}
                    </td>
                    <td className="p-2 text-right">{formatCurrency(it.unit_cost)}</td>
                    <td className="p-2 text-right font-bold">{formatCurrency(it.total_cost)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-bold">
                  <td colSpan={3} className="p-2 text-right">Total:</td>
                  <td className="p-2 text-right">{formatCurrency(data.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {data && data.status !== 'cancelled' && (
              <Button
                variant="outline"
                className="text-red-700 border-red-300 hover:bg-red-50"
                disabled={cancelMut.isPending}
                onClick={() => { setConfirmando('anular'); setMotivo(''); }}
              >
                Anular compra
              </Button>
            )}
            {data && data.status === 'cancelled' && (
              <Button
                variant="outline"
                className="text-red-700 border-red-300 hover:bg-red-50"
                disabled={deleteMut.isPending}
                onClick={() => setConfirmando('eliminar')}
              >
                Eliminar definitivamente
              </Button>
            )}
          </div>
          <Button variant="outline" onClick={onClose}>Cerrar</Button>
        </div>
      </DialogFooter>

      {recibiendo && data && <RecepcionCompra compra={data} onClose={() => setRecibiendo(false)} />}

      {confirmando === 'anular' && data && (
        <Dialog open onClose={() => setConfirmando(null)} title="Anular esta compra" size="md">
          <DialogBody>
            <div className="space-y-3 text-sm">
              <p>
                Se va a anular la compra <strong>{data.folio || data.id.slice(0, 8)}</strong> de{' '}
                <strong>{data.supplier_name}</strong>.
              </p>
              {data.status === 'received' ? (
                <div className="rounded-md bg-amber-50 border border-amber-200 p-3">
                  Esta compra ya entró al inventario. Al anularla se le <strong>restan al stock
                  las {data.items.reduce((a, it) => a + it.quantity, 0)} unidades</strong> que
                  sumó, y queda registrado el movimiento de anulación en el historial de cada
                  producto. Nada se borra: la entrada original se conserva.
                </div>
              ) : (
                <div className="rounded-md bg-gray-50 border p-3">
                  Esta compra todavía no entró al inventario, así que el stock no cambia.
                </div>
              )}
              <label className="block">
                <span className="text-gray-600">Motivo (opcional, queda en la compra)</span>
                <input
                  className="mt-1 w-full rounded-md border px-3 py-2"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ej: factura cargada dos veces"
                  maxLength={200}
                />
              </label>
              <p className="text-gray-500">
                Después de anularla podrás eliminarla del todo si fue un error de carga.
              </p>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmando(null)}>Cancelar</Button>
            <Button
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={cancelMut.isPending}
              onClick={() => cancelMut.mutate()}
            >
              {cancelMut.isPending ? 'Anulando...' : 'Sí, anular y devolver el stock'}
            </Button>
          </DialogFooter>
        </Dialog>
      )}

      {confirmando === 'eliminar' && data && (
        <Dialog open onClose={() => setConfirmando(null)} title="Eliminar definitivamente" size="md">
          <DialogBody>
            <div className="space-y-3 text-sm">
              <p>
                La compra ya está anulada y su stock fue devuelto. Esto borra el registro de la
                compra. <strong>No se puede deshacer.</strong>
              </p>
              <div className="rounded-md bg-gray-50 border p-3">
                Los movimientos de inventario (la entrada y su anulación) se conservan en el
                historial de cada producto, para que las cuentas sigan cuadrando.
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmando(null)}>Cancelar</Button>
            <Button
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={deleteMut.isPending}
              onClick={() => deleteMut.mutate()}
            >
              {deleteMut.isPending ? 'Eliminando...' : 'Sí, eliminar'}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </Dialog>
  );
}

// ─── CARTERA CON PROVEEDORES ──────────────────────────────────────
function CarteraTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['purchases-cartera'], queryFn: () => purchases.cartera() });

  const markPaidMut = useMutation({
    mutationFn: (id: string) => purchases.markPaid(id),
    onSuccess: () => {
      toast.success('Compra marcada como pagada');
      qc.invalidateQueries({ queryKey: ['purchases-cartera'] });
      qc.invalidateQueries({ queryKey: ['purchases'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <div className="p-12 text-center text-gray-500">Cargando cartera...</div>;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <p className="text-sm text-gray-500 flex items-center gap-1"><Wallet className="h-4 w-4" />Total por pagar</p>
          <p className="text-2xl font-bold">{formatCurrency(data.total_pendiente)}</p>
        </Card>
        <Card className="p-4 border-red-200">
          <p className="text-sm text-gray-500 flex items-center gap-1"><CalendarClock className="h-4 w-4 text-red-500" />Vencido</p>
          <p className="text-2xl font-bold text-red-600">{formatCurrency(data.total_vencido)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-gray-500">Compras a crédito pendientes</p>
          <p className="text-2xl font-bold">{data.items.length}</p>
        </Card>
      </div>

      {data.por_proveedor.length > 0 && (
        <Card className="p-4">
          <h3 className="font-bold mb-3">Por proveedor</h3>
          <div className="flex flex-wrap gap-2">
            {data.por_proveedor.map((p) => (
              <Badge key={p.supplier_name} className="bg-gray-100 text-gray-800 py-1.5 px-3">
                {p.supplier_name}: {formatCurrency(p.total)} ({p.count})
              </Badge>
            ))}
          </div>
        </Card>
      )}

      <Card>
        {data.items.length === 0 ? (
          <div className="p-12 text-center text-gray-500">No hay compras a crédito pendientes de pago 🎉</div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left p-3">Proveedor</th>
                  <th className="text-left p-3">Folio</th>
                  <th className="text-left p-3">Comprada</th>
                  <th className="text-left p-3">Vence</th>
                  <th className="text-right p-3">Total</th>
                  <th className="text-center p-3">Plazo</th>
                  <th className="text-center p-3"></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it) => (
                  <tr key={it.id} className={`border-t hover:bg-gray-50 ${it.dias_para_vencer < 0 ? 'bg-red-50' : ''}`}>
                    <td className="p-3 font-medium">{it.supplier_name}</td>
                    <td className="p-3 font-mono text-xs">{it.folio || '—'}</td>
                    <td className="p-3">{new Date(it.purchased_at).toLocaleDateString('es-CO')}</td>
                    <td className="p-3">
                      {new Date(it.due_date + 'T00:00:00').toLocaleDateString('es-CO')}{' '}
                      <span className={it.dias_para_vencer < 0 ? 'text-red-600 font-bold' : 'text-gray-500'}>
                        ({it.dias_para_vencer < 0 ? `vencida hace ${Math.abs(it.dias_para_vencer)}d` : `en ${it.dias_para_vencer}d`})
                      </span>
                    </td>
                    <td className="p-3 text-right font-bold">{formatCurrency(it.total)}</td>
                    <td className="p-3 text-center">
                      <Badge className="bg-blue-100 text-blue-700">{PURCHASE_PAYMENT_METHOD_LABELS[it.payment_method]}</Badge>
                    </td>
                    <td className="p-3 text-center">
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-green-700 border-green-300 hover:bg-green-50"
                        disabled={markPaidMut.isPending}
                        onClick={() => markPaidMut.mutate(it.id)}
                      >
                        Marcar pagada
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

// ─── NUEVA CON XML ────────────────────────────────────────────────
function NuevaXmlTab({ onDone, inicial }: { onDone: () => void; inicial?: DesdeCorreo | null }) {
  const qc = useQueryClient();
  const [step, setStep] = useBorrador<Step>('compras:xml:paso', 1);
  const [contarAlRecibir, setContarAlRecibir] = useState(false);
  const [parsed, setParsed] = useBorrador<ParsedInvoice | null>('compras:xml:factura', null);
  const [items, setItems] = useBorrador<EditableItem[]>('compras:xml:items', []);
  const [supplierId, setSupplierId] = useBorrador<string>('compras:xml:proveedor', '');
  const [supplierName, setSupplierName] = useBorrador<string>('compras:xml:proveedorNombre', '');
  const [createNewSupplier, setCreateNewSupplier] = useBorrador('compras:xml:provNuevo', false);
  const [newSupplier, setNewSupplier] = useBorrador<SupplierIn>('compras:xml:provNuevoDatos', { nit: '', name: '' });
  const [folio, setFolio] = useBorrador('compras:xml:folio', '');
  const [transportCost, setTransportCost] = useBorrador('compras:xml:transporte', 0);
  const [descGlobal, setDescGlobal] = useBorrador('compras:xml:descuento', 0);
  const [cargosGlobal, setCargosGlobal] = useBorrador('compras:xml:cargos', 0);
  const [paymentMethod, setPaymentMethod] = useBorrador<PurchasePaymentMethod>('compras:xml:pago', 'efectivo');
  const [origen, setOrigen] = useBorrador<string | null>('compras:xml:origen', null);
  const parseMut = useMutation({
    mutationFn: (file: File) => purchases.parseXml(file),
    onSuccess: (data) => aplicarParsed(data),
    onError: (e: Error) => toast.error(e.message),
  });

  // Factura del correo: ya viene leída por el MISMO parser → directo al paso 2 (revisión)
  // Solo la primera vez: si la pantalla se vuelve a abrir con un borrador de ESTA
  // misma factura, no se pisa lo que el usuario ya había asociado y corregido.
  useEffect(() => {
    // También si es la misma factura pero quedó en el paso 1 (se tocó "Atrás"): antes no
    // se volvía a aplicar y "Cargar" mostraba la pantalla de subir XML (10-nov-2026).
    if (inicial && (origen !== inicial.id || !parsed || step === 1)) {
      aplicarParsed(inicial.parsed);
      setOrigen(inicial.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inicial?.id]);

  function aplicarParsed(data: ParsedInvoice) {
      setParsed(data);
      setFolio(data.folio || '');
      if (data.supplier.matched_supplier_id) {
        setSupplierId(data.supplier.matched_supplier_id);
        setSupplierName(data.supplier.name || '');
      } else if (data.supplier.nit) {
        setCreateNewSupplier(true);
        setNewSupplier({
          nit: data.supplier.nit,
          name: data.supplier.name || '',
          email: data.supplier.email || '',
          phone: data.supplier.phone || '',
          address: data.supplier.address || '',
        });
      }
      setItems(data.items.map((it, i) => ({
        ...it,
        descuento: it.descuento || 0,
        descuento_pct: it.descuento_pct || 0,
        cargos: it.cargos || 0,
        _id: `item-${i}`,
        factor_pack: Math.max(1, it.factor_sugerido || 1),
        margen_pct: DEFAULT_MARGIN,
      })));
      setDescGlobal(data.descuento_global || 0);
      setCargosGlobal(data.cargos_globales || 0);
      setStep(2);
      const conDesc = data.items.filter((it) => (it.descuento || 0) > 0).length;
      toast.success(
        `XML procesado: ${data.items.length} items` +
        (conDesc ? ` · ${conDesc} con descuento por línea` : '') +
        (data.descuento_global ? ` · descuento global ${formatCurrency(data.descuento_global)}` : ''),
      );
      if (data.aviso) toast.warning(data.aviso, { duration: 12000 });
      const empaques = data.items.filter((it) => (it.factor_sugerido || 1) > 1).length;
      if (empaques) toast.info(`${empaques} producto(s) vienen por empaque y se ingresan por unidad: revisa "Und/emp."`);
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      let finalSupplierId = supplierId;
      let finalSupplierName = supplierName;

      if (createNewSupplier) {
        if (!newSupplier.name.trim()) throw new Error('El nombre del proveedor es requerido');
        const created = await suppliersApi.create(newSupplier);
        finalSupplierId = created.id;
        finalSupplierName = created.name;
      }

      const effectiveName = finalSupplierName || newSupplier.name;
      if (!effectiveName.trim()) throw new Error('Selecciona o crea un proveedor antes de guardar');

      const matchedItems = items.filter((it) => it.suggested_product_id);
      if (matchedItems.length === 0) throw new Error('Debes asociar al menos un producto antes de guardar');

      // Cuadre contra la factura antes de guardar: si no cuadra, preguntar.
      const t = totalesFactura(items, descGlobal, cargosGlobal);
      const ref = parsed?.xml_consistente ? parsed.xml_total_factura : 0;
      if (ref > 0 && Math.abs(t.total - ref) > 100) {
        const ok = window.confirm(
          `El total calculado (${formatCurrency(t.total)}) no cuadra con la factura (${formatCurrency(ref)}): ` +
          `diferencia ${formatCurrency(t.total - ref)}. ¿Guardar de todas formas?`,
        );
        if (!ok) throw new Error('Guardado cancelado: revisa costos y descuentos');
      }

      return purchases.create({
        folio: folio || undefined,
        supplier_id: finalSupplierId || undefined,
        supplier_name: effectiveName,
        payment_method: paymentMethod,
        items: matchedItems
          .map((it) => ({
            product_id: it.suggested_product_id!,
            sku_proveedor: it.sku_proveedor || undefined,
            sku_interno: it.suggested_product_sku || undefined,
            product_name: it.suggested_product_name || it.descripcion,
            quantity: Math.round(it.cantidad),
            factor_pack: it.factor_pack,
            // neto después de descuentos (línea + global) y con su parte del transporte
            unit_cost: costoUnitarioFinal(it, items, descGlobal, cargosGlobal, transportCost),
            tax_pct: it.iva_pct,
          })),
        receive_now: !contarAlRecibir,
      });
    },
    onSuccess: async (compra) => {
      toast.success(contarAlRecibir ? 'Compra registrada: queda Por recibir hasta que la cuentes' : 'Compra registrada correctamente');
      if (inicial) {
        // la factura del correo queda como cargada, enlazada a la compra creada
        try {
          await purchases.inbox.setEstado(inicial.id, { estado: 'cargada', purchase_id: compra.id });
        } catch {
          toast.warning('La compra se guardó, pero no se pudo marcar la factura como cargada en la bandeja');
        }
        qc.invalidateQueries({ queryKey: ['inbox'] });
      }
      qc.invalidateQueries({ queryKey: ['purchases'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const totals = useMemo(() => {
    const t = totalesFactura(items, descGlobal, cargosGlobal);
    const ref = parsed?.xml_consistente ? parsed.xml_total_factura : 0;
    return { ...t, ref, diff: ref > 0 ? t.total - ref : 0, inventario: t.total + (transportCost || 0) };
  }, [items, descGlobal, cargosGlobal, transportCost, parsed]);
  const cuadra = totals.ref > 0 && Math.abs(totals.diff) <= 100;

  const unmatchedCount = items.filter((it) => !it.suggested_product_id).length;

  return (
    <div className="space-y-4">
      <BorradorAviso prefijo="compras:xml" />
      {inicial && (
        <Card className="p-3 bg-orange-50 border-orange-200 text-sm text-orange-900 flex items-center gap-2">
          <Inbox className="h-4 w-4" /> Factura del correo: <b>{inicial.etiqueta}</b>. Revisa, asocia y guarda como siempre.
        </Card>
      )}
      <Card className="p-4">
        <div className="flex items-center gap-2">
          {[1, 2, 3].map((n) => (
            <div key={n} className="flex items-center gap-2">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold ${
                step >= n ? 'bg-orange-500 text-white' : 'bg-gray-200 text-gray-500'
              }`}>{n}</div>
              <span className={step === n ? 'font-bold' : 'text-gray-500'}>
                {n === 1 ? 'Cargar XML' : n === 2 ? 'Revisar y Asociar' : 'Confirmar'}
              </span>
              {n < 3 && <div className="w-12 h-0.5 bg-gray-300" />}
            </div>
          ))}
        </div>
      </Card>

      {step === 1 && (
        <Card className="p-12 text-center">
          <FileUp className="h-16 w-16 mx-auto text-orange-500 mb-4" />
          <h3 className="text-xl font-bold mb-2">Sube el XML de la factura DIAN</h3>
          <p className="text-gray-600 mb-6">Soporta formato Invoice o AttachedDocument (UBL)</p>
          <label
            htmlFor="xml-upload-input"
            className={`inline-flex items-center gap-2 px-6 py-3 rounded-lg font-semibold cursor-pointer transition
              ${parseMut.isPending
                ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                : 'bg-orange-500 hover:bg-orange-600 text-white'}`}
          >
            <Upload className="h-4 w-4" />
            {parseMut.isPending ? 'Procesando XML...' : 'Seleccionar archivo XML'}
          </label>
          <input
            id="xml-upload-input"
            type="file"
            accept=".xml,text/xml,application/xml"
            className="sr-only"
            disabled={parseMut.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                parseMut.mutate(file);
                e.target.value = '';
              }
            }}
          />
        </Card>
      )}

      {step === 2 && parsed && (
        <>
          <Card className="p-4">
            <h3 className="font-bold mb-3 flex items-center gap-2"><Truck className="h-4 w-4" />Proveedor</h3>
            {parsed.supplier.matched_supplier_id ? (
              <div className="bg-green-50 border border-green-200 rounded p-3 flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-green-600" />
                <div>
                  <p className="font-bold text-green-900">{supplierName}</p>
                  <p className="text-xs text-green-700">Proveedor existente reconocido por NIT {parsed.supplier.nit}</p>
                </div>
              </div>
            ) : createNewSupplier ? (
              <div className="bg-yellow-50 border border-yellow-200 rounded p-3 space-y-2">
                <div className="flex items-center gap-2 text-yellow-900">
                  <AlertTriangle className="h-5 w-5" />
                  <span className="font-bold">Proveedor nuevo — se creará al guardar</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input placeholder="NIT" value={newSupplier.nit} onChange={(e) => setNewSupplier({ ...newSupplier, nit: e.target.value })} />
                  <Input placeholder="Nombre" value={newSupplier.name} onChange={(e) => setNewSupplier({ ...newSupplier, name: e.target.value })} />
                  <Input placeholder="Email" value={newSupplier.email || ''} onChange={(e) => setNewSupplier({ ...newSupplier, email: e.target.value })} />
                  <Input placeholder="Teléfono" value={newSupplier.phone || ''} onChange={(e) => setNewSupplier({ ...newSupplier, phone: e.target.value })} />
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-3 mt-3">
              <div>
                <label className="text-sm">Folio factura</label>
                <Input value={folio} onChange={(e) => setFolio(e.target.value)} />
              </div>
              <div>
                <label className="text-sm">Medio de pago</label>
                <PaymentMethodSelect value={paymentMethod} onChange={setPaymentMethod} />
              </div>
              <div>
                <label className="text-sm">Transporte (no está en la factura)</label>
                <Input type="number" value={transportCost} onChange={(e) => setTransportCost(Number(e.target.value) || 0)} />
              </div>
            </div>
          </Card>

          {parsed.aviso && (
            <Card className="p-3 bg-amber-50 border-amber-300 text-sm text-amber-900 flex gap-2">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{parsed.aviso}</span>
            </Card>
          )}

          <Card className="p-4">
            <h3 className="font-bold mb-3">Cuadre con la factura</h3>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              <div className="space-y-1">
                <div className="flex justify-between"><span className="text-gray-500">Subtotal bruto</span><span>{formatCurrency(totals.bruto)}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">− Descuentos por línea</span><span className="text-red-600">{formatCurrency(-totals.descLineas)}</span></div>
                {totals.cargosLineas > 0 && (
                  <div className="flex justify-between"><span className="text-gray-500">+ Cargos por línea</span><span>{formatCurrency(totals.cargosLineas)}</span></div>
                )}
                <div className="flex justify-between font-medium border-t pt-1"><span>Base neta</span><span>{formatCurrency(totals.base)}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">+ IVA</span><span>{formatCurrency(totals.iva)}</span></div>
              </div>
              <div>
                <label className="text-sm text-gray-600">− Descuento global de la factura ($)</label>
                <Input type="number" value={descGlobal} onChange={(e) => setDescGlobal(Number(e.target.value) || 0)} />
                {parsed.descuento_global_declarado > 0 && parsed.descuento_global_declarado !== parsed.descuento_global && (
                  <p className="text-xs text-gray-500 mt-1">
                    El XML declara {formatCurrency(parsed.descuento_global_declarado)}, pero ya está compensado en el IVA
                    de la factura: el valor real a restar es {formatCurrency(parsed.descuento_global)}.
                  </p>
                )}
              </div>
              <div>
                <label className="text-sm text-gray-600">+ Cargos globales ($)</label>
                <Input type="number" value={cargosGlobal} onChange={(e) => setCargosGlobal(Number(e.target.value) || 0)} />
                <p className="text-xs text-gray-500 mt-1">Fletes o recargos que el proveedor cobra al final.</p>
              </div>
              <div className={`rounded-lg p-3 border ${
                totals.ref <= 0 ? 'bg-gray-50 border-gray-200' : cuadra ? 'bg-green-50 border-green-300' : 'bg-red-50 border-red-300'
              }`}>
                <div className="flex justify-between font-bold"><span>Total calculado</span><span>{formatCurrency(totals.total)}</span></div>
                <div className="flex justify-between text-gray-600"><span>Total de la factura</span><span>{totals.ref > 0 ? formatCurrency(totals.ref) : '—'}</span></div>
                {totals.ref > 0 && (
                  <p className={`mt-1 font-semibold flex items-center gap-1 ${cuadra ? 'text-green-700' : 'text-red-700'}`}>
                    {cuadra ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                    {cuadra ? 'Cuadra con la factura' : `Diferencia ${formatCurrency(totals.diff)}`}
                  </p>
                )}
                {parsed.xml_anticipo > 0 && (
                  <p className="text-xs text-gray-500 mt-1">Anticipo ya pagado: {formatCurrency(parsed.xml_anticipo)} (no baja el costo).</p>
                )}
                {transportCost > 0 && (
                  <p className="text-xs text-gray-600 mt-1">Costo a inventario con transporte: {formatCurrency(totals.inventario)}</p>
                )}
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold">Items ({items.length}) — Asociación inteligente</h3>
              {unmatchedCount > 0 && (
                <Badge className="bg-red-100 text-red-700">
                  <AlertTriangle className="h-3 w-3 mr-1" />{unmatchedCount} sin asociar
                </Badge>
              )}
            </div>

            <div className="overflow-auto max-h-[500px]">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 sticky top-0">
                  <tr>
                    <th className="text-left p-2">SKU Prov</th>
                    <th className="text-left p-2">Descripción XML</th>
                    <th className="text-right p-2">Cant</th>
                    <th className="text-right p-2" title="Unidades que trae cada empaque (caja x 30 sobres = 30)">Und/emp.</th>
                    <th className="text-right p-2">Costo unit.</th>
                    <th className="text-right p-2">Desc %</th>
                    <th className="text-right p-2">Desc $</th>
                    <th className="text-right p-2">IVA %</th>
                    <th className="text-right p-2">Neto unit.</th>
                    <th className="text-right p-2">Total c/IVA</th>
                    <th className="text-right p-2" title="Unidades que entran al inventario y costo de cada una con IVA">A inventario</th>
                    <th className="text-left p-2">Producto Asociado</th>
                    <th className="text-center p-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <ItemRow
                      key={it._id}
                      item={it}
                      costoUnidad={
                        costoUnitarioFinal(it, items, descGlobal, cargosGlobal, transportCost)
                        * (1 + (it.iva_pct || 0) / 100) / Math.max(1, it.factor_pack)
                      }
                      supplierId={supplierId || undefined}
                      onChange={(updated) => setItems(items.map(x => x._id === it._id ? updated : x))}
                      onRemove={() => setItems(items.filter(x => x._id !== it._id))}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="flex justify-between">
            <Button variant="outline" onClick={() => setStep(1)}>Atrás</Button>
            <Button onClick={() => setStep(3)} className="bg-orange-500 hover:bg-orange-600">
              Siguiente: Confirmar
            </Button>
          </div>
        </>
      )}

      {step === 3 && (
        <Card className="p-6 space-y-4">
          <h3 className="text-xl font-bold flex items-center gap-2">
            <CheckCircle2 className="h-6 w-6 text-green-600" />Confirmación
          </h3>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div><strong>Proveedor:</strong> {createNewSupplier ? newSupplier.name : supplierName}</div>
            <div><strong>Folio:</strong> {folio || '—'}</div>
            <div><strong>Items asociados:</strong> {items.filter(i => i.suggested_product_id).length} / {items.length}</div>
            <div>
              <strong>Total factura:</strong> {formatCurrency(totals.total)}{' '}
              {totals.ref > 0 && (cuadra
                ? <span className="text-green-700">✓ cuadra</span>
                : <span className="text-red-700">✗ diferencia {formatCurrency(totals.diff)}</span>)}
            </div>
            {transportCost > 0 && <div><strong>Con transporte:</strong> {formatCurrency(totals.inventario)}</div>}
          </div>

          {unmatchedCount > 0 && (
            <div className="bg-yellow-50 border border-yellow-200 rounded p-3 text-sm">
              <AlertTriangle className="h-4 w-4 inline text-yellow-700" /> Hay {unmatchedCount} items sin producto asociado. Solo se guardarán los asociados.
            </div>
          )}

          <ContarAlRecibir value={contarAlRecibir} onChange={setContarAlRecibir} />
          <div className="flex justify-between">
            <Button variant="outline" onClick={() => setStep(2)}>Atrás</Button>
            <Button onClick={() => saveMut.mutate()} disabled={saveMut.isPending} className="bg-green-600 hover:bg-green-700">
              <Save className="h-4 w-4 mr-2" />
              {saveMut.isPending ? 'Guardando...' : 'Confirmar y registrar compra'}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function ItemRow({ item, onChange, onRemove, costoUnidad, supplierId }: {
  item: EditableItem; onChange: (i: EditableItem) => void; onRemove: () => void;
  costoUnidad: number; supplierId?: string;
}) {
  const [picking, setPicking] = useState(false);
  const [creando, setCreando] = useState(false);
  const asociar = (p: { id: string; sku: string; name: string }, reason = 'manual') => onChange({
    ...item,
    suggested_product_id: p.id,
    suggested_product_sku: p.sku,
    suggested_product_name: p.name,
    match_reason: reason,
    match_score: 1,
  });

  const matchBadge = () => {
    if (!item.match_reason) return <Badge className="bg-red-100 text-red-700">Sin asociar</Badge>;
    const colorMap: Record<string, string> = {
      memoria: 'bg-green-100 text-green-700',
      sku_exacto: 'bg-blue-100 text-blue-700',
      nombre_exacto: 'bg-blue-100 text-blue-700',
      fuzzy: 'bg-yellow-100 text-yellow-700',
      creado: 'bg-green-100 text-green-700',
    };
    const cls = colorMap[item.match_reason] || 'bg-gray-100 text-gray-700';
    const label = item.match_reason === 'memoria' ? '🧠 Memoria'
      : item.match_reason === 'sku_exacto' ? '🎯 SKU exacto'
      : item.match_reason === 'nombre_exacto' ? '🎯 Nombre exacto'
      : item.match_reason === 'creado' ? '✨ Creado aquí'
      : item.match_reason === 'fuzzy' ? `🔍 ${Math.round((item.match_score || 0) * 100)}%`
      : item.match_reason;
    return <Badge className={cls}>{label}</Badge>;
  };

  return (
    <>
      <tr className="border-t">
        <td className="p-2 font-mono">{item.sku_proveedor || '—'}</td>
        <td className="p-2 max-w-[220px]">
          <p className="truncate" title={item.descripcion}>{item.descripcion}</p>
          {item.factor_pack > 1 && item.factor_motivo && (
            <p className="text-[10px] text-orange-700">📦 x{item.factor_pack}: {item.factor_motivo}</p>
          )}
          {item.factor_pack === 1 && item.factor_alerta && (
            <p className="text-[10px] text-amber-700">⚠️ {item.factor_alerta}</p>
          )}
        </td>
        <td className="p-1 text-right">
          <Input
            type="number" min={1} className="h-8 w-16 text-right text-xs" value={item.cantidad}
            onChange={(e) => {
              const cantidad = Math.max(1, Math.round(Number(e.target.value) || 1));
              // el % se mantiene; el $ se recalcula con la nueva cantidad
              const descuento = r2(cantidad * item.costo_base_unitario * (item.descuento_pct || 0) / 100);
              onChange({ ...item, cantidad, descuento });
            }}
          />
        </td>
        <td className="p-1 text-right">
          <Input
            type="number" min={1} className={`h-8 w-16 text-right text-xs ${item.factor_pack > 1 ? 'border-orange-400 bg-orange-50' : ''}`}
            value={item.factor_pack}
            title={item.factor_motivo || 'Unidades que trae cada empaque'}
            onChange={(e) => onChange({ ...item, factor_pack: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
          />
        </td>
        <td className="p-1 text-right">
          <Input
            type="number" className="h-8 w-28 text-right text-xs" value={r2(item.costo_base_unitario)}
            onChange={(e) => {
              const costo = Number(e.target.value) || 0;
              // el % del proveedor se mantiene: el $ se recalcula con el nuevo costo
              const descuento = item.descuento_pct > 0 ? r2(item.cantidad * costo * item.descuento_pct / 100) : item.descuento;
              onChange({ ...item, costo_base_unitario: costo, descuento });
            }}
          />
        </td>
        <td className="p-1 text-right">
          <Input
            type="number" className="h-8 w-16 text-right text-xs" value={r2(item.descuento_pct)}
            onChange={(e) => {
              const pct = Math.min(100, Math.max(0, Number(e.target.value) || 0));
              onChange({ ...item, descuento_pct: pct, descuento: r2(lineaBruta(item) * pct / 100) });
            }}
          />
        </td>
        <td className="p-1 text-right">
          <Input
            type="number" className="h-8 w-24 text-right text-xs" value={r2(item.descuento)}
            onChange={(e) => {
              const valor = Math.max(0, Number(e.target.value) || 0);
              const bruto = lineaBruta(item);
              onChange({ ...item, descuento: valor, descuento_pct: bruto > 0 ? (valor / bruto) * 100 : 0 });
            }}
          />
        </td>
        <td className="p-1 text-right">
          <Input
            type="number" className="h-8 w-16 text-right text-xs" value={item.iva_pct}
            onChange={(e) => onChange({ ...item, iva_pct: Math.max(0, Number(e.target.value) || 0) })}
          />
        </td>
        <td className="p-2 text-right font-medium">{formatCurrency(item.cantidad > 0 ? lineaNeta(item) / item.cantidad : 0)}</td>
        <td className="p-2 text-right">{formatCurrency(lineaConIva(item))}</td>
        <td className="p-2 text-right whitespace-nowrap">
          <p className="font-semibold">{item.cantidad * item.factor_pack} und</p>
          <p className="text-gray-500">
            {formatCurrency(item.cantidad > 0 ? lineaConIva(item) / (item.cantidad * item.factor_pack) : 0)} c/u
          </p>
        </td>
        <td className="p-2">
          {item.suggested_product_id ? (
            <div>
              <p className="font-medium">{item.suggested_product_name}</p>
              <div className="flex items-center gap-1 mt-1">
                <span className="text-xs text-gray-500">{item.suggested_product_sku}</span>
                {matchBadge()}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-1">
              {matchBadge()}
              <Button size="sm" onClick={() => setCreando(true)} className="h-7 px-2 text-xs bg-green-600 hover:bg-green-700">
                <Plus className="h-3 w-3 mr-1" />Crear producto
              </Button>
            </div>
          )}
        </td>
        <td className="p-2 text-center whitespace-nowrap">
          <Button size="sm" variant="outline" onClick={() => setPicking(true)} title="Buscar producto existente">
            <Search className="h-3 w-3" />
          </Button>
          <Button size="sm" variant="outline" onClick={onRemove} className="ml-1 text-red-600">
            <X className="h-3 w-3" />
          </Button>
        </td>
      </tr>
      {picking && (
        <ProductPickerDialog
          query={item.descripcion}
          onPick={(p) => { asociar(p); setPicking(false); }}
          onCrear={() => { setPicking(false); setCreando(true); }}
          onClose={() => setPicking(false)}
        />
      )}
      {creando && (
        <CrearProductoDialog
          descripcion={item.descripcion}
          skuProveedor={item.sku_proveedor}
          barrasSiUnidad={item.factor_pack === 1}
          costo={costoUnidad}
          ivaPct={item.iva_pct}
          supplierId={supplierId}
          onCreated={(p) => { asociar(p, 'creado'); setCreando(false); }}
          onClose={() => setCreando(false)}
        />
      )}
    </>
  );
}

function ProductPickerDialog({ query, onPick, onClose, onCrear }: {
  query: string; onPick: (p: { id: string; sku: string; name: string }) => void; onClose: () => void;
  /** si llega, el diálogo ofrece crear el producto sin salir de la compra */
  onCrear?: (texto: string) => void;
}) {
  const [search, setSearch] = useState(query);
  const { data, isLoading } = useQuery({
    queryKey: ['products-picker', search],
    queryFn: () => productsApi.list({ q: search, page_size: 30 }),
  });

  return (
    <Dialog open onClose={onClose} title="Seleccionar producto" size="lg">
      <DialogBody>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar..." className="mb-3" />
        {isLoading ? <div className="text-center py-4">Buscando...</div> : (
          <div className="max-h-96 overflow-auto space-y-1">
            {data?.items.map((p) => (
              <button
                key={p.id}
                onClick={() => onPick(p)}
                className="w-full text-left p-2 hover:bg-orange-50 rounded border"
              >
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-gray-500">SKU: {p.sku}</p>
              </button>
            ))}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        {onCrear && (
          <Button onClick={() => onCrear(search)} className="bg-green-600 hover:bg-green-700 mr-auto">
            <Plus className="h-4 w-4 mr-1" />No está: crear producto nuevo
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
      </DialogFooter>
    </Dialog>
  );
}

// ─── CREAR PRODUCTO DESDE LA FACTURA (26-nov-2026) ─────────────────
// Diego, guardando la factura de un proveedor nuevo: "no quiero salirme y crear por
// aparte los productos". El sistema propone nombre, SKU, código de barras, costo y
// precio; él corrige lo que quiera y el producto queda creado y asociado a la línea.
// Nace sin publicar (sin foto no se publica: trigger 0053). El costo definitivo lo
// vuelve a poner la compra al guardarse.
const cien = (n: number) => Math.ceil(n / 100) * 100;

function CrearProductoDialog({
  descripcion, skuProveedor, barrasSiUnidad, costo, ivaPct, supplierId, onCreated, onClose,
}: {
  descripcion: string; skuProveedor: string | null; barrasSiUnidad: boolean; costo: number;
  ivaPct: number; supplierId?: string;
  onCreated: (p: { id: string; sku: string; name: string }) => void; onClose: () => void;
}) {
  const qc = useQueryClient();
  const sug = useQuery({
    queryKey: ['sugerencia-producto', descripcion, skuProveedor],
    queryFn: () => productsApi.sugerenciaDesdeFactura(descripcion, skuProveedor),
    staleTime: Infinity,
    retry: false,
  });
  const brands = useQuery({ queryKey: ['brands'], queryFn: () => productsApi.brands() });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => productsApi.categories() });
  const [camaraBarras, setCamaraBarras] = useState(false);
  const [form, setForm] = useState({
    name: descripcion, sku: '', barcode: '', cost: String(r2(costo)), price: '',
    brand_id: '', category_id: '', pet_type: '',
  });
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    const d = sug.data;
    if (!d) return;
    setForm((f) => ({
      ...f,
      name: d.name || f.name,
      sku: d.sku,
      barcode: barrasSiUnidad && d.barcode ? d.barcode : f.barcode,
      price: costo > 0 ? String(cien(costo * d.factor_precio)) : f.price,
      brand_id: d.brand_id || '',
      category_id: d.category_id || '',
      pet_type: d.pet_type || '',
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sug.data]);

  const costoN = Number(form.cost) || 0;
  const precioN = Number(form.price) || 0;
  const margen = precioN > 0 && costoN > 0 ? ((precioN - costoN) / precioN) * 100 : null;

  const crear = useMutation({
    mutationFn: async () => {
      if (!form.name.trim()) throw new Error('Escribe el nombre del producto');
      if (!form.sku.trim()) throw new Error('Escribe el SKU');
      const p = await productsApi.create({
        sku: form.sku.trim(),
        name: form.name.trim(),
        cost: String(costoN),
        price: String(precioN),
        brand_id: form.brand_id || null,
        category_id: form.category_id || null,
        pet_type: (form.pet_type || null) as Product['pet_type'],
        is_published: false,
        attributes: { tax_pct: ivaPct || 0 },
        ...(supplierId ? { supplier_id: supplierId } : {}),
      } as Parameters<typeof productsApi.create>[0]);
      const code = form.barcode.trim();
      if (code) {
        try {
          await productsApi.addBarcode(p.id, code);
        } catch (e) {
          toast.warning(`Producto creado, pero el código de barras no se guardó: ${(e as Error).message}`);
        }
      }
      return p;
    },
    onSuccess: (p) => {
      toast.success(`Producto creado y asociado: ${p.name} (${p.sku})`);
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['products-picker'] });
      onCreated(p);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open onClose={onClose} title="Crear producto desde la factura" size="lg">
      <DialogBody>
        <p className="text-xs text-gray-500 mb-3">
          Línea de la factura: <b>{descripcion}</b>{skuProveedor ? ` · código ${skuProveedor}` : ''}
        </p>
        {sug.isLoading && (
          <p className="text-sm text-orange-700 mb-3 flex items-center gap-2">
            <Sparkles className="h-4 w-4 animate-pulse" />Preparando la sugerencia…
          </p>
        )}
        {sug.isError && (
          <p className="text-sm text-amber-700 mb-3">No se pudo traer la sugerencia: escribe el SKU a mano.</p>
        )}
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium mb-1 block">
              Nombre {sug.data?.ia && <span className="text-orange-600">· sugerido, cámbialo si quieres</span>}
            </label>
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium mb-1 block">SKU</label>
              <Input value={form.sku} onChange={(e) => set('sku', e.target.value)} className="font-mono" />
            </div>
            <div>
              <label className="text-xs font-medium mb-1 block">Código de barras</label>
              <div className="flex gap-2">
                <Input
                  value={form.barcode} onChange={(e) => set('barcode', e.target.value)}
                  placeholder="Pistola o cámara" className="font-mono"
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                />
                <BotonCamara abierta={camaraBarras} onClick={() => setCamaraBarras((c) => !c)} className="h-10" />
              </div>
            </div>
          </div>
          {camaraBarras && <Escaner alCerrar={() => setCamaraBarras(false)} alLeer={(c) => { set('barcode', c); setCamaraBarras(false); }} />}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium mb-1 block">Costo por unidad (con IVA)</label>
              <Input type="number" value={form.cost} onChange={(e) => set('cost', e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium mb-1 block">Precio de venta</label>
              <Input type="number" value={form.price} onChange={(e) => set('price', e.target.value)} />
            </div>
            <div className="text-sm pt-6">
              {margen !== null
                ? <span className={margen < 15 ? 'text-red-600 font-semibold' : 'text-green-700 font-semibold'}>Margen {margen.toFixed(1)} %</span>
                : <span className="text-gray-400">Margen —</span>}
              {sug.data && (
                <p className="text-[10px] text-gray-500">Sugerido con tu margen habitual (×{sug.data.factor_precio.toFixed(2)})</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium mb-1 block">Marca</label>
              <select className="w-full border rounded px-2 py-2 text-sm" value={form.brand_id} onChange={(e) => set('brand_id', e.target.value)}>
                <option value="">Sin marca</option>
                {brands.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium mb-1 block">Categoría</label>
              <select className="w-full border rounded px-2 py-2 text-sm" value={form.category_id} onChange={(e) => set('category_id', e.target.value)}>
                <option value="">Sin categoría</option>
                {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium mb-1 block">Mascota</label>
              <select className="w-full border rounded px-2 py-2 text-sm" value={form.pet_type} onChange={(e) => set('pet_type', e.target.value)}>
                <option value="">Sin especificar</option>
                <option value="dog">Perro</option>
                <option value="cat">Gato</option>
                <option value="both">Perro y gato</option>
                <option value="small_pet">Mascota pequeña</option>
              </select>
            </div>
          </div>
          <p className="text-[11px] text-gray-500">
            Queda creado sin publicar en la web (le falta la foto). Al guardar la compra entra el inventario
            y el costo final.
          </p>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancelar</Button>
        <Button onClick={() => crear.mutate()} disabled={crear.isPending || sug.isLoading} className="bg-green-600 hover:bg-green-700">
          <Save className="h-4 w-4 mr-1" />{crear.isPending ? 'Creando…' : 'Crear y asociar'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ─── NUEVA MANUAL ─────────────────────────────────────────────────
function NuevaManualTab({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  // la compra manual a medio digitar sobrevive a salir a facturar (lib/borradores.ts)
  const [supplierId, setSupplierId] = useBorrador('compras:manual:proveedor', '');
  const [contarAlRecibir, setContarAlRecibir] = useState(false);
  const [supplierName, setSupplierName] = useBorrador('compras:manual:proveedorNombre', '');
  // proveedor nuevo desde la compra manual (antes solo se podía escoger de la lista)
  const [nuevoProv, setNuevoProv] = useBorrador('compras:manual:provNuevo', false);
  const [nuevoNit, setNuevoNit] = useBorrador('compras:manual:nit', '');
  const [nuevoNombre, setNuevoNombre] = useBorrador('compras:manual:nombre', '');
  const [folio, setFolio] = useBorrador('compras:manual:folio', '');
  const [items, setItems] = useBorrador<EditableItem[]>('compras:manual:items', []);
  const [picking, setPicking] = useState(false);
  const [creandoManual, setCreandoManual] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useBorrador<PurchasePaymentMethod>('compras:manual:pago', 'efectivo');

  const supList = useQuery({ queryKey: ['suppliers-all'], queryFn: () => suppliersApi.list({ is_active: true, page_size: 200 }) });

  const saveMut = useMutation({
    mutationFn: async () => {
      let provId = supplierId;
      let provNombre = supplierName;
      if (nuevoProv) {
        if (!nuevoNit.trim() || !nuevoNombre.trim()) throw new Error('Escribe el NIT y el nombre del proveedor nuevo');
        const creado = await suppliersApi.create({ nit: nuevoNit.trim(), name: nuevoNombre.trim() });
        provId = creado.id;
        provNombre = creado.name;
        qc.invalidateQueries({ queryKey: ['suppliers-all'] });
      }
      return purchases.create({
      folio: folio || undefined,
      supplier_id: provId || undefined,
      supplier_name: provNombre,
      payment_method: paymentMethod,
      items: items.map((it) => ({
        product_id: it.suggested_product_id!,
        product_name: it.suggested_product_name!,
        quantity: it.cantidad,
        factor_pack: it.factor_pack,
        unit_cost: it.costo_base_unitario,
        tax_pct: it.iva_pct,
      })),
      receive_now: !contarAlRecibir,
    });
    },
    onSuccess: () => {
      toast.success(contarAlRecibir ? 'Compra registrada: queda Por recibir hasta que la cuentes' : 'Compra registrada');
      qc.invalidateQueries({ queryKey: ['purchases'] });
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const total = items.reduce((s, it) => s + it.cantidad * it.costo_base_unitario * (1 + it.iva_pct / 100), 0);

  return (
    <div className="space-y-4">
      <BorradorAviso prefijo="compras:manual" />
      <Card className="p-4 grid grid-cols-4 gap-3">
        <div>
          <label className="text-sm">Proveedor</label>
          <select
            className="w-full border rounded px-3 py-2"
            value={nuevoProv ? '__nuevo__' : supplierId}
            onChange={(e) => {
              if (e.target.value === '__nuevo__') { setNuevoProv(true); setSupplierId(''); setSupplierName(''); return; }
              setNuevoProv(false);
              const s = supList.data?.items.find(x => x.id === e.target.value);
              setSupplierId(e.target.value);
              setSupplierName(s?.name || '');
            }}
          >
            <option value="">— Selecciona —</option>
            <option value="__nuevo__">+ Proveedor nuevo…</option>
            {supList.data?.items.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          {nuevoProv && (
            <div className="mt-2 space-y-2">
              <Input placeholder="NIT (sin dígito de verificación)" value={nuevoNit} onChange={(e) => setNuevoNit(e.target.value)} />
              <Input placeholder="Nombre del proveedor" value={nuevoNombre} onChange={(e) => setNuevoNombre(e.target.value)} />
              <p className="text-xs text-gray-500">Se crea al guardar la compra.</p>
            </div>
          )}
        </div>
        <div>
          <label className="text-sm">Folio</label>
          <Input value={folio} onChange={(e) => setFolio(e.target.value)} />
        </div>
        <div>
          <label className="text-sm">Medio de pago</label>
          <PaymentMethodSelect value={paymentMethod} onChange={setPaymentMethod} />
        </div>
        <div className="flex items-end">
          <Button onClick={() => setPicking(true)} className="bg-orange-500 hover:bg-orange-600 w-full">
            <Plus className="h-4 w-4 mr-1" />Agregar producto
          </Button>
        </div>
      </Card>

      <Card>
        {!items.length ? (
          <div className="p-12 text-center text-gray-500">Agrega productos a la compra</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="text-left p-2">Producto</th>
                <th className="text-right p-2">Cant</th>
                <th className="text-right p-2">Costo</th>
                <th className="text-right p-2">IVA%</th>
                <th className="text-right p-2">Total</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={it._id} className="border-t">
                  <td className="p-2">{it.suggested_product_name}</td>
                  <td className="p-2 text-right">
                    <Input type="number" value={it.cantidad} onChange={(e) => {
                      const v = Number(e.target.value);
                      setItems(items.map(x => x._id === it._id ? { ...x, cantidad: v } : x));
                    }} className="w-20 text-right" />
                  </td>
                  <td className="p-2 text-right">
                    <Input type="number" value={it.costo_base_unitario} onChange={(e) => {
                      const v = Number(e.target.value);
                      setItems(items.map(x => x._id === it._id ? { ...x, costo_base_unitario: v } : x));
                    }} className="w-28 text-right" />
                  </td>
                  <td className="p-2 text-right">
                    <Input type="number" value={it.iva_pct} onChange={(e) => {
                      const v = Number(e.target.value);
                      setItems(items.map(x => x._id === it._id ? { ...x, iva_pct: v } : x));
                    }} className="w-16 text-right" />
                  </td>
                  <td className="p-2 text-right font-bold">
                    {formatCurrency(it.cantidad * it.costo_base_unitario * (1 + it.iva_pct / 100))}
                  </td>
                  <td className="p-2 text-center">
                    <Button size="sm" variant="outline" onClick={() => setItems(items.filter(x => x._id !== it._id))} className="text-red-600">
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t font-bold">
                <td colSpan={4} className="p-2 text-right">Total:</td>
                <td className="p-2 text-right">{formatCurrency(total)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        )}
      </Card>

      <ContarAlRecibir value={contarAlRecibir} onChange={setContarAlRecibir} />
      <div className="flex justify-end">
        <Button
          onClick={() => saveMut.mutate()}
          disabled={(!supplierName && !(nuevoProv && nuevoNit.trim() && nuevoNombre.trim())) || !items.length || saveMut.isPending}
          className="bg-green-600 hover:bg-green-700"
        >
          <Save className="h-4 w-4 mr-2" />Registrar compra
        </Button>
      </div>

      {picking && (
        <ProductPickerDialog
          query=""
          onCrear={(texto) => { setPicking(false); setCreandoManual(texto || ' '); }}
          onPick={(p) => {
            setItems([...items, {
              _id: `m-${Date.now()}`,
              sku_proveedor: null,
              descripcion: p.name,
              cantidad: 1,
              costo_base_unitario: 0,
              iva_pct: 19,
              descuento: 0,
              descuento_pct: 0,
              cargos: 0,
              total_linea: 0,
              suggested_product_id: p.id,
              suggested_product_sku: p.sku,
              suggested_product_name: p.name,
              match_reason: 'manual',
              match_score: 1,
              factor_pack: 1,
              margen_pct: DEFAULT_MARGIN,
            }]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {creandoManual !== null && (
        <CrearProductoDialog
          descripcion={creandoManual.trim()}
          skuProveedor={null}
          barrasSiUnidad
          costo={0}
          ivaPct={19}
          supplierId={!nuevoProv && supplierId ? supplierId : undefined}
          onCreated={(p) => {
            setItems([...items, {
              _id: `m-${Date.now()}`,
              sku_proveedor: null,
              descripcion: p.name,
              cantidad: 1,
              costo_base_unitario: 0,
              iva_pct: 19,
              descuento: 0,
              descuento_pct: 0,
              cargos: 0,
              total_linea: 0,
              suggested_product_id: p.id,
              suggested_product_sku: p.sku,
              suggested_product_name: p.name,
              match_reason: 'creado',
              match_score: 1,
              factor_pack: 1,
              margen_pct: DEFAULT_MARGIN,
            }]);
            setCreandoManual(null);
          }}
          onClose={() => setCreandoManual(null)}
        />
      )}
    </div>
  );
}
