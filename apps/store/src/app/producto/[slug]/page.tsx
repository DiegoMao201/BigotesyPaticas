import type { Metadata } from 'next';
import { permanentRedirect, notFound } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { storeApi } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { AddToCart } from './add-to-cart';
import { ProductTabs } from './ProductTabs';
import { FavoritoBoton } from '@/components/catalog/FavoritoBoton';
import { StickyCTAMobile } from './StickyCTAMobile';
import { TrackView } from './TrackView';
import { ProductSchema, BreadcrumbSchema, FAQPageSchema } from '@/components/seo/JsonLd';
import { ProductFAQ } from '@/components/seo/ProductFAQ';
import { ProductReviews } from '@/components/reviews/ProductReviews';
import { fichaGoogle } from '@/lib/ficha-google';
import { Truck, ShieldCheck, RefreshCw, ChevronRight, MessageCircle } from 'lucide-react';
import { getOutOfStockWhatsAppUrl } from '@/lib/whatsapp-messages';
import { EnvioCiudad } from '@/components/envio/EnvioCiudad';
import { ZonaModalButton } from '@/components/maps/ZonaModalButton';

export const revalidate = 600; // 10 min: precio y stock no se quedan una hora viejos

// 30-oct-2026: sin generateStaticParams, Next 14 renderizaba esta ruta en CADA visita
// (el build la marcaba "ƒ Dynamic" y respondía `private, no-store`): el revalidate de
// arriba no hacía nada y cada producto costaba 1,0-1,5 s de servidor. Con la lista
// vacía la ruta pasa a ISR: la primera visita la genera y las siguientes salen de caché.
export function generateStaticParams() {
  return [];
}

interface Props { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await storeApi.bySlug((await params).slug);
  // Un producto activo pero NO publicado (471 al 13-sep, casi todos sin foto)
  // no está en el catálogo ni en el sitemap, pero su URL respondía 200 con
  // "index, follow": Google los rastreaba como páginas huérfanas ("rastreada,
  // actualmente sin indexar"). Se tratan igual que un borrado: 404 real.
  if (!product || !product.is_published) {
    return { title: 'Producto no encontrado | Bigotes y Paticas', robots: { index: false, follow: false } };
  }

  const seo = product.enriched_content?.seo;
  const enrichedDesc = product.enriched_content?.descripcion_corta;
  const priceStr = Number(product.price).toLocaleString('es-CO');

  return {
    // TITULO DUPLICADO (4-oct-2026). En produccion salia:
    //   "Pro Plan EN Gastrointestinal 7.5Kg Perro | Bigotes y Paticas | Bigotes y Paticas"
    // porque `seo.meta_title` ya trae la marca y el `template` del layout
    // ('%s | Bigotes y Paticas') se la volvia a pegar. Google corta hacia los 60
    // caracteres, asi que el nombre del producto —lo unico por lo que alguien busca—
    // se perdia detras de la marca repetida.
    //
    // Con `absolute` el template NO se aplica: lo que se escribe aqui es el titulo
    // final. Si el meta_title ya trae la marca se usa tal cual; si no, se le anade
    // una sola vez.
    title: seo?.meta_title
      ? { absolute: seo.meta_title }
      : { absolute: `${product.name} — $${priceStr} | Bigotes y Paticas` },
    description:
      seo?.meta_description ||
      enrichedDesc ||
      `Compra ${product.name} en Pereira y Dosquebradas. ${product.in_stock ? 'Disponible' : 'Próximamente'}. Entrega el mismo día.`,
    keywords: seo?.keywords || [
      product.name,
      product.brand?.name || '',
      `${product.name} Pereira`,
      `${product.name} Dosquebradas`,
      product.category?.name || '',
    ].filter(Boolean),
    alternates: { canonical: `https://bigotesypaticas.com/producto/${product.slug}` },
    openGraph: {
      type: 'website',
      title: seo?.meta_title || product.name,
      description: seo?.meta_description || enrichedDesc || `Compra ${product.name} en Pereira`,
      url: `https://bigotesypaticas.com/producto/${product.slug}`,
      images: product.primary_image_url
        ? [{ url: product.primary_image_url, width: 800, height: 800, alt: product.name }]
        : [{ url: `/api/og?product=${encodeURIComponent(product.name)}&price=${product.price}`, width: 1200, height: 630 }],
    },
  };
}

