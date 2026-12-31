import { FavoritoBoton } from '@/components/catalog/FavoritoBoton';
import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, Truck, ShieldCheck, MessageCircle, FileCheck2, MapPin, PawPrint, Building2, Home, Mail } from 'lucide-react';

export const revalidate = 600; // 10 min

export const metadata: Metadata = {
  alternates: { canonical: 'https://bigotesypaticas.com' },
};
import { storeApi } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { HeroSection } from '@/components/HeroSection';
import { BannerAnioNuevo } from '@/components/home/BannerAnioNuevo';
import { VitrinaCategorias } from '@/components/home/VitrinaCategorias';
import { PortalCTA } from '@/components/PortalCTA';
import { PremiosInicio } from '@/components/home/PremiosInicio';
import { CommunityCTA } from '@/components/CommunityCTA';
import { NewsletterForm } from '@/components/NewsletterForm';
import { RealReviewsSection } from '@/components/reviews/RealReviewsSection';
import { StoreMapEmbed } from '@/components/maps/StoreMapEmbed';
import { BUSINESS_INFO } from '@/lib/business-info';
import { FollowUsSection } from '@/components/social/SocialLinks';

// Vitrina de categorías: cada una con su animal, su color y datos reales (conteo,
// productos y marcas que de verdad hay). Ver components/home/VitrinaCategorias.tsx.
const CATEGORIES = [
  { slug: 'perros',       name: 'Perros', bajada: 'Concentrado, antipulgas, snacks y accesorios', animal: '/vitrina/perro.webp',  fondo: 'from-amber-400 via-orange-500 to-orange-600', grande: true,  q: { species: 'perro' }, fotosQ: { species: 'perro', category_slug: 'alimento-seco' } },
  { slug: 'gatos',        name: 'Gatos',  bajada: 'Concentrado, arena, sachets y snacks',          animal: '/vitrina/gato.webp',   fondo: 'from-teal-400 via-teal-600 to-teal-800',     grande: true,  q: { species: 'gato' },  fotosQ: { species: 'gato', category_slug: 'alimento-seco' } },
  { slug: 'medicamentos', name: 'Salud',  bajada: 'Antipulgas, desparasitantes y medicamentos veterinarios', animal: '/vitrina/salud.webp', fondo: 'from-sky-400 via-blue-500 to-indigo-600', grande: false, q: { category_slug: 'medicamentos' } },
  { slug: 'snacks',       name: 'Snacks', bajada: 'Premios, sachets y caldos para consentir',     animal: '/vitrina/snacks.webp', fondo: 'from-rose-400 via-pink-500 to-fuchsia-600',  grande: false, altoMovil: 'h-[56%]', q: { category_slug: 'snacks' } },
] as const;

// Solo lo que es cierto y se puede comprobar (27-dic-2026): se quitaron "marcas
// seleccionadas por veterinarios" y "solo productos de la mejor calidad", que nadie
// podía verificar.
const VALUES = [
  { icon: Truck,         img: '/vitrina/domicilio.webp', fondo: 'from-teal-300 to-teal-600',       title: 'Domicilio propio',      desc: 'El mismo día en Pereira y Dosquebradas, gratis desde $30.000. Al resto de Colombia, por transportadora.', color: 'from-teal-500 to-teal-600'      },
  { icon: ShieldCheck,   img: '/vitrina/pago.webp',      fondo: 'from-emerald-300 to-emerald-600', title: 'Pago protegido',        desc: 'Pagas en línea con Bold, la pasarela colombiana, o directamente en la tienda.',       color: 'from-emerald-500 to-emerald-600' },
  { icon: MessageCircle, img: '/vitrina/asesoria.webp',  fondo: 'from-rose-300 to-rose-600',       title: 'Asesoría que responde', desc: 'Por edad, tamaño o condición: en la tienda, por WhatsApp o con Don Bigotes a cualquier hora.',             color: 'from-rose-500 to-rose-600'       },
  { icon: FileCheck2,    img: '/vitrina/fichas.webp',    fondo: 'from-amber-300 to-orange-500',    title: 'Fichas con fuente',     desc: 'Ingredientes, análisis garantizado y registro ICA tomados del fabricante, no inventados.',               color: 'from-amber-500 to-orange-500'    },
];

