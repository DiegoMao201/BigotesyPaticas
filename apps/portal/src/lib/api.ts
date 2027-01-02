/**
 * Cliente API del portal — todas las llamadas van a /api/v1/portal/*
 * Las cookies de sesión se envían automáticamente (credentials: 'include').
 */

const BASE = '/api/v1/portal';

class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

/**
 * `fetch` con paciencia: el celular pierde la red al despertar o al cambiar de wifi a datos, y
 * ahí el navegador falla con un «Load failed» en inglés. Las lecturas se repiten solas; lo que
 * guarda algo NO, porque el primer intento pudo haber llegado.
 */
async function pedir(url: string, init?: RequestInit): Promise<Response> {
  const lectura = !init?.method || init.method === 'GET';
  for (const espera of lectura ? [800, 2500, 0] : [0]) {
    try {
      const r = await fetch(url, init);
      if (!(lectura && espera && [502, 503, 504].includes(r.status))) return r;
    } catch (e) {
      if (!espera) throw e instanceof TypeError ? new ApiError(0, 'Se cortó la conexión. Revisa tu internet e intenta de nuevo.') : e;
    }
    await new Promise((ok) => setTimeout(ok, espera));
  }
  throw new ApiError(0, 'Se cortó la conexión. Revisa tu internet e intenta de nuevo.');
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await pedir(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    throw new ApiError(res.status, body.detail ?? 'Error del servidor');
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// ── Auth ──────────────────────────────────────────────────────────────

export interface LoginResponse {
  /** 8-nov-2026: en un celular nuevo, cédula + teléfono piden un código al correo. */
  status: 'existing' | 'new' | 'code_required' | 'email_required';
  reto?: string;
  email_hint?: string;
  customer_id: string;
  full_name: string | null;
  has_pets: boolean;
  pet_name: string | null;
  rfm_segment: string | null;
}

export interface MeResponse {
  customer_id: string;
  full_name: string;
  document_id: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  rfm_segment: string | null;
  rfm_monetary: number | null;
  legacy_pet_name: string | null;
  legacy_pet_type: string | null;
  terms_accepted_at: string | null;
  data_consent_at: string | null;
  referral_code: string | null;
  notification_prefs: { sos?: boolean; promos?: boolean; appointments?: boolean; favoritos?: boolean };
  sos_radius_km: number;
}

export const auth = {
  login: (document_id: string, phone: string) =>
    request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ document_id, phone }),
    }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  /** Cierra la cuenta y pide borrar los datos (exigido por Play Store y App Store). */
  deleteAccount: () =>
    request<{ ok: boolean; message: string }>('/auth/me/delete', { method: 'POST', body: JSON.stringify({ confirm: 'ELIMINAR' }) }),
  me: () => request<MeResponse>('/auth/me'),
  /** Cliente sin correo: registra uno y le llega ahí el código. */
  correo: (reto: string, email: string) =>
    request<LoginResponse>('/auth/login/correo', { method: 'POST', body: JSON.stringify({ reto, email }) }),
  verificar: (reto: string, codigo: string) =>
    request<LoginResponse>('/auth/login/verificar', { method: 'POST', body: JSON.stringify({ reto, codigo }) }),
  reenviar: (reto: string) =>
    request<{ ok: boolean; email_hint: string }>('/auth/login/reenviar', { method: 'POST', body: JSON.stringify({ reto }) }),
  /** Con la sesión abierta: agregar o confirmar el correo. */
  miCorreo: (email: string) =>
    request<{ ok: boolean; email_hint: string }>('/auth/me/correo', { method: 'POST', body: JSON.stringify({ email }) }),
  miCorreoVerificar: (codigo: string) =>
    request<{ ok: boolean; email: string }>('/auth/me/correo/verificar', { method: 'POST', body: JSON.stringify({ codigo }) }),
  seguridad: () =>
    request<{ email: string | null; correo_verificado: boolean; google: boolean; huellas: number }>('/auth/me/seguridad'),
  updateMe: (data: Partial<MeResponse>) =>
    request<MeResponse>('/auth/me', { method: 'PATCH', body: JSON.stringify(data) }),
  acceptTerms: (version = '1.0') =>
    request<MeResponse>('/auth/me/accept-terms', {
      method: 'POST',
      body: JSON.stringify({ terms: true, data_consent: true, version }),
    }),
};

