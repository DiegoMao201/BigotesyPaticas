/** Cliente del backend (lectura pública). */
const API_BASE =
  typeof window === 'undefined'
    ? process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000'
    : process.env.NEXT_PUBLIC_API_BASE_URL || '';

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  parent_id: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface Brand {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  is_active: boolean;
}

export interface Product {
  id: string;
  sku: string;
  gtin?: string | null;
  slug: string;
  name: string;
  is_published: boolean;
  short_description: string | null;
  description?: string | null;
  brand_id: string | null;
  category_id: string | null;
  category?: Category | null;
  brand?: Brand | null;
  attributes?: Record<string, unknown>;
  price: string;
  compare_at_price: string | null;
  primary_image_url: string | null;
  images: string[];
  tags: string[];
  is_featured: boolean;
  stock_qty: number;
  in_stock: boolean;
  enriched_content?: EnrichedContent | null;
  enriched_at?: string | null;
  enriched_model?: string | null;
  rating_avg: number | null;
  rating_count: number;
  rating_distribution: Record<string, number> | null;
  recent_reviews?: RecentReview[];
}

export interface RecentReview {
  id: string;
  rating: number;
  title: string | null;
  comment: string | null;
  reviewer_name: string;
  pet_name: string | null;
  photo_urls: string[];
  created_at: string;
  helpful_count: number;
}

export interface FAQ {
  pregunta: string;
  respuesta: string;
}

export interface EnrichedContent {
  descripcion_corta?: string;
  descripcion?: string;
  beneficios?: string[];
  detalles_tecnicos?: {
    presentacion?: string | null;
    principio_activo?: string | null;
    ingredientes_principales?: string | null;
    edad_recomendada?: string | null;
    tamano_recomendado?: string | null;
    analisis_garantizado?: string | null;
    fabricante?: string | null;
    registro_ica?: string | null;
  };
  modo_de_uso?: string;
  recomendado_para?: string[];
  advertencias?: string[];
  faqs?: FAQ[];
  seo?: {
    meta_title?: string;
    meta_description?: string;
    keywords?: string[];
    slug?: string;
  };
}

export interface SeoLanding {
  id: string;
  slug: string;
  target_keyword: string;
  title: string;
  h1: string;
  meta_description: string | null;
  intro_content: string | null;
  category_slug: string | null;
  geographic_focus: string | null;
  cta_text: string | null;
  is_active: boolean;
}

export interface BlogPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content?: string;
  cover_image_url: string | null;
  category: string | null;
  keywords: string[];
  meta_title: string | null;
  meta_description: string | null;
  author: string;
  published_at: string | null;
  updated_at: string | null;
  view_count: number;
  // Solo vienen con las noticias (category='noticias'): de dónde salió el hecho
  // y el video vertical que ya se publicó en redes.
  source_url?: string | null;
  source_name?: string | null;
  video_url?: string | null;
}

export interface BlogListResponse {
  posts: BlogPost[];
  total: number;
  page: number;
  per_page: number;
}

export interface MarcaFicha { slug: string; name: string; count: number; image_url: string | null }

export interface ProductsPage {
  items: Product[];
  total: number;
  page: number;
  per_page: number;
  /** la búsqueda no tuvo coincidencia exacta: son los productos más parecidos */
  aproximado?: boolean;
}

// ── Comunidad (perdidos / encontrados / adopción) — datos reales del portal ──

// Final feliz (compartido por perdidos, encontrados y adopción): cuando
// `resolved` es true la publicación se exhibe como historia de éxito hasta
// `public_until` y después la API la deja de devolver (404 en detalle).
export interface SuccessFields {
  resolved: boolean;
  resolved_at: string | null;
  public_until: string | null;
  success_headline: string | null;
  resolution_note: string | null;
}

export interface SuccessStory {
  type: 'lost' | 'found' | 'adoption_offer' | 'adoption_want';
  id: string;
  path: string;
  title: string;
  subtitle: string | null;
  photo: string | null;
  headline: string;
  note: string;
  resolved_at: string;
  public_until: string;
}

