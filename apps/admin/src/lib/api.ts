/**
 * Cliente HTTP tipado para el backend FastAPI.
 * Lee el token del localStorage en el cliente; en server components usar cookies.
 * Incluye auto-refresh transparente de token + redirect a login si la sesión venció.
 */
export const API_BASE =
  typeof window === 'undefined'
    ? process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000'
    : process.env.NEXT_PUBLIC_API_BASE_URL || '';

const TOKEN_KEY = 'bp_admin_token';
const REFRESH_TOKEN_KEY = 'bp_admin_refresh_token';

export function setToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setRefreshToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem(REFRESH_TOKEN_KEY, token);
  else localStorage.removeItem(REFRESH_TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function clearAuth() {
  setToken(null);
  setRefreshToken(null);
}

export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(message: string, status: number, detail: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

// Singleton promise to avoid parallel refresh races
let _refreshPromise: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) throw new Error('no_refresh_token');

  const res = await fetch(`${API_BASE}/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
    cache: 'no-store',
  });

  if (!res.ok) {
    clearAuth();
    if (typeof window !== 'undefined') window.location.href = '/login';
    throw new Error('session_expired');
  }

  const data = await res.json();
  setToken(data.access_token);
  if (data.refresh_token) setRefreshToken(data.refresh_token);
  return data.access_token as string;
}

const FETCH_TIMEOUT_MS = 20_000; // 20 s — operaciones de escritura raramente tardan más

export async function api<T = unknown>(
  path: string,
  init: RequestInit & { auth?: boolean; _retry?: boolean; _intento?: number; timeoutMs?: number } = {},
): Promise<T> {
  const { auth = true, _retry = false, _intento = 0, timeoutMs = FETCH_TIMEOUT_MS, headers, ...rest } = init;
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  const token = auth ? getToken() : null;
  const finalHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers as Record<string, string>),
  };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;

  // Timeout automático para detectar API caída o red lenta
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, { ...rest, headers: finalHeaders, cache: 'no-store', signal: controller.signal });
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const msg = isAbort
      ? 'El servidor tardó demasiado. Revisa tu internet e intenta de nuevo.'
      : 'No se pudo conectar con el servidor. Revisa tu internet e intenta de nuevo.';
    // Reintentos automáticos para cortes breves (el computador despierta, cambia la red, la API
    // se está publicando), SOLO en lecturas: reintentar un POST/PATCH/DELETE puede duplicar lo
    // que el primero sí guardó (29-sep-2026).
    const metodo = (rest.method ?? 'GET').toUpperCase();
    const espera = [1200, 3000, 6000][_intento];
    if (espera && !isAbort && (metodo === 'GET' || metodo === 'HEAD')) {
      await new Promise((r) => setTimeout(r, espera));
      return api<T>(path, { ...init, _intento: _intento + 1 });
    }
    throw new ApiError(msg, 0, null);
  }
  clearTimeout(timeoutId);

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();

  // Auto-refresh on 401 (token expirado) — solo una vez para no entrar en loop
  if (res.status === 401 && auth && !_retry) {
    try {
      if (!_refreshPromise) {
        _refreshPromise = refreshAccessToken().finally(() => { _refreshPromise = null; });
      }
      await _refreshPromise;
      return api<T>(path, { ...init, _retry: true });
    } catch {
      throw new ApiError('Sesión expirada, por favor inicia sesión de nuevo', 401, null);
    }
  }

  if (!res.ok) {
    const detail = typeof data === 'object' ? (data as { detail?: string }).detail : data;
    throw new ApiError(typeof detail === 'string' ? detail : 'Error de API', res.status, data);
  }
  return data as T;
}

// === Endpoints tipados ============================================
export interface User {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
  is_superadmin: boolean;
  permissions: string[];
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: User;
}

export const auth = {
  login: (email: string, password: string) =>
    api<LoginResponse>('/v1/auth/login', {
      method: 'POST',
      auth: false,
      body: JSON.stringify({ email, password }),
    }),
  me: () => api<User>('/v1/auth/me'),
};

export interface SugerenciaProducto {
  sku: string;
  barcode: string | null;
  name: string;
  brand_id: string | null;
  category_id: string | null;
  pet_type: string | null;
  /** mediana precio/costo de los últimos productos: el margen con que Diego suele vender */
  factor_precio: number;
  /** true si el nombre lo propuso la IA; false = es la descripción de la factura */
  ia: boolean;
}

export interface Product {
  id: string;
  sku: string;
  slug: string;
  name: string;
  short_description: string | null;
  description: string | null;
  brand_id: string | null;
  category_id: string | null;
  category_name?: string | null;
  cost: string;
  price: string;
  compare_at_price: string | null;
  is_active: boolean;
  is_featured: boolean;
  is_published: boolean;
  primary_image_url: string | null;
  images: string[];
  tags: string[];
  attributes: Record<string, unknown>;
  margin_pct?: string;
  supplier_id?: string | null;
  supplier_name?: string | null;
  stock_qty: number;
  in_stock: boolean;
  // Filtros de catálogo
  life_stage: string | null;
  size_range: string | null;
  pet_type: string | null;
  brand_normalized: string | null;
  health_concerns: string[] | null;
}

export interface PaginatedProducts {
  items: Product[];
  total: number;
  page: number;
  page_size: number;
}

export const products = {
  list: (params: { page?: number; page_size?: number; q?: string; is_published?: boolean; category?: string; supplier_id?: string; without_supplier?: boolean; without_barcode?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    if (params.q) qs.set('q', params.q);
    if (params.is_published !== undefined) qs.set('is_published', String(params.is_published));
    if (params.category) qs.set('category', params.category);
    if (params.supplier_id) qs.set('supplier_id', params.supplier_id);
    if (params.without_supplier) qs.set('without_supplier', 'true');
    if (params.without_barcode) qs.set('without_barcode', 'true');
    return api<PaginatedProducts>(`/v1/products?${qs.toString()}`);
  },
  get: (id: string) => api<Product>(`/v1/products/${id}`),
  byBarcode: (code: string) => api<Product>(`/v1/products/by-barcode/${encodeURIComponent(code)}`),
  barcodes: (id: string) =>
    api<{ code: string; source: string; created_at: string }[]>(`/v1/products/${id}/barcodes`),
  addBarcode: (id: string, code: string) =>
    api<{ code: string; source: string }>(`/v1/products/${id}/barcodes`, { method: 'POST', body: JSON.stringify({ code }) }),
  moveBarcode: (id: string, code: string) =>
    api<{ code: string; source: string }>(`/v1/products/${id}/barcodes/mover`, { method: 'POST', body: JSON.stringify({ code }) }),
  reviewBarcodes: (q = '') =>
    api<{ code: string; source: string; created_at: string; product_id: string; name: string; sku: string; sospechoso: boolean }[]>(`/v1/products/barcodes/revisar?q=${encodeURIComponent(q)}`),
  deleteBarcode: (id: string, code: string) =>
    api<{ ok: boolean }>(`/v1/products/${id}/barcodes/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  create: (payload: Partial<Product> & { sku: string; name: string }) =>
    api<Product>('/v1/products', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id: string, payload: Partial<Product>) =>
    api<Product>(`/v1/products/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  delete: (id: string) =>
    api<{ ok: boolean; id: string }>(`/v1/products/${id}`, { method: 'DELETE' }),
  /** Lo que se propone al crear un producto desde una línea de factura: SKU, nombre, barras, marca… */
  sugerenciaDesdeFactura: (descripcion: string, sku_proveedor?: string | null) =>
    api<SugerenciaProducto>('/v1/products/sugerencia-desde-factura', {
      method: 'POST', body: JSON.stringify({ descripcion, sku_proveedor: sku_proveedor || null }),
    }),
  brands: () => api<{ id: string; name: string; slug: string }[]>('/v1/brands'),
  categories: () => api<{ id: string; name: string; slug: string }[]>('/v1/categories'),
  exportXlsx: async (): Promise<Blob> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/v1/catalog/export-excel`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('Error al exportar');
    return res.blob();
  },
  importXlsx: async (file: File): Promise<{ ok: boolean; updated: number; skipped: number; errors: number; error_details: string[] }> => {
    const token = getToken();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_BASE}/v1/catalog/import-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Error al importar');
    // Normalize response shape
    return {
      ok: (data.total_errors ?? 0) === 0,
      updated: data.updated ?? 0,
      skipped: 0,
      errors: data.total_errors ?? 0,
      error_details: data.errors ?? [],
    };
  },
};

export interface OrderItemOut {
  id: string;
  product_id: string;
  sku_snapshot: string;
  name_snapshot: string;
  quantity: number;
  unit_price: string;
  unit_cost: string;
  discount: string;
  line_total: string;
}

export interface PaymentOut {
  id: string;
  method: string;
  amount: string;
  received_at: string;
  reference: string | null;
}

export interface Order {
  id: string;
  order_number: string;
  channel: string;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  customer_city: string | null;
  subtotal: string;
  discount_total: string;
  tax_total: string;
  shipping_total: string;
  grand_total: string;
  paid_amount: string;
  balance_due: string;
  payment_status: string;
  payment_method: string | null;
  occurred_at: string;
  created_at: string;
  notes: string | null;
  items: OrderItemOut[];
  payments: PaymentOut[];
  /** Bono de bienvenida PRIMERAPATA aplicado (va dentro de discount_total, se muestra aparte). */
  bono?: { codigo: string; email: string; valor: number } | null;
  /** Pago que el sistema encontró en el banco o en WhatsApp. `posible` = falta confirmarlo. */
  cruce?: {
    estado: 'pagada' | 'posible';
    fuente: 'banco' | 'whatsapp' | 'banco+whatsapp';
    monto: number;
    pago_total?: number;
    fecha: string;
    quien: string | null;
    metodo: string;
    motivo: string;
    por?: string;
    sobra?: number;
    /** El medio que decía antes de que el sistema lo corrigiera. */
    corrigio?: string;
    /** La venta ya estaba pagada: el aviso del banco solo la confirma. */
    amarre?: boolean;
  } | null;
  /** Cobro de Bold (datáfono o en línea) amarrado a esta venta. */
  bold?: {
    estado: 'cruzado' | 'posible';
    monto: number;
    fecha: string;
    medio: string;
    motivo: string;
    corrigio?: string | null;
    cobro?: boolean;
    extra?: number;
    por?: string;
  } | null;
  /** Lo que el cliente pagó de más: suma al margen de esta venta. */
  ingreso_adicional?: { valor: number; concepto: string; fecha: string } | null;
}

/** Bono de bienvenida del newsletter: quién se suscribió y en qué estado va su PRIMERAPATA. */
export interface BonoBienvenida {
  id: string;
  email: string;
  codigo: string;
  valor: number;
  minimo: number;
  suscrito_en: string;
  vence_en: string;
  estado: 'pendiente' | 'canjeado' | 'vencido';
  canjeado_en: string | null;
  canjeado_orden: string | null;
  cliente: string | null;
}

export interface OrdersListResponse {
  items: Order[];
  total: number;
  total_revenue: number;
  avg_ticket: number;
  active_count: number;
  page: number;
  page_size: number;
}

// Notas crédito (19-dic-2026): devolver productos, rebajar o ajustar una venta sin tocarla.
export interface NotaCredito {
  id: string; number: string; order_id: string; concept_code: number; concept: string; reason: string;
  total: number; debt_reduction: number; refund_amount: number; refund_method: string | null;
  issued_at: string; created_by: string | null; dian: Record<string, unknown>;
  items: { order_item_id: string; product_id: string; sku: string; name: string; quantity: number; unit_price: number; line_total: number; restocked: boolean }[];
}
export interface NotasDeVenta {
  order_number: string; grand_total: number; acreditado: number; neto: number; balance_due: number;
  lineas: { order_item_id: string; name: string; sku: string; vendidas: number; devueltas: number; quedan: number; valor_unidad: number }[];
  notas: NotaCredito[]; conceptos: Record<string, string>; metodos_reembolso: string[];
}
export interface NotaCreditoIn {
  concepto: number; motivo: string; monto?: number; metodo_reembolso?: string;
  lineas?: { order_item_id: string; cantidad: number; reingresa: boolean }[];
}