// ── Pets ──────────────────────────────────────────────────────────────

export interface HealthRecord {
  id: string;
  record_type: string;
  name: string;
  applied_at: string;
  next_due_at: string | null;
  vet_name: string | null;
  notes: string | null;
  created_at: string;
  days_until_due: number | null;
  alert_level: 'ok' | 'soon' | 'overdue' | null;
}

export interface Pet {
  id: string;
  name: string;
  species: string;
  breed: string | null;
  birth_date: string | null;
  weight_kg: number | null;
  food_brand: string | null;
  food_freq_days: number | null;
  color_theme: 'teal' | 'coral' | 'amber' | 'purple' | 'pink' | 'green';
  photo_url: string | null;
  thumb_url: string | null;
  notes: string | null;
  created_at: string;
  age_years: number | null;
  age_months: number | null;
  health_records: HealthRecord[];
}

export type HealthRecordIn = Omit<HealthRecord, 'id' | 'created_at' | 'days_until_due' | 'alert_level'>;

export type PetCreate = {
  name: string;
  species: string;
  color_theme: Pet['color_theme'];
  breed?: string | null;
  birth_date?: string | null;
  weight_kg?: number | null;
  food_brand?: string | null;
  food_freq_days?: number | null;
  photo_url?: string | null;
  notes?: string | null;
};

export const pets = {
  list: () => request<Pet[]>('/pets'),
  get: (id: string) => request<Pet>(`/pets/${id}`),
  create: (data: PetCreate) =>
    request<Pet>('/pets', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<PetCreate>) =>
    request<Pet>(`/pets/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) => request<{ ok: boolean }>(`/pets/${id}`, { method: 'DELETE' }),
  addHealthRecord: (petId: string, data: HealthRecordIn) =>
    request<HealthRecord>(`/pets/${petId}/health`, { method: 'POST', body: JSON.stringify(data) }),
  updateHealthRecord: (petId: string, id: string, data: HealthRecordIn) =>
    request<HealthRecord>(`/pets/${petId}/health/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteHealthRecord: (petId: string, id: string) => request<{ ok: boolean }>(`/pets/${petId}/health/${id}`, { method: 'DELETE' }),
  uploadPhoto: async (petId: string, file: File): Promise<Pet> => {
    const form = new FormData();
    form.append('file', file);
    const res = await pedir(`${BASE}/pets/${petId}/photo`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }));
      throw new ApiError(res.status, body.detail ?? 'Error al subir foto');
    }
    return res.json() as Promise<Pet>;
  },
  carnetUrl: (petId: string) => `${BASE}/pets/${petId}/carnet.pdf?t=${Date.now()}`,
};

// ── SOS Mascotas Perdidas ──────────────────────────────────────────────
// Cuelga de /v1/sos/* en el backend, no de /v1/portal/*, por eso usa su propia base.

const SOS_BASE = '/api/v1/sos';
const ADOPTION_BASE = '/api/v1/adoption';