export interface CommunityComment {
  id: string;
  author_name: string;
  body: string;
  created_at: string;
}

export interface LostPet extends SuccessFields {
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
  status: string;
  created_at: string;
}

export interface FoundAnimal {
  id: string;
  photo_url: string;
  thumb_url: string | null;
  species: string | null;
  description: string | null;
  status: string;
}

export interface FoundEvent extends SuccessFields {
  id: string;
  title: string;
  description: string | null;
  address: string | null;
  lat: number;
  lng: number;
  found_at: string;
  contact_phone: string | null;
  status: string;
  created_at: string;
  animal_count: number;
  cover_thumb_url: string | null;
  animals: FoundAnimal[];
}

export interface AdoptionListing extends SuccessFields {
  id: string;
  post_type: 'offer' | 'want';
  reporter_name: string | null;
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
  status: string;
  outcome: 'pending' | 'matched';
  outcome_note: string | null;
  outcome_at: string | null;
  created_at: string;
}

// 30-oct-2026: el revalidate del fetch manda sobre el de la página (gana el menor),
// así que con 60 aquí el home se regeneraba cada minuto aunque declarara 600.
// 300 s de caché de datos; los cambios de catálogo igual llegan por /api/revalidate.
class ApiError extends Error {
  constructor(public status: number, path: string) { super(`API ${status}: ${path}`); }
}

async function get<T>(path: string, revalidate = 300): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { next: { revalidate } });
  if (!res.ok) throw new ApiError(res.status, path);
  return res.json();
}

// 18-nov-2026: "no existe" y "la API no contestó" NO son lo mismo. Antes cualquier fallo
// (API reiniciando en un despliegue, un 500, un corte de red) devolvía null, la página
// hacía notFound() y Google recibía un 404 con noindex de un producto que SÍ existe;
// con ISR ese 404 quedaba guardado hasta 10 minutos. Ahora null es solo cuando la API
// dice que no existe (4xx). Si está caída se lanza el error: Next sigue sirviendo la
// última versión buena de la página y, si no la hay, responde 500 (Google reintenta).
async function getOrNull<T>(path: string): Promise<T | null> {
  try {
    return await get<T>(path);
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) return null;
    throw e;
  }
}

