import { Suspense } from 'react';
import { storeApi } from '@/lib/api';
import { dibujo, NOMBRE_CATEGORIA, paraEspecie } from '@/lib/categorias';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { BreadcrumbSchema } from '@/components/seo/JsonLd';
import { CatalogGrid } from '@/components/CatalogGrid';
import { FilterSidebar, type Facets } from '@/components/catalog/FilterSidebar';
import { FichasCategoria, FichasMarca } from '@/components/catalog/Guia';

export const revalidate = 1800; // 30 min

const SLUG_STRATEGY: Record<string, {
  type: 'species' | 'category' | 'all';
  value?: string;
  label: string;
  description: string;
  pet_type?: string;
}> = {
  perros:     { type: 'species',  value: 'perro',      label: 'Perros',            description: 'Concentrado, snacks, accesorios y medicamentos para perros con domicilio en Pereira y Dosquebradas. Envío gratis desde $30.000.',             pet_type: 'dog'  },
  gatos:      { type: 'species',  value: 'gato',       label: 'Gatos',             description: 'Concentrado, arena, snacks y accesorios para gatos con domicilio en Pereira y Dosquebradas. Envío gratis desde $30.000.',              pet_type: 'cat'  },
  accesorios: { type: 'category', value: 'accesorios', label: 'Accesorios',        description: 'Collares, correas, camas, comederos y juguetes para perros y gatos, con domicilio en Pereira y Dosquebradas.'  },
  snacks:     { type: 'category', value: 'snacks',     label: 'Snacks y premios',  description: 'Snacks y premios para perros y gatos: Churu, galletas, patés y huesos, con domicilio en Pereira y Dosquebradas.' },
  // 18-sep-2026: /categorias/higiene se enlaza desde nutricion-salud-oral y no estaba
  // definida, así que consultaba el slug 'higiene' (0 productos publicados) y salía vacía.
  // La categoría real con productos es 'higiene-y-cuidado' (50 publicados).
  higiene:    { type: 'category', value: 'higiene-y-cuidado', label: 'Higiene y cuidado', description: 'Shampoo, cepillos y todo para el aseo de tu mascota' },
  medicamentos: { type: 'category', value: 'medicamentos', label: 'Salud y medicamentos', description: 'Medicamentos veterinarios y suplementos' },
  juguetes:   { type: 'category', value: 'juguetes',   label: 'Juguetes',          description: 'Juguetes para perros y gatos' },
  alimento:   { type: 'category', value: 'alimento-seco', label: 'Alimento seco',  description: 'Concentrado para perros y gatos' },
  'higiene-y-cuidado': { type: 'category', value: 'higiene-y-cuidado', label: 'Arena y aseo', description: 'Arena, shampoo y aseo para perros y gatos, con domicilio en Pereira y Dosquebradas.' },
  'alimento-seco':     { type: 'category', value: 'alimento-seco', label: 'Concentrado', description: 'Concentrado para perros y gatos por marca, con domicilio en Pereira y Dosquebradas.' },
  'alimento-humedo':   { type: 'category', value: 'alimento-humedo', label: 'Comida húmeda', description: 'Latas, patés y sobres para perros y gatos, con domicilio en Pereira y Dosquebradas.' },
  'alimento-medicado': { type: 'category', value: 'alimento-medicado', label: 'Dietas veterinarias', description: 'Alimento de prescripción para perros y gatos, con domicilio en Pereira y Dosquebradas.' },
  'alimento-natural':  { type: 'category', value: 'alimento-natural', label: 'Comida natural', description: 'Comida natural para perros y gatos, con domicilio en Pereira y Dosquebradas.' },
  'otras-mascotas':    { type: 'category', value: 'otras-mascotas', label: 'Otras mascotas', description: 'Alimento para peces y pequeñas mascotas, con domicilio en Pereira y Dosquebradas.' },
  todos:      { type: 'all',                           label: 'Todo el catálogo',  description: 'Más de 500 productos para perros y gatos con domicilio en Pereira y Dosquebradas: concentrado, snacks, arena, accesorios y medicamentos.' },
};

const ORDENES = ['popular', 'price_asc', 'price_desc', 'newest'];

type Parametros = Record<string, string | string[] | undefined>;
const lista = (v: string | string[] | undefined) => (v ? [v].flat().filter(Boolean) : []);

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params, searchParams: busqueda }: Props) {
  const searchParams = await busqueda;
  const slug = decodeURIComponent((await params).slug);
  const s = SLUG_STRATEGY[slug];
  const label = s?.label ?? slug.charAt(0).toUpperCase() + slug.slice(1);

  const lifeStage = searchParams.life_stage;
  const sizeRange = searchParams.size_range;
  const titleSuffix = [
    lifeStage ? `${lifeStage}` : '',
    sizeRange ? `talla ${sizeRange}` : '',
  ].filter(Boolean).join(' ');

  return {
    title: titleSuffix
      ? `${label} ${titleSuffix} — Bigotes y Paticas`
      : `${label} — Bigotes y Paticas`,
    description: s?.description ?? `Productos ${label} para mascotas`,
    alternates: { canonical: `https://bigotesypaticas.com/categorias/${slug}` },
  };
}