async function requestBase<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await pedir(`${base}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    throw new ApiError(res.status, body.detail ?? 'Error del servidor');
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function requestSos<T>(path: string, init?: RequestInit): Promise<T> {
  return requestBase<T>(SOS_BASE, path, init);
}

async function requestAdoption<T>(path: string, init?: RequestInit): Promise<T> {
  return requestBase<T>(ADOPTION_BASE, path, init);
}

export interface SOSSighting {
  id: string;
  spotter_name: string | null;
  lat: number;
  lng: number;
  photo_url: string | null;
  note: string | null;
  seen_at: string;
  es_mio?: boolean;
}

export interface SOSEvent {
  id: string;
  pet_id: string | null;
  reporter_customer_id: string;
  reporter_name: string | null;
  pet_name: string;
  species: string;
  breed: string | null;
  color: string;
  description?: string | null;
  photos: string[];
  last_seen_lat: number;
  last_seen_lng: number;
  last_seen_at: string;
  contact_phone: string;
  reward: number | null;
  status: 'active' | 'found' | 'closed' | 'expired';
  radius_km: number;
  notified_count: number;
  found_at: string | null;
  created_at: string;
  distance_km: number | null;
  sightings?: SOSSighting[];
  es_mio?: boolean;
  oculto?: boolean;
}

export type SOSReportInput = {
  pet_id?: string | null;
  pet_name: string;
  species: 'perro' | 'gato' | 'otro';
  breed?: string | null;
  color: string;
  description?: string | null;
  last_seen_lat: number;
  last_seen_lng: number;
  last_seen_at?: string;
  contact_phone: string;
  reward?: number | null;
  radius_km?: number;
  acepta_reglas?: boolean;
};

export const sos = {
  report: (data: SOSReportInput) =>
    requestSos<SOSEvent>('/report', { method: 'POST', body: JSON.stringify(data) }),
  nearby: (lat: number, lng: number, km = 15, status = 'active') =>
    requestSos<SOSEvent[]>(
      `/nearby?lat=${lat}&lng=${lng}&km=${km}&status=${encodeURIComponent(status)}`
    ),
  get: (id: string) => requestSos<SOSEvent>(`/${id}`),
  sighting: (
    id: string,
    data: {
      lat: number;
      lng: number;
      photo_url?: string | null;
      note?: string | null;
      seen_at?: string;
      acepta_reglas?: boolean;
    }
  ) => requestSos<{ ok: boolean }>(`/${id}/sighting`, { method: 'POST', body: JSON.stringify(data) }),
  markFound: (id: string) =>
    requestSos<{ ok: boolean; status: string }>(`/${id}/found`, { method: 'POST' }),
  uploadPhoto: async (
    id: string,
    file: File
  ): Promise<{ ok: boolean; url: string; thumb_url: string; photos: string[] }> => {
    const form = new FormData();
    form.append('file', file);
    const res = await pedir(`${SOS_BASE}/${id}/photos`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }));
      throw new ApiError(res.status, body.detail ?? 'Error al subir foto');
    }
    return res.json();
  },
};

// ── SOS: animales encontrados/rescatados (agrupados por evento) ────────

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
  reporter_customer_id: string | null;
  title: string;
  description: string | null;
  address: string | null;
  lat: number;
  lng: number;
  found_at: string;
  contact_phone: string | null;
  status: 'open' | 'closed';
  outcome?: 'pending' | 'reunited';
  created_at: string;
  animal_count: number;
  unclaimed_count: number;
  cover_thumb_url: string | null;
  animals: RescueAnimal[];
  distance_km: number | null;
  es_mio?: boolean;
  oculto?: boolean;
}

export type RescueEventInput = {
  title: string;
  description?: string | null;
  address?: string | null;
  lat: number;
  lng: number;
  found_at?: string;
  contact_phone: string;
  acepta_reglas?: boolean;
};

export const rescues = {
  list: (opts?: { lat?: number; lng?: number }) => {
    const p = new URLSearchParams();
    if (opts?.lat != null) p.set('lat', String(opts.lat));
    if (opts?.lng != null) p.set('lng', String(opts.lng));
    const qs = p.toString();
    return requestSos<RescueEvent[]>(`/rescues${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => requestSos<RescueEvent>(`/rescues/${id}`),
  report: (data: RescueEventInput) =>
    requestSos<RescueEvent>('/rescues', { method: 'POST', body: JSON.stringify(data) }),
  uploadAnimals: async (
    eventId: string,
    files: File[],
    descriptions?: string[]
  ): Promise<{ ok: boolean; animals: RescueAnimal[] }> => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    if (descriptions) form.append('descriptions', JSON.stringify(descriptions));
    const res = await pedir(`${SOS_BASE}/rescues/${eventId}/animals`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }));
      throw new ApiError(res.status, body.detail ?? 'Error al subir fotos');
    }
    return res.json();
  },
};

// ── Foro de adopción ─────────────────────────────────────────────────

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
  outcome?: 'pending' | 'matched';
  reporter_name?: string | null;
  con_cuenta?: boolean;
  created_at: string;
  es_mio?: boolean;
  oculto?: boolean;
}