export const sales = {
  bonos: (q?: string) => api<BonoBienvenida[]>(`/v1/sales/bonos${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  list: (params: { page?: number; page_size?: number; q?: string; product_q?: string; customer_q?: string; status?: string; payment_status?: string; channel?: string; date_from?: string; date_to?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    if (params.q) qs.set('q', params.q);
    if (params.product_q) qs.set('product_q', params.product_q);
    if (params.customer_q) qs.set('customer_q', params.customer_q);
    if (params.status) qs.set('status', params.status);
    if (params.payment_status) qs.set('payment_status', params.payment_status);
    if (params.channel) qs.set('channel', params.channel);
    if (params.date_from) qs.set('date_from', params.date_from);
    if (params.date_to) qs.set('date_to', params.date_to);
    return api<OrdersListResponse>(`/v1/sales/orders?${qs.toString()}`);
  },
  get: (id: string) => api<Order>(`/v1/sales/orders/${id}`),
  /** Devuelve una venta a pendiente. Pide motivo: un cambio de estado sin
   *  explicación es un cambio que nadie puede justificar tres semanas después. */
  markPending: (id: string, motivo: string) =>
    api<{ ok: boolean; order_number: string; payment_status: string; balance_due: number; payments_removed: number }>(
      `/v1/sales/orders/${id}/mark-pending`,
      { method: 'POST', body: JSON.stringify({ motivo }) },
    ),
  markPaid: (id: string, payload: { method?: string; reference?: string; notes?: string } = {}) =>
    api<{ ok: boolean; order_number: string; amount_applied: number; payment_status: string }>(`/v1/sales/orders/${id}/mark-paid`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  /** Confirma (o descarta) el pago que el sistema propuso para una venta. */
  resolverCruce: (id: string, es: boolean) =>
    api<{ ok: boolean; order_number: string; payment_status: string; balance_due: number }>(`/v1/sales/orders/${id}/cruce`, {
      method: 'POST', body: JSON.stringify({ es }),
    }),
  cobrosBold: (desde: string, hasta: string) =>
    api<CobrosBold>(`/v1/sales/cobros-bold?desde=${desde}&hasta=${hasta}`),
  ventasParaCobro: (cobro: string, q: string) =>
    api<{ ventas: VentaSinPago[] }>(`/v1/sales/cobros-bold/ventas?${new URLSearchParams({ cobro, q })}`),
  asignarCobroBold: (id: string, ventas: string[], opciones: { otros?: string[]; falta_facturar?: boolean } = {}) =>
    api<{ ok: boolean; ventas: string[]; falta: number }>(`/v1/sales/cobros-bold/${encodeURIComponent(id)}/asignar`, {
      method: 'POST', body: JSON.stringify({ ventas, ...opciones }),
    }),
  /** "Esto no lleva venta", con el porqué. Nota vacía = vuelve a "por revisar". */
  anotarCobroBold: (id: string, nota: string) =>
    api<{ ok: boolean }>(`/v1/sales/cobros-bold/${encodeURIComponent(id)}/nota`, { method: 'POST', body: JSON.stringify({ nota }) }),
  quitarCobroBold: (id: string) =>
    api<{ ok: boolean; ventas: string[] }>(`/v1/sales/cobros-bold/${encodeURIComponent(id)}/quitar`, { method: 'POST' }),
  /** Corrige a quién pertenece una venta ya registrada, sin anularla. */
  asignarCliente: (id: string, customer_id: string | null, motivo?: string) =>
    api<{ ok: boolean; order_number: string; cliente: string | null }>(`/v1/sales/orders/${id}/cliente`, {
      method: 'POST', body: JSON.stringify({ customer_id, motivo }),
    }),
  notasCredito: (id: string) => api<NotasDeVenta>(`/v1/sales/orders/${id}/notas-credito`),
  crearNotaCredito: (id: string, payload: NotaCreditoIn) =>
    api<NotaCredito>(`/v1/sales/orders/${id}/notas-credito`, { method: 'POST', body: JSON.stringify(payload) }),
  libroNotas: (params: { date_from?: string; date_to?: string; page?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && qs.set(k, String(v)));
    return api<{ items: (NotaCredito & { order_number: string })[]; total: number }>(`/v1/sales/notas-credito?${qs}`);
  },
  cancel: (id: string, reason?: string) =>
    api<{ ok: boolean; order_number: string; nota_credito?: string | null }>(`/v1/sales/orders/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  invoiceUrl: (id: string) => `${API_BASE}/v1/sales/orders/${id}/invoice`,
  downloadInvoice: async (id: string, _retry = false): Promise<Blob> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/v1/sales/orders/${id}/invoice`, {
      headers: { Authorization: `Bearer ${token ?? ''}` },
      cache: 'no-store',
    });

    if (res.status === 401 && !_retry) {
      try {
        if (!_refreshPromise) {
          _refreshPromise = refreshAccessToken().finally(() => { _refreshPromise = null; });
        }
        await _refreshPromise;
        return sales.downloadInvoice(id, true);
      } catch {
        throw new ApiError('Sesión expirada, por favor inicia sesión de nuevo', 401, null);
      }
    }

    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      const detail = data && typeof data === 'object' ? (data as { detail?: string }).detail : null;
      throw new ApiError(detail || `No se pudo generar el comprobante (${res.status})`, res.status, data);
    }

    return res.blob();
  },
};

// ─── Analytics ────────────────────────────────────────────────────
export interface DashboardKpis {
  revenue_month: number;
  revenue_prev_month: number;
  revenue_delta_pct: number;
  orders_month: number;
  orders_prev_month: number;
  orders_delta_pct: number;
  avg_ticket: number;
  low_stock_count: number;
}

export interface ActionableKpis {
  gross_margin_pct: number;
  gross_margin_prev_pct: number;
  gross_margin_delta_pts: number;
  repurchase_due: number;
  repurchase_revenue_opportunity: number;
  at_risk_count: number;
  at_risk_value: number;
  dead_stock_count: number;
  trapped_capital: number;
  below_cost_lines: number;
  below_cost_loss: number;
  new_customers_month: number;
  new_customers_prev_month: number;
  new_customers_delta_pct: number;
  bold_pending_amount: number;
  bold_pending_days: number;
}

export interface DailySale {
  date: string;
  revenue: number;
  orders: number;
}

export interface TopProduct {
  product_id: string;
  name: string;
  sku: string;
  units_sold: number;
  revenue: number;
  primary_image_url: string | null;
}

export interface DashboardData {
  kpis: DashboardKpis;
  actionable: ActionableKpis;
  daily_sales: DailySale[];
  top_products: TopProduct[];
  recent_orders: Order[];
}

export interface StockAlert {
  product_id: string;
  sku: string;
  name: string;
  available: number;
  level: 'critical' | 'low';
}

export const analytics = {
  dashboard: () => api<DashboardData>('/v1/analytics/dashboard'),
  stockAlerts: (threshold = 10) =>
    api<StockAlert[]>(`/v1/analytics/stock-alerts?threshold=${threshold}`),
};

// ─── Customers ────────────────────────────────────────────────────
export interface Customer {
  id: string;
  full_name: string;
  document_id: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  notes: string | null;
  pet_name: string | null;
  pet_type: string | null;
  pet_notes: string | null;
  pet_birthday?: string | null;
  last_deworming?: string | null;
  rfm_segment: string | null;
  rfm_monetary: number | null;
  last_purchase_at: string | null;
  created_at: string;
  referral_code?: string | null;
}

export interface PaginatedCustomers {
  items: Customer[];
  total: number;
  page: number;
  page_size: number;
}

export const customers = {
  list: (params: { page?: number; page_size?: number; q?: string; faltan?: 'correo' | 'cedula' | 'celular' | 'direccion' | 'cualquiera' } = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    if (params.q) qs.set('q', params.q);
    if (params.faltan) qs.set('faltan', params.faltan);
    return api<PaginatedCustomers>(`/v1/customers?${qs.toString()}`);
  },
  get: (id: string) => api<Customer>(`/v1/customers/${id}`),
  orders: (id: string) => api<Order[]>(`/v1/customers/${id}/orders`),
  create: (payload: {
    full_name: string;
    document_id?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    notes?: string;
    pet_name?: string;
    pet_type?: string;
    pet_notes?: string;
    pet_birthday?: string;
    last_deworming?: string;
  }) =>
    api<Customer>('/v1/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (id: string, payload: {
    full_name?: string;
    document_id?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    notes?: string;
    pet_name?: string;
    pet_type?: string;
    pet_notes?: string;
    pet_birthday?: string;
    last_deworming?: string;
  }) =>
    api<Customer>(`/v1/customers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
};

// ─── POS / Sales creation ─────────────────────────────────────────
export interface OrderItemIn {
  product_id: string;
  quantity: number;
  unit_price?: number;
  discount?: number;
}

export interface PaymentIn {
  method: string;
  amount: number;
  reference?: string;
  notes?: string;
}

export interface OrderCreate {
  customer_id?: string;
  channel?: string;
  items: OrderItemIn[];
  payments?: PaymentIn[];
  shipping_total?: number;
  notes?: string;
  /** Correo del suscriptor cuyo bono de bienvenida se canjea en esta venta. */
  bono_email?: string;
}

export const pos = {
  createOrder: (payload: OrderCreate) =>
    api<Order>('/v1/sales/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};


// ─── Finance / Expenses / Cash Closings / Suppliers ───────────────
export interface ExpenseRow {
  id: string;
  legacy_id: string;
  fecha: string;
  tipo: string;
  categoria: string;
  descripcion: string;
  monto: number;
  metodo_pago: string;
  banco_origen: string;
}

export interface ExpensesPage {
  items: ExpenseRow[];
  total: number;
  page: number;
  page_size: number;
  total_monto: number;
}

export const expenses = {
  list: (params: { start?: string; end?: string; categoria?: string; metodo_pago?: string; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && qs.set(k, String(v)));
    return api<ExpensesPage>(`/v1/expenses?${qs.toString()}`);
  },
  create: (payload: { fecha: string; tipo: string; categoria: string; descripcion: string; monto: number; metodo_pago: string; banco_origen?: string }) =>
    api<ExpenseRow>('/v1/expenses', { method: 'POST', body: JSON.stringify(payload) }),
  categories: () => api<{ name: string; count: number; total: number }[]>('/v1/expenses/categories'),
};

// ─── Nómina ────────────────────────────────────────────────────
export interface NominaPeriodo { inicio: string; fin: string; quincena: 1 | 2; etiqueta: string; clave: string }
export interface NominaLiquidacion {
  dias_trabajados: number; salario_base: number; aux_base: number; pct_salud: number; pct_pension: number;
  dev_salario: number; dev_auxilio: number; otros_devengados: number; total_devengado: number;
  ded_salud: number; ded_pension: number; otros_descuentos: number; total_deducciones: number; neto: number;
  prov_cesantias: number; prov_intereses: number; prov_prima: number; prov_vacaciones: number; total_provision: number;
  notas: string[];
}
export interface NominaProvision { cesantias: number; intereses_cesantias: number; prima: number; vacaciones: number; total: number }
export interface NominaEmpleado {
  id: string; nombre: string; documento: string; email: string | null; telefono: string | null; cargo: string;
  fecha_ingreso: string; fecha_retiro: string | null; salario_base: number; aux_transporte: number; usa_minimo: boolean;
  tipo_contrato: string; activo: boolean; notas: string | null;
  contrato_enviado_at: string | null; contrato_enviado_a: string | null;
  provision_mensual: NominaProvision;
  pendiente: { periodo: NominaPeriodo; dias_sugeridos: number; quincena_terminada: boolean; puede_pagar: boolean; motivo: string | null; liquidacion: NominaLiquidacion } | null;
  acumulado: { quincenas_pagadas: number; neto_pagado: number; provision: NominaProvision };
  liquidacion_final: NominaLiquidacionFinal | null;
}
export interface NominaFinalDetalle {
  dias_laborados: number; dias_prima: number; dias_vacaciones: number; salario_base: number; aux_base: number;
  base_prestaciones: number; cesantias: number; intereses_cesantias: number; prima: number; vacaciones: number; total: number;
}
export interface NominaLiquidacionFinal {
  id: string; consecutivo: number; fecha_retiro: string; fecha_documento: string; motivo: string; razon: string | null;
  detalle: NominaFinalDetalle; total: number; provision_acumulada: number; ajuste_provision: number;
  metodo_pago: string | null; fecha_pago: string | null; registrada_por: string | null;
  email_enviado_a: string | null; email_enviado_at: string | null; email_error: string | null;
}
export interface NominaFinalIn {
  fecha_retiro: string; motivo: 'mutuo_acuerdo' | 'renuncia'; razon: string | null; metodo_pago: string; fecha_pago: string | null; enviar_correo: boolean;
}
export interface NominaPago {
  id: string; consecutivo: number; employee_id: string; employee_nombre: string | null; periodo: NominaPeriodo;
  dias_trabajados: number; salario_base: number; aux_base: number; dev_salario: number; dev_auxilio: number;
  otros_devengados: number; total_devengado: number; ded_salud: number; ded_pension: number; otros_descuentos: number;
  descripcion_otros: string | null; total_deducciones: number; neto: number;
  prov_cesantias: number; prov_intereses: number; prov_prima: number; prov_vacaciones: number; total_provision: number;
  fecha_pago: string; pagada_at: string | null; pagada_por: string | null; metodo_pago: string; banco_origen: string | null;
  email_enviado_a: string | null; email_enviado_at: string | null; email_error: string | null;
}
export interface NominaParametro { id?: string; vigencia_desde: string; smmlv: number; aux_transporte: number; pct_salud: number; pct_pension: number; fuente: string | null }
export interface NominaResumen {
  hoy: string;
  parametros_vigentes: NominaParametro;
  parametros: NominaParametro[];
  empleados: NominaEmpleado[];
  historial: NominaPago[];
}
export interface NominaEmpleadoIn {
  nombre: string; documento: string; email: string | null; telefono: string | null; cargo: string; fecha_ingreso: string; fecha_retiro: string | null;
  salario_base: number | null; aux_transporte: number | null; tipo_contrato: string; activo: boolean; notas: string | null;
}
export interface NominaPagarIn {
  employee_id: string; periodo_clave: string; dias_trabajados: number; otros_devengados: number; otros_descuentos: number;
  descripcion_otros: string | null; metodo_pago: string; banco_origen: string | null; fecha_pago: string | null; enviar_correo: boolean;
}

async function apiPdf(path: string): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error('No se pudo generar el PDF');
  return res.blob();
}

export const nomina = {
  resumen: () => api<NominaResumen>('/v1/nomina/resumen'),
  liquidacion: (p: { employee_id: string; dias: number; otros_devengados: number; otros_descuentos: number }) => {
    const qs = new URLSearchParams({ employee_id: p.employee_id, dias: String(p.dias), otros_devengados: String(p.otros_devengados), otros_descuentos: String(p.otros_descuentos) });
    return api<{ periodo: NominaPeriodo; liquidacion: NominaLiquidacion }>(`/v1/nomina/liquidacion?${qs}`);
  },
  pagar: (payload: NominaPagarIn) => api<NominaPago>('/v1/nomina/pagar', { method: 'POST', body: JSON.stringify(payload) }),
  desprendiblePdf: (pagoId: string) => apiPdf(`/v1/nomina/pagos/${pagoId}/desprendible.pdf`),
  reenviar: (pagoId: string) => api<NominaPago>(`/v1/nomina/pagos/${pagoId}/reenviar`, { method: 'POST' }),
  crearEmpleado: (payload: NominaEmpleadoIn) => api<NominaEmpleado>('/v1/nomina/empleados', { method: 'POST', body: JSON.stringify(payload) }),
  editarEmpleado: (id: string, payload: NominaEmpleadoIn) => api<NominaEmpleado>(`/v1/nomina/empleados/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  contratoPdf: (id: string) => apiPdf(`/v1/nomina/empleados/${id}/contrato.pdf`),
  enviarContrato: (id: string) => api<NominaEmpleado>(`/v1/nomina/empleados/${id}/contrato/enviar`, { method: 'POST' }),
  finalPreview: (id: string, fecha_retiro: string) =>
    api<{ liquidacion: NominaFinalDetalle; provision_acumulada: number; ajuste_provision: number; aviso: string | null }>(`/v1/nomina/empleados/${id}/liquidacion-final?fecha_retiro=${fecha_retiro}`),
  finalRegistrar: (id: string, payload: NominaFinalIn) =>
    api<NominaLiquidacionFinal>(`/v1/nomina/empleados/${id}/liquidacion-final`, { method: 'POST', body: JSON.stringify(payload) }),
  finalPdf: (liqId: string) => apiPdf(`/v1/nomina/liquidaciones/${liqId}/pdf`),
  finalEnviar: (liqId: string) => api<NominaLiquidacionFinal>(`/v1/nomina/liquidaciones/${liqId}/enviar`, { method: 'POST' }),
  guardarParametro: (payload: NominaParametro) => api<{ ok: boolean }>('/v1/nomina/parametros', { method: 'POST', body: JSON.stringify(payload) }),
  // Acceso al admin del colaborador (solo superadmin)
  acceso: (id: string) => api<AccesoAdmin | null>(`/v1/nomina/empleados/${id}/acceso`),
  darAcceso: (id: string) =>
    api<AccesoAdmin & { clave: string; mensaje: string; telefono: string | null }>(`/v1/nomina/empleados/${id}/acceso`, { method: 'POST' }),
  quitarAcceso: (id: string) => api<AccesoAdmin>(`/v1/nomina/empleados/${id}/acceso`, { method: 'DELETE' }),
  actividad: (id: string) =>
    api<{ accion: string; estado: number | null; ip: string | null; creado: string }[]>(`/v1/nomina/empleados/${id}/actividad`),
};
export interface AccesoAdmin { usuario: string; activo: boolean; rol: string | null; ultimo_ingreso: string | null }

export interface CashClosing {
  id: string;
  fecha: string;
  status: 'open' | 'closed' | 'sin_conteo';
  saldo_inicial: number;
  gastos_efectivo: number;
  consignaciones: number;
  base_caja: number;
  ventas_por_metodo: Record<string, number>;
  creditos_por_metodo: Record<string, number>;
  total_ventas: number;
  order_count: number;
  ventas_efectivo: number;
  creditos_efectivo: number;
  compras_efectivo: number;
  saldo_final_efectivo: number;
  consignacion_sugerida: number;
  saldo_contado: number | null;
  diferencia: number | null;
  notas: string | null;
  closed_at: string | null;
  closed_by: string | null;
  alterado: boolean;
  desviacion_por_metodo: Record<string, number>;
  alerta_apertura: string | null;
}

export const cashClosings = {
  today: () => api<CashClosing>('/v1/cash-closings/today'),
  byDate: (fecha: string) => api<CashClosing>(`/v1/cash-closings/by-date?fecha=${fecha}`),
  list: (params: { page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    return api<{ items: CashClosing[]; total: number; page: number; page_size: number }>(`/v1/cash-closings?${qs.toString()}`);
  },
  get: (id: string) => api<CashClosing>(`/v1/cash-closings/${id}`),
  open: (payload: { fecha?: string; saldo_inicial?: number }) =>
    api<CashClosing>('/v1/cash-closings', { method: 'POST', body: JSON.stringify(payload) }),
  patch: (id: string, payload: { gastos_efectivo?: number; saldo_inicial?: number; base_caja?: number; notas?: string }) =>
    api<CashClosing>(`/v1/cash-closings/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  close: (id: string, payload: { saldo_contado: number; gastos_efectivo?: number; consignaciones?: number; notas?: string }) =>
    api<CashClosing>(`/v1/cash-closings/${id}/close`, { method: 'POST', body: JSON.stringify(payload) }),
};

export interface SupplierRow {
  id_proveedor: string;
  nombre_proveedor: string;
  sku_proveedor: string;
  sku_interno: string;
  factor_pack: number;
  costo_unidad: number;
}

export interface SupplierGroup {
  nombre_proveedor: string;
  id_proveedor: string;
  sku_count: number;
  skus: { sku_proveedor: string; sku_interno: string; costo: number }[];
}

export const suppliersLegacy = {
  list: (params: { q?: string; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && qs.set(k, String(v)));
    return api<{ items: SupplierRow[]; total: number; page: number; page_size: number }>(`/v1-legacy/suppliers?${qs.toString()}`);
  },
  grouped: () => api<SupplierGroup[]>('/v1-legacy/suppliers/grouped'),
};

// ─── Suppliers (CRUD real, schema purchasing.suppliers) ───────────
export interface Supplier {
  id: string;
  nit: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  contact_name: string | null;
  payment_terms_days: number;
  notes: string | null;
  is_active: boolean;
  sku_count: number;
  created_at: string;
  updated_at: string;
}

export interface SupplierIn {
  nit: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  contact_name?: string;
  payment_terms_days?: number;
  notes?: string;
}

export interface SupplierSkuInsight {
  id: string;
  sku_proveedor: string;
  product_id: string;
  product_sku: string;
  product_name: string;
  factor_pack: number;
  last_unit_cost: number | null;
  last_tax_pct: number | null;
  last_seen_at: string | null;
  stock_available: number;
  avg_daily_sales: number;
  days_cover: number | null;
  reorder_qty_8d: number;
  reorder_qty_15d: number;
  reorder_qty_20d: number;
  urgency: 'AGOTADO' | 'URGENTE_8D' | 'REPOSICION_15D' | 'MONITOREAR_20D' | 'OK';
}

export interface SupplierSkuSummary {
  associated_products: number;
  urgent_8d: number;
  to_replenish_15d: number;
  monitor_20d: number;
  recommended_units_8d: number;
  recommended_units_15d: number;
  recommended_units_20d: number;
}

export const suppliers = {
  list: (params: { q?: string; is_active?: boolean; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.is_active !== undefined) qs.set('is_active', String(params.is_active));
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    return api<{ items: Supplier[]; total: number; page: number; page_size: number }>(`/v1/suppliers?${qs.toString()}`);
  },
  get: (id: string) => api<Supplier>(`/v1/suppliers/${id}`),
  create: (payload: SupplierIn) => api<Supplier>('/v1/suppliers', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id: string, payload: Partial<SupplierIn> & { is_active?: boolean }) =>
    api<Supplier>(`/v1/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  delete: (id: string) => api(`/v1/suppliers/${id}`, { method: 'DELETE' }),
  listSkus: (id: string, params: { velocity_days?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.velocity_days) qs.set('velocity_days', String(params.velocity_days));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<{ items: SupplierSkuInsight[]; summary: SupplierSkuSummary }>(`/v1/suppliers/${id}/skus${suffix}`);
  },
};

export interface FinanceSummary {
  period_start: string;
  period_end: string;
  revenue: number;
  cogs: number;
  gross_profit: number;
  gross_margin_pct: number;
  expenses_total: number;
  net_profit: number;
  net_margin_pct: number;
  expenses_by_category: { category: string; total: number }[];
  revenue_by_method: { method: string; total: number }[];
  daily_cashflow: { date: string; revenue: number; expenses: number }[];
}

export interface DatafonoDay {
  fecha: string;
  ventas_tarjeta: number;
  n_transacciones: number;
  comision_variable: number;
  comision_fija: number;
  comision_total: number;
  comision_pct: number;
  neto_recibido: number;
}

export interface DatafonoImpact {
  period_start: string;
  period_end: string;
  tasa_pct: number;
  fijo_por_txn: number;
  ventas_tarjeta_total: number;
  comision_total: number;
  comision_pct: number;
  neto_recibido_total: number;
  daily: DatafonoDay[];
}

// ─── Estados financieros (/v1/finance/estados · app/services/contabilidad.py) ──
export interface EstadoResultados {
  periodo: { desde: string; hasta: string; dias: number; dias_con_venta: number };
  ventas_brutas: number;
  descuentos: number;
  bonos_bienvenida: number;
  ventas_netas: number;
  n_ventas: number;
  unidades: number;
  ticket_promedio: number;
  costo_ventas: number;
  /** Excedentes que pagaron los clientes; suman a la utilidad bruta. */
  ingresos_adicionales: number;
  utilidad_bruta: number;
  margen_bruto_pct: number;
  gastos_operativos: number;
  gastos_fijos: number;
  gastos_variables: number;
  gastos_por_categoria: { categoria: string; total: number; es_fijo: boolean; n: number }[];
  utilidad_operacional: number;
  margen_operacional_pct: number;
  comision_tarjeta: number;
  ventas_tarjeta: number;
  utilidad_neta: number;
  margen_neto_pct: number;
  punto_equilibrio: number;
  cobertura_pct: number;
  fuera_del_resultado: {
    compras_mercancia: number;
    compras_como_gasto: number;
    inversiones: number;
    abonos_credito: number;
    envios_cobrados: number;
  };
  calidad: {
    unidades_sin_costo: number;
    lineas_bajo_costo: number;
    perdida_bajo_costo: number;
    gastos_sin_clasificar: number;
  };
}

export interface MesHistorial {
  mes: string;
  dias: number;
  ventas_netas: number;
  n_ventas: number;
  costo_ventas: number;
  utilidad_bruta: number;
  margen_bruto_pct: number;
  gastos_operativos: number;
  comision_tarjeta: number;
  utilidad_neta: number;
  margen_neto_pct: number;
  en_curso: boolean;
}

export interface EstadosFinancieros {
  resultados: EstadoResultados;
  anterior: EstadoResultados;
  variacion: Record<
    'ventas_netas' | 'costo_ventas' | 'utilidad_bruta' | 'gastos_operativos' | 'utilidad_neta' | 'n_ventas' | 'ticket_promedio',
    number | null
  >;
  balance: {
    fecha: string;
    activos: {
      caja: number | null;
      caja_fecha: string | null;
      bold_por_recibir: number;
      cuentas_por_cobrar: number;
      ventas_por_cobrar: number;
      inventario_costo: number;
      inventario_venta: number;
      inventario_unidades: number;
      productos_sin_costo: number;
    };
    pasivos: {
      proveedores_por_pagar: number;
      facturas_por_pagar: number;
      proveedores_vencido: number;
      prestaciones_provisionadas: number;
    };
    total_activos: number;
    total_pasivos: number;
    capital_trabajo: number;
  };
  flujo_caja: {
    entradas: { metodo: string; total: number; n: number }[];
    total_entradas: number;
    pagos_proveedores: { metodo: string; total: number; n: number }[];
    total_proveedores: number;
    gastos_operativos: number;
    inversiones: number;
    abonos_credito: number;
    compras_como_gasto: number;
    gastos_por_metodo: { metodo: string; total: number }[];
    total_salidas: number;
    flujo_neto: number;
  };
  historial: MesHistorial[];
  indicadores: {
    ventas_por_dia: number;
    ticket_promedio: number;
    unidades_por_venta: number;
    dias_de_inventario: number | null;
    rotacion_mensual: number | null;
    punto_equilibrio: number;
    cobertura_pct: number;
    gastos_sobre_ventas_pct: number;
  };
  alertas: { nivel: 'info' | 'warning' | 'danger'; texto: string }[];
  supuestos: string[];
}

export const finance = {
  estados: (range: { start: string; end: string }) =>
    api<EstadosFinancieros>(`/v1/finance/estados?start_date=${range.start}&end_date=${range.end}`),
  summary: (start?: string, end?: string) => {
    const qs = new URLSearchParams();
    if (start) qs.set('start', start);
    if (end) qs.set('end', end);
    return api<FinanceSummary>(`/v1/finance/summary?${qs.toString()}`);
  },
  datafonoImpact: (range: { start: string; end: string }) =>
    api<DatafonoImpact>(`/v1/finance/datafono-impact?start_date=${range.start}&end_date=${range.end}`),
  exportExcel: async (months = 12): Promise<Blob> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/v1/finance/export-excel?months=${months}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Error al generar el informe Excel');
    return res.blob();
  },
};

// ─── Inventory extended ───────────────────────────────────────────
export interface StockRow {
  product_id: string;
  sku: string;
  name: string;
  category_name: string | null;
  quantity: number;
  reserved: number;
  available: number;
  cost: number;
  price: number;
  margin_pct: number;
  stock_value_cost: number;
  stock_value_price: number;
}

export interface StockListResponse {
  items: StockRow[];
  total: number;
  page: number;
  page_size: number;
  total_value_cost: number;
  total_value_price: number;
  out_of_stock: number;
  low_stock: number;
}

export interface MovementRow {
  id: string;
  product_id: string;
  product_name: string | null;
  product_sku: string | null;
  movement_type: string;
  quantity_delta: number;
  quantity_after: number;
  unit_cost: number | null;
  reference_type: string | null;
  reference_id: string | null;
  order_number: string | null;
  notes: string | null;
  occurred_at: string;
  created_by: string | null;
}

export const inventory = {
  list: (params: { q?: string; only_in_stock?: boolean; only_low_stock?: boolean; without_barcode?: boolean; sort_by?: string; sort_dir?: string; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.only_in_stock) qs.set('only_in_stock', 'true');
    if (params.only_low_stock) qs.set('only_low_stock', 'true');
    if (params.without_barcode) qs.set('without_barcode', 'true');
    if (params.sort_by) qs.set('sort_by', params.sort_by);
    if (params.sort_dir) qs.set('sort_dir', params.sort_dir);
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    return api<StockListResponse>(`/v1/inventory/stock?${qs.toString()}`);
  },
  movements: (params: { product_id?: string; movement_type?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && qs.set(k, String(v)));
    return api<{ items: MovementRow[]; total: number }>(`/v1/inventory/movements?${qs.toString()}`);
  },
  adjust: (payload: { product_id: string; quantity_delta: number; notes?: string; location_id?: string }) =>
    api('/v1/inventory/adjust', { method: 'POST', body: JSON.stringify(payload) }),
  adjustBatch: (payload: { items: { product_id: string; quantity_delta: number; notes?: string }[]; notes?: string; location_id?: string }) =>
    api<{ applied: number; total_delta: number; items: { product_id: string; quantity_delta: number; quantity_after: number }[] }>(
      '/v1/inventory/adjust/batch',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updatePricing: (product_id: string, payload: { cost?: number; price?: number }) =>
    api(`/v1/inventory/stock/${product_id}/pricing`, { method: 'PATCH', body: JSON.stringify(payload) }),
  movementsByProduct: (product_id: string, days = 30) =>
    api<{ product_id: string; days: number; movements: { id: string; type: string; quantity: number; occurred_at: string; reference: string | null; notes: string | null }[] }>(`/v1/inventory/movements/by-product/${product_id}?days=${days}`),
  velocityAnalysis: (days_short = 30, days_long = 90) =>
    api<VelocityAnalysisResponse>(`/v1/inventory/analytics/velocity?days_short=${days_short}&days_long=${days_long}`),
  exportExcel: async (): Promise<Blob> => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('bp_admin_token') : null;
    const res = await fetch(`${API_BASE}/v1/inventory/export/excel`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Error descargando Excel');
    return res.blob();
  },
};

export interface VelocityProduct {
  product_id: string;
  sku: string;
  name: string;
  category_name: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  stock: number;
  cost: number;
  price: number;
  v_short: number;
  v_long: number;
  velocidad_diaria: number;
  punto_reorden: number;
  stock_objetivo: number;
  faltante: number;
  dias_cobertura: number | null;
  valor_ventas_long: number;
  estado: 'AGOTADO' | 'COMPRAR' | 'SOBRESTOCK' | 'OK';
  requiere_compra: boolean;
  clase_abc: 'A' | 'B' | 'C';
}

export interface VelocityAnalysisResponse {
  days_short: number;
  days_long: number;
  products: VelocityProduct[];
  summary: {
    total_productos: number;
    agotados: number;
    requieren_compra: number;
    sobrestock: number;
    valor_inventario: number;
  };
}

// ─── Purchases (Compras a proveedores) ────────────────────────────

export interface PurchaseItemIn {
  product_id?: string;
  sku_proveedor?: string;
  sku_interno?: string;
  product_name: string;
  quantity: number;
  factor_pack?: number;
  unit_cost: number;
  tax_pct?: number;
}

export interface PurchaseItemOut {
  id: string;
  product_id: string | null;
  sku_proveedor: string | null;
  sku_interno: string | null;
  product_name: string;
  quantity: number;
  factor_pack: number;
  unit_cost: number;
  tax_pct: number;
  total_cost: number;
  received_units?: number | null; // unidades contadas al recibir; null = las de la factura
}

export type PurchasePaymentMethod = 'efectivo' | 'transferencia' | 'credito_15' | 'credito_30';
export type PurchasePaymentStatus = 'pagada' | 'pendiente';

export const PURCHASE_PAYMENT_METHOD_LABELS: Record<PurchasePaymentMethod, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  credito_15: 'Crédito 15 días',
  credito_30: 'Crédito 30 días',
};

export interface PurchaseOut {
  id: string;
  folio: string | null;
  supplier_name: string;
  supplier_id: string | null;
  status: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  payment_method: PurchasePaymentMethod;
  payment_reference: string | null;
  payment_status: PurchasePaymentStatus;
  due_date: string | null;
  paid_at: string | null;
  notes: string | null;
  purchased_at: string;
  created_at: string;
  items: PurchaseItemOut[];
}

export interface PurchaseSummary {
  id: string;
  folio: string | null;
  supplier_name: string;
  status: string;
  total: number;
  items_count: number;
  payment_method: PurchasePaymentMethod;
  payment_status: PurchasePaymentStatus;
  due_date: string | null;
  purchased_at: string;
  created_at: string;
}

export interface PurchaseListResponse {
  items: PurchaseSummary[];
  total: number;
  page: number;
  page_size: number;
  total_spend: number;
}

export interface PurchaseCreate {
  folio?: string;
  supplier_name: string;
  supplier_id?: string;
  payment_method?: PurchasePaymentMethod;
  payment_reference?: string;
  notes?: string;
  purchased_at?: string;
  items: PurchaseItemIn[];
  receive_now?: boolean;
}

export interface CarteraItem {
  id: string;
  folio: string | null;
  supplier_name: string;
  supplier_id: string | null;
  total: number;
  payment_method: PurchasePaymentMethod;
  purchased_at: string;
  due_date: string;
  dias_para_vencer: number;
}

export interface CarteraResponse {
  items: CarteraItem[];
  total_pendiente: number;
  total_vencido: number;
  por_proveedor: { supplier_name: string; supplier_id: string | null; total: number; count: number }[];
}

export type PurchaseCancelAjuste = {
  product_name: string;
  esperado: number;
  revertido: number;
  faltante: number;
};

export type PurchaseCancelOut = {
  purchase: PurchaseOut;
  stock_revertido: boolean;
  ajustados: PurchaseCancelAjuste[];
};

export const purchases = {
  list: (params: { q?: string; status?: string; payment_status?: PurchasePaymentStatus; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && qs.set(k, String(v)));
    return api<PurchaseListResponse>(`/v1/purchases?${qs.toString()}`);
  },
  get: (id: string) => api<PurchaseOut>(`/v1/purchases/${id}`),
  create: (payload: PurchaseCreate) =>
    api<PurchaseOut>('/v1/purchases', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id: string, payload: Partial<PurchaseCreate & { status: string }>) =>
    api<PurchaseOut>(`/v1/purchases/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  delete: (id: string) => api(`/v1/purchases/${id}`, { method: 'DELETE' }),
  // Anular devuelve el stock que la compra había sumado. `ajustados` trae los productos
  // de los que ya se habia vendido mas de lo que esta compra trajo: ahi el stock se baja
  // hasta 0 y no mas, porque no puede quedar negativo.
  cancel: (id: string, motivo?: string) =>
    api<PurchaseCancelOut>(
      `/v1/purchases/${id}/cancel${motivo ? `?motivo=${encodeURIComponent(motivo)}` : ''}`,
      { method: 'POST' },
    ),
  /** Sin cuerpo entra lo de la factura; con `recibidos` (unidades contadas por línea) entra lo contado. */
  receive: (id: string, body?: { recibidos: Record<string, number>; notas?: string }) =>
    api<PurchaseOut>(`/v1/purchases/${id}/receive`, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }),
  markPaid: (id: string) => api<PurchaseOut>(`/v1/purchases/${id}/mark-paid`, { method: 'POST', body: JSON.stringify({}) }),
  cartera: () => api<CarteraResponse>('/v1/purchases/cartera/pendiente'),
  stats: () => api<{ total_spend_month: number; total_count_month: number; top_suppliers: { supplier_name: string; total: number; count: number }[] }>('/v1/purchases/stats/summary'),
  // Bandeja "Facturas por cargar": facturas DIAN leídas del correo de Bigotes (27-sep-2026)
  inbox: {
    list: (estado: 'pendiente' | 'todas' | 'otros' | 'descartada' | 'cargada' | 'ya_ingresada' = 'pendiente') =>
      api<InboxResponse>(`/v1/purchases/inbox?estado=${estado}`),
    sync: (dias = 3) =>
      api<{ revisados: number; nuevos: number; ya_ingresadas: number; otros: number; sin_xml: number }>(
        `/v1/purchases/inbox/sync?dias=${dias}`, { method: 'POST' }),
    parse: (id: string) => api<ParsedInvoice>(`/v1/purchases/inbox/${id}/parse`),
    setEstado: (id: string, body: { estado: 'cargada' | 'descartada' | 'pendiente'; purchase_id?: string; nota?: string }) =>
      api<{ ok: boolean }>(`/v1/purchases/inbox/${id}/estado`, { method: 'POST', body: JSON.stringify(body) }),
  },
  parseXml: async (file: File): Promise<ParsedInvoice> => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('bp_admin_token') : null;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`${API_BASE}/v1/purchases/xml/parse`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Error al procesar XML' }));
      throw new Error(err.detail || 'Error al procesar XML');
    }
    return res.json();
  },
};

export interface InboxInvoice {
  id: string;
  doc_type: string;
  tipo: string;
  nit: string;
  supplier_name: string;
  folio: string | null;
  issue_date: string | null;
  subtotal: number | null;
  tax_amount: number | null;
  total: number | null;
  estado: 'pendiente' | 'cargada' | 'ya_ingresada' | 'descartada' | 'otros';
  purchase_id: string | null;
  nota: string | null;
  proveedor_registrado: boolean;
}

export interface InboxResponse {
  items: InboxInvoice[];
  conteo: Record<string, number>;
}

export interface ParsedItem {
  sku_proveedor: string | null;
  descripcion: string;
  cantidad: number;
  costo_base_unitario: number;
  iva_pct: number;
  /** $ total de descuentos de la línea (del XML) */
  descuento: number;
  /** % de descuento sobre el bruto de la línea */
  descuento_pct: number;
  /** $ de recargos de la línea */
  cargos: number;
  total_linea: number;
  suggested_product_id: string | null;
  suggested_product_sku: string | null;
  suggested_product_name: string | null;
  match_reason: string | null;
  match_score: number | null;
  /** Unidades por empaque sugeridas (caja x 30 sobres -> 30) */
  factor_sugerido?: number;
  factor_motivo?: string | null;
  factor_alerta?: string | null;
}

export interface ParsedInvoice {
  supplier: {
    nit: string | null;
    name: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    matched_supplier_id: string | null;
  };
  folio: string | null;
  fecha: string | null;
  subtotal: number;
  tax_amount: number;
  total: number;
  items: ParsedItem[];
  /** Descuento global EFECTIVO: lo que hay que restar a líneas+IVA para llegar al valor de la factura */
  descuento_global: number;
  cargos_globales: number;
  /** Lo que el XML dice como descuento global (informativo) */
  descuento_global_declarado: number;
  xml_consistente: boolean;
  aviso: string | null;
  xml_subtotal: number;
  xml_iva: number;
  /** Valor real de la factura (antes de anticipos) */
  xml_total_factura: number;
  xml_anticipo: number;
}

// ─── BI Analytics ──────────────────────────────────────────────────────────

export interface ChannelBreakdown { channel: string; revenue: number; orders: number; pct: number }
export interface MethodBreakdown { method: string; revenue: number; orders: number; pct: number }
export interface MonthlyPoint { year_month: string; revenue: number; orders: number; avg_ticket: number }
export interface TopCustomer { customer_id: string | null; name: string; orders: number; revenue: number; last_purchase: string | null }
export interface CategoryRevenue { category: string; revenue: number; units: number; pct: number }
export interface HeatmapCell { weekday: number; hour: number; orders: number }

// Re-export with extended analytics
export const analyticsBI = {
  belowCost: (range: { start: string; end: string }) =>
    api<BelowCostOut>(`/v1/analytics/below-cost?start_date=${range.start}&end_date=${range.end}`),
};

// ─── Tablero ejecutivo (/analytics) — app/services/tablero.py ──────────────

export interface TbKpi { valor: number; anterior: number; delta_pct: number | null }
export interface TbPeriodo { desde: string; hasta: string; dias: number; anterior_desde: string; anterior_hasta: string }
export interface TbDia { fecha: string; dow: number; ventas: number; n: number; costo: number }
export interface TbMes {
  mes: string; ventas: number; n: number; ticket: number; clientes: number; nuevos: number;
  ventas_nuevos: number; ventas_en_linea: number; n_en_linea: number; dias_con_venta: number;
  utilidad_bruta: number | null; margen_pct: number | null; en_curso: boolean; dias: number;
}
export interface TbClientesPeriodo {
  clientes: number; nuevos: number; recurrentes: number; ventas_nuevos: number;
  ventas_recurrentes: number; ventas_sin_cliente: number; n_sin_cliente: number; n: number;
}
export type TbPestana = 'resumen' | 'ventas' | 'clientes' | 'productos' | 'rentabilidad' | 'app' | 'google';
export interface TbHallazgo { tono: 'bueno' | 'alerta' | 'malo' | 'info'; titulo: string; detalle: string; pestana: TbPestana }
export interface TbBloque { desde: string; hasta: string; ventas: number; n: number; ticket: number; clientes: number; nuevos: number }
export interface TbRecompra {
  base: number; pct_30: number; pct_60: number; pct_90: number; base_reciente: number;
  pct_60_reciente: number; mediana_dias_entre_compras: number | null;
}
export interface TbCartera { n: number; valor: number; hasta_30: number; de_31_a_90: number; mas_de_90: number; clientes: number }

export interface TbResumen {
  periodo: TbPeriodo;
  costos_desde: string | null;
  con_costo: boolean;
  kpis: {
    ventas: TbKpi; utilidad_bruta: TbKpi; n_ventas: TbKpi; ticket: TbKpi; clientes: TbKpi; nuevos: TbKpi;
    unidades_por_venta: TbKpi; utilidad_neta: TbKpi; gastos: TbKpi;
    margen_pct: { valor: number; anterior: number; delta_pts: number };
  };
  serie: TbDia[];
  serie_anterior: TbDia[];
  mensual: TbMes[];
  ritmo: {
    mes: string; dia: number; dias_mes: number; ventas_mtd: number; mismo_corte_mes_anterior: number;
    mes_anterior_total: number; proyeccion: number; punto_equilibrio: number; equilibrio_mes_base: string;
    mejor_mes: { mes: string; ventas: number } | null;
    acumulado: { dia: number; real: number | null; proyectado: number | null }[];
  };
  diagnostico: {
    estado: 'creciendo' | 'estable' | 'cayendo'; titulo: string; razones: string[]; bloques: TbBloque[];
    delta_pct: number | null; delta_trimestre_pct: number | null;
  };
  puente: {
    anterior: number; actual: number; efecto_numero: number; efecto_ticket: number;
    nuevos: number; recurrentes: number; sin_cliente: number;
  };
  clientes: TbClientesPeriodo;
  hallazgos: TbHallazgo[];
}

export interface TbVentas {
  periodo: TbPeriodo;
  kpis: { ventas: TbKpi; n_ventas: TbKpi; ticket: TbKpi; venta_por_dia: TbKpi; ventas_por_dia: TbKpi; dias_abiertos: number };
  serie: TbDia[];
  serie_anterior: TbDia[];
  semanal: { semana: string; ventas: number; n: number; en_curso: boolean }[];
  por_dia_semana: { dow: number; dias: number; dias_abiertos: number; ventas: number; ventas_promedio: number; n_promedio: number; ticket: number }[];
  calor: { dow: number; hora: number; n: number; ventas: number }[];
  tickets: { tramos: { desde: number; hasta: number | null; n: number; ventas: number }[]; mediana: number; p90: number; maximo: number };
  canasta: { unidades_por_venta: number; productos_por_venta: number; pct_un_solo_producto: number };
  canasta_anterior: { unidades_por_venta: number; productos_por_venta: number; pct_un_solo_producto: number };
  metodos: { metodo: string; ventas: number; n: number; pct: number; pct_anterior: number }[];
  canales: { canal: string; ventas: number; n: number }[];
  mensual: TbMes[];
  mejores_dias: TbDia[];
  peores_dias: TbDia[];
  record: { fecha: string; ventas: number; n: number } | null;
  anuladas: { n: number; valor: number };
  por_cobrar: TbCartera;
}

export interface TbClientes {
  periodo: TbPeriodo;
  actual: TbClientesPeriodo;
  anterior: TbClientesPeriodo;
  mensual: TbMes[];
  cohortes: { cohorte: string; clientes: number; retencion: number[] }[];
  recompra: TbRecompra;
  base: { clientes: number; activos_90d: number; venta_promedio_por_cliente: number; compras_promedio: number };
  matriz: {
    recencia: { desde: number; hasta: number | null }[];
    frecuencia: { desde: number; hasta: number | null }[];
    celdas: { clientes: number; ventas_12m: number }[][];
  };
  frecuencia: { desde: number; hasta: number | null; clientes: number; ventas: number; pct_clientes: number; pct_ventas: number }[];
  deciles: { decil: number; clientes: number; ventas: number; pct: number }[];
  top: {
    id: string; nombre: string; n: number; ventas: number; ventas_ant: number; n_hist: number;
    total_hist: number; primera: string; dias_sin_comprar: number;
  }[];
  enfriando: { id: string; nombre: string; n: number; ventas_12m: number; dias: number }[];
}

export interface TbGrupo {
  nombre: string; ventas: number; costo: number; unidades: number; productos: number; ventas_ant: number;
  utilidad: number; margen_pct: number; pct: number; delta: number; delta_pct: number | null;
  inventario?: number; dias_inventario?: number | null;
}
export interface TbProducto {
  id: string; sku: string | null; nombre: string; categoria: string; marca: string; especie: string | null;
  unidades: number; ventas: number; costo: number; utilidad: number; margen_pct: number; n_ventas: number;
  clientes: number; ventas_ant: number; unidades_ant: number; stock: number;
}
export interface TbProductos {
  periodo: TbPeriodo;
  costos_desde: string | null;
  con_costo: boolean;
  anterior_con_costo: boolean;
  totales: { ventas: number; ventas_ant: number; utilidad: number; unidades: number; productos: number; productos_ant: number };
  productos: TbProducto[];
  desaparecidos: { id: string; nombre: string; categoria: string; ventas_ant: number; stock: number }[];
  categorias: TbGrupo[];
  marcas: TbGrupo[];
  especies: { nombre: string; ventas: number; utilidad: number; unidades: number }[];
  tendencia: { mes: string; categoria: string; ventas: number; utilidad: number }[];
  inventario: {
    valor_costo: number; valor_venta: number; skus_con_stock: number;
    quietos: { n: number; capital: number; top: { id: string; nombre: string; categoria: string; stock: number; capital: number; dias_sin_venta: number | null }[] };
    agotados: { n: number; ventas_45: number; top: { id: string; nombre: string; categoria: string; ventas_45: number; unidades_45: number; dias_venta_45: number; dias_sin_venta: number }[] };
  };
}

export interface TbRentabilidad {
  periodo: TbPeriodo;
  costos_desde: string | null;
  con_costo: boolean;
  historial: (MesHistorial & { con_costo: boolean })[];
  serie: TbDia[];
  gastos_mensual: { mes: string; categoria: string; total: number }[];
}

export interface TbAppPersona {
  id: string; nombre: string | null; telefono: string | null; correo: string | null;
  primera: string; ultima: string | null; dias_rango: number; dias_14: number;
  aperturas: number; pantallas: number; pedidos: number; citas: number;
}
export interface TbApp {
  periodo: TbPeriodo;
  registro_desde: string;
  lectura: string;
  kpis: { personas_app: TbKpi; personas: TbKpi; aperturas_app: TbKpi; pantallas_por_apertura: number | null };
  prueba: { meta: number; dias: number; con_app_14: number; primera_apertura: string | null };
  embudo: { abrieron: number; compraron: number; agendaron: number };
  serie: { dia: string; app: number; pwa: number; web: number }[];
  personas: TbAppPersona[];
  comunidad: {
    perdidos: number; encontrados: number; adopcion: number; nuevas: number; comentarios: number;
    avistamientos: number; finales_felices: number; reportes_abiertos: number;
  };
}

export interface TbGoogleVentana { desde: string; hasta: string; dias: number; antes_desde: string; antes_hasta: string }
export interface TbGoogleFila {
  clave: string; clics: number; impresiones: number; posicion: number | null;
  clics_antes: number; impresiones_antes: number; posicion_antes: number | null;
}
export interface TbGoogleTabla {
  desde: string | null; hasta: string | null; antes_desde: string | null; antes_hasta: string | null;
  top: TbGoogleFila[]; suben: TbGoogleFila[]; bajan: TbGoogleFila[]; oportunidades?: TbGoogleFila[]; total: number;
}
type TbEstadoDestino = { aprobados: number; pendientes: number; rechazados: number };
export interface TbGoogle {
  periodo: { desde: string; hasta: string; dias: number };
  hay_datos: boolean;
  estado: { corrida: string | null; errores: Record<string, string>; ultimo_dia: Record<string, string> };
  hallazgos: { tono: 'bueno' | 'alerta' | 'malo' | 'info'; titulo: string; detalle: string }[];
  buscador: {
    ventana: TbGoogleVentana | null;
    kpis: { clics: TbKpi; impresiones: TbKpi; ctr: { valor: number; anterior: number }; posicion: { valor: number | null; anterior: number | null } } | null;
    serie: { dia: string; clics: number; impresiones: number; posicion: number | null }[];
    consultas: TbGoogleTabla; paginas: TbGoogleTabla;
    aparatos: { clave: string; clics: number; impresiones: number }[];
  };
  web: {
    ventana: TbGoogleVentana | null;
    kpis: { sesiones: TbKpi; vistas: TbKpi } | null;
    serie: { dia: string; sesiones: number; vistas: number }[];
    embudo: { clave: string; nombre: string; valor: number; anterior: number }[];
    canales: { clave: string; nombre: string; sesiones: number; anterior: number }[];
  };
  ficha: {
    ventana: TbGoogleVentana | null;
    kpis: { vistas: TbKpi; vistas_mapa: TbKpi; llamadas: TbKpi; rutas: TbKpi; web: TbKpi; acciones: TbKpi } | null;
    serie: { dia: string; busqueda: number; mapa: number; acciones: number }[];
    terminos: { mes: string; mes_anterior: string | null; filas: { termino: string; n: number; antes: number | null | undefined }[] } | null;
    resenas: {
      total: number; promedio: number | null; sin_responder: number; por_mes: Record<string, number>; por_estrella: Record<string, number>;
      ultimas: { fecha: string; estrellas: number; texto: string; respondida: boolean }[];
    } | null;
  };
  shopping: {
    ventana: TbGoogleVentana | null;
    kpis: { impresiones: TbKpi; clics: TbKpi } | null;
    serie: { dia: string; impresiones: number; clics: number }[];
    estado: { productos: number; gratis: TbEstadoDestino | null; local: TbEstadoDestino | null } | null;
  };
  mensual: {
    mes: string; clics: number | null; impresiones: number | null; sesiones: number | null; ficha_vistas: number | null;
    ficha_acciones: number | null; shopping_impresiones: number | null; shopping_clics: number | null; compras: number | null;
  }[];
}

export const tablero = {
  google: (r: { start: string; end: string }) => api<TbGoogle>(`/v1/analytics/tablero/google?start_date=${r.start}&end_date=${r.end}`),
  app: (r: { start: string; end: string }) => api<TbApp>(`/v1/analytics/tablero/app?start_date=${r.start}&end_date=${r.end}`),
  resumen: (r: { start: string; end: string }) => api<TbResumen>(`/v1/analytics/tablero/resumen?start_date=${r.start}&end_date=${r.end}`),
  ventas: (r: { start: string; end: string }) => api<TbVentas>(`/v1/analytics/tablero/ventas?start_date=${r.start}&end_date=${r.end}`),
  clientes: (r: { start: string; end: string }) => api<TbClientes>(`/v1/analytics/tablero/clientes?start_date=${r.start}&end_date=${r.end}`),
  productos: (r: { start: string; end: string }) => api<TbProductos>(`/v1/analytics/tablero/productos?start_date=${r.start}&end_date=${r.end}`),
  rentabilidad: (r: { start: string; end: string }) => api<TbRentabilidad>(`/v1/analytics/tablero/rentabilidad?start_date=${r.start}&end_date=${r.end}`),
};

export interface BelowCostLine {
  order_item_id: string;
  order_number: string;
  fecha: string;
  product_id: string | null;
  sku: string;
  nombre: string;
  cantidad: number;
  unit_cost: number;
  unit_price: number;
  precio_lista_actual: number;
  costo_actual: number;
  perdida: number;
  causa: 'precio_lista_malo' | 'descuento_puntual' | 'costo_sospechoso';
}

export interface BelowCostOut {
  period_start: string;
  period_end: string;
  total_lines: number;
  total_loss: number;
  lines: BelowCostLine[];
}

// ─── Inteligencia (recompra predictiva, retención, capital atrapado) ────────

export interface RepurchaseItem {
  customer_id: string;
  name: string;
  phone: string | null;
  last_purchase: string | null;
  days_since: number;
  avg_interval_days: number;
  days_overdue: number;
  orders: number;
  monetary: number;
  favorite_product: string | null;
  urgency: 'vencido' | 'hoy' | 'proximo';
  whatsapp_url: string | null;
}

export interface AtRiskItem {
  customer_id: string;
  name: string;
  phone: string | null;
  last_purchase: string | null;
  days_since: number;
  orders: number;
  monetary: number;
  segment: string | null;
  whatsapp_url: string | null;
}

export interface DeadStockItem {
  product_id: string;
  sku: string;
  name: string;
  available: number;
  unit_cost: number;
  trapped_capital: number;
  days_no_sale: number | null;
}

export interface IntelligenceData {
  generated_at: string;
  summary: {
    customers_total: number;
    customers_active_90d: number;
    repurchase_due: number;
    repurchase_revenue_opportunity: number;
    at_risk_count: number;
    at_risk_value: number;
    dead_stock_count: number;
    trapped_capital: number;
  };
  repurchase: RepurchaseItem[];
  at_risk: AtRiskItem[];
  dead_stock: DeadStockItem[];
}

export const intelligence = {
  overview: (params: { at_risk_days?: number; dead_stock_days?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.at_risk_days) qs.set('at_risk_days', String(params.at_risk_days));
    if (params.dead_stock_days) qs.set('dead_stock_days', String(params.dead_stock_days));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<IntelligenceData>(`/v1/intelligence/overview${suffix}`);
  },
  frequentlyBought: (productIds: string[], limit = 6) => {
    const qs = new URLSearchParams({ product_ids: productIds.join(','), limit: String(limit) });
    return api<ComboSuggestion[]>(`/v1/intelligence/frequently-bought?${qs.toString()}`);
  },
  stockoutForecast: (params: { velocity_days?: number; target_days?: number; horizon_days?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.velocity_days) qs.set('velocity_days', String(params.velocity_days));
    if (params.target_days) qs.set('target_days', String(params.target_days));
    if (params.horizon_days) qs.set('horizon_days', String(params.horizon_days));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<StockoutForecastData>(`/v1/intelligence/stockout-forecast${suffix}`);
  },
  replenishment: (params: { velocity_days?: number; target_days?: number; coverage_threshold_days?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.velocity_days) qs.set('velocity_days', String(params.velocity_days));
    if (params.target_days) qs.set('target_days', String(params.target_days));
    if (params.coverage_threshold_days) qs.set('coverage_threshold_days', String(params.coverage_threshold_days));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<ReplenishmentData>(`/v1/intelligence/replenishment${suffix}`);
  },
  petCare: (params: { deworming_interval_days?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.deworming_interval_days) qs.set('deworming_interval_days', String(params.deworming_interval_days));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<PetCareData>(`/v1/intelligence/pet-care${suffix}`);
  },
};

export interface ComboSuggestion {
  product_id: string;
  sku: string;
  name: string;
  price: number;
  times_together: number;
  stock: number;
}

export interface StockoutItem {
  product_id: string;
  sku: string;
  name: string;
  available: number;
  velocity: number;
  days_cover: number | null;
  stockout_date: string | null;
  suggested_reorder: number;
  supplier_name: string | null;
  level: 'agotado' | 'critico' | 'bajo' | 'ok';
}

export interface StockoutForecastData {
  generated_at: string;
  target_days: number;
  summary: { at_risk: number; agotado: number; critico: number; bajo: number };
  items: StockoutItem[];
}

export interface ReplenishLine {
  product_id: string;
  sku: string;
  name: string;
  available: number;
  velocity: number;
  days_cover: number | null;
  suggested_qty: number;
  unit_cost: number;
  line_cost: number;
}

export interface ReplenishSupplier {
  supplier_id: string | null;
  supplier_name: string;
  supplier_phone: string | null;
  lines: ReplenishLine[];
  total_units: number;
  total_cost: number;
  whatsapp_url: string | null;
}

export interface ReplenishmentData {
  generated_at: string;
  target_days: number;
  total_cost: number;
  suppliers: ReplenishSupplier[];
}

export interface PetReminder {
  customer_id: string;
  customer_name: string;
  phone: string | null;
  pet_name: string | null;
  pet_type: string | null;
  reason: 'cumple' | 'desparasitacion' | 'vacuna';
  detail: string;
  whatsapp_url: string | null;
}

export interface PetCareData {
  generated_at: string;
  summary: { birthdays_this_month: number; deworming_due: number };
  birthdays: PetReminder[];
  deworming_due: PetReminder[];
}

export interface DailyGoalData {
  fecha: string;
  target: number;
  achieved: number;
  progress_pct: number;
  remaining: number;
  orders_today: number;
  projection_eod: number;
  status: 'logrado' | 'en_camino' | 'atrasado';
  target_source: 'manual' | 'auto_weekday';
  weekday_avg: number;
}

export const dailyGoal = {
  get: (params: { fecha?: string; target?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.fecha) qs.set('fecha', params.fecha);
    if (params.target) qs.set('target', String(params.target));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<DailyGoalData>(`/v1/finance/daily-goal${suffix}`);
  },
};

// ─── Admin Portal (pet-monitor v2) ────────────────────────────────────────

export interface PortalKPIs {
  active_sessions_24h: number;
  orders_pending: number;
  appointments_today: number;
  loyalty_points_30d: number;
  as_of: string;
}

export interface RecentLogin {
  customer_id: string;
  customer_name: string | null;
  phone: string | null;
  last_login: string;
  message: string;
  whatsapp_link: string;
  already_contacted: boolean;
}

export interface PortalOrder {
  id: string;
  customer_name: string | null;
  pet_name: string | null;
  product_name: string;
  quantity: number;
  unit_price: number | null;
  status: string;
  workflow_status: string;
  invoice_number: string | null;
  sales_order_id: string | null;
  notes: string | null;
  created_at: string;
  delivered_at: string | null;
  points_awarded: number;
  has_stock_issues: boolean;
  /** 'web' = pedido del checkout de la tienda (sin cuenta); null = pedido del portal */
  origen?: string | null;
  // Pago en línea con Bold. 'paid' = el dinero YA está; 'pending' = el cliente
  // abrió el checkout y todavía puede no pagar nunca.
  payment_status?: string | null;
  payment_method?: string | null;
  order_reference?: string | null;
  paid_at?: string | null;
  link_enviado_por_admin_at?: string | null;
  satisfaction_email_sent_at?: string | null;
  /** 'national' = sale por transportadora (Envia); 'local' o null = domicilio propio */
  shipping_mode?: 'local' | 'national' | null;
  shipping_city?: string | null;
}

/** Una guía generada ante Envia para un pedido nacional (16-oct-2026). */
export interface Shipment {
  id: string;
  carrier: string;
  carrier_nombre: string;
  service: string;
  service_name: string | null;
  label_cost: number | null;
  currency: string;
  envia_shipment_id: number | null;
  tracking_number: string | null;
  track_url: string | null;
  label_url: string | null;
  status: string | null;
  status_at: string | null;
  events: { fecha?: string | null; estado?: string | null; lugar?: string | null }[];
  pickup_number: string | null;
  pickup_date: string | null;
  pickup_window: string | null;
  cancelled_at: string | null;
  refunded_amount: number | null;
  packages: { content?: string; weight?: number; dimensions?: { length: number; width: number; height: number } }[];
  created_at: string | null;
  created_by: string | null;
}

export interface ShippingDestination {
  /** `nombre` es quien RECIBE (va en la guía); `comprador` quien pagó. */
  nombre?: string; comprador?: string; recibe?: string | null;
  telefono?: string; email?: string | null; cedula?: string | null;
  calle?: string; barrio?: string; referencia?: string;
  ciudad?: string; dane?: string; departamento?: string; departamento_nombre?: string; postal?: string;
  lat?: number | null; lng?: number | null;
}

export interface ShippingQuote {
  carrier: string; carrier_nombre: string; service: string; service_nombre: string;
  precio: number; precio_envia: number; dias: string; fecha_estimada: string | null; cotizado_en?: string;
  /** Si la tienda cambió de transportadora: la que había elegido el cliente. */
  elegida_por_cliente?: string;
}

export interface FilaRegistroEnvio {
  order_id: string; fecha: string; order_reference: string | null; cliente: string | null;
  ciudad: string | null; departamento: string | null; carrier: string | null; servicio: string | null; dias: string | null;
  payment_status: string | null; workflow_status: string | null;
  total_bold: number; productos: number; envio_cobrado: number; envio_costo: number | null; diferencia: number | null;
  invoice_number: string | null; guia: string | null; guia_estado: string | null; guia_cancelada: boolean; refund: number | null; track_url: string | null;
}
export interface RegistroEnvios {
  filas: FilaRegistroEnvio[];
  totales: { pedidos_pagados: number; envio_cobrado: number; envio_costo: number; diferencia: number; guias_generadas: number; total_bold: number; productos: number };
}

export interface PuntoEntrega {
  nombre: string; direccion: string; ciudad: string; lat?: string | null; lng?: string | null;
  distancia_km?: number | null; recibe: boolean;
}

export interface PortalOrderItem {
  id: string;
  product_id: string | null;
  sku: string | null;
  name: string | null;
  image_url: string | null;
  quantity: number;
  unit_price: number;
  subtotal: number;
  notes: string | null;
  is_substituted: boolean;
  substituted_from_name: string | null;
  available_stock: number | null;
  stock_ok: boolean;
}

export interface PortalOrderDetail {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  customer_document?: string | null;
  status: string;
  workflow_status: string;
  payment_method: string | null;
  shipping_address: string | null;
  internal_notes: string | null;
  customer_facing_notes: string | null;
  discount_amount: number;
  discount_reason: string | null;
  subtotal: number;
  shipping: number;
  total: number;
  points_awarded: number;
  invoice_number: string | null;
  last_status_change_at: string | null;
  customer_confirmed_changes_at: string | null;
  customer_confirmation_channel: string | null;
  created_at: string;
  delivered_at: string | null;
  items: PortalOrderItem[];
  has_stock_issues: boolean;
  /** false después de facturar: ya no se tocan items, precios ni descuento */
  is_editable?: boolean;
  sales_order_id?: string | null;
  /** cambios del admin que el cliente todavía no conoce */
  unsent_changes?: { action: string; changes: Record<string, unknown> | null; notes: string | null; created_at: string }[];
  pending_notification?: PendingNotification;
  // ── Antifraude (8-oct-2026) ───────────────────────────────────────────────
  /** bajo | medio | alto — solo lo traen los pedidos pagados en línea */
  risk_level?: string | null;
  risk_score?: number | null;
  risk_flags?: RiskFlag[];
  risk_cleared_at?: string | null;
  risk_cleared_by?: string | null;
  risk_cleared_note?: string | null;
  payment_status?: string | null;
  order_reference?: string | null;
  /** 'web' | 'portal' | 'libre' | 'link' — 'libre' y 'link' son PAGOS, no pedidos: no tienen productos */
  origen?: string | null;
  bold_payment_method?: string | null;
  bold_card_type?: string | null;
  bold_card_brand?: string | null;
  bold_masked_pan?: string | null;
  bold_payer_email?: string | null;
  link_enviado_por_admin_at?: string | null;
  satisfaction_email_sent_at?: string | null;
  delivered_to_name?: string | null;
  delivered_to_doc?: string | null;
  delivery_evidence_url?: string | null;
  delivery_notes?: string | null;
  // ── Envío nacional (16-oct-2026) ─────────────────────────────────────────
  shipping_mode?: 'local' | 'national' | null;
  shipping_destination?: ShippingDestination | null;
  shipping_quote?: ShippingQuote | null;
  /** La guía vigente (no cancelada), si ya se generó */
  shipment?: Shipment | null;
  /** Lo que Bold cobró de verdad (pesos enteros) */
  bold_amount?: number | null;
}

/** Una venta ya facturada a la que podría corresponder un pago sin pedido. */
export interface VentaCandidata {
  id: string;
  order_number: string;
  grand_total: number;
  paid_amount: number;
  /** lo que le falta por cobrar; 0 = ya estaba pagada */
  falta: number;
  status: string;
  payment_status: string | null;
  created_at: string | null;
  /** el total de la venta es exactamente el del pago: casi seguro es esta */
  coincide_el_monto: boolean;
  ya_aplicada: boolean;
  items: { nombre: string; cantidad: number; precio: number }[];
}

export interface CandidatasResp {
  monto_del_cobro: number;
  ya_aplicado: number;
  disponible: number;
  es_cobro_sin_pedido: boolean;
  marcado_recibido: boolean;
  enviado_a_google: boolean;
  ventas_aplicadas: { sales_order_id: string; amount: number; enviado_a_google: boolean }[];
  candidatas: VentaCandidata[];
}

export interface AplicarResp {
  ok: boolean;
  monto_del_cobro: number;
  ya_estaba_registrado: number;
  sobrante_sin_aplicar: number;
  ventas: {
    order_number?: string;
    abonado_ahora?: number;
    ya_estaba_cobrada?: boolean;
    saldo?: number;
    estado_de_pago?: string;
    enviado_a_google?: boolean;
    error?: string;
  }[];
}

/** Una señal de riesgo que se disparó, con cuánto pesó y cómo se le explica a un humano. */
export interface RiskFlag {
  codigo: string;
  puntos: number;
  texto: string;
}

/** Lo que se guarda al entregar un pedido pagado en línea: el expediente con el que
 *  se pelea un contracargo. Bold pide exactamente esto —quién recibió, soporte de
 *  entrega— y sin ello la disputa se pierde de entrada. */
export interface DeliveryEvidence {
  delivered_to_name?: string;
  delivered_to_doc?: string;
  delivery_evidence_url?: string;
  delivery_notes?: string;
}

export interface ActivityLogEntry {
  id: string;
  action: string;
  actor_type: string | null;
  actor_name: string | null;
  changes: Record<string, unknown> | null;
  notes: string | null;
  visible_to_customer: boolean;
  notification_sent_at: string | null;
  created_at: string;
}

export interface PendingNotification {
  id: string;
  portal_order_id: string;
  template_code: string;
  rendered_message: string;
  whatsapp_link: string;
  status: 'pending' | 'sent_by_admin' | 'skipped';
  customer_name?: string;
  customer_phone?: string | null;
  invoice_number?: string | null;
  created_at: string | null;
  sent_at?: string | null;
}

export interface PortalAppointment {
  id: string;
  customer_name: string | null;
  pet_name: string | null;
  service_type: string;
  scheduled_at: string;
  duration_min: number;
  status: string;
  price: number | null;
  notes: string | null;
  confirmed_at: string | null;
  completed_at: string | null;
  cancel_reason: string | null;
  created_at: string;
}

export interface CitaAgenda {
  id: string;
  inicio: string;
  fin: string;
  duration_min: number;
  status: string;
  customer_name: string | null;
  customer_phone: string | null;
  pet_name: string | null;
  species: string | null;
  origen: 'web' | 'portal' | 'admin';
  notes: string | null;
  en_bloqueo?: boolean;
}

export interface CitaAfectada {
  id: string;
  cuando: string;
  status: string;
  customer_name: string | null;
  customer_phone: string | null;
  pet_name: string | null;
}

export interface BloqueoAgenda {
  id: string;
  inicio: string;
  fin: string;
  motivo: string | null;
  dia_completo: boolean;
  desde_hora?: string;
  hasta_hora?: string;
  afectadas?: CitaAfectada[];
}

export interface AgendaDia {
  date: string;
  abre: string;
  cierra: string;
  cerrado: boolean;
  citas: CitaAgenda[];
  bloqueos: BloqueoAgenda[];
}

export interface NuevaCitaAdmin {
  date: string;
  time: string;
  duration_min: number;
  owner_name: string;
  phone: string;
  pet_name: string;
  species: 'perro' | 'gato';
  origen: 'tienda' | 'llamada' | 'whatsapp';
  notes?: string;
}

export interface AppointmentDetail {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  pet_name: string | null;
  service_type: string;
  scheduled_at: string;
  duration_min: number;
  status: string;
  workflow_status: string | null;
  price: number | null;
  notes: string | null;
  cancel_reason?: string | null;
  reschedule_reason: string | null;
  reschedule_reason_category: string | null;
  proposed_options: string[] | null;
  compensation_points: number;
  created_at: string;
  activity: {
    action: string;
    actor_name: string | null;
    changes: Record<string, unknown> | null;
    visible_to_customer: boolean;
    created_at: string;
  }[];
}

export const adminPortal = {
  overview: () => api<PortalKPIs>('/v1/admin/portal/overview'),
  recentLogins: () => api<RecentLogin[]>('/v1/admin/portal/customers/recent-logins'),
  markLoginContacted: (customerId: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/customers/${customerId}/mark-login-contacted`,
      { method: 'POST', body: '{}' }),
  orders: (status?: string) =>
    api<PortalOrder[]>(`/v1/admin/portal/orders${status ? `?status=${status}` : ''}`),
  updateOrder: (id: string, body: { status: string; notes?: string; cancel_reason?: string }) =>
    api<{ ok: boolean; id: string; status: string }>(
      `/v1/admin/portal/orders/${id}`, { method: 'PATCH', body: JSON.stringify(body) }
    ),

  // Sprint-2: order detail + workflow
  orderDetail: (id: string) => api<PortalOrderDetail>(`/v1/admin/portal/orders/${id}/detail`),
  orderActivity: (id: string) => api<ActivityLogEntry[]>(`/v1/admin/portal/orders/${id}/activity`),
  changeWorkflow: (
    id: string, new_status: string, internal_notes?: string, evidencia?: DeliveryEvidence,
  ) =>
    api<{ ok: boolean; workflow_status: string; pending_notification?: PendingNotification; guia?: Shipment; envio_error?: string }>(
      `/v1/admin/portal/orders/${id}/workflow`,
      { method: 'PATCH', body: JSON.stringify({ new_status, internal_notes, ...evidencia }) }
    ),
  /** Registro de envíos nacionales: lo cobrado al cliente vs. lo que costó la guía, cruzado con Bold. */
  registroEnvios: (desde?: string, hasta?: string) => {
    const qs = new URLSearchParams(); if (desde) qs.set('desde', desde); if (hasta) qs.set('hasta', hasta);
    return api<RegistroEnvios>(`/v1/admin/envios/registro${qs.toString() ? `?${qs}` : ''}`);
  },
  registroEnviosCsv: (desde?: string, hasta?: string) => {
    const qs = new URLSearchParams({ csv: '1' }); if (desde) qs.set('desde', desde); if (hasta) qs.set('hasta', hasta);
    return apiPdf(`/v1/admin/envios/registro?${qs}`);
  },
  /** Enlace de pago nuevo (30 min) para un pedido pagable en línea que quedó vencido o fallido. */
  nuevoEnlacePago: (id: string) =>
    api<{ ok: boolean; referencia: string; monto: number; enlace: string; expira: string; whatsapp: string | null; mensaje: string; envio_recotizado: boolean }>(
      `/v1/admin/payment-links/pedidos/${id}/nuevo-enlace`, { method: 'POST', body: '{}' }),
  // ── Envío nacional por transportadora (16-oct-2026) ──────────────────────
  envio: (id: string) =>
    api<{ modo: string; destino: ShippingDestination; cotizacion: ShippingQuote; pagado: boolean; guia: Shipment | null; historial: Shipment[]; envia_env: string }>(
      `/v1/admin/portal/orders/${id}/envio`),
  generarGuia: (id: string, opciones: { aunque_no_pagado?: boolean; acepta_diferencia?: boolean } = {}) =>
    api<{ ok: boolean; guia: Shipment; pending_notification?: PendingNotification }>(
      `/v1/admin/portal/orders/${id}/envio/generar`, { method: 'POST', body: JSON.stringify(opciones) }),
  opcionesEnvio: (id: string) =>
    api<{ pagado: number; opciones: (ShippingQuote & { diferencia: number })[] }>(`/v1/admin/portal/orders/${id}/envio/opciones`),
  cambiarTransportadora: (id: string, body: { carrier: string; service: string }) =>
    api<{ ok: boolean }>(`/v1/admin/portal/orders/${id}/envio/transportadora`, { method: 'POST', body: JSON.stringify(body) }),
  rastrearGuia: (id: string) =>
    api<{ ok: boolean; guia: Shipment }>(`/v1/admin/portal/orders/${id}/envio/rastrear`, { method: 'POST', body: '{}' }),
  cancelarGuia: (id: string) =>
    api<{ ok: boolean; guia: Shipment }>(`/v1/admin/portal/orders/${id}/envio/cancelar`, { method: 'POST', body: '{}' }),
  programarRecogida: (id: string, body: { fecha: string; instrucciones?: string }) =>
    api<{ ok: boolean; guia: Shipment }>(`/v1/admin/portal/orders/${id}/envio/recogida`, { method: 'POST', body: JSON.stringify(body) }),
  puntosEntrega: (id: string) =>
    api<{ carrier: string; carrier_nombre: string; puntos: PuntoEntrega[] }>(`/v1/admin/portal/orders/${id}/envio/puntos`),
  /** Las ventas ya facturadas a las que podría corresponder un pago sin pedido. */
  ventasCandidatas: (id: string) =>
    api<CandidatasResp>(`/v1/admin/portal/orders/${id}/ventas-candidatas`),
  /** Aplica un pago sin pedido a una o varias ventas ya facturadas. */
  aplicarAVentas: (
    id: string,
    ventas: { sales_order_id: string; monto?: number }[],
    enviar_a_google = true,
    nota?: string,
  ) =>
    api<AplicarResp>(`/v1/admin/portal/orders/${id}/aplicar-a-ventas`, {
      method: 'POST',
      body: JSON.stringify({ ventas, enviar_a_google, nota }),
    }),
  /** Cierra un pago sin pedido sin atarlo a ventas: "pago recibido y procesado". */
  marcarRecibido: (id: string, nota?: string) =>
    api<{ ok: boolean; enviado_a_google: boolean }>(`/v1/admin/portal/orders/${id}/marcar-recibido`, {
      method: 'POST',
      body: JSON.stringify({ nota }),
    }),
  /** Marca que un pedido de riesgo ya se verificó por teléfono y puede salir. */
  liberarRiesgo: (id: string, nota: string) =>
    api<{ ok: boolean; risk_cleared_at: string; risk_cleared_by: string }>(
      `/v1/admin/portal/orders/${id}/riesgo`,
      { method: 'PATCH', body: JSON.stringify({ nota }) }
    ),
  editItemQty: (orderId: string, itemId: string, new_quantity: number, reason?: string) =>
    api<PortalOrderDetail>(`/v1/admin/portal/orders/${orderId}/items/${itemId}/quantity`,
      { method: 'PATCH', body: JSON.stringify({ new_quantity, reason }) }),
  substituteItem: (orderId: string, itemId: string, body: { new_product_id: string; new_quantity?: number; reason: string }) =>
    api<PortalOrderDetail>(`/v1/admin/portal/orders/${orderId}/items/${itemId}/substitute`,
      { method: 'POST', body: JSON.stringify(body) }),
  addItem: (orderId: string, body: { product_id: string; quantity?: number; notes?: string; reason?: string }) =>
    api<PortalOrderDetail>(`/v1/admin/portal/orders/${orderId}/items`,
      { method: 'POST', body: JSON.stringify(body) }),
  removeItem: (orderId: string, itemId: string, reason: string) =>
    api<PortalOrderDetail>(`/v1/admin/portal/orders/${orderId}/items/${itemId}`,
      { method: 'DELETE', body: JSON.stringify({ reason }) }),
  editItemPrice: (orderId: string, itemId: string, new_unit_price: number, reason: string) =>
    api<PortalOrderDetail>(`/v1/admin/portal/orders/${orderId}/items/${itemId}/price`,
      { method: 'PATCH', body: JSON.stringify({ new_unit_price, reason }) }),
  applyDiscount: (orderId: string, discount_amount: number, reason: string) =>
    api<PortalOrderDetail>(`/v1/admin/portal/orders/${orderId}/discount`,
      { method: 'POST', body: JSON.stringify({ discount_amount, reason }) }),
  updateNotes: (orderId: string, body: { internal_notes?: string; customer_facing_notes?: string }) =>
    api<{ ok: boolean }>(`/v1/admin/portal/orders/${orderId}/notes`,
      { method: 'PATCH', body: JSON.stringify(body) }),
  updateShippingAddress: (orderId: string, shipping_address: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/orders/${orderId}/shipping-address`,
      { method: 'PATCH', body: JSON.stringify({ shipping_address }) }),
  confirmApproval: (orderId: string, channel: string, notes?: string) =>
    api<{ ok: boolean; workflow_status: string }>(
      `/v1/admin/portal/orders/${orderId}/confirm-customer-approval`,
      { method: 'POST', body: JSON.stringify({ channel, notes }) }
    ),
  markNotifSent: (orderId: string, channel = 'whatsapp') =>
    api<{ ok: boolean; marked_at: string }>(
      `/v1/admin/portal/orders/${orderId}/notifications/mark-sent`,
      { method: 'POST', body: JSON.stringify({ channel }) }
    ),
  cancelOrder: (orderId: string, reason: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/orders/${orderId}/cancel`,
      { method: 'POST', body: JSON.stringify({ reason }) }),

  // Aviso global de pedidos del portal sin gestionar (popup cada 10 min)
  pendingOrdersSummary: () =>
    api<{ count: number; newest_created_at: string | null }>('/v1/admin/portal/orders/pending-summary'),

  // Sprint 5.2: notificaciones pendientes (modal WhatsApp admin)
  pendingNotifications: (minAgeMinutes = 0) =>
    api<PendingNotification[]>(`/v1/admin/portal/notifications/pending?min_age_minutes=${minAgeMinutes}`),
  markNotificationSent: (notifId: string) =>
    api<{ ok: boolean; status: string; sent_at: string }>(
      `/v1/admin/portal/notifications/${notifId}/mark-sent`,
      { method: 'POST', body: JSON.stringify({ channel: 'whatsapp' }) }
    ),
  skipNotification: (notifId: string) =>
    api<{ ok: boolean; status: string }>(
      `/v1/admin/portal/notifications/${notifId}/skip`,
      { method: 'POST', body: '{}' }
    ),

  appointments: (opts?: { date_from?: string; date_to?: string; status?: string }) => {
    const p = new URLSearchParams();
    if (opts?.date_from) p.set('date_from', opts.date_from);
    if (opts?.date_to) p.set('date_to', opts.date_to);
    if (opts?.status) p.set('status', opts.status);
    return api<PortalAppointment[]>(`/v1/admin/portal/appointments?${p}`);
  },
  appointmentDetail: (id: string) => api<AppointmentDetail>(`/v1/admin/portal/appointments/${id}/detail`),
  // Agenda única (29-sep-2026): lo que agenda o acepta el admin bloquea web y portal
  agendaDia: (date: string) => api<AgendaDia>(`/v1/admin/portal/appointments/agenda?date=${date}`),
  horasLibres: (date: string, duration: number, excluir?: string) =>
    api<{ date: string; duration: number; starts: string[]; bloqueadas?: string[] }>(
      `/v1/admin/portal/appointments/free-starts?date=${date}&duration=${duration}${excluir ? `&excluir=${excluir}` : ''}`
    ),
  bloqueos: () => api<BloqueoAgenda[]>('/v1/admin/portal/appointments/bloqueos'),
  crearBloqueo: (body: { fecha_desde: string; fecha_hasta?: string; hora_desde?: string; hora_hasta?: string; motivo?: string }) =>
    api<BloqueoAgenda>('/v1/admin/portal/appointments/bloqueos', { method: 'POST', body: JSON.stringify(body) }),
  quitarBloqueo: (id: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/appointments/bloqueos/${id}`, { method: 'DELETE' }),
  crearCita: (body: NuevaCitaAdmin) =>
    api<{ ok: boolean; id: string; customer_name: string }>(
      '/v1/admin/portal/appointments', { method: 'POST', body: JSON.stringify(body) }
    ),
  updateAppointment: (id: string, body: { status: string; cancel_reason?: string; duration_min?: number }) =>
    api<{ ok: boolean; id: string; status: string }>(
      `/v1/admin/portal/appointments/${id}`, { method: 'PATCH', body: JSON.stringify(body) }
    ),
  rescheduleAppointment: (id: string, body: { proposed_options: string[]; reason_category: string; reason_notes?: string; compensation_points?: number }) =>
    api<{ ok: boolean; workflow_status: string }>(
      `/v1/admin/portal/appointments/${id}/reschedule`,
      { method: 'PATCH', body: JSON.stringify(body) }
    ),
  confirmApptChoice: (id: string, chosen_datetime: string, customer_confirmed_via?: string) =>
    api<{ ok: boolean }>(
      `/v1/admin/portal/appointments/${id}/confirm-choice`,
      { method: 'PATCH', body: JSON.stringify({ chosen_datetime, customer_confirmed_via }) }
    ),
  /** `price` = lo que se cobró de verdad. Es lo que se le reporta a Google como venta
   *  de peluquería; si va vacío la cita se completa igual, pero Google no se entera. */
  completeAppointment: (id: string, price?: number | null) =>
    api<{ ok: boolean; price: number | null }>(
      `/v1/admin/portal/appointments/${id}/complete`,
      { method: 'PATCH', body: JSON.stringify({ price: price ?? null }) }
    ),
  noShowAppointment: (id: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/appointments/${id}/no-show`, { method: 'PATCH', body: '{}' }),
  updateApptNotes: (id: string, notes: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/appointments/${id}/notes`,
      { method: 'PATCH', body: JSON.stringify({ notes }) }),
};

// ─── Admin ETL ─────────────────────────────────────────────────────────────

export const adminEtl = {
  status: () => api<Record<string, number>>('/v1/admin/etl/status'),
  runSheets: (tabs?: string[]) => api<{ reports: Record<string, unknown>; global_errors: string[] }>(
    '/v1/admin/etl/sheets', { method: 'POST', body: JSON.stringify({ tabs }) }
  ),
  fixSalesDates: (dry_run = false) => api<{ total_orders: number; updated: number; skipped_no_date: number; skipped_already_ok: number; errors: string[]; sample_fixed: { order_number: string; from: string; to: string }[] }>(
    '/v1/admin/etl/fix-sales-dates', { method: 'POST', body: JSON.stringify({ dry_run }) }
  ),
  bootstrapSuppliers: () => api<{ total_legacy: number; created: number; skipped: number; errors: string[] }>(
    '/v1/admin/etl/bootstrap-suppliers', { method: 'POST', body: '{}' }
  ),
};

// ─── Inventory Counts ──────────────────────────────────────────────────────

export interface CountSessionOut {
  id: string;
  name: string;
  status: 'draft' | 'in_progress' | 'applied' | 'cancelled';
  notes: string | null;
  total_products_counted: number;
  total_with_difference: number;
  total_positive_delta: number;
  total_negative_delta: number;
  total_value_impact: number;
  applied_at: string | null;
  applied_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items_count: number;
}

export interface CountItemOut {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  category_name: string | null;
  unit_cost: number;
  system_qty: number | null; // null = conteo a ciegas (colaborador)
  counted_qty: number | null;
  delta: number | null;
  value_impact: number | null;
  notes: string | null;
}

export interface CountSessionDetail extends CountSessionOut {
  items: CountItemOut[];
}

export interface UploadPreviewRow {
  sku: string;
  product_name: string;
  category_name: string | null;
  system_qty: number;
  counted_qty: number;
  delta: number;
  value_impact: number;
  unit_cost: number;
  status: 'ok' | 'surplus' | 'shortage' | 'not_found';
}

export interface UploadPreview {
  matched: number;
  not_found: number;
  with_difference: number;
  total_value_impact: number;
  rows: UploadPreviewRow[];
}

export interface CountSessionsResponse {
  items: CountSessionOut[];
  total: number;
  page: number;
  page_size: number;
}

export const inventoryCounts = {
  list: (page = 1) =>
    api<CountSessionsResponse>(`/v1/inventory-counts?page=${page}&page_size=20`),

  get: (id: string) =>
    api<CountSessionDetail>(`/v1/inventory-counts/${id}`),

  create: (payload: { name: string; notes?: string }) =>
    api<CountSessionOut>('/v1/inventory-counts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  delete: (id: string) =>
    api(`/v1/inventory-counts/${id}`, { method: 'DELETE' }),

  /** Cuenta un producto por código de barras o SKU. sumar=true suma (pistola); false fija el total. */
  contar: (id: string, payload: { codigo: string; cantidad: number; sumar: boolean }) =>
    api<{ product_id: string; sku: string; nombre: string; imagen: string | null; contado: number }>(
      `/v1/inventory-counts/${id}/contar`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  apply: (id: string) =>
    api<{ status: string; products_counted: number; products_adjusted: number; total_positive_delta: number; total_negative_delta: number; total_value_impact: number }>(
      `/v1/inventory-counts/${id}/apply`,
      { method: 'POST', body: '{}' }
    ),

  downloadTemplate: (id: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('bp_admin_token') : null;
    const url = `${API_BASE}/v1/inventory-counts/${id}/template`;
    const a = document.createElement('a');
    a.href = url;
    // Attach auth via fetch + blob for proper download
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => r.blob())
      .then((blob) => {
        const burl = URL.createObjectURL(blob);
        a.href = burl;
        a.download = `conteo_${id.slice(0, 8)}.xlsx`;
        a.click();
        URL.revokeObjectURL(burl);
      });
  },

  downloadReport: (id: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('bp_admin_token') : null;
    const url = `${API_BASE}/v1/inventory-counts/${id}/report`;
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => r.blob())
      .then((blob) => {
        const burl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = burl;
        a.download = `reporte_conteo_${id.slice(0, 8)}.xlsx`;
        a.click();
        URL.revokeObjectURL(burl);
      });
  },

  uploadExcel: async (id: string, file: File): Promise<UploadPreview> => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('bp_admin_token') : null;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`${API_BASE}/v1/inventory-counts/${id}/upload`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Error al procesar archivo' }));
      throw new Error(err.detail || 'Error al procesar archivo');
    }
    return res.json();
  },
};