export default async function CategoryPage({ params, searchParams: busqueda }: Props) {
  const sp: Parametros = await busqueda;
  const slug = decodeURIComponent((await params).slug);
  const strategy = SLUG_STRATEGY[slug];
  const ruta = `/categorias/${slug}`;

  const subCat = lista(sp.sub_cat)[0];
  const marcas = lista(sp.brand);
  // En Perros y en Gatos manda la página; en las demás se escoge una sola especie.
  const petType = strategy?.pet_type ?? lista(sp.pet_type)[0];
  const orden = ORDENES.find((o) => o === sp.orden) ?? 'popular';
  const categoria = subCat ?? (strategy ? strategy.value : slug);
  const enCategoria = strategy?.type === 'species' || strategy?.type === 'all' ? subCat : categoria;

  const filtros = {
    category_slug: enCategoria,
    pet_type: petType,
    brand: marcas.join(',') || undefined,
    life_stage: lista(sp.life_stage).join(',') || undefined,
    size_range: lista(sp.size_range).join(',') || undefined,
    sort: orden,
  };
  const [data, fichasMarca] = await Promise.all([
    storeApi.catalogFiltered({ ...filtros, page_size: 40 }),
    storeApi.marcas({ category_slug: enCategoria, pet_type: petType }),
  ]);
  const facets = (data.facets ?? {}) as Facets;
  // Sin `brands` es que la API no respondió: eso no es un 404.
  if (!strategy && facets.brands && !data.total && !lista(sp.brand).length) notFound();
  const hayFiltros = !!(subCat || marcas.length || filtros.life_stage || filtros.size_range || (lista(sp.pet_type).length && !strategy?.pet_type));

  /** La misma página con un filtro cambiado (o sin él). */
  const con = (clave: string, valor?: string) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (k !== clave) lista(v).forEach((x) => qs.append(k, x));
    if (valor) qs.set(clave, valor);
    return qs.size ? `${ruta}?${qs}` : ruta;
  };

  const label = strategy?.label ?? NOMBRE_CATEGORIA[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1);
  const nombreCategoria = enCategoria ? (NOMBRE_CATEGORIA[enCategoria] ?? label) : null;
  const especie = paraEspecie(petType);
  const contexto = [nombreCategoria, especie].filter(Boolean).join(' ');
  const unaMarca = marcas.length === 1 ? (facets.brand_names?.[marcas[0]] ?? null) : null;
  const titulo = unaMarca ? [unaMarca, contexto.charAt(0).toLowerCase() + contexto.slice(1)].filter(Boolean).join(': ') : subCat || (especie && nombreCategoria) ? contexto : (strategy?.description ?? `Productos para ${label.toLowerCase()}`);

  // Paso 1: para quién (en las páginas que no son de una especie)
  const especies = strategy?.pet_type ? [] : (['dog', 'cat'] as const).filter((e) => facets.pet_types?.[e]);
  // Paso 2: qué necesita (en Perros, Gatos y todo el catálogo)
  const eligeCategoria = strategy?.type === 'species' || strategy?.type === 'all';
  const fichasCategoria = eligeCategoria
    ? Object.keys(NOMBRE_CATEGORIA)
        .filter((c) => c === subCat || facets.categories?.[c])
        .map((c) => ({ clave: c, href: con('sub_cat', c === subCat ? undefined : c), nombre: NOMBRE_CATEGORIA[c], imagen: dibujo(c, petType), activa: c === subCat }))
    : [];
  // Paso 3: las marcas que de verdad tienen eso, con los demás filtros puestos
  const marcasConFoto = fichasMarca
    .filter((m) => facets.brands?.[m.slug])
    .map((m) => ({ clave: m.slug, href: con('brand', marcas.length === 1 && marcas[0] === m.slug ? undefined : m.slug), nombre: m.name, imagen: m.image_url, cuantos: facets.brands?.[m.slug], activa: marcas.includes(m.slug) }))
    .sort((a, b) => Number(b.activa) - Number(a.activa));

  const apiQuery = new URLSearchParams(Object.entries(filtros).filter((e): e is [string, string] => !!e[1])).toString();
  const hayMenu = [facets.brands, facets.life_stages, facets.size_ranges].some((f) => Object.keys(f ?? {}).length > 0);

  return (
    <div className="container-wide py-5 md:py-8">
      <BreadcrumbSchema
        items={[
          { name: 'Inicio', url: 'https://bigotesypaticas.com' },
          { name: label, url: `https://bigotesypaticas.com/categorias/${slug}` },
        ]}
      />

      {/* Breadcrumb */}
      <nav aria-label="Ruta" className="mb-3 flex items-center gap-2 text-xs text-muted-foreground md:mb-5">
        <Link href="/" className="flex items-center gap-1 transition-colors hover:text-brand-600">
          <ArrowLeft className="h-3 w-3" /> Inicio
        </Link>
        <span>/</span>
        {subCat ? <Link href={ruta} className="transition-colors hover:text-brand-600">{label}</Link> : <span className="font-medium text-foreground">{label}</span>}
        {subCat && <><span>/</span><span className="font-medium text-foreground">{nombreCategoria}</span></>}
      </nav>

      <header className="mb-4 flex items-center gap-4 md:mb-6">
        {nombreCategoria && NOMBRE_CATEGORIA[enCategoria as string] && (
          <Image src={dibujo(enCategoria as string, petType)} alt="" width={96} height={96} priority className="h-16 w-16 shrink-0 rounded-2xl md:h-24 md:w-24" />
        )}
        <div className="min-w-0">
          <h1 className="font-display text-lg font-extrabold leading-snug text-[#0d4a45] md:text-3xl md:leading-tight">{titulo}</h1>
          <p className="mt-1 text-xs text-muted-foreground md:text-sm">Entrega el mismo día en Pereira y Dosquebradas</p>
        </div>
      </header>

      {especies.length > 0 && (
        <div className="mb-4 flex gap-2" role="group" aria-label="Para quién">
          {[undefined, ...especies].map((e) => (
            <Link
              key={e ?? 'todo'}
              href={con('pet_type', e)}
              scroll={false}
              prefetch={false}
              rel="nofollow"
              aria-current={petType === e ? 'true' : undefined}
              className={`flex h-11 items-center rounded-full px-5 text-sm font-semibold transition-colors ${petType === e ? 'bg-[#187f77] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
            >
              {e === 'dog' ? 'Perros' : e === 'cat' ? 'Gatos' : 'Todos'}
            </Link>
          ))}
        </div>
      )}

      {fichasCategoria.length > 1 && (
        <section className="mb-5" aria-labelledby="que-buscas">
          <h2 id="que-buscas" className="mb-2 font-display text-base font-bold md:text-lg">¿Qué estás buscando?</h2>
          <FichasCategoria fichas={fichasCategoria} filtro />
        </section>
      )}

      {marcasConFoto.length > 1 && (
        <section className="mb-5" aria-labelledby="marcas">
          <h2 id="marcas" className="mb-2 font-display text-base font-bold md:text-lg">
            {nombreCategoria ? `Marcas de ${contexto.charAt(0).toLowerCase()}${contexto.slice(1)}` : especie ? `Marcas ${especie}` : 'Marcas'}
          </h2>
          <FichasMarca fichas={marcasConFoto} />
        </section>
      )}

      {/* Layout con sidebar de filtros */}
      <div className="flex flex-col gap-0 lg:flex-row lg:items-start lg:gap-8">
        {hayMenu && (
          <Suspense fallback={null}>
            <FilterSidebar facets={facets} />
          </Suspense>
        )}

        <div className="min-w-0 flex-1">
          {data.items.length > 0 ? (
            <CatalogGrid key={apiQuery} initialItems={data.items} totalCount={data.total} apiQuery={apiQuery} orden={orden} />
          ) : (
            <div className="py-20 text-center">
              <Image src={dibujo('alimento-seco', petType)} alt="" width={160} height={160} className="mx-auto mb-5 rounded-3xl" />
              <h2 className="mb-3 font-display text-2xl font-bold">No hay productos con estos filtros</h2>
              <p className="mb-8 text-muted-foreground">Quita los filtros o mira todo el catálogo.</p>
              <Link href={hayFiltros ? ruta : '/categorias/todos'} className="btn-primary inline-flex items-center gap-2">
                <ArrowLeft className="h-4 w-4" /> {hayFiltros ? 'Quitar los filtros' : 'Ver todo el catálogo'}
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Otras categorías */}
      <section className="mt-16 border-t border-border pt-8" aria-labelledby="otras">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="otras" className="font-display text-lg font-bold">Explora otras categorías</h2>
          <span className="flex gap-4 text-sm font-semibold text-brand-600">
            {slug !== 'perros' && <Link href="/categorias/perros" className="flex items-center gap-1 py-2">Perros <ArrowRight className="h-3.5 w-3.5" /></Link>}
            {slug !== 'gatos' && <Link href="/categorias/gatos" className="flex items-center gap-1 py-2">Gatos <ArrowRight className="h-3.5 w-3.5" /></Link>}
          </span>
        </div>
        <FichasCategoria
          fichas={Object.keys(NOMBRE_CATEGORIA).filter((c) => c !== enCategoria).map((c) => ({ clave: c, href: `/categorias/${c === 'higiene-y-cuidado' ? 'higiene' : c}`, nombre: NOMBRE_CATEGORIA[c], imagen: dibujo(c) }))}
        />
      </section>
    </div>
  );
}