export type AdoptionListingInput = {
  post_type: 'offer' | 'want';
  title: string;
  description?: string | null;
  species?: string | null;
  breed?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  delivery_notes?: string | null;
  contact_phone: string;
  acepta_reglas?: boolean;
};

export const adoption = {
  list: (postType?: 'offer' | 'want') =>
    requestAdoption<AdoptionListing[]>(`/listings${postType ? `?post_type=${postType}` : ''}`),
  get: (id: string) => requestAdoption<AdoptionListing>(`/listings/${id}`),
  create: (data: AdoptionListingInput) =>
    requestAdoption<AdoptionListing>('/listings', { method: 'POST', body: JSON.stringify(data) }),
  uploadPhotos: async (listingId: string, files: File[]): Promise<{ ok: boolean; photos: string[] }> => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    const res = await pedir(`${ADOPTION_BASE}/listings/${listingId}/photos`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }));
      throw new ApiError(res.status, body.detail ?? 'Error al subir fotos');
    }
    return res.json();
  },
};

// ── Comunidad: reglas, reportar y bloquear (27-dic-2026) ──────────────
// Google Play exige, en apps donde la gente publica, poder reportar contenido y
// bloquear a quien lo publicó, y que las reglas se acepten antes de publicar.

export type TipoPublicacion = 'lost' | 'found' | 'adoption' | 'comment' | 'sighting';

export interface ReglasComunidad {
  version: string;
  reglas: { titulo: string; texto: string }[];
  motivos: { codigo: string; texto: string }[];
}

export interface UsuarioBloqueado {
  id: string;
  nombre: string;
  desde: string;
}

export type TipoForo = 'lost' | 'found' | 'adoption';

export interface MiPublicacion {
  tipo: TipoForo;
  id: string;
  titulo: string;
  detalle: string;
  foto: string | null;
  estado: 'activa' | 'resuelta' | 'cerrada' | 'oculta';
  creada: string;
  comentarios: number;
}

export interface ComentarioForo {
  id: string;
  autor: string;
  texto: string;
  creado: string;
  es_mio: boolean;
  es_del_autor: boolean;
}

const COMMUNITY_BASE = '/api/v1/community';