const MARQUEE_ITEMS = [
  'Domicilio gratis desde $30.000',
  '5,0 en Google',
  'Más de 650 productos publicados',
  'Entrega el mismo día en Pereira y Dosquebradas',
  '$5.000 de bienvenida al suscribirte',
  'Acumula puntos y reclama snacks gratis',
  'Carnet digital de tu mascota en el portal',
  'Peluquería: 10% menos reservando en línea',
  'Envíos a toda Colombia',
];

export default async function HomePage() {
  const [featured, adoptionListings, lostPets, foundAnimals, ...porCategoria] = await Promise.all([
    storeApi.featured(),
    storeApi.adoptionListings(),
    storeApi.lostPets(),
    storeApi.foundAnimals(),
    ...CATEGORIES.map((c) => storeApi.list({ ...c.q, per_page: 60 })),
  ]);
  // Perros y gatos se cuentan por especie, pero el abanico muestra concentrado
  // (si no, salían cajas de antibiótico encabezando "Perros").
  const fotosEspecie = await Promise.all(
    CATEGORIES.map((c) => ('fotosQ' in c ? storeApi.list({ ...c.fotosQ, per_page: 24 }) : null)),
  );
  // "Listos para llevar" solo muestra lo que hay en estante (en número par para
  // que la rejilla de 2 columnas no quede coja); si hubiera menos de 4, se
  // completa con el resto para no dejar la sección vacía.
  const enEstante = featured.filter((p) => p.in_stock);
  const destacados = enEstante.length >= 4
    ? enEstante.slice(0, Math.min(8, enEstante.length - (enEstante.length % 2)))
    : [...enEstante, ...featured.filter((p) => !p.in_stock)].slice(0, 8);
  const vitrina = CATEGORIES.map((c, i) => ({
    ...c,
    total: porCategoria[i]?.total ?? 0,
    fotos: ((fotosEspecie[i] ?? porCategoria[i])?.items ?? [])
      .filter((p) => p.primary_image_url && p.in_stock)
      .slice(0, 3)
      .map((p) => ({ src: p.primary_image_url as string, alt: p.name })),
    marcas: Array.from(new Set((porCategoria[i]?.items ?? [])
      .map((p) => p.brand?.name?.trim())
      .filter((m): m is string => !!m && m.toLowerCase() !== 'varios'))).slice(0, 12),
  }));

  return (
    <>
      {/* MARQUEE BANNER */}
      <div className="gradient-brand text-white py-2.5 overflow-hidden short:hidden">
        <div className="flex whitespace-nowrap animate-marquee">
          {[...MARQUEE_ITEMS, ...MARQUEE_ITEMS].map((item, i) => (
            <span key={i} className="mx-6 inline-flex shrink-0 items-center gap-6 text-sm font-medium">
              {item}
              <PawPrint className="h-3.5 w-3.5 text-amber-300" aria-hidden />
            </span>
          ))}
        </div>
      </div>

      <BannerAnioNuevo />

      {/* HERO — VIDEO */}
      <HeroSection />

      {/* FEATURED — Destacados */}
      {featured.length > 0 && (
        <section className="container-wide py-20 bg-paw-pattern">
          <div className="flex items-end justify-between mb-10">
            <div>
              <p className="text-brand-600 font-semibold text-sm mb-1">En estante ahora</p>
              <h2 className="text-3xl md:text-4xl font-display font-extrabold">Listos para llevar</h2>
              <p className="text-muted-foreground mt-2">Existencias reales de la tienda, con domicilio el mismo día</p>
            </div>
            <Link href="/categorias/todos" className="shrink-0 whitespace-nowrap text-sm font-semibold text-brand-600 hover:text-brand-500 flex items-center gap-1">
              Ver todo <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
            {/* Destacados = lo que hay para llevar hoy; lo agotado no se exhibe (27-dic-2026) */}
            {destacados.map((p) => (
              <div key={p.id} className="group relative h-full transition-transform duration-300 hover:-translate-y-2">
              <Link
                href={`/producto/${p.slug}`}
                className="block h-full rounded-3xl overflow-hidden border border-border bg-card transition-shadow duration-300 group-hover:shadow-warm"
              >
                <div className="aspect-square bg-white flex items-center justify-center overflow-hidden relative p-3">
                  {p.primary_image_url ? (
                    <Image
                      src={p.primary_image_url}
                      alt={p.name}
                      fill
                      sizes="(max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw"
                      className="object-contain transition-transform duration-500 group-hover:scale-110 drop-shadow-sm"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-6xl bg-gradient-to-br from-orange-50 to-amber-50">🐾</div>
                  )}
                  {!p.in_stock && (
                    <div className="absolute top-3 left-3 text-xs font-semibold px-2.5 py-1 rounded-full backdrop-blur-sm bg-gray-100/90 text-gray-500 border border-gray-200/60">
                      Sin stock
                    </div>
                  )}
                  <div className="absolute inset-x-3 bottom-3 hidden md:flex translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-300 items-center justify-center rounded-full bg-[#0d4a45]/90 py-2 backdrop-blur-sm">
                    <span className="text-white font-semibold text-sm">Ver producto</span>
                  </div>
                </div>
                <div className="p-4">
                  <h3 className="font-semibold text-sm line-clamp-2 group-hover:text-brand-600 transition-colors">
                    {p.name}
                  </h3>
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-lg font-extrabold text-brand-600">{formatCurrency(p.price)}</span>
                    {p.compare_at_price && (
                      <span className="text-xs text-muted-foreground line-through">
                        {formatCurrency(p.compare_at_price)}
                      </span>
                    )}
                  </div>
                </div>
              </Link>
                <FavoritoBoton
                  producto={{ id: p.id, slug: p.slug, name: p.name, price: Number(p.price) || 0, image: p.primary_image_url }}
                  className="absolute right-2 top-2"
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* PREMIOS — compra, acumula y reclama */}
      <PremiosInicio />

      {/* CATEGORIES — Compra por categoría */}
      <section className="container-wide py-20">
        <div className="flex items-end justify-between mb-4">
          <div>
            <p className="text-brand-600 font-semibold text-sm mb-1">Catálogo</p>
            <h2 className="text-3xl md:text-4xl font-display font-extrabold">¿Para quién compras hoy?</h2>
            <p className="text-muted-foreground mt-2">Cada producto con foto, precio y existencias al día</p>
          </div>
        </div>
        <VitrinaCategorias categorias={vitrina.map(({ q: _q, ...c }) => c)} />
      </section>

      {/* PORTAL CTA */}
      <PortalCTA />

      {/* COMMUNITY CTA — adopción, perdidos, encontrados */}
      <CommunityCTA
        adoptionCount={adoptionListings.length}
        lostCount={lostPets.length}
        foundCount={foundAnimals.length}
      />

      {/* REAL REVIEWS — Google Business Profile */}
      <RealReviewsSection />

      {/* VALUES */}
      <section className="container-wide py-20">
        <div className="text-center mb-12">
          <p className="text-brand-600 font-semibold text-sm mb-2">Lo que sí puedes comprobar</p>
          <h2 className="text-3xl md:text-4xl font-display font-extrabold">El estándar Bigotes y Paticas</h2>
        </div>
        {/* Cada promesa con su protagonista: el animal sale por encima de la franja de color */}
        <div className="grid grid-cols-1 gap-x-6 gap-y-20 pt-16 sm:grid-cols-2 lg:grid-cols-4">
          {VALUES.map((v) => {
            const Icon = v.icon;
            return (
              <div
                key={v.title}
                className="group relative rounded-[2rem] bg-card shadow-[0_18px_40px_-24px_rgba(0,0,0,.35)] ring-1 ring-black/5 transition-transform duration-500 ease-out hover:-translate-y-1.5"
              >
                <div className={`relative h-36 rounded-t-[2rem] bg-gradient-to-br ${v.fondo}`}>
                  <span aria-hidden className="absolute inset-0 rounded-t-[2rem] bg-paw-pattern opacity-20" />
                  <div className="absolute inset-x-0 bottom-0 h-[150%]" style={{ clipPath: 'inset(-30% 0 0 0)' }}>
                    <div className="vitrina-animal absolute inset-0">
                      <Image src={v.img} alt="" fill sizes="(min-width: 1024px) 22vw, (min-width: 640px) 45vw, 90vw" className="object-contain object-bottom drop-shadow-[0_14px_18px_rgba(0,0,0,.3)] transition-transform duration-500 ease-out group-hover:scale-[1.05]" style={{ transformOrigin: 'bottom center' }} />
                    </div>
                  </div>
                  <div className={`absolute -bottom-6 left-6 z-10 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${v.color} text-white shadow-lg ring-4 ring-card`}>
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
                <div className="px-6 pb-7 pt-10">
                  <h3 className="font-display font-bold text-lg mb-2">{v.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{v.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ZONAS DE COBERTURA */}
      <section className="container-wide py-20">
        <div className="text-center mb-10">
          <p className="text-brand-600 font-semibold text-sm mb-2">Cobertura de entrega</p>
          <h2 className="text-3xl md:text-4xl font-display font-extrabold">Atendemos en Pereira y Dosquebradas</h2>
          <p className="text-muted-foreground mt-3 max-w-xl mx-auto">
            Domicilio propio el mismo día en la zona urbana, gratis desde $30.000. ¿Vives en otra
            ciudad? Te lo enviamos por transportadora: cotizas y pagas el envío en el mismo pedido.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-2xl mx-auto">
          {[
            { ciudad: 'Pereira', barrios: 'Circunvalar, Cuba, Álamos, Centro, Pinares, Cerritos', Icono: Building2 },
            { ciudad: 'Dosquebradas', barrios: 'La Pradera, El Balso, Otún, Fermín López, Molinos', Icono: Home },
          ].map((z) => (
            <div key={z.ciudad} className="rounded-3xl border border-border bg-card p-7 flex gap-4 items-start">
              <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center text-white shrink-0">
                <z.Icono className="h-5 w-5" />
              </div>
              <div>
                <p className="font-display font-bold text-lg">{z.ciudad}</p>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{z.barrios} y más.</p>
              </div>
            </div>
          ))}
        </div>
        <div className="text-center mt-8">
          <a
            href="https://wa.me/573206876633?text=Hola!%20Quiero%20saber%20si%20hacen%20domicilio%20a%20mi%20zona"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#187f77] text-white font-semibold hover:bg-[#0d4a45] transition-colors"
          >
            <MapPin className="h-4 w-4" />
            Consultar cobertura por WhatsApp
          </a>
        </div>
      </section>

      {/* ENCUÉNTRANOS — Mapa Google Business */}
      <section className="container-wide py-20">
        <div className="rounded-[2.5rem] overflow-hidden border border-border bg-card shadow-sm">
          <div className="grid md:grid-cols-5">
            {/* Info lateral */}
            <div className="md:col-span-2 p-10 flex flex-col justify-center gap-6 bg-gradient-to-br from-teal-50 to-emerald-50 border-b md:border-b-0 md:border-r border-border">
              <div>
                <p className="text-brand-600 font-semibold text-sm mb-2 uppercase tracking-wider">Punto físico</p>
                <h2 className="text-3xl font-display font-extrabold mb-1">Encuéntranos</h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  Visítanos en el Samara Plaza Mall o haz tu pedido con domicilio — cubrimos toda la zona urbana de Pereira y Dosquebradas, y enviamos al resto de Colombia por transportadora.
                </p>
              </div>
              <ul className="space-y-3 text-sm">
                <li className="flex items-start gap-3">
                  <span className="text-xl shrink-0">📍</span>
                  <div>
                    <p className="font-semibold">{BUSINESS_INFO.address.streetAddress}</p>
                    <p className="text-muted-foreground">{BUSINESS_INFO.address.addressLocality}, {BUSINESS_INFO.address.addressRegion}</p>
                  </div>
                </li>
                <li className="flex items-center gap-3">
                  <span className="text-xl shrink-0">🕐</span>
                  <p>Lun–Sáb · 10:00 am – 7:00 pm</p>
                </li>
                <li className="flex items-center gap-3">
                  <span className="text-xl shrink-0">🛵</span>
                  <p>Domicilios el mismo día · Gratis desde $30.000</p>
                </li>
                <li className="flex items-center gap-3">
                  <span className="text-xl shrink-0">⭐</span>
                  <p className="font-semibold">5.0 en Google Business</p>
                </li>
              </ul>
              <div className="flex flex-col gap-3">
                <a
                  href="https://wa.me/573206876633?text=Hola!%20Quiero%20hacer%20un%20pedido"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-green-500 text-white font-semibold text-sm hover:bg-green-600 transition-colors"
                >
                  💬 Pedir por WhatsApp
                </a>
                <a
                  href="/contacto"
                  className="flex items-center justify-center gap-2 px-5 py-3 rounded-2xl border border-border bg-white text-sm font-semibold hover:bg-gray-50 transition-colors"
                >
                  <MapPin className="h-4 w-4" /> Ver cómo llegar
                </a>
              </div>
              {/* ENLACE A LA PÁGINA DE ZONAS, Y NO ES DECORATIVO.
                  La portada y /pereira-dosquebradas-mascotas se reparten la
                  búsqueda más importante del negocio: 546 impresiones entre 8
                  páginas en «tienda de mascotas dosquebradas» (Search Console, 90
                  días), con la ganadora atascada en el puesto 7,7 porque la fuerza
                  va dividida.
                  El texto de un enlace interno es de las señales más claras que
                  tiene Google para decidir qué página mostrar para una búsqueda.
                  Con este, la portada deja de competir y pasa a señalar: "para eso,
                  la buena es esta otra". Y al cliente le sirve igual, que es la
                  única razón por la que merece estar aquí. */}
              <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
                ¿Quieres saber si llegamos a tu barrio? Mira nuestra{' '}
                <Link
                  href="/pereira-dosquebradas-mascotas"
                  className="font-semibold text-brand-600 underline underline-offset-2 hover:text-brand-500"
                >
                  tienda de mascotas en Pereira y Dosquebradas
                </Link>{' '}
                con las zonas de domicilio y los tiempos de entrega.
              </p>
            </div>
            {/* Mapa */}
            <div className="md:col-span-3">
              <StoreMapEmbed height={460} zoom={17} className="rounded-none border-0" />
            </div>
          </div>
        </div>
      </section>

      {/* REDES: la misma tienda en todos los canales */}
      <FollowUsSection />

      {/* CTA NEWSLETTER — el cachorro trae el sobre: lo que le llega al correo */}
      <section className="container-wide pb-16 pt-28">
        <div className="relative rounded-[2.5rem] gradient-brand text-white shadow-glow">
          <span aria-hidden className="absolute inset-0 rounded-[2.5rem] bg-paw-pattern opacity-25" />
          <div className="relative grid items-stretch md:grid-cols-[1.3fr_1fr]">
            <div className="p-8 pb-10 text-center md:p-14 md:text-left">
              <p className="mb-3 inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-widest text-white/80">
                <Mail className="h-4 w-4" /> Club Bigotes y Paticas
              </p>
              <h2 className="mb-4 text-3xl font-display font-extrabold md:text-5xl">
                $5.000 para la primera compra
              </h2>
              <p className="mx-auto mb-8 max-w-xl text-lg text-white/85 md:mx-0">
                Suscríbete y te llega el código de bienvenida al correo: $5.000 en tu primera compra desde $30.000, más consejos de cuidado para tu mascota.
              </p>
              <NewsletterForm />
            </div>
            <div className="relative order-first h-56 md:order-none md:h-full md:min-h-[360px]">
              <div className="absolute inset-x-0 bottom-0 h-[125%] md:h-[118%]" style={{ clipPath: 'inset(-30% 0 0 0 round 0 0 2.5rem 2.5rem)' }}>
                <div className="vitrina-animal absolute inset-0">
                  <Image src="/vitrina/correo.webp" alt="" fill sizes="(min-width: 768px) 40vw, 80vw" className="object-contain object-bottom drop-shadow-[0_20px_25px_rgba(0,0,0,.3)]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