const WA_NUMBER = process.env.NEXT_PUBLIC_WHATSAPP ?? '573206876633';

export default async function ProductPage({ params }: Props) {
  const product = await storeApi.bySlug((await params).slug);
  if (!product || !product.is_published) {
    // Solo redirigimos (308) cuando el slug fue renombrado y hay un mapeo real
    // a un producto vivo (tabla catalog.slug_redirects). Si no existe ese mapeo,
    // el producto está oculto/eliminado y debe devolver un 404 real: redirigir
    // esas URLs muertas a una página de categoría genérica es un "soft redirect"
    // que Google no indexa ("Página con redirección" en Search Console) — un 404
    // limpio permite que Google desindexe la URL correctamente.
    const redir = await storeApi.slugRedirect((await params).slug);
    // permanente (308) y no temporal (307): el slug cambió para siempre, y con 307 Google
    // conserva la URL vieja en el índice en vez de pasarle su posición a la nueva.
    if (redir) permanentRedirect(`/producto/${redir}`);
    notFound();
  }

  const [ficha, related, pres] = await Promise.all([
    fichaGoogle(),
    storeApi.related(product.id, 4),
    storeApi.presentaciones(product.id),
  ]);

  // 26-dic-2026: Diego pidió que ninguna ficha sea de plantilla. La pregunta «¿Se consigue
  // en Pereira y Dosquebradas?» salía con la misma respuesta en 520 fichas; se cambia por
  // preguntas que se responden con las ventas reales de ESTE producto.
  const faqs = [
    ...(product.enriched_content?.faqs ?? []).filter(
      (f) => !/se consigue en pereira/i.test(f.pregunta),
    ),
    ...(pres?.recompra_dias
      ? [{
          pregunta: `¿Cada cuánto vuelven a comprar ${product.name}?`,
          respuesta: `Según las ventas de Bigotes y Paticas del último año, quienes lo compran seguido vuelven por él más o menos cada ${pres.recompra_dias} días. Te sirve para calcular cuándo pedir el siguiente y no quedarte sin él.`,
        }]
      : []),
    ...(pres?.comprado_con?.length
      ? [{
          pregunta: `¿Qué se lleva la gente junto con ${product.name}?`,
          respuesta: `En nuestra tienda, quienes compran ${product.name} suelen llevar también: ${pres.comprado_con.map((c) => c.name).join(', ')}.`,
        }]
      : []),
  ];

  const discount =
    product.compare_at_price && Number(product.compare_at_price) > Number(product.price)
      ? Math.round((1 - Number(product.price) / Number(product.compare_at_price)) * 100)
      : null;

  const allImages = [
    product.primary_image_url,
    ...(product.images ?? []),
  ].filter(Boolean) as string[];

  const waMsg = encodeURIComponent(
    `Hola! Me interesa el producto: ${product.name} (SKU: ${product.sku}). ¿Está disponible?`
  );

  return (
    <>
      <ProductSchema product={product} />
      <BreadcrumbSchema
        items={[
          { name: 'Inicio', url: 'https://bigotesypaticas.com' },
          ...(product.category
            ? [{ name: product.category.name, url: `https://bigotesypaticas.com/categorias/${product.category.slug}` }]
            : []),
          { name: product.name, url: `https://bigotesypaticas.com/producto/${product.slug}` },
        ]}
      />
      {faqs.length > 0 && <FAQPageSchema faqs={faqs} />}

      {/* Breadcrumbs */}
      <div className="container-wide py-4">
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground flex-wrap">
          <Link href="/" className="hover:text-brand-600 transition-colors">Inicio</Link>
          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />
          {product.category && (
            <>
              <Link
                href={`/categorias/${product.category.slug}`}
                className="hover:text-brand-600 transition-colors capitalize"
              >
                {product.category.name}
              </Link>
              <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />
            </>
          )}
          <span className="text-foreground font-medium line-clamp-1">{product.name}</span>
        </div>
      </div>

      {/* Main content */}
      <div className="container-wide pb-12">
        <div className="grid md:grid-cols-2 gap-8 lg:gap-10 xl:gap-16">

          {/* ── Imagen izquierda ── */}
          <div className="space-y-3">
            <div className="relative aspect-square rounded-3xl overflow-hidden bg-white border border-border shadow-sm">
              {allImages[0] ? (
                <Image
                  src={allImages[0]}
                  alt={product.name}
                  fill
                  priority
                  sizes="(max-width: 1024px) 90vw, 45vw"
                  className="object-contain p-6"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[9rem] bg-gradient-to-br from-orange-50 to-amber-50">
                  🐾
                </div>
              )}

              {/* Badges */}
              {discount && (
                <div className="absolute top-4 left-4 bg-brand-600 text-white text-sm font-bold px-3.5 py-1.5 rounded-2xl shadow-md">
                  -{discount}%
                </div>
              )}
              {!product.in_stock && (
                <div className="absolute inset-0 bg-white/70 backdrop-blur-[2px] flex items-center justify-center rounded-3xl">
                  <span className="text-red-600 font-bold text-xl bg-white rounded-2xl px-6 py-3 shadow-lg border border-red-100">
                    Agotado
                  </span>
                </div>
              )}
            </div>

            {/* Thumbnails */}
            {allImages.length > 1 && (
              <div className="grid grid-cols-4 gap-2.5">
                {allImages.slice(1, 5).map((img, i) => (
                  <div
                    key={i}
                    className="relative aspect-square rounded-2xl overflow-hidden border border-border bg-white"
                  >
                    <Image
                      src={img}
                      alt={`${product.name} ${i + 2}`}
                      fill
                      sizes="25vw"
                      className="object-contain p-2"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Panel de compra derecha ── */}
          <div className="space-y-5 md:pt-2">
            {/* Category pill */}
            {product.category && (
              <Link
                href={`/categorias/${product.category.slug}`}
                className="inline-block text-xs font-bold uppercase tracking-widest text-brand-600 bg-brand-50 px-3.5 py-1.5 rounded-full border border-brand-100 hover:bg-brand-100 transition-colors"
              >
                {product.category.name}
              </Link>
            )}

            {/* Nombre */}
            <h1 className="text-3xl md:text-4xl font-display font-extrabold leading-tight">
              {product.name}
            </h1>

            {/* SKU: los importados sin código propio traen un hash de 32 caracteres que no le dice nada a nadie */}
            {product.sku && !/^[0-9a-f]{32}$/i.test(product.sku) && (
              <p className="text-xs text-muted-foreground font-mono">SKU: {product.sku}</p>
            )}

            {/* Precio */}
            <div className="flex items-baseline gap-3 flex-wrap">
              <span className="text-4xl font-extrabold text-brand-600">
                {formatCurrency(product.price)}
              </span>
              {discount && product.compare_at_price && (
                <>
                  <span className="text-xl text-muted-foreground line-through">
                    {formatCurrency(product.compare_at_price)}
                  </span>
                  <span className="text-sm font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100">
                    Ahorra {discount}%
                  </span>
                </>
              )}
            </div>

            {pres?.precio_base && pres.base && (
              <p className="-mt-2 text-sm text-muted-foreground">
                {pres.contenido} · <span className="font-semibold text-foreground">{formatCurrency(pres.precio_base)}</span> por {pres.base === 'kg' ? 'kilo' : 'litro'}
              </p>
            )}

            {/* Stock */}
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                  product.in_stock ? 'bg-emerald-500 animate-pulse' : 'bg-red-400'
                }`}
              />
              <span
                className={`text-sm font-semibold ${
                  product.in_stock ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {product.in_stock
                  ? `Disponible · ${product.stock_qty} unidades`
                  : 'Agotado'}
              </span>
            </div>

            {/* Con datos de la tienda (19-dic-2026): lo que ninguna otra web puede decir de este producto */}
            {product.in_stock && (
              <p className="text-sm text-muted-foreground">
                📍 Recógelo hoy en nuestra tienda de <strong className="text-foreground">Samara Plaza Mall, Dosquebradas</strong>
                {' '}(lunes a sábado, 10:00 a 19:00) o pídelo a domicilio en Pereira y Dosquebradas. También enviamos a toda Colombia.
              </p>
            )}
            {pres?.ranking && (
              <Link
                href="/mas-vendidos"
                className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-200 px-3 py-1.5 text-sm text-amber-900 hover:bg-amber-100"
              >
                🏆 <span><strong>N.º {pres.ranking.puesto}</strong> en {pres.ranking.grupo.toLowerCase()} más comprados en nuestra tienda</span>
              </Link>
            )}
            {pres && pres.vendidos_12m >= 10 && (
              <p className="text-sm text-muted-foreground">
                🛍️ {pres.vendidos_12m} unidades vendidas en la tienda en el último año.
              </p>
            )}

            {pres && pres.presentaciones.length > 1 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold">Otras presentaciones</p>
                <div className="flex flex-wrap gap-2">
                  {pres.presentaciones.map((x) =>
                    x.actual ? (
                      <span key={x.slug} className="px-3 py-2 rounded-xl border-2 border-brand-600 bg-brand-50 text-sm">
                        <span className="font-bold">{x.contenido}</span>
                        {x.precio_base && pres.base && (
                          <span className="block text-xs text-muted-foreground">{formatCurrency(x.precio_base)}/{pres.base}</span>
                        )}
                      </span>
                    ) : (
                      <Link
                        key={x.slug}
                        href={`/producto/${x.slug}`}
                        className={`px-3 py-2 rounded-xl border border-border hover:border-brand-400 text-sm ${x.in_stock ? '' : 'opacity-60'}`}
                      >
                        <span className="font-bold">{x.contenido}</span>
                        {x.price ? <span className="ml-1">{formatCurrency(x.price)}</span> : null}
                        <span className="block text-xs text-muted-foreground">
                          {x.in_stock ? (x.precio_base && pres.base ? `${formatCurrency(x.precio_base)}/${pres.base}` : 'Disponible') : 'Agotado'}
                        </span>
                      </Link>
                    ),
                  )}
                </div>
              </div>
            )}

            {/* Short description */}
            {product.short_description && (
              <p className="text-muted-foreground leading-relaxed">{product.short_description}</p>
            )}

            {/* Out-of-stock banner */}
            {!product.in_stock && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <span className="text-2xl">📦</span>
                  <div>
                    <p className="font-semibold text-amber-900">Producto agotado temporalmente</p>
                    <p className="text-sm text-amber-700 mt-1">
                      No está en nuestro inventario actual, pero podemos conseguirlo.
                      Nuestro equipo se comunica contigo para coordinar disponibilidad y entrega.
                    </p>
                  </div>
                </div>
                <a
                  href={getOutOfStockWhatsAppUrl({
                    name: product.name,
                    brand: product.brand,
                    price: product.price,
                    slug: product.slug,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full py-3 rounded-xl
                             bg-green-500 hover:bg-green-600 text-white font-semibold text-sm transition-colors"
                >
                  <MessageCircle className="h-4 w-4" />
                  Solicitarlo por WhatsApp
                </a>
                {/* Quien llega desde Google a un agotado necesita el reemplazo que SÍ
                    puede comprar hoy (la API ya los ordena: misma especie, en stock primero). */}
                {related.some((r) => r.in_stock) && (
                  <div className="pt-1">
                    <p className="text-xs font-semibold text-amber-900 mb-2">Disponible hoy en lugar de este:</p>
                    <ul className="space-y-1.5">
                      {related.filter((r) => r.in_stock).slice(0, 2).map((r) => (
                        <li key={r.id}>
                          <Link
                            href={`/producto/${r.slug}`}
                            className="flex items-center justify-between gap-3 rounded-xl bg-white border border-amber-200 px-3 py-2 text-sm hover:border-amber-400 transition-colors"
                          >
                            <span className="font-medium text-foreground line-clamp-1">{r.name}</span>
                            <span className="font-bold text-brand-700 shrink-0">{formatCurrency(Number(r.price))}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <TrackView
              id={product.id}
              name={product.name}
              price={parseFloat(product.price)}
              category={product.category?.name}
              brand={product.brand?.name}
            />

            <FavoritoBoton
              conTexto
              producto={{ id: product.id, slug: product.slug, name: product.name, price: Number(product.price) || 0, image: product.primary_image_url }}
            />

            {/* Add to cart */}
            {product.in_stock ? (
              <AddToCart
                product={{
                  productId: product.id,
                  slug: product.slug,
                  name: product.name,
                  price: parseFloat(product.price),
                  image: product.primary_image_url,
                }}
              />
            ) : (
              <button
                disabled
                className="w-full py-3.5 rounded-2xl bg-gray-200 text-gray-400 font-bold cursor-not-allowed"
              >
                Agotado
              </button>
            )}

            {/* WhatsApp */}
            <a
              href={`https://wa.me/${WA_NUMBER}?text=${waMsg}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2.5 w-full py-3 rounded-2xl border-2 border-emerald-500 text-emerald-700 font-semibold hover:bg-emerald-50 transition-colors text-sm"
            >
              <MessageCircle className="h-4 w-4" />
              Consultar disponibilidad por WhatsApp
            </a>

            {product.in_stock && <EnvioCiudad productId={product.id} />}

            {/* ¿Llegamos a tu zona? — el comprobador de domicilio, en modal */}
            <ZonaModalButton />

            {/* Beneficios */}
            <div className="grid grid-cols-3 gap-3 pt-5 border-t border-border">
              <div className="flex flex-col items-center text-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 flex items-center justify-center">
                  <Truck className="h-5 w-5 text-teal-600" />
                </div>
                <span className="text-xs text-muted-foreground leading-tight">Entrega el mismo día</span>
              </div>
              <div className="flex flex-col items-center text-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 flex items-center justify-center">
                  <ShieldCheck className="h-5 w-5 text-teal-600" />
                </div>
                <span className="text-xs text-muted-foreground leading-tight">Compra segura</span>
              </div>
              <div className="flex flex-col items-center text-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 flex items-center justify-center">
                  <RefreshCw className="h-5 w-5 text-teal-600" />
                </div>
                <span className="text-xs text-muted-foreground leading-tight">Calidad garantizada</span>
              </div>
            </div>
          </div>
        </div>

        {/* ── Tabs ── */}
        <div className="mt-14 border-t border-border pt-2">
          <ProductTabs product={product} />
        </div>

        {/* ── Comparar (26-dic-2026): opciones parecidas EN STOCK, por precio por kilo ── */}
        {pres?.comparables && pres.comparables.length > 0 && pres.precio_base && pres.base && (
          <section className="mt-10 max-w-2xl">
            <h2 className="text-xl font-bold">Compara antes de llevarlo</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Opciones parecidas que tenemos hoy en la tienda, ordenadas por lo que cuesta cada {pres.base}.
            </p>
            <ul className="mt-4 divide-y divide-border rounded-2xl border border-border">
              {[
                { name: product.name, slug: product.slug, contenido: pres.contenido, precio_base: pres.precio_base, actual: true },
                ...pres.comparables.map((c) => ({ ...c, actual: false })),
              ]
                .sort((x, y) => x.precio_base - y.precio_base)
                .map((c) => (
                  <li key={c.slug} className={`flex items-center justify-between gap-4 px-4 py-3 text-sm ${c.actual ? 'bg-brand-50' : ''}`}>
                    {c.actual ? (
                      <span className="font-semibold">{c.name} <span className="text-xs font-normal text-muted-foreground">(este)</span></span>
                    ) : (
                      <Link href={`/producto/${c.slug}`} className="hover:text-brand-700 underline-offset-2 hover:underline">{c.name}</Link>
                    )}
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatCurrency(c.precio_base)}/{pres.base}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        )}

        {/* ── Se lleva junto (ventas reales de la tienda) ── */}
        {pres?.comprado_con && pres.comprado_con.length > 0 && (
          <section className="mt-10 max-w-2xl">
            <h2 className="text-xl font-bold">Quienes lo compran también llevan</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {pres.comprado_con.map((c) => (
                <Link key={c.slug} href={`/producto/${c.slug}`} className="px-3 py-2 rounded-xl border border-border hover:border-brand-400 text-sm">
                  {c.name}
                  {c.price ? <span className="ml-1 text-muted-foreground">{formatCurrency(c.price)}</span> : null}
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* ── FAQs ── */}
        {faqs.length > 0 && (
          <div className="mt-10 max-w-2xl">
            <ProductFAQ faqs={faqs} />
          </div>
        )}

        {/* ── Reseñas ── */}
        <div id="resenas" className="mt-14 scroll-mt-20 border-t border-border pt-2">
          <ProductReviews
            productId={product.id}
            initialRatingAvg={product.rating_avg ?? null}
            initialRatingCount={product.rating_count ?? 0}
            ficha={ficha}
          />
        </div>

        {/* ── Productos relacionados ── */}
        {related.length > 0 && (
          <div className="mt-16">
            <div className="mb-8">
              <p className="text-brand-600 font-semibold text-sm mb-1">Puede que también te guste</p>
              <h2 className="text-2xl md:text-3xl font-display font-extrabold">
                {product.in_stock ? 'Productos relacionados' : 'Alternativas disponibles'}
              </h2>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
              {related.map((p) => {
                const relDiscount =
                  p.compare_at_price && Number(p.compare_at_price) > Number(p.price)
                    ? Math.round((1 - Number(p.price) / Number(p.compare_at_price)) * 100)
                    : null;
                return (
                  <Link
                    key={p.id}
                    href={`/producto/${p.slug}`}
                    className="group rounded-3xl overflow-hidden border border-border bg-card transition-all hover:shadow-warm hover:-translate-y-1 duration-300"
                  >
                    <div className="aspect-square bg-white flex items-center justify-center relative p-3">
                      {p.primary_image_url ? (
                        <Image
                          src={p.primary_image_url}
                          alt={p.name}
                          fill
                          sizes="(max-width: 768px) 50vw, 25vw"
                          className="object-contain drop-shadow-sm group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="text-5xl group-hover:scale-110 transition-transform duration-300">🐾</div>
                      )}
                      {relDiscount && (
                        <div className="absolute top-2 right-2 text-xs font-bold px-2 py-0.5 rounded-full bg-brand-600 text-white">
                          -{relDiscount}%
                        </div>
                      )}
                    </div>
                    <div className="p-4">
                      <h3 className="font-semibold text-sm line-clamp-2 group-hover:text-brand-600 transition-colors">
                        {p.name}
                      </h3>
                      <div className="flex items-baseline gap-2 mt-2">
                        <span className="font-extrabold text-brand-600 text-sm">
                          {formatCurrency(p.price)}
                        </span>
                        {relDiscount && p.compare_at_price && (
                          <span className="text-xs text-muted-foreground line-through">
                            {formatCurrency(p.compare_at_price)}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Mobile sticky CTA — se muestra cuando el botón principal ya no es visible */}
      <StickyCTAMobile
        product={{
          productId: product.id,
          slug: product.slug,
          name: product.name,
          price: parseFloat(product.price),
          image: product.primary_image_url,
        }}
        inStock={product.in_stock}
      />
    </>
  );
}