export const comunidad = {
  reglas: () => requestBase<ReglasComunidad>(COMMUNITY_BASE, '/reglas'),
  estado: () =>
    requestBase<{ version: string; aceptadas: boolean; suspendida: boolean }>(COMMUNITY_BASE, '/reglas/estado'),
  reportar: (data: { entity_type: TipoPublicacion; entity_id: string; reason: string; details?: string }) =>
    requestBase<{ ok: boolean; ya_reportado: boolean; mensaje: string }>(COMMUNITY_BASE, '/reports', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  bloquear: (entity_type: TipoPublicacion, entity_id: string) =>
    requestBase<{ ok: boolean; nombre: string }>(COMMUNITY_BASE, '/blocks', {
      method: 'POST',
      body: JSON.stringify({ entity_type, entity_id }),
    }),
  bloqueados: () => requestBase<UsuarioBloqueado[]>(COMMUNITY_BASE, '/blocks'),
  desbloquear: (id: string) =>
    requestBase<{ ok: boolean }>(COMMUNITY_BASE, `/blocks/${id}`, { method: 'DELETE' }),

  // Lo propio: mis publicaciones, darlas por resueltas, eliminarlas, y el foro (29-dic-2026)
  mias: () => requestBase<MiPublicacion[]>(COMMUNITY_BASE, '/mias'),
  resolver: (tipo: TipoForo, id: string, nota?: string) =>
    requestBase<{ ok: boolean }>(COMMUNITY_BASE, `/publicaciones/${tipo}/${id}/resuelto`, {
      method: 'POST',
      body: JSON.stringify({ nota: nota || null }),
    }),
  eliminar: (tipo: TipoForo, id: string) =>
    requestBase<{ ok: boolean }>(COMMUNITY_BASE, `/publicaciones/${tipo}/${id}`, { method: 'DELETE' }),
  foro: (tipo: TipoForo, id: string) => requestBase<ComentarioForo[]>(COMMUNITY_BASE, `/foro/${tipo}/${id}`),
  comentar: (tipo: TipoForo, id: string, texto: string, acepta_reglas?: boolean) =>
    requestBase<ComentarioForo>(COMMUNITY_BASE, `/foro/${tipo}/${id}`, {
      method: 'POST',
      body: JSON.stringify({ texto, acepta_reglas }),
    }),
  borrarComentario: (id: string) =>
    requestBase<{ ok: boolean }>(COMMUNITY_BASE, `/foro/comentario/${id}`, { method: 'DELETE' }),
};

// ── Ubicación del cliente (para SOS + futuro directorio de aliados) ────

export const portalLocation = {
  update: (lat: number, lng: number) =>
    request<{ ok: boolean }>('/location', { method: 'POST', body: JSON.stringify({ lat, lng }) }),
  updatePreferences: (data: {
    sos?: boolean;
    promos?: boolean;
    appointments?: boolean;
    favoritos?: boolean;
    sos_radius_km?: number;
  }) =>
    request<{ ok: boolean; notification_prefs: Record<string, boolean>; sos_radius_km: number }>(
      '/location/preferences',
      { method: 'PUT', body: JSON.stringify(data) }
    ),
};

// ── Directorio de aliados/servicios (Fase 3) ────────────────────────────
// Cuelga de /v1/partners/*, endpoint público (sin auth), por eso usa su propia base.

const PARTNERS_BASE = '/api/v1/partners';

async function requestPartners<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await pedir(`${PARTNERS_BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    throw new ApiError(res.status, body.detail ?? 'Error del servidor');
  }
  return res.json() as Promise<T>;
}

export type PartnerType = 'vet' | 'walker' | 'shelter' | 'groomer';

export interface Partner {
  id: string;
  slug: string;
  partner_type: PartnerType;
  business_name: string;
  city: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  logo_url: string | null;
  cover_url: string | null;
  bio: string | null;
  phone: string | null;
  whatsapp: string | null;
  rating_avg: number;
  rating_count: number;
  verified: boolean;
}

export interface PartnerService {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  duration_min: number | null;
  price: number | null;
  price_type: 'fixed' | 'from' | 'quote';
  category: string;
  requires_pet: boolean;
}

export interface PartnerAvailability {
  date: string;
  service_id: string;
  slots: { time: string; available: boolean }[];
}

export interface BookingCreateResult {
  id: string;
  partner_id: string;
  service_id: string;
  scheduled_at: string;
  status: string;
}

export interface MyBooking {
  id: string;
  partner_id: string;
  partner_slug: string;
  partner_name: string;
  partner_type: PartnerType;
  partner_phone: string | null;
  service_name: string | null;
  scheduled_at: string;
  duration_min: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  price_snapshot: number | null;
  notes_customer: string | null;
  cancelled_reason: string | null;
  created_at: string;
  reviewed: boolean;
}

export const partners = {
  list: (params: { type?: PartnerType; city?: string; page?: number; lat?: number; lng?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.type) qs.set('type', params.type);
    if (params.city) qs.set('city', params.city);
    if (params.lat != null && params.lng != null) {
      qs.set('lat', String(params.lat));
      qs.set('lng', String(params.lng));
    }
    qs.set('page', String(params.page ?? 1));
    return requestPartners<{ items: Partner[]; total: number; page: number; page_size: number }>(
      `?${qs.toString()}`
    );
  },
  get: (slug: string) => requestPartners<Partner>(`/${slug}`),
  services: (slug: string) => requestPartners<PartnerService[]>(`/${slug}/services`),
  availability: (slug: string, serviceId: string, date: string) =>
    requestPartners<PartnerAvailability>(`/${slug}/availability?service_id=${serviceId}&date=${date}`),
  book: (
    slug: string,
    data: { service_id: string; scheduled_at: string; pet_id?: string; notes_customer?: string }
  ) =>
    requestPartners<BookingCreateResult>(`/${slug}/bookings`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// ── Mis reservas con aliados ─────────────────────────────────────────

const BOOKINGS_BASE = '/api/v1/portal/bookings';

async function requestBookings<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await pedir(`${BOOKINGS_BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    throw new ApiError(res.status, body.detail ?? 'Error del servidor');
  }
  return res.json() as Promise<T>;
}

export const myBookings = {
  list: (upcomingOnly = false) =>
    requestBookings<MyBooking[]>(`?upcoming_only=${upcomingOnly}`),
  cancel: (id: string) => requestBookings<{ ok: boolean }>(`/${id}/cancel`, { method: 'PATCH' }),
  review: (id: string, rating: number, comment?: string) =>
    requestBookings<{ ok: boolean }>(`/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ rating, comment }),
    }),
};

// ── Orders ────────────────────────────────────────────────────────────

export interface Order {
  id: string;
  product_id: string | null;
  product_name: string;
  pet_id: string | null;
  quantity: number;
  unit_price: number | null;
  status: 'received' | 'processing' | 'ready' | 'delivered' | 'cancelled';
  notes: string | null;
  created_at: string;
  points_earned: number | null;
  /** Fotos de lo pedido (hasta 4), productos y total — desde el 8-nov-2026. */
  images?: string[];
  items_count?: number | null;
  total?: number | null;
  shipping_address?: string | null;
  shipping_mode?: 'local' | 'national' | null;
  payment_method?: string | null;
}

export interface TopProduct {
  id: string;
  name: string;
  price: number;
  image_url: string | null;
  sku: string | null;
  /** true si esta persona ya lo compró; false si es relleno con lo más vendido */
  propio?: boolean;
  in_stock?: boolean;
  /** Última compra (AAAA-MM-DD, hora de Bogotá) y cuántos llevó esa vez */
  ultima?: string | null;
  cantidad?: number | null;
  /** Cada cuántos días lo repite; solo con tres compras o más */
  cada_dias?: number | null;
}

export interface MultiOrderItem {
  product_id: string;
  quantity: number;
  notes?: string;
}

export interface MultiOrderPayload {
  items: MultiOrderItem[];
  shipping_address: string;
  payment_method: string;
  general_notes?: string;
  shipping_mode?: 'local' | 'national';
  destino?: import('./envio').Destino;
  envio?: { carrier: string; service: string; precio: number };
}

export interface OrderTimelineItem {
  id: string;
  product_id: string | null;
  name: string | null;
  image_url: string | null;
  quantity: number;
  unit_price: number;
  subtotal: number;
  is_substituted: boolean;
  substituted_from_name: string | null;
  notes: string | null;
}

export interface OrderTimelineEntry {
  action: string;
  label: string;
  notes: string | null;
  created_at: string;
}

export interface OrderTimeline {
  id: string;
  status: string;
  workflow_status: string;
  customer_facing_notes: string | null;
  payment_method: string | null;
  shipping_address: string | null;
  discount_amount: number;
  subtotal: number;
  shipping: number;
  shipping_mode: 'local' | 'national';
  payment_status: string | null;
  envio: { carrier_nombre: string | null; dias: string | null; ciudad: string | null; tracking_number: string | null; track_url: string | null; estado: string | null } | null;
  total: number;
  invoice_number: string | null;
  delivered_at: string | null;
  created_at: string;
  items: OrderTimelineItem[];
  timeline: OrderTimelineEntry[];
}

export const orders = {
  list: (page = 1) => request<Order[]>(`/orders?page=${page}`),
  get: (id: string) => request<Order>(`/orders/${id}`),
  timeline: (id: string) => request<OrderTimeline>(`/orders/${id}/timeline`),
  approveChanges: (id: string) =>
    request<{ ok: boolean; workflow_status: string }>(`/orders/${id}/approve-changes`, { method: 'POST', body: '{}' }),
  create: (data: { product_id: string; pet_id?: string; quantity?: number; notes?: string }) =>
    request<Order>('/orders', { method: 'POST', body: JSON.stringify(data) }),
  createMulti: (data: MultiOrderPayload) =>
    request<Order>('/orders/multi', { method: 'POST', body: JSON.stringify(data) }),
  topProducts: (limit = 5) => request<TopProduct[]>(`/orders/me/top-products?limit=${limit}`),
};

// ── Appointments ──────────────────────────────────────────────────────

export interface Appointment {
  id: string;
  pet_id: string;
  service_type: string;
  scheduled_at: string;
  duration_min: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  price: number | null;
  notes: string | null;
  created_at: string;
}

export interface AvailabilitySlot {
  time: string;
  available: boolean;
  reason: string | null;
}

export interface AvailabilityResponse {
  date: string;
  service: string;
  slots: AvailabilitySlot[];
}

export const appointments = {
  list: (upcomingOnly = false) =>
    request<Appointment[]>(`/appointments?upcoming_only=${upcomingOnly}`),
  get: (id: string) => request<Appointment>(`/appointments/${id}`),
  create: (data: { pet_id: string; service_type: string; scheduled_at: string; duration_min?: number; notes?: string }) =>
    request<Appointment>('/appointments', { method: 'POST', body: JSON.stringify(data) }),
  cancel: (id: string) =>
    request<Appointment>(`/appointments/${id}/cancel`, { method: 'PATCH' }),
  availability: (date: string, service: string) =>
    request<AvailabilityResponse>(`/appointments/availability?date=${date}&service=${encodeURIComponent(service)}`),
};

// ── Notifications ─────────────────────────────────────────────────────────

export interface PortalNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  is_admin: boolean;
  read_at: string | null;
  created_at: string;
  data: Record<string, unknown>;
  /** A dónde lleva tocarla (pedido, cita, SOS…). */
  url?: string;
}

export const notifications = {
  markRead: (id: string) => request<{ ok: boolean }>(`/notifications/${id}/read`, { method: 'POST' }),
  list: (unreadOnly = false) =>
    request<PortalNotification[]>(`/notifications${unreadOnly ? '?unread_only=true' : ''}`),
  unreadCount: () => request<{ unread: number }>('/notifications/unread-count'),
  markAllRead: () => request<{ ok: boolean }>('/notifications/read-all', { method: 'POST' }),
  eventsUrl: () => `${BASE}/notifications/events`,
};

// ── Loyalty ───────────────────────────────────────────────────────────

export interface LoyaltyBalance {
  total_active: number;
  total_earned_lifetime: number;
  history: {
    id: string;
    points: number;
    reason: string;
    description: string | null;
    expires_at: string;
    created_at: string;
  }[];
}

export interface Premio { id: string; nombre: string; slug: string; imagen: string | null; precio: number; especie: string | null }
export interface NivelPremio { nombre: string; puntos: number; premios: Premio[] }
export interface MiPremio {
  id: string; codigo: string; producto: string; product_id: string; nivel: string; puntos: number;
  entrega: 'tienda' | 'pedido'; estado: 'pendiente' | 'entregado' | 'cancelado' | 'vencido';
  creado: string; vence: string; cerrado: string | null; imagen?: string | null;
}
export interface PremiosData { saldo: number; niveles: NivelPremio[]; mis_premios: MiPremio[]; historial: LoyaltyBalance['history'] }

export const loyalty = {
  balance: () => request<LoyaltyBalance>('/loyalty/balance'),
  premios: () => request<PremiosData>('/loyalty/premios'),
  reclamar: (product_id: string, entrega: 'tienda' | 'pedido') =>
    request<MiPremio>('/loyalty/premios/reclamar', { method: 'POST', body: JSON.stringify({ product_id, entrega }) }),
  cancelarPremio: (id: string) => request<MiPremio>(`/loyalty/premios/${id}/cancelar`, { method: 'POST' }),
};

// ── Favoritos ─────────────────────────────────────────────────────────

/** Trae los campos del catálogo (ver `toShop`) más el precio del día en que se guardó. */
export interface FavoritoApi { id: string; name: string; price: string; precio_guardado: string }

export const favoritos = {
  lista: () => request<FavoritoApi[]>('/favoritos'),
  guardar: (product_ids: string[]) => request<{ guardados: string[] }>('/favoritos', { method: 'POST', body: JSON.stringify({ product_ids }) }),
  quitar: (id: string) => request<void>(`/favoritos/${id}`, { method: 'DELETE' }),
};

// ── Productos públicos (para el catálogo de pedidos) ──────────────────

export interface PublicProduct {
  id: string;
  name: string;
  slug: string;
  price: number;
  image_url: string | null;
  category: { id: string; name: string; slug: string } | string | null;
  species_tag: string | null;
}

export const catalog = {
  list: (search?: string, categoryId?: string) => {
    const params = new URLSearchParams({ is_published: 'true', per_page: '100' });
    if (search) params.set('q', search);
    if (categoryId) params.set('category_id', categoryId);
    return pedir(`/api/v1/products?${params}`)
      .then((r) => r.json())
      .then((data: { items: Record<string, unknown>[] }) => ({
        items: data.items.map((p) => ({
          ...p,
          // API returns primary_image_url; portal expects image_url
          image_url: (p.image_url ?? p.primary_image_url ?? null) as string | null,
        })),
      })) as Promise<{ items: PublicProduct[] }>;
  },
};

// ── Inteligencia — Smart Cards + Completion ───────────────────────────

export interface SmartCard {
  type: 'reorder' | 'vaccine_due' | 'appointment' | 'birthday' | 'loyalty';
  pet_id: string | null;
  pet_name: string | null;
  color_theme: string;
  title: string;
  subtitle: string;
  cta: string;
  action_url: string;
  urgency: 'high' | 'medium' | 'low';
  badge: string | null;
}

export interface MissingField {
  entity: 'customer' | 'pet';
  entity_id: string | null;
  field: string;
  label: string;
  reason: string;
  points_reward: number;
  priority: number;
}

export interface CompletionResponse {
  percentage: number;
  missing_fields: MissingField[];
}

export const intelligence = {
  smartCards: () => request<SmartCard[]>('/me/smart-cards'),
  completion: () => request<CompletionResponse>('/me/completion'),
  updateField: (entity: string, entityId: string | null, field: string, value: unknown) => {
    if (entity === 'customer') {
      return request<MeResponse>('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: value }),
      });
    }
    return request<Pet>(`/pets/${entityId}`, {
      method: 'PATCH',
      body: JSON.stringify({ [field]: value }),
    });
  },
};

// ── Referidos ─────────────────────────────────────────────────────────

export interface ReferralCode {
  referral_code: string;
}

export interface ReferralEntry {
  id: string;
  referred_name: string;
  signed_up_at: string;
  first_purchase_at: string | null;
  reward_paid_at: string | null;
}

export interface MyReferrals {
  referral_code: string | null;
  total_referrals: number;
  referrals: ReferralEntry[];
}

export const referral = {
  getCode: () => request<ReferralCode>('/auth/referral-code'),
  applyCode: (code: string) =>
    request<{ ok: boolean; points_awarded: number; referrer_name: string | null }>(
      '/auth/me/apply-referral',
      { method: 'POST', body: JSON.stringify({ referral_code: code }) }
    ),
  myReferrals: () => request<MyReferrals>('/auth/me/referrals'),
};

// ── Service Status ────────────────────────────────────────────────────

export interface ServiceStatus {
  now_co: string;
  is_delivery_day: boolean;
  is_delivery_hour: boolean;
  next_delivery_window: string;
  min_order_amount: number;
  delivery_cities: string[];
  message: string | null;
}

export const serviceStatus = {
  get: () => {
    return pedir('/api/v1/portal/service-status', { credentials: 'include' })
      .then((r) => r.json()) as Promise<ServiceStatus>;
  },
};

export { ApiError };

// ── Registro de uso (pestaña App del tablero del admin) ──────────────────────

export type OrigenVisita = 'app' | 'pwa' | 'web';

/** No espera respuesta ni reporta fallos: medir nunca debe estorbar. `keepalive` deja que
 *  la petición termine aunque la app se esté cerrando. */
export function registrarVisita(body: { origen: OrigenVisita; apertura?: boolean; pantallas?: number }) {
  fetch(`${BASE}/visita`, {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}