// ── Stories IA ──────────────────────────────────────────────────────────────

export interface StoryItem {
  id: string;
  template_code: string | null;
  template_name: string | null;
  template_category: string | null;
  creation_mode: string;
  status: 'pending_approval' | 'approved' | 'rejected' | 'published' | 'failed' | 'scheduled';
  video_url: string | null;
  base_image_url: string | null;
  caption: string | null;
  swipe_up_url: string | null;
  scheduled_at: string;
  published_at: string | null;
  instagram_story_id: string | null;
  facebook_story_id: string | null;
  instagram_reel_id: string | null;
  facebook_reel_id: string | null;
  facebook_feed_id: string | null;
  tiktok_publish_id: string | null;
  tiktok_status: string | null;
  tiktok_sent_at: string | null;
  dry_run: boolean;
  image_cost_usd: number | null;
  video_duration_sec: number | null;
  error_message: string | null;
  created_at: string;
}

export interface StoriesResponse {
  stories: StoryItem[];
  total: number;
}

export const stories = {
  list: (status?: string) =>
    api<StoriesResponse>(`/v1/admin/stories${status ? `?status=${status}` : '?limit=100'}`),

  updateStatus: (id: string, status: 'approved' | 'rejected') =>
    api<{ id: string; status: string }>(`/v1/admin/stories/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getConfig: () =>
    api<Record<string, { value: string; description: string }>>('/v1/admin/stories/config'),

  updateConfig: (key: string, value: string) =>
    api<{ key: string; value: string }>(`/v1/admin/stories/config/${key}`, {
      method: 'PATCH',
      body: JSON.stringify({ value }),
    }),

  generate: () =>
    api<{ queued: number; stories: string[] }>('/v1/admin/stories/manual', {
      method: 'POST',
      body: '{}',
    }),
};

// ── TikTok Content Posting API ────────────────────────────────────────────────

export interface TikTokStatus {
  connected: boolean;
  open_id?: string;
  username?: string | null;
  access_token_expires_at?: string;
  refresh_token_expires_at?: string | null;
  updated_at?: string;
}

export const tiktok = {
  status: () => api<TikTokStatus>('/v1/admin/tiktok/status'),
  authorize: () => api<{ authorize_url: string }>('/v1/admin/tiktok/authorize'),
  testPublish: (video_url: string, caption: string) =>
    api<{
      publish_id: string;
      mode: 'direct' | 'inbox';
      video_bytes: number;
      privacy_level_used: string | null;
      creator_username: string | null;
    }>(
      '/v1/admin/tiktok/test-publish',
      { method: 'POST', body: JSON.stringify({ video_url, caption }) }
    ),
  publishStatus: (publishId: string) =>
    api<Record<string, unknown>>(`/v1/admin/tiktok/publish-status/${publishId}`),
  sendStory: (storyId: string) =>
    // Responde 202 de inmediato: la subida corre en segundo plano en el servidor.
    api<{ story_id: string; tiktok_status: string; detail: string }>(
      `/v1/admin/tiktok/stories/${storyId}/send`,
      { method: 'POST' }
    ),
  storyStatus: (storyId: string) =>
    api<{ story_id: string; publish_id: string | null; status?: string; fail_reason?: string }>(
      `/v1/admin/tiktok/stories/${storyId}/status`
    ),
  account: () => api<{ scope: string; user: TikTokUser }>('/v1/admin/tiktok/account'),
  videos: () => api<{ count: number; videos: TikTokVideo[] }>('/v1/admin/tiktok/videos'),
};

export interface TikTokUser {
  open_id?: string;
  display_name?: string;
  username?: string;
  avatar_url?: string;
  bio_description?: string;
  profile_deep_link?: string;
  is_verified?: boolean;
  follower_count?: number;
  following_count?: number;
  likes_count?: number;
  video_count?: number;
}

export interface TikTokVideo {
  id: string;
  title?: string;
  video_description?: string;
  create_time?: number;
  created_at?: string | null;
  cover_image_url?: string;
  share_url?: string;
  duration?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
}

// ── Aliados (Fase 3 comunidad) ───────────────────────────────────────────────

export interface AdminPartner {
  id: string;
  slug: string;
  partner_type: 'vet' | 'walker' | 'shelter' | 'groomer';
  business_name: string;
  legal_name: string;
  document_id: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  city: string;
  bio: string | null;
  rating_avg: number;
  rating_count: number;
  is_published: boolean;
  is_verified: boolean;
  created_at: string;
}

export const adminPartners = {
  list: (status: 'pending' | 'published' | 'all' = 'pending') =>
    api<AdminPartner[]>(`/v1/admin/partners?status=${status}`),
  approve: (id: string) =>
    api<{ ok: boolean }>(`/v1/admin/partners/${id}/approve`, { method: 'PATCH' }),
  reject: (id: string) =>
    api<{ ok: boolean }>(`/v1/admin/partners/${id}/reject`, { method: 'PATCH' }),
  toggleVerified: (id: string) =>
    api<{ ok: boolean; verified: boolean }>(`/v1/admin/partners/${id}/verify`, { method: 'PATCH' }),
};

// ─── SOS: animales encontrados/rescatados ─────────────────────────────────

export interface RescueAnimal {
  id: string;
  photo_url: string;
  thumb_url: string | null;
  species: string | null;
  description: string | null;
  status: 'unclaimed' | 'reunited';
  sort_order: number;
}

export interface RescueEvent {
  id: string;
  title: string;
  description: string | null;
  address: string | null;
  lat: number;
  lng: number;
  found_at: string;
  contact_phone: string | null;
  status: 'open' | 'closed';
  outcome: 'pending' | 'reunited';
  resolution_note: string | null;
  resolved_at: string | null;
  public_until: string | null;
  created_at: string;
  reporter_name: string | null;
  reporter_phone: string | null;
  animal_count: number;
  unclaimed_count: number;
  animals: RescueAnimal[];
}

// Reportado por el cliente desde el portal (app/api/v1/rescues.py) -- el
// admin solo modera: lista, cierra el evento, marca animal reunido, borra foto.
export const adminRescues = {
  list: (status: 'open' | 'closed' | 'all' = 'all') =>
    api<RescueEvent[]>(`/v1/admin/portal/rescues?status=${status}`),
  get: (id: string) => api<RescueEvent>(`/v1/admin/portal/rescues/${id}`),
  setEventStatus: (id: string, status: 'open' | 'closed') =>
    api<{ ok: boolean; status: string }>(`/v1/admin/portal/rescues/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  setAnimalStatus: (eventId: string, animalId: string, status: 'unclaimed' | 'reunited') =>
    api<{ ok: boolean; status: string }>(`/v1/admin/portal/rescues/${eventId}/animals/${animalId}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  deleteAnimal: (eventId: string, animalId: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/rescues/${eventId}/animals/${animalId}`, { method: 'DELETE' }),
  setOutcome: (id: string, outcome: 'pending' | 'reunited', resolution_note?: string) =>
    api<{ ok: boolean; outcome: string; public_until: string | null }>(`/v1/admin/portal/rescues/${id}/outcome`, {
      method: 'PATCH',
      body: JSON.stringify({ outcome, resolution_note }),
    }),
};

// ─── Mascotas perdidas (SOS) ──────────────────────────────────────────
// Reportado por el dueño desde el portal (sos.py); el admin puede marcar
// "ya está en casa" por él, cerrar, reabrir o borrar.

export interface LostPetAdmin {
  id: string;
  pet_name: string;
  species: string;
  breed: string | null;
  color: string;
  photos: string[];
  last_seen_lat: number;
  last_seen_lng: number;
  last_seen_at: string;
  contact_phone: string;
  reward: number | null;
  status: 'active' | 'found' | 'closed' | 'expired';
  found_at: string | null;
  resolution_note: string | null;
  public_until: string | null;
  notified_count: number;
  created_at: string;
  reporter_name: string | null;
  reporter_phone: string | null;
}

export const adminLost = {
  list: (status: 'active' | 'found' | 'closed' | 'all' = 'all', q?: string) =>
    api<LostPetAdmin[]>(`/v1/admin/portal/lost?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  setStatus: (id: string, status: 'active' | 'closed') =>
    api<{ ok: boolean; status: string }>(`/v1/admin/portal/lost/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  setOutcome: (id: string, outcome: 'found' | 'active', resolution_note?: string) =>
    api<{ ok: boolean; status: string; public_until: string | null }>(`/v1/admin/portal/lost/${id}/outcome`, {
      method: 'PATCH',
      body: JSON.stringify({ outcome, resolution_note }),
    }),
  remove: (id: string) => api<{ ok: boolean }>(`/v1/admin/portal/lost/${id}`, { method: 'DELETE' }),
};

// ─── Comentarios públicos de la comunidad (moderación) ────────────────

export interface CommunityCommentAdmin {
  id: string;
  entity_type: 'adoption' | 'lost' | 'found';
  entity_id: string;
  entity_title: string | null;
  entity_url: string;
  author_name: string;
  body: string;
  status: 'visible' | 'hidden';
  created_at: string;
}

export const adminComments = {
  list: (status: 'visible' | 'hidden' | 'all' = 'all') =>
    api<CommunityCommentAdmin[]>(`/v1/admin/portal/comments?status=${status}`),
  setStatus: (id: string, status: 'visible' | 'hidden') =>
    api<{ ok: boolean; status: string }>(`/v1/admin/portal/comments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  remove: (id: string) => api<{ ok: boolean }>(`/v1/admin/portal/comments/${id}`, { method: 'DELETE' }),
};

// ─── Moderación de la comunidad: reportes (27-dic-2026) ─────────────────

export type TipoPublicacion = 'lost' | 'found' | 'adoption' | 'comment' | 'sighting';

export interface ReporteComunidad {
  entity_type: TipoPublicacion;
  entity_id: string;
  reportes: number;
  ultimo: string;
  abierto: boolean;
  motivos: string[];
  detalles: string[];
  visible: boolean;
  oculta_motivo: string | null;
  autor: { id: string; nombre: string; telefono: string | null; suspendida: boolean } | null;
  titulo: string;
  texto: string | null;
  fotos: string[];
  url: string | null;
  telefono: string | null;
}

export const moderacion = {
  cola: (estado: 'open' | 'all' = 'open') => api<ReporteComunidad[]>(`/v1/admin/community/reports?estado=${estado}`),
  accion: (tipo: TipoPublicacion, id: string, accion: 'ocultar' | 'mostrar' | 'descartar', nota?: string) =>
    api<{ ok: boolean }>(`/v1/admin/community/${tipo}/${id}`, { method: 'POST', body: JSON.stringify({ accion, nota }) }),
  suspender: (clienteId: string, suspender: boolean, motivo?: string) =>
    api<{ ok: boolean; suspendida: boolean }>(`/v1/admin/community/clientes/${clienteId}/suspension`, {
      method: 'POST',
      body: JSON.stringify({ suspender, motivo }),
    }),
};

// ─── Foro de adopción ──────────────────────────────────────────────────

export interface AdoptionListing {
  id: string;
  post_type: 'offer' | 'want';
  title: string;
  description: string | null;
  species: string | null;
  breed: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  delivery_notes: string | null;
  contact_phone: string;
  photos: string[];
  status: 'open' | 'closed';
  outcome: 'pending' | 'matched';
  outcome_note: string | null;
  outcome_at: string | null;
  public_until: string | null;
  created_at: string;
  reporter_name: string | null;
  reporter_phone: string | null;
}

// Igual que adminRescues: lo publica el cliente desde el portal, el admin modera.
export const adminAdoption = {
  list: (status: 'open' | 'closed' | 'all' = 'all', q?: string) =>
    api<AdoptionListing[]>(`/v1/admin/portal/adoption-listings?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  setStatus: (id: string, status: 'open' | 'closed') =>
    api<{ ok: boolean; status: string }>(`/v1/admin/portal/adoption-listings/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  setOutcome: (id: string, outcome: 'pending' | 'matched', outcome_note?: string) =>
    api<{ ok: boolean; outcome: string }>(`/v1/admin/portal/adoption-listings/${id}/outcome`, { method: 'PATCH', body: JSON.stringify({ outcome, outcome_note }) }),
  remove: (id: string) =>
    api<{ ok: boolean }>(`/v1/admin/portal/adoption-listings/${id}`, { method: 'DELETE' }),
};


// === WhatsApp: bandeja y agente (29-nov-2026) ==============================
export interface WaConversacion {
  id: string;
  telefono: string;
  nombre: string | null;
  nombre_perfil: string | null;
  customer_id: string | null;
  modo: 'agente' | 'humano';
  pausado_hasta: string | null;
  atiende: 'agente' | 'diego';
  necesita_humano: boolean;
  motivo_humano: string | null;
  no_leidos: number;
  ultimo_mensaje_at: string | null;
  ultimo: { texto: string; autor: string } | null;
  simulador: boolean;
  canal: 'whatsapp' | 'web' | 'portal';
  tipo: 'cliente' | 'proveedor' | 'equipo' | 'personal';
  pendiente: WaPendiente | null;
  ventas_sin_cliente?: { id: string; numero: string; fecha: string; total: number }[];
}
export interface WaPendiente {
  quien: 'tienda' | 'cliente';
  que: string;
  para: string | null;
  tipo: string;
  desde: string;
  pospuesto: string | null;
  manual?: boolean;
  por_que?: string;
  listo?: boolean;
  productos_ids?: { id: string | null; nombre: string; pedido: string; hay: boolean; existencia: string }[];
}
export interface WaRevision {
  estado?: 'leyendo' | 'listo';
  inicio?: string;
  fin?: string;
  por?: string | null;
  revisados?: number;
  abiertos?: number;
  errores?: number;
  nuevos?: { nombre: string; que: string }[];
  resueltos?: { nombre: string; que: string }[];
  cambiaron?: { nombre: string; que: string }[];
  listos?: { nombre: string; que: string }[];
}
export interface WaSombra {
  id: number; conversacion_id?: string; mensaje_id?: string | null; at_cliente: string; borrador: string;
  herramientas?: { usadas?: string[]; fotos?: string[]; paso_a_diego?: string | null; catalogo?: string[] } | null;
  respuesta_real?: string | null; veredicto: 'igual' | 'parecida' | 'distinta' | 'sin_respuesta' | 'reemplazado' | 'paso_bien' | 'no_comparable' | null;
  mejor: 'angela' | 'diego' | 'empate' | null; error_angela: string | null; leccion: string | null;
  calificacion_diego: 'bien' | 'mal' | null; nombre?: string; cliente_dijo?: string | null; catalogo_vs_diego?: string | null;
}
export interface WaSombraResumen {
  activa: boolean; dias: number; estados: Record<string, number>; mejor: Record<string, number>; errores: number;
  calificaciones: Record<string, number>; comparadas: number; parecido: number | null; catalogo: number; filas: WaSombra[];
  copiloto?: { tema: string; tal_cual: number; corregido: number }[];
  por_dia: { dia: string; comparadas: number; parecido: number | null; bien?: number | null }[]; reglas_solas: number;
  examen: { fecha: string; medibles: number; copia: number | null; acierto: number | null; errores: number;
    largo_agente: number; largo_ella: number; emojis_agente: number | null; emojis_ella: number | null;
    corridas?: number | null; copia_min?: number | null; copia_max?: number | null }[];
  saber?: { t: string; h: string; f: string }[];
}
export interface WaJerga { dice: string; es: string; conversacion_id: string | null; por?: string; at?: string }
export interface WaControl {
  dias: number;
  gasto: { tarea: string; llamadas: number; entrada: number; salida: number; usd: number; usd_hoy: number | null; llamadas_hoy: number }[];
  usd_total: number;
  usd_hoy: number;
  por_dia: { dia: string; usd: number; llamadas: number }[];
  precios: string;
  pendientes: {
    eventos: Record<string, number>; detectados: number; errores: number; acierto: number | null;
    chats_leidos: number; lecturas_con_ia: number; chats_sin_leer: number; audios_transcritos: number; audios: number;
  };
}
export interface WaPorCumplir {
  prometidos: (WaConversacion & { pendiente: WaPendiente; vencido: boolean })[];
  seguimiento: (WaConversacion & { pendiente: WaPendiente; vencido: boolean })[];
  sin_responder: (WaConversacion & { espera_desde: string; texto: string })[];
  ventas_sin_cliente: WaConversacion[];
  lista?: (WaConversacion & {
    clase: 'prometido' | 'seguimiento' | 'sin_responder'; prioridad: 1 | 2 | 3; motivo: string; sugerencia: string;
    espera_desde: string; pendiente?: WaPendiente; vencido?: boolean; texto?: string;
  })[];
}
export interface WaPorRevisar extends WaConversacion {
  clase: 'paso' | 'contesto' | 'anotado';
  dijo: string | null; dijo_at: string | null;
  contesto: string | null; contesto_at: string | null; fallo: boolean;
}
export interface WaMensaje {
  id: string;
  direccion: 'in' | 'out';
  autor: 'cliente' | 'agente' | 'diego' | 'admin' | 'sistema';
  tipo: string;
  texto: string | null;
  media: { url?: string; product_id?: string; id?: string; lat?: number; lng?: number; descripcion?: string;
    items?: { n: number; nombre: string; precio: number; imagen: string | null; url: string | null }[] } | null;
  estado: string;
  error: string | null;
  correccion: string | null;
  corregido_por: string | null;
  uso: { herramientas?: string[]; input?: number; output?: number; cache_read?: number } | null;
  created_at: string;
}
export interface WaDetalle extends WaConversacion {
  cliente: { id: string; nombre: string; cedula: string | null; correo: string | null; direccion: string | null } | null;
  ventana_abierta: boolean;
  mensajes: WaMensaje[];
  sombras?: WaSombra[];
  /** Copiloto: lo que el agente contestaría ahora (si la tienda aún no ha contestado). */
  propuesta?: { id: number; texto: string; duda: string | null; fotos: number; at: string } | null;
}
export interface WaRegla { id: string; texto: string; activa: boolean; creada_por: string | null; created_at: string }
export interface WaAjustes {
  modo: 'apagado' | 'prueba' | 'fuera_horario' | 'activo';
  modo_web: 'apagado' | 'activo';
  numeros_prueba: string[];
  horas_pausa: number;
  conectado: boolean;
  modelo: string;
  mensajes_mes: number;
  gratis_mes: number;
  contactos?: number;
}

export interface WaCalendario {
  festivos: { fecha: string; nombre: string }[];
  cerrados: { fecha: string; motivo: string; hasta?: number | null }[];
  hoy: string;
  hoy_hasta?: number | null;
  hoy_cerrado: string | null;
  proximo_abierto: string;
}

export const whatsapp = {
  resumen: () => api<{
    pendientes: number; no_leidos: number; ultimo_pendiente_at: string | null; modo: string; conectado: boolean;
    ultimo_pendiente?: { id: string; nombre: string; motivo: string } | null;
    por_cumplir: number;
    ultimo_evento: { tipo: string; titulo: string; cuerpo: string; at: string; conversacion_id: string | null } | null;
  }>('/v1/admin/whatsapp/resumen'),
  porRevisar: () => api<WaPorRevisar[]>('/v1/admin/whatsapp/por-revisar'),
  porCumplir: () => api<WaPorCumplir>('/v1/admin/whatsapp/pendientes'),
  asignarVenta: (convId: string, orderId: string) =>
    api<{ ok: boolean; order_number: string; cliente: string | null }>(`/v1/admin/whatsapp/conversaciones/${convId}/asignar-venta`, { method: 'POST', body: JSON.stringify({ order_id: orderId }) }),
  revisarPendientes: () => api<{ ok: boolean; ya_estaba?: boolean }>('/v1/admin/whatsapp/pendientes/revisar', { method: 'POST' }),
  revision: () => api<WaRevision>('/v1/admin/whatsapp/pendientes/revision'),
  pendiente: (id: string, accion: 'cumplido' | 'manana' | 'anotar' | 'no_era', que?: string, motivo?: string) =>
    api<{ ok: boolean }>(`/v1/admin/whatsapp/conversaciones/${id}/pendiente`, { method: 'POST', body: JSON.stringify({ accion, que, motivo }) }),
  control: (dias = 30) => api<WaControl>(`/v1/admin/whatsapp/control?dias=${dias}`),
  jerga: () => api<WaJerga[]>('/v1/admin/whatsapp/jerga'),
  sombra: (dias = 7, filtro = 'todas') => api<WaSombraResumen>(`/v1/admin/whatsapp/sombra?dias=${dias}&filtro=${filtro}`),
  prenderSombra: (activa: boolean) => api<{ activa: boolean }>('/v1/admin/whatsapp/sombra', { method: 'PUT', body: JSON.stringify({ activa }) }),
  calificarSombra: (id: number, calificacion: 'bien' | 'mal', nota?: string) =>
    api<{ ok: boolean }>(`/v1/admin/whatsapp/sombra/${id}/calificar`, { method: 'POST', body: JSON.stringify({ calificacion, nota }) }),
  ensenarJerga: (dice: string, es: string, conversacion_id?: string) =>
    api<WaJerga[]>('/v1/admin/whatsapp/jerga', { method: 'POST', body: JSON.stringify({ dice, es, conversacion_id }) }),
  borrarJerga: (i: number) => api<WaJerga[]>(`/v1/admin/whatsapp/jerga/${i}`, { method: 'DELETE' }),
  calendario: () => api<WaCalendario>('/v1/admin/whatsapp/calendario'),
  cerrarDia: (fecha: string, motivo: string, hasta?: number) =>
    api<WaCalendario>('/v1/admin/whatsapp/calendario', { method: 'POST', body: JSON.stringify({ fecha, motivo, hasta }) }),
  abrirDia: (fecha: string) => api<WaCalendario>(`/v1/admin/whatsapp/calendario/${fecha}`, { method: 'DELETE' }),
  conversaciones: (filtro: string, q = '') =>
    api<WaConversacion[]>(`/v1/admin/whatsapp/conversaciones?filtro=${filtro}&q=${encodeURIComponent(q)}`),
  conversacion: (id: string) => api<WaDetalle>(`/v1/admin/whatsapp/conversaciones/${id}`),
  responder: (id: string, texto: string, sombraId?: number | null) =>
    api<{ ok: boolean }>(`/v1/admin/whatsapp/conversaciones/${id}/responder`, { method: 'POST', body: JSON.stringify({ texto, sombra_id: sombraId ?? null }) }),
  modo: (id: string, accion: 'tomar' | 'soltar' | 'resuelto') =>
    api<WaConversacion>(`/v1/admin/whatsapp/conversaciones/${id}/modo`, { method: 'POST', body: JSON.stringify({ accion }) }),
  corregir: (msjId: string, correccion: string, regla: string | null) =>
    api<{ ok: boolean; regla_id: string | null }>(`/v1/admin/whatsapp/mensajes/${msjId}/corregir`, {
      method: 'POST', body: JSON.stringify({ correccion, regla }),
    }),
  reglas: () => api<WaRegla[]>('/v1/admin/whatsapp/reglas'),
  tipo: (id: string, tipo: WaConversacion['tipo']) =>
    api<WaConversacion>(`/v1/admin/whatsapp/conversaciones/${id}/tipo`, { method: 'POST', body: JSON.stringify({ tipo }) }),
  // leer chats y proponer reglas tarda (lee mucho texto): hasta 3 minutos
  aprender: (dias: number) =>
    api<{ propuestas: string[] }>('/v1/admin/whatsapp/aprender', { method: 'POST', body: JSON.stringify({ dias }), timeoutMs: 180_000 }),
  importarContactos: async (archivos: FileList) => {
    const fd = new FormData();
    Array.from(archivos).forEach((f, i) => fd.append(`archivo${i}`, f));
    const r = await fetch(`${API_BASE}/v1/admin/whatsapp/contactos`, {
      method: 'POST', body: fd, headers: { Authorization: `Bearer ${getToken() ?? ''}` },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'No se pudo leer el archivo');
    return j as { contactos: number; con_chat: number };
  },
  aprenderArchivo: async (archivos: FileList) => {
    const fd = new FormData();
    Array.from(archivos).forEach((f, i) => fd.append(`archivo${i}`, f));
    const r = await fetch(`${API_BASE}/v1/admin/whatsapp/aprender/archivo`, {
      method: 'POST', body: fd, headers: { Authorization: `Bearer ${getToken() ?? ''}` },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'No se pudo leer el archivo');
    return j as { propuestas: string[] };
  },
  crearRegla: (texto: string) => api<{ id: string }>('/v1/admin/whatsapp/reglas', { method: 'POST', body: JSON.stringify({ texto, activa: true }) }),
  editarRegla: (id: string, texto: string, activa: boolean) =>
    api<{ ok: boolean }>(`/v1/admin/whatsapp/reglas/${id}`, { method: 'PUT', body: JSON.stringify({ texto, activa }) }),
  borrarSaber: (h: string) => api<{ ok: boolean }>('/v1/admin/whatsapp/saber/borrar', { method: 'POST', body: JSON.stringify({ h }) }),
  borrarRegla: (id: string) => api<{ ok: boolean }>(`/v1/admin/whatsapp/reglas/${id}`, { method: 'DELETE' }),
  ajustes: () => api<WaAjustes>('/v1/admin/whatsapp/ajustes'),
  guardarAjustes: (a: Pick<WaAjustes, 'modo' | 'numeros_prueba' | 'horas_pausa'> & { modo_web?: WaAjustes['modo_web'] }) =>
    api<WaAjustes>('/v1/admin/whatsapp/ajustes', { method: 'PUT', body: JSON.stringify(a) }),
  // El agente puede tardar (varias búsquedas + respuesta): se le da hasta 2 minutos.
  simular: (texto: string, chat = '1') =>
    api<{ conversacion_id: string; respuesta: WaMensaje | null }>('/v1/admin/whatsapp/simular', {
      method: 'POST', body: JSON.stringify({ texto, chat }), timeoutMs: 120_000,
    }),
  reiniciarSimulador: (chat = '1') => api<{ ok: boolean }>(`/v1/admin/whatsapp/simular/${chat}`, { method: 'DELETE' }),
};

/** Un pago que entró por Bold y la venta a la que pertenece. */
export interface VentaSinPago {
  id: string;
  order_number: string;
  cliente: string | null;
  valor: number;
  fecha: string;
  metodo: string | null;
}
export interface PistaBold {
  tipo: 'titular' | 'persona' | 'whatsapp' | 'venta' | 'anulada' | 'hermano' | 'sin_factura' | 'datafono';
  texto: string;
  detalle: string | null;
  tel?: string;
}
export interface CobroBold {
  id: string;
  fecha: string;
  monto: number;
  medio: string;
  datafono: boolean;
  cliente: string | null;
  correo: string | null;
  aprobacion: string | null;
  cuotas: number | null;
  estado: 'cruzado' | 'incompleto' | 'posible' | 'sin_venta' | 'revisado' | 'anulado';
  nota: string | null;
  ventas: { id: string; order_number: string; cliente: string | null; total: number }[];
  motivo: string | null;
  corrigio: string | null;
  cobro_venta: boolean;
  extra: number;
  /** Se cobró y no se facturó. */
  falta: number;
  por: string | null;
  deshacer: boolean;
  investigacion: {
    tipo: 'venta' | 'dos_pagos' | 'incompleta' | 'sin_facturar' | 'anulada' | 'procesado' | 'revisar' | 'sin_pistas';
    conclusion: string;
    confianza: 'alta' | 'media' | 'baja';
    falta: number;
    venta_id: string | null;
    otros: string[];
    persona: { nombre: string; tel: string } | null;
    pistas: PistaBold[];
    productos: { nombre: string; precio: number; por: string }[];
  } | null;
}
export interface CobrosBold {
  items: CobroBold[];
  ventas_sin_cobro: VentaSinPago[];
  total: number;
  cruzados: number;
  corregidas: number;
  por_revisar: number;
  monto_por_revisar: number;
  sin_facturar: number;
  extra: number;
}

// ─── Premios por puntos (29-dic-2026) ──────────────────────────────────────

export interface PremioCliente {
  id: string; codigo: string; producto: string; product_id: string; nivel: string; puntos: number;
  entrega: 'tienda' | 'pedido'; estado: 'pendiente' | 'entregado' | 'cancelado' | 'vencido';
  creado: string; vence: string; cerrado: string | null; imagen: string | null;
}
export interface ReclamoPremio extends PremioCliente { cliente: string; telefono: string | null }
export interface NivelAdmin {
  id: string; nombre: string; puntos: number; precio_min: number; precio_max: number; activo: boolean;
  productos: { id: string; nombre: string; imagen: string | null; precio: number; costo: number; stock: number; excluido: boolean }[];
}
type NivelEditable = Pick<NivelAdmin, 'nombre' | 'puntos' | 'precio_min' | 'precio_max' | 'activo'>;

export const premios = {
  reclamos: () => api<{ items: ReclamoPremio[]; entregados_30d: number; costo_30d: number }>('/v1/admin/premios/reclamos'),
  entregar: (id: string) => api<PremioCliente>(`/v1/admin/premios/reclamos/${id}/entregar`, { method: 'POST' }),
  cancelar: (id: string) => api<PremioCliente>(`/v1/admin/premios/reclamos/${id}/cancelar`, { method: 'POST' }),
  cliente: (id: string) =>
    api<{
      saldo: number; siguiente: number | null; pendientes: PremioCliente[];
      alcanza: { nombre: string; puntos: number; premios: { id: string; nombre: string }[] }[];
    }>(`/v1/admin/premios/cliente/${id}`),
  canjear: (id: string, product_id: string) =>
    api<PremioCliente & { saldo: number }>(`/v1/admin/premios/cliente/${id}/canjear`, { method: 'POST', body: JSON.stringify({ product_id }) }),
  niveles: () => api<NivelAdmin[]>('/v1/admin/premios/niveles'),
  editarNivel: (id: string, d: NivelEditable) => api(`/v1/admin/premios/niveles/${id}`, { method: 'PUT', body: JSON.stringify(d) }),
  excluir: (id: string, product_id: string, excluido: boolean) =>
    api(`/v1/admin/premios/niveles/${id}/excluir`, { method: 'POST', body: JSON.stringify({ product_id, excluido }) }),
};

// ── Favoritos de los clientes ─────────────────────────────────────────
export interface ProductoFavorito {
  id: string; nombre: string; sku: string; slug: string; imagen: string | null; precio: number;
  stock: number; publicado: boolean; clientes: number; ultimo: string; vendidos_90d: number;
}
export interface QuienGuardo { id: string; nombre: string; telefono: string | null; guardado: string; con_avisos: boolean }

export const favoritos = {
  ranking: () => api<{ guardados: number; clientes: number; con_avisos: number; productos: ProductoFavorito[] }>('/v1/admin/favoritos'),
  quienes: (id: string) => api<QuienGuardo[]>(`/v1/admin/favoritos/${id}/clientes`),
};