export const storeApi = {
  categories: async (): Promise<Category[]> => {
    try { return await get<Category[]>('/v1/categories'); } catch { return []; }
  },
  featured: async (): Promise<Product[]> => {
    try {
      const r = await get<ProductsPage>('/v1/products?is_featured=true&is_published=true&per_page=12');
      return r.items;
    } catch { return []; }
  },
  list: async (params: {
    q?: string;
    page?: number;
    per_page?: number;
    category_slug?: string;
    species?: string;
  } = {}): Promise<ProductsPage> => {
    const qs = new URLSearchParams({ is_published: 'true' });
    if (params.q) qs.set('q', params.q);
    if (params.page) qs.set('page', String(params.page));
    if (params.per_page) qs.set('per_page', String(params.per_page));
    if (params.category_slug) qs.set('category_slug', params.category_slug);
    if (params.species) qs.set('species', params.species);
    try {
      return await get<ProductsPage>(`/v1/products?${qs.toString()}`);
    } catch {
      return { items: [], total: 0, page: 1, per_page: 24 };
    }
  },
  catalogFiltered: async (params: {
    category_slug?: string;
    life_stage?: string;
    size_range?: string;
    brand?: string;
    pet_type?: string;
    price_min?: number;
    price_max?: number;
    in_stock?: boolean;
    sort?: string;
    page?: number;
    page_size?: number;
  } = {}): Promise<{ items: Product[]; total: number; page: number; page_size: number; facets: Record<string, Record<string, number>> }> => {
    const qs = new URLSearchParams();
    if (params.category_slug) qs.set('category_slug', params.category_slug);
    if (params.life_stage) qs.set('life_stage', params.life_stage);
    if (params.size_range) qs.set('size_range', params.size_range);
    if (params.brand) qs.set('brand', params.brand);
    if (params.pet_type) qs.set('pet_type', params.pet_type);
    if (params.price_min != null) qs.set('price_min', String(params.price_min));
    if (params.price_max != null) qs.set('price_max', String(params.price_max));
    if (params.in_stock != null) qs.set('in_stock', String(params.in_stock));
    if (params.sort) qs.set('sort', params.sort);
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    try {
      // La página de categoría lee searchParams (es dinámica por naturaleza); con
      // 'no-store' cada visita volvía a pedir el catálogo a la API. 5 min de caché de
      // datos por combinación de filtros.
      const res = await fetch(`${API_BASE}/v1/products/catalog?${qs.toString()}`, {
        next: { revalidate: 300 },
      });
      if (!res.ok) throw new Error(`API ${res.status}`);
      return res.json();
    } catch {
      return { items: [], total: 0, page: 1, page_size: 40, facets: {} };
    }
  },
  /** Las marcas que hay en una categoría y especie, con la foto de su producto más vendido ahí. */
  marcas: async (params: { category_slug?: string; pet_type?: string }): Promise<MarcaFicha[]> => {
    const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]));
    try {
      const res = await fetch(`${API_BASE}/v1/products/catalog/brands?${qs}`, { next: { revalidate: 300 } });
      return res.ok ? await res.json() : [];
    } catch {
      return [];
    }
  },
  /** Los favoritos, con precio y existencias de hoy. Lanza si falla: vacío significa "retirados". */
  porIds: async (ids: string[]): Promise<Product[]> => {
    const qs = new URLSearchParams({ page_size: '100' });
    ids.forEach((id) => qs.append('ids', id));
    const res = await fetch(`${API_BASE}/v1/products/catalog?${qs.toString()}`);
    if (!res.ok) throw new Error(`API ${res.status}`);
    return ((await res.json()) as { items: Product[] }).items;
  },
  bySlug: async (slug: string): Promise<Product | null> => {
    return getOrNull<Product>(`/v1/products/by-slug/${slug}`);
  },
  productRedirectTarget: async (slug: string): Promise<string> => {
    try {
      const r = await get<{ category_slug: string }>(`/v1/products/by-slug/${slug}/redirect-target`);
      return r.category_slug ?? 'todos';
    } catch { return 'todos'; }
  },
  slugRedirect: async (slug: string): Promise<string | null> => {
    try {
      const r = await get<{ new_slug: string }>(`/v1/search/redirect?old=${encodeURIComponent(slug)}`);
      return r.new_slug;
    } catch { return null; }
  },
  masVendidos: async (): Promise<MasVendidos | null> => {
    try { return await get<MasVendidos>('/v1/products/mas-vendidos', 3600); } catch { return null; }
  },
  presentaciones: async (productId: string): Promise<Presentaciones | null> => {
    try { return await get<Presentaciones>(`/v1/products/${productId}/presentaciones`); } catch { return null; }
  },
  related: async (productId: string, limit = 4): Promise<Product[]> => {
    try { return await get<Product[]>(`/v1/products/${productId}/related?limit=${limit}`); } catch { return []; }
  },
  blogList: async (params: { page?: number; per_page?: number; category?: string; exclude_category?: string } = {}): Promise<BlogListResponse> => {
    const qs = new URLSearchParams({ published: 'true' });
    if (params.page) qs.set('page', String(params.page));
    if (params.per_page) qs.set('per_page', String(params.per_page));
    if (params.category) qs.set('category', params.category);
    if (params.exclude_category) qs.set('exclude_category', params.exclude_category);
    try {
      return await get<BlogListResponse>(`/v1/blog/posts?${qs.toString()}`);
    } catch {
      return { posts: [], total: 0, page: 1, per_page: 12 };
    }
  },
  blogBySlug: async (slug: string): Promise<BlogPost | null> => {
    return getOrNull<BlogPost>(`/v1/blog/posts/${slug}`);
  },
  // Noticias de interés: misma tabla que el blog, con category='noticias'. Se
  // separan en dos secciones para que cada URL salga una sola vez en Google.
  newsList: async (params: { page?: number; per_page?: number } = {}): Promise<BlogListResponse> =>
    storeApi.blogList({ ...params, category: 'noticias' }),
  newsBySlug: async (slug: string): Promise<BlogPost | null> => {
    const p = await storeApi.blogBySlug(slug);
    return p && p.category === 'noticias' ? p : null;
  },
  landingBySlug: async (slug: string): Promise<SeoLanding | null> => {
    return getOrNull<SeoLanding>(`/v1/landings/${slug}`);
  },
  landings: async (): Promise<SeoLanding[]> => {
    try { return await get<SeoLanding[]>('/v1/landings'); } catch { return []; }
  },

  // Comunidad -- datos reales del portal (mi.bigotesypaticas.com), publicados
  // aquí en solo-lectura para que Google los indexe y la gente los encuentre.
  lostPets: async (): Promise<LostPet[]> => {
    try { return await get<LostPet[]>('/v1/public/community/lost'); } catch { return []; }
  },
  lostPetById: async (id: string): Promise<LostPet | null> => {
    return getOrNull<LostPet>(`/v1/public/community/lost/${id}`);
  },
  foundAnimals: async (): Promise<FoundEvent[]> => {
    try { return await get<FoundEvent[]>('/v1/public/community/found'); } catch { return []; }
  },
  foundEventById: async (id: string): Promise<FoundEvent | null> => {
    return getOrNull<FoundEvent>(`/v1/public/community/found/${id}`);
  },
  adoptionListings: async (postType?: 'offer' | 'want'): Promise<AdoptionListing[]> => {
    const qs = postType ? `?post_type=${postType}` : '';
    try { return await get<AdoptionListing[]>(`/v1/public/community/adoption${qs}`); } catch { return []; }
  },
  adoptionSuccessStories: async (): Promise<AdoptionListing[]> => {
    try { return await get<AdoptionListing[]>('/v1/public/community/adoption?outcome=matched&limit=12'); } catch { return []; }
  },
  adoptionListingById: async (id: string): Promise<AdoptionListing | null> => {
    return getOrNull<AdoptionListing>(`/v1/public/community/adoption/${id}`);
  },

  // Finales felices (ya en casa / reunidos / adoptados), visibles 30 días
  lostPetsFound: async (): Promise<LostPet[]> => {
    try { return await get<LostPet[]>('/v1/public/community/lost?outcome=found&limit=24'); } catch { return []; }
  },
  foundReunited: async (): Promise<FoundEvent[]> => {
    try { return await get<FoundEvent[]>('/v1/public/community/found?outcome=reunited&limit=24'); } catch { return []; }
  },
  successStories: async (limit = 60): Promise<SuccessStory[]> => {
    try { return await get<SuccessStory[]>(`/v1/public/community/success?limit=${limit}`); } catch { return []; }
  },
  comments: async (entityType: 'adoption' | 'lost' | 'found', id: string): Promise<CommunityComment[]> => {
    try { return await get<CommunityComment[]>(`/v1/public/community/comments/${entityType}/${id}`); } catch { return []; }
  },
};

/** Datos de la tienda para la ficha: precio por kilo, otras presentaciones, vendidos. */
export interface Presentaciones {
  contenido: string | null;
  precio_base: number | null;
  base: 'kg' | 'l' | null;
  vendidos_12m: number;
  presentaciones: {
    name: string; slug: string; price: number | null; contenido: string | null;
    precio_base: number | null; in_stock: boolean; actual: boolean;
  }[];
  recompra_dias?: number | null;
  ranking?: { puesto: number; grupo: string } | null;
  comprado_con?: { name: string; slug: string; price: number | null; veces: number }[];
  comparables?: { name: string; slug: string; price: number; contenido: string | null; precio_base: number; base: string }[];
}

/** Ranking real de compras de la tienda en 12 meses (26-dic-2026). */
export interface MasVendidos {
  grupos: {
    id: string; titulo: string;
    items: { puesto: number; name: string; slug: string; price: number | null; image: string | null; compras_12m: number }[];
  }[];
}
