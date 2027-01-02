import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { BreadcrumbSchema } from '@/components/seo/JsonLd';
import { Descargar } from '@/components/app/Descargar';
import { Escena } from '@/components/app/Escena';
import { Movil } from '@/components/app/Movil';
import { APP_STORE_ID, APP_STORE_URL } from '@/lib/app-iphone';

// bigotesypaticas.com/app (1-ene-2027): el enlace único para difundir la app. La promesa es
// pedir rápido lo de siempre; `c` dice de qué canal viene la visita.
type Props = { searchParams: Promise<{ c?: string | string[] }> };

const URL_APP = 'https://bigotesypaticas.com/app';
const TITULO = 'Su comida, en dos toques';
const DESCRIPCION =
  'La app de Bigotes y Paticas recuerda qué le compras a tu perro o a tu gato, a dónde lo llevas y cómo pagas. Domicilio gratis en Pereira y Dosquebradas, y envío a otras ciudades de Colombia.';
const IMAGEN = { url: `${URL_APP}/og.jpg`, width: 1200, height: 630, alt: 'Un perro y un gato miran la app de Bigotes y Paticas' };

export const metadata: Metadata = {
  title: 'App para pedir la comida de tu mascota',
  description: DESCRIPCION,
  alternates: { canonical: URL_APP },
  openGraph: { type: 'website', locale: 'es_CO', siteName: 'Bigotes y Paticas', url: URL_APP, title: TITULO, description: DESCRIPCION, images: [IMAGEN] },
  twitter: { card: 'summary_large_image', title: TITULO, description: DESCRIPCION, images: [IMAGEN.url] },
};

const FICHA = {
  '@context': 'https://schema.org',
  '@type': 'MobileApplication',
  name: 'Bigotes y Paticas: Mascotas',
  operatingSystem: 'iOS 17.0',
  applicationCategory: 'ShoppingApplication',
  description: DESCRIPCION,
  url: URL_APP,
  installUrl: APP_STORE_URL,
  identifier: APP_STORE_ID,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'COP' },
  publisher: { '@type': 'Organization', '@id': 'https://bigotesypaticas.com/#organization', name: 'Bigotes y Paticas', url: 'https://bigotesypaticas.com' },
};

const H2 = 'font-display text-4xl font-extrabold leading-[1.05] tracking-tight [text-wrap:balance] md:text-6xl';

