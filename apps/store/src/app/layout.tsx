import type { Metadata } from 'next';
import { Inter, Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { HuellasFondo } from '@/components/brand/HuellasFondo';
import { CintaTemporada } from '@/components/brand/CintaTemporada';
import { DecoracionHalloween } from '@/components/brand/DecoracionHalloween';
import { OrganizationSchema, LocalBusinessSchema } from '@/components/seo/JsonLd';
import { GoogleAnalytics } from '@/components/analytics/GoogleAnalytics';
import { MetaPixel } from '@/components/analytics/MetaPixel';
import { GoogleReviewPrompt } from '@/components/reviews/GoogleReviewPrompt';
import { WhatsAppFloat } from '@/components/widgets/WhatsAppFloat';
import { DonBigotes } from '@/components/widgets/DonBigotes';
import { APP_STORE_ID } from '@/lib/app-iphone';
import { PWAInstallBanner } from '@/components/widgets/PWAInstallBanner';

const inter = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
  weight: ['500', '600', '700', '800'],
});
// solo para SKU y guías de envío, nunca en la primera pantalla: sin precarga, para
// que no compita con la imagen principal (24-oct-2026)
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap', preload: false });

// Tope para toda la web: sin esto las páginas fijas (/nosotros, /peluqueria, /contacto…) salían con
// un año de caché y Cloudflare seguía mostrando la versión vieja días después de publicar.
export const revalidate = 3600;

export const metadata: Metadata = {
  metadataBase: new URL('https://bigotesypaticas.com'),
  title: {
    // 19-sep-2026, Search Console (28 días): la búsqueda con más impresiones es
    // "tienda de mascotas pereira" (216) y luego "tienda de mascotas dosquebradas"
    // (131), y el título decía "Pet Shop". Solo el 5 % hacía clic. La frase que la
    // gente escribe va PRIMERO; "pet shop" se queda porque también se busca.
    // 22-sep-2026, CANIBALIZACION: la portada y /pereira-dosquebradas-mascotas
    // tenian titulos casi identicos y peleaban por la MISMA busqueda (413
    // impresiones repartidas 211/202 en "tienda de mascotas dosquebradas").
    // Google reparte la autoridad y no sube ninguna. La landing GANA lo
    // geografico (324 impresiones contra 23 en "tienda de mascotas pereira"),
    // asi que se le deja esa consulta a ella y la portada se queda con la
    // marca y el producto, que es lo que de verdad aterriza aqui
    // ("bigotes y patitas" puesto 2,7).
    // 7-nov-2026, Search Console (90 días): la portada YA compite por «tienda de mascotas
    // dosquebradas» (317 impresiones, 9 clics, puesto 7,4) contra /pereira-dosquebradas-
    // mascotas (327 / 8). Como la tienda está físicamente en Dosquebradas, la portada se
    // queda con Dosquebradas y la landing con Pereira + pet shop: una búsqueda, una página.
    default: 'Tienda de Mascotas en Dosquebradas · Domicilio Hoy | Bigotes y Paticas',
    // 22-sep-2026: la plantilla sumaba 31 caracteres a CADA titulo y Google corta
    // hacia los 60: el nombre de la pagina se perdia. "Pet Shop" sobra aqui,
    // ya va en los titulos que lo necesitan.
    template: '%s | Bigotes y Paticas',
  },
  // ≤155 caracteres: la anterior medía 206 y Google la cortaba a media frase.
  description:
    'Tienda de mascotas con domicilio el mismo día en Pereira y Dosquebradas y envíos a toda Colombia. Concentrado, accesorios y medicamentos. Gratis desde $30.000.',
  keywords: [
    'pet shop Pereira', 'pet shop Dosquebradas', 'petshop Pereira', 'petshop Dosquebradas',
    'domicilio pet shop Pereira', 'pet shop domicilio', 'petshop domicilio Risaralda',
    'tienda mascotas Pereira', 'tienda mascotas Dosquebradas',
    'mascotas Pereira', 'domicilio mascotas Risaralda',
    'concentrado perro Pereira', 'comida gato Dosquebradas',
    'Hills Pereira', 'Royal Canin Dosquebradas', 'Pro Plan Pereira',
    'accesorios mascotas Pereira', 'medicamentos veterinarios Dosquebradas',
    'veterinaria Pereira', 'concentrado gato Pereira', 'snacks perro Dosquebradas',
  ],
  authors: [{ name: 'Bigotes y Paticas' }],
  creator: 'Bigotes y Paticas',
  publisher: 'Bigotes y Paticas',
  formatDetection: { telephone: false, email: false, address: false },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48 32x32 16x16' },
      { url: '/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      // 22-sep-2026: /icon.svg pesaba 2,07 MB y lo bajaba CADA visitante. No era
      // un SVG: era un PNG de 1024x1024 incrustado en base64 (con metadatos
      // C2PA) dentro de una envoltura <svg>. Saturaba la conexion movil justo
      // en la ventana del LCP: 11,2 s de los 14,3 s eran render delay.
      // Los PNG de arriba ya cubren todos los tamanos.
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
    shortcut: ['/favicon.ico'],
  },
  manifest: '/site.webmanifest',
  // Safari en iPhone muestra arriba la franja de Apple para bajar (o abrir) la app.
  itunes: { appId: APP_STORE_ID },
  openGraph: {
    type: 'website',
    locale: 'es_CO',
    url: 'https://bigotesypaticas.com',
    siteName: 'Bigotes y Paticas',
    title: 'Bigotes y Paticas — Pet Shop Pereira y Dosquebradas con domicilio',
    description: 'Pet shop con domicilio en Pereira y Dosquebradas y envíos a toda Colombia. Más de 500 productos para mascotas. Envío gratis desde $30.000.',
    images: [{
      url: 'https://bigotesypaticas.com/opengraph-image.png',
      width: 1200,
      height: 630,
      alt: 'Bigotes y Paticas — Tienda de mascotas en Pereira y Dosquebradas',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Bigotes y Paticas — Pet Shop Pereira y Dosquebradas',
    description: 'Pet shop con domicilio en Pereira y Dosquebradas. Más de 500 productos. Entrega el mismo día y envíos a toda Colombia.',
    images: ['https://bigotesypaticas.com/opengraph-image.png'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  // (el feed y llms.txt van como <link> en el <head> de abajo: cada página define sus
  // propios `alternates` para la canónica y eso REEMPLAZA los del layout; aquí nunca salían)
  verification: {
    google: 'Eh5nbpTENsmdblrIL4_gERvjZCRbJtldy266FQVYqLo',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <link rel="alternate" type="application/rss+xml" href="/feed.xml" title="Blog Bigotes y Paticas" />
        {/* los datos de la tienda para asistentes de IA (ChatGPT, Perplexity, Claude…) */}
        <link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt" />
      </head>
      <body className={`${inter.variable} ${jakarta.variable} ${mono.variable} font-sans`}>
        <GoogleAnalytics />
        <MetaPixel />
        <OrganizationSchema />
        <LocalBusinessSchema />
        <HuellasFondo />
        <DecoracionHalloween />
        <Providers>
          <CintaTemporada />
          <Header />
          <main className="min-h-[calc(100vh-4rem-1px)]">{children}</main>
          <Footer />
          <GoogleReviewPrompt />
          <WhatsAppFloat />
          <DonBigotes />
          <PWAInstallBanner />
        </Providers>
      </body>
    </html>
  );
}
