import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, Truck, ShieldCheck, Heart, Sparkles, MapPin } from 'lucide-react';

export const revalidate = 600; // 10 min

export const metadata: Metadata = {
  alternates: { canonical: 'https://bigotesypaticas.com' },
};
import { storeApi } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { HeroSection } from '@/components/HeroSection';
import { PortalCTA } from '@/components/PortalCTA';
import { CommunityCTA } from '@/components/CommunityCTA';
import { NewsletterForm } from '@/components/NewsletterForm';
import { RealReviewsSection } from '@/components/reviews/RealReviewsSection';
import { StoreMapEmbed } from '@/components/maps/StoreMapEmbed';
import { BUSINESS_INFO } from '@/lib/business-info';
import { FollowUsSection } from '@/components/social/SocialLinks';

const CATEGORIES = [
  { slug: 'perros',     name: 'Perros',     emoji: '🐕', tone: 'from-orange-100 to-amber-50', accent: 'text-orange-700' },
  { slug: 'gatos',      name: 'Gatos',      emoji: '🐈', tone: 'from-brand-100 to-orange-50', accent: 'text-brand-700' },
  { slug: 'accesorios', name: 'Accesorios', emoji: '🎀', tone: 'from-rose-100 to-pink-50',    accent: 'text-rose-700'  },
  { slug: 'snacks',     name: 'Snacks',     emoji: '🦴', tone: 'from-amber-100 to-yellow-50', accent: 'text-amber-700' },
];

const VALUES = [
  { icon: Truck,       title: 'Envío rápido',      desc: 'El mismo día en Pereira y Dosquebradas · a toda Colombia por transportadora', color: 'from-teal-500 to-teal-600'      },
  { icon: ShieldCheck, title: 'Compra segura',      desc: 'Pagos protegidos y garantía de calidad',       color: 'from-emerald-500 to-emerald-600' },
  { icon: Heart,       title: 'Curado con cariño', desc: 'Marcas seleccionadas por veterinarios',         color: 'from-rose-500 to-rose-600'       },
  { icon: Sparkles,    title: 'Premium siempre',   desc: 'Solo productos de la mejor calidad',            color: 'from-amber-500 to-orange-500'    },
];


const MARQUEE_ITEMS = [
  '🐾 Envío gratis desde $30.000',
  '⭐ 4.9 en satisfacción',
  '🐕 +500 productos',
  '🚚 Entrega el mismo día',
  '🎁 10% en tu primera compra',
  '💉 Carnet digital gratis',
  '📦 Pereira y Dosquebradas',
  '🚚 Envíos a toda Colombia',
];