export default async function AppPage({ searchParams }: Props) {
  const { c } = await searchParams;
  const canal = typeof c === 'string' ? c.replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || 'directo' : 'directo';
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(FICHA) }} />
      <BreadcrumbSchema items={[{ name: 'Inicio', url: 'https://bigotesypaticas.com' }, { name: 'App', url: URL_APP }]} />

      <section className="escena-cielo overflow-hidden text-white">
        <div className="container-wide relative z-10 flex flex-col items-center pt-10 text-center md:pt-14">
          <h1 className="font-display text-[3.1rem] font-extrabold leading-[.98] tracking-[-0.035em] [text-wrap:balance] md:text-[5.5rem]">Su comida, en dos toques</h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-white/90 [text-wrap:balance] md:text-xl">
            La app recuerda qué le compras, a dónde lo llevas y cómo pagas. Tú solo confirmas.
          </p>
          <div className="mt-7"><Descargar lugar={`app_arriba_${canal}`} oscuro /></div>
        </div>
        <div className="md:-mt-6"><Escena priority /></div>
      </section>

      <section className="container-wide py-16 md:py-28">
        <h2 className={`${H2} max-w-3xl text-[#0d4a45]`}>Lo de siempre ya está listo cuando abres</h2>
        <div className="mt-10 grid gap-14 md:mt-16 md:grid-cols-2 md:gap-10">
          {[
            { src: '/app/inicio.webp', alt: 'Pantalla de inicio con el botón Pedir ahora', t: 'Toque uno: «Pedir ahora»', d: 'Arriba sale lo que sueles comprar, con la cantidad de la última vez y los días que han pasado.' },
            { src: '/app/pedido.webp', alt: 'Pantalla para confirmar el pedido con la dirección ya puesta', t: 'Toque dos: «Confirmar pedido»', d: 'Desde tu segundo pedido, la dirección y la forma de pago ya vienen puestas. Revisas y listo.' },
          ].map((p) => (
            <figure key={p.src} className="flex flex-col-reverse gap-8 md:flex-col">
              <div className="flex h-[380px] items-end overflow-hidden rounded-[2rem] bg-[#FBB03F] px-[14%] md:h-[600px] md:px-[16%]">
                {/* Anclado abajo: lo que importa de cada pantalla es su botón. */}
                <Movil src={p.src} alt={p.alt} sizes="(max-width: 768px) 65vw, 400px" className="-mb-6 w-full" />
              </div>
              <figcaption>
                <h3 className="font-display text-2xl font-extrabold tracking-tight text-[#0d4a45]">{p.t}</h3>
                <p className="mt-2 max-w-md text-lg leading-relaxed text-gray-700">{p.d}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="overflow-hidden bg-[#0d4a45] text-white">
        <div className="container-wide grid gap-10 pt-16 md:grid-cols-[1.15fr_1fr] md:gap-16 md:pt-24">
          <div className="md:pb-24">
            <h2 className={H2}>Don Bigotes ya conoce a tu mascota</h2>
            <p className="mt-6 max-w-lg text-lg leading-relaxed text-white/90">
              Es nuestro asesor dentro de la app. Lee la ficha de tu mascota y lo que has comprado, y con eso te responde en segundos.
            </p>
            <ul className="mt-8 max-w-lg divide-y divide-white/15 font-display text-xl font-bold md:text-2xl">
              {['«¿Cuánto le doy al día?»', '«¿Qué antipulgas le sirve por su peso?»', '«Mándame lo de siempre»'].map((t) => <li key={t} className="py-4">{t}</li>)}
            </ul>
            <p className="mt-6 max-w-lg text-sm leading-relaxed text-white/80">Es un asistente virtual. En temas de salud, la última palabra la tiene tu veterinario.</p>
          </div>
          <div className="relative mx-auto h-[440px] w-full max-w-[420px] md:h-auto md:min-h-[560px]">
            <Movil src="/app/chat.webp" alt="Conversación con Don Bigotes en la app" sizes="330px" className="absolute left-[6%] top-0 w-[74%]" />
            <Image src="/don-bigotes.webp" alt="Don Bigotes, el gato asesor" width={320} height={320} sizes="240px" className="absolute -bottom-3 -right-2 h-auto w-[56%] drop-shadow-[0_18px_24px_rgba(0,0,0,.45)]" />
          </div>
        </div>
      </section>

      <section className="bg-[#f08a12]">
        <div className="mx-auto grid max-w-[1500px] items-center md:grid-cols-2">
          <Image src="/app/envio.webp" alt="Un gato asoma de una caja de envío junto a un beagle" width={1024} height={1024} sizes="(max-width: 768px) 100vw, 750px" className="h-auto w-full" />
          <div className="px-5 pb-16 pt-8 text-[#3a1d00] md:px-14 md:py-20">
            <h2 className={H2}>Alimento premium, a donde viva tu mascota</h2>
            <p className="mt-6 max-w-lg text-lg font-medium leading-relaxed">
              Royal Canin, Hill&apos;s y Pro Plan, con sus dietas veterinarias. En Pereira y Dosquebradas el domicilio es gratis.
            </p>
            <p className="mt-4 max-w-lg text-lg font-medium leading-relaxed">
              ¿Otra ciudad? Escoges la transportadora, ves cuánto cuesta el envío antes de pagar y le sigues el rastro al paquete desde la app.
            </p>
            <Link href="/categorias/alimento-seco" className="mt-7 inline-flex min-h-12 items-center rounded-full bg-[#0d4a45] px-6 font-semibold text-white transition-colors hover:bg-[#0a3a36]">Ver el alimento</Link>
          </div>
        </div>
      </section>

      <section className="container-wide grid items-center gap-10 py-16 md:grid-cols-2 md:gap-16 md:py-28">
        <div>
          <h2 className={`${H2} text-[#0d4a45]`}>Menos vueltas, más mimos</h2>
          <p className="mt-6 max-w-lg text-lg leading-relaxed text-gray-700">
            También apartas su baño con 10&nbsp;% de descuento y cada $1.000 de compra suma un punto.{' '}
            <Link href="/premios" className="font-semibold text-[#187f77] underline underline-offset-4">Mira qué snacks se reclaman hoy</Link>.
          </p>
          <div className="mt-8"><Descargar lugar={`app_abajo_${canal}`} /></div>
        </div>
        <Image src="/app/mano.webp" alt="Una mano le rasca el cachete a un gato frente a su plato lleno" width={896} height={1120} sizes="(max-width: 768px) 100vw, 560px" className="h-auto w-full rounded-[2rem]" />
      </section>
    </>
  );
}