export default async function HomePage() {
  const [featured, adoptionListings, lostPets, foundAnimals] = await Promise.all([
    storeApi.featured(),
    storeApi.adoptionListings(),
    storeApi.lostPets(),
    storeApi.foundAnimals(),
  ]);

  return (
    <>
      {/* MARQUEE BANNER */}
      <div className="gradient-brand text-white py-2.5 overflow-hidden short:hidden">
        <div className="flex whitespace-nowrap animate-marquee">
          {[...MARQUEE_ITEMS, ...MARQUEE_ITEMS].map((item, i) => (
            <span key={i} className="mx-8 text-sm font-medium shrink-0">{item}</span>
          ))}
        </div>
      </div>

      {/* HERO — VIDEO */}
      <HeroSection />

      {/* FEATURED — Destacados */}
      {featured.length > 0 && (
        <section className="container-wide py-20 bg-paw-pattern">
          <div className="flex items-end justify-between mb-10">
            <div>
              <p className="text-brand-600 font-semibold text-sm mb-1">Más vendidos</p>
              <h2 className="text-3xl md:text-4xl font-display font-extrabold">Destacados</h2>
              <p className="text-muted-foreground mt-2">Los favoritos de nuestra comunidad</p>
            </div>
            <Link href="/categorias/todos" className="shrink-0 whitespace-nowrap text-sm font-semibold text-brand-600 hover:text-brand-500 flex items-center gap-1">
              Ver todo <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
            {/* Destacados = lo que hay para llevar hoy; lo agotado no se exhibe (27-dic-2026) */}
            {[...featured.filter((p) => p.in_stock), ...featured.filter((p) => !p.in_stock)].slice(0, 8).map((p) => (
              <Link
                key={p.id}
                href={`/producto/${p.slug}`}
                className="group rounded-3xl overflow-hidden border border-border bg-card transition-all hover:shadow-warm hover:-translate-y-2 duration-300"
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
            ))}
          </div>
        </section>
      )}

      {/* CATEGORIES — Compra por categoría */}
      <section className="container-wide py-20">
        <div className="flex items-end justify-between mb-10">
          <div>
            <p className="text-brand-600 font-semibold text-sm mb-1">Explora nuestro catálogo</p>
            <h2 className="text-3xl md:text-4xl font-display font-extrabold">Compra por categoría</h2>
            <p className="text-muted-foreground mt-2">Encuentra justo lo que tu mascota necesita</p>
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
          {CATEGORIES.map((cat) => (
            <Link
              key={cat.slug}
              href={`/categorias/${cat.slug}`}
              className={`group relative overflow-hidden rounded-3xl bg-gradient-to-br ${cat.tone} p-6 aspect-[4/5] flex flex-col justify-between transition-all hover:shadow-warm hover:-translate-y-2 border border-white/60`}
            >
              <div className="text-8xl transition-transform group-hover:scale-110 group-hover:rotate-6 duration-300">
                {cat.emoji}
              </div>
              <div>
                <h3 className={`text-2xl font-display font-extrabold ${cat.accent}`}>{cat.name}</h3>
                <div className={`flex items-center gap-1 text-sm font-medium ${cat.accent} opacity-70 group-hover:opacity-100 group-hover:gap-2 transition-all`}>
                  Ver productos <ArrowRight className="h-3 w-3" />
                </div>
              </div>
            </Link>
          ))}
        </div>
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
          <p className="text-brand-600 font-semibold text-sm mb-2">¿Por qué elegirnos?</p>
          <h2 className="text-3xl md:text-4xl font-display font-extrabold">El estándar Bigotes y Paticas</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {VALUES.map((v) => {
            const Icon = v.icon;
            return (
              <div
                key={v.title}
                className="group rounded-3xl border border-border bg-card p-6 transition-all hover:shadow-warm hover:-translate-y-1 duration-300"
              >
                <div className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${v.color} flex items-center justify-center text-white mb-5 transition-transform group-hover:scale-110 duration-300 shadow-md`}>
                  <Icon className="h-6 w-6" />
                </div>
                <h3 className="font-display font-bold text-lg mb-2">{v.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{v.desc}</p>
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
            { ciudad: 'Pereira', barrios: 'Circunvalar, Cuba, Álamos, Centro, Pinares, Cerritos', emoji: '🏙️' },
            { ciudad: 'Dosquebradas', barrios: 'La Pradera, El Balso, Otún, Fermín López, Molinos', emoji: '🏘️' },
          ].map((z) => (
            <div key={z.ciudad} className="rounded-3xl border border-border bg-card p-7 flex gap-4 items-start">
              <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center text-2xl shrink-0">
                {z.emoji}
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

      {/* CTA NEWSLETTER */}
      <section className="container-wide py-16">
        <div className="rounded-[2.5rem] gradient-brand text-white p-12 md:p-16 text-center shadow-glow relative overflow-hidden bg-paw-pattern">
          <div className="absolute inset-0 opacity-10 text-[200px] flex items-center justify-around pointer-events-none select-none leading-none">
            🐾🐕🐈🦴
          </div>
          <div className="relative">
            <p className="text-white/80 text-sm font-semibold mb-3 uppercase tracking-widest">Club de mascotas felices</p>
            <h2 className="text-3xl md:text-5xl font-display font-extrabold mb-4">
              Únete al club Bigotes y Paticas
            </h2>
            <p className="text-white/85 text-lg max-w-xl mx-auto mb-8">
              Suscríbete y recibe 10% de descuento en tu primera compra + tips de cuidado para tu mascota.
            </p>
            <NewsletterForm />
          </div>
        </div>
      </section>
    </>
  );
}
