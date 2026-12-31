'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState, useEffect } from 'react';
import { ArrowRight, Star, Truck, VolumeX, Volume2, MapPin, MessageCircle, Gift, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { esAnioNuevo } from '@/lib/temporada';

const CDN = 'https://catalogo-ferreinox.nyc3.cdn.digitaloceanspaces.com/bigotesypaticas/branding';
const VIDEO_MP4  = process.env.NEXT_PUBLIC_HERO_VIDEO_MP4  ?? `${CDN}/login-bg.mp4`;
const VIDEO_WEBM = process.env.NEXT_PUBLIC_HERO_VIDEO_WEBM ?? `${CDN}/login-bg.webm`;
const VIDEO_POSTER = process.env.NEXT_PUBLIC_HERO_VIDEO_POSTER ?? `${CDN}/login-poster.jpg`;

type EstadoServicio = { is_delivery_day: boolean; is_delivery_hour: boolean; next_delivery_window: string };
type Perdida = { id: string; pet_name: string; species: string; color?: string | null; photos?: string[]; resolved?: boolean };

export function HeroSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [rating, setRating] = useState<number | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [enableVideo, setEnableVideo] = useState(false);
  const [resenas, setResenas] = useState<number | null>(null);
  const [estado, setEstado] = useState<EstadoServicio | null>(null);
  const [perdidas, setPerdidas] = useState<Perdida[]>([]);
  // Año Nuevo: la foto reemplaza al video en la misma portada (nunca los dos a la vez).
  // Se quita sola el 16-ene-2027 y vuelve la portada de siempre.
  const [anioNuevo, setAnioNuevo] = useState(() => esAnioNuevo(new Date()));
  useEffect(() => setAnioNuevo(esAnioNuevo(new Date())), []);

  // Todo lo que dice la portada sale de la API en vivo: calificación y número de
  // reseñas de Google, si hoy se despacha o cuándo es el próximo despacho, y las
  // mascotas perdidas que la comunidad está buscando. Nada escrito a mano que
  // pueda quedar desactualizado.
  useEffect(() => {
    fetch('/api/v1/public/gbp-reviews?limit=1')
      .then((r) => r.json())
      .then((d) => {
        if (d?.aggregate?.avg) setRating(d.aggregate.avg);
        if (d?.aggregate?.count) setResenas(d.aggregate.count);
      })
      .catch(() => null);
    fetch('/api/v1/portal/service-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && typeof d.is_delivery_day === 'boolean') setEstado(d); })
      .catch(() => null);
    fetch('/api/v1/public/community/lost')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (Array.isArray(d)) setPerdidas(d.filter((x: Perdida) => !x.resolved)); })
      .catch(() => null);
  }, []);

  const despachandoHoy = !!estado && estado.is_delivery_day && estado.is_delivery_hour;
  const buscada = perdidas.find((p) => p.photos?.length);

  useEffect(() => {
    // El video de fondo (~1-2.7 MB) es el LCP más pesado del sitio y en 4G lento
    // (throttling de Lighthouse mobile) compite por ancho de banda justo en la
    // ventana crítica de LCP. La imagen del poster ya se sirve optimizada por
    // next/image y cubre el LCP en todos los dispositivos; el video solo se
    // monta después, en cliente, en pantallas grandes con buena conexión.
    if (anioNuevo) return;
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData) return;
    if (conn?.effectiveType && ['slow-2g', '2g'].includes(conn.effectiveType)) return;
    const mq = window.matchMedia('(min-width: 768px)');
    setEnableVideo(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setEnableVideo(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [anioNuevo]);

  // Piezas que comparten la portada de siempre y la de Año Nuevo.
  // Estado del domicilio EN VIVO (antes: "✨ Nueva temporada", genérico).
  const estadoEnVivo = estado && (
    <Link
      href="/domicilio-mascotas"
      className="group inline-flex items-center gap-2.5 rounded-full border border-white/20 bg-white/10 py-2 pl-3 pr-4 text-xs font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
    >
      <span className="relative flex h-2.5 w-2.5">
        {despachandoHoy && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:hidden" />}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${despachandoHoy ? 'bg-emerald-400' : 'bg-amber-300'}`} />
      </span>
      {despachandoHoy
        ? 'Despachando ahora · pide y te llega hoy'
        : `Próximo despacho: ${estado.next_delivery_window}`}
    </Link>
  );

  const botones = (
    <div className="flex flex-wrap gap-3 pt-1">
      <Link href="/categorias/perros">
        <Button size="lg" className="!bg-none !bg-white text-teal-800 hover:!bg-white/90 shadow-xl font-bold text-sm">
          Comprar ahora <ArrowRight className="h-4 w-4" />
        </Button>
      </Link>
      <Link href="/peluqueria">
        <Button size="lg" variant="outline" className="border-white/40 text-white hover:bg-white/10 backdrop-blur-sm">
          Reservar peluquería
        </Button>
      </Link>
    </div>
  );

  // El ecosistema: cada pieza es real y lleva a donde funciona.
  const ecosistema = (
    <ul className="grid max-w-xl grid-cols-2 gap-2 pt-1">
      {[
        { href: '/domicilio-mascotas', Icono: Truck, t: despachandoHoy ? 'Llega hoy' : 'Domicilio en el día', d: 'Gratis desde $30.000 · y a toda Colombia' },
        { href: '/mascotas-perdidas', Icono: Search, t: 'SOS mascotas', d: perdidas.length ? `${perdidas.length} buscando su casa ahora` : 'Red de búsqueda local' },
        { href: '/don-bigotes', Icono: MessageCircle, t: 'Don Bigotes', d: 'Te asesora al instante' },
        { href: '/premios', Icono: Gift, t: 'Snacks gratis', d: 'Acumula puntos con cada compra' },
      ].map(({ href, Icono, t, d }) => (
        <li key={t}>
          <Link
            href={href}
            className="group flex h-full flex-col gap-1 rounded-2xl border border-white/15 bg-white/[0.07] p-3 text-white backdrop-blur-md transition-[background-color,transform] duration-200 ease-out hover:bg-white/15 active:scale-[0.97]"
          >
            <Icono className="h-4 w-4 text-amber-300" />
            <span className="text-sm font-bold leading-tight">{t}</span>
            <span className="text-[11px] leading-snug text-white/70">{d}</span>
          </Link>
        </li>
      ))}
    </ul>
  );

  // Prueba social con el número real de reseñas.
  const pruebaSocial = rating !== null && (
    <div className="flex items-center gap-1.5 text-sm">
      {[1,2,3,4,5].map((i) => (
        <Star key={i} className="h-4 w-4 fill-amber-400 text-amber-400" />
      ))}
      <span className="ml-1 font-bold text-white">{rating.toFixed(1).replace('.', ',')}</span>
      <span className="text-white/70">en Google{resenas ? ` · ${resenas} reseñas reales` : ''}</span>
    </div>
  );

  if (anioNuevo) {
    return (
      <section className="relative overflow-hidden bg-[#06302e] xl:flex xl:min-h-[88vh] xl:items-center">
        {/* Computador: la escena es el fondo de toda la portada, con las mascotas a la derecha */}
        <picture>
          <source media="(min-width: 1280px)" srcSet="/vitrina/feliz-2027-fondo.webp" />
          <source media="(min-width: 640px)" srcSet="/vitrina/feliz-2027-ancho.webp" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/vitrina/feliz-2027-movil.webp"
            alt="¡Feliz Año 2027! Bigotes siempre estará para sus familias bigotonas y peluditas. Tres gatos y un perrito blanco de fiesta bajo los fuegos artificiales"
            fetchPriority="high"
            className="aspect-[1080/960] w-full object-cover sm:aspect-[1920/680] xl:absolute xl:inset-0 xl:aspect-auto xl:h-full xl:object-right-bottom"
          />
        </picture>
        {/* Celular y tableta: la foto se funde con el resto de la portada */}
        <div className="container-wide relative z-10 pb-12 xl:py-12">
          <div className="absolute inset-x-0 -top-10 h-10 bg-gradient-to-b from-transparent to-[#06302e] xl:hidden" />
          <div className="relative max-w-2xl space-y-5 pt-2 xl:max-w-[35rem] xl:pt-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/vitrina/feliz-2027-titulo.webp"
              alt=""
              width={880}
              height={520}
              loading="lazy"
              className="-ml-14 hidden h-auto w-full xl:block"
            />
            {estadoEnVivo}
            <h1 className="font-display text-2xl font-extrabold leading-snug text-white drop-shadow md:text-3xl">
              Tienda de mascotas y pet shop con domicilio en Dosquebradas y Pereira
            </h1>
            {botones}
            {ecosistema}
            {pruebaSocial}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="relative min-h-[88vh] short:min-h-0 short:py-10 flex items-center overflow-hidden">
      {/* POSTER — siempre presente, es el elemento de LCP real y optimizado */}
      {/* alt descrito mirando la imagen (24-oct-2026): estaba vacío y era la única
          imagen sin texto de la portada. Si se cambia el poster, cambiar el texto. */}
      <Image
        src={VIDEO_POSTER}
        alt="Perro golden retriever acostado en el piso de una sala junto a un gato calicó"
        fill
        priority
        sizes="100vw"
        className="object-cover"
      />

      {/* VIDEO BACKGROUND — solo desktop/tablet con buena conexión, se desvanece sobre el poster */}
      {enableVideo && (
        <video
          ref={videoRef}
          autoPlay muted loop playsInline
          preload="metadata"
          onCanPlay={() => setVideoReady(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${videoReady ? 'opacity-100' : 'opacity-0'}`}
        >
          <source src={VIDEO_WEBM} type="video/webm" />
          <source src={VIDEO_MP4}  type="video/mp4"  />
        </video>
      )}

      {/* Gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-r from-teal-950/90 via-teal-900/70 to-teal-900/20" />
      <div className="absolute inset-0 bg-gradient-to-t from-teal-950/50 via-transparent to-transparent" />

      {/* Mute button — solo tiene sentido si el video está montado y sonando */}
      {enableVideo && videoReady && (
        <button
          onClick={() => {
            if (!videoRef.current) return;
            videoRef.current.muted = !muted;
            setMuted(!muted);
          }}
          className="absolute top-5 right-5 z-20 w-10 h-10 rounded-full bg-white/15 backdrop-blur-sm flex items-center justify-center text-white hover:bg-white/25 transition-colors"
          aria-label={muted ? 'Activar sonido' : 'Silenciar'}
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      )}

      {/* CONTENT */}
      <div className="container-wide relative z-10 py-20 md:py-28">
        <div className="max-w-2xl space-y-7 animate-slide-up">
          {estadoEnVivo}

          {/* Headline: juega con el nombre de la marca en vez de una frase de catálogo */}
          <h1 className="text-[2.75rem] sm:text-5xl md:text-6xl lg:text-7xl font-display font-extrabold text-white leading-[1.05] tracking-tight drop-shadow-2xl">
            Bigotes felices,<br />
            <span className="text-amber-300">paticas bien cuidadas.</span>
            {/* OJO (18-sep-2026): el h1 lleva `tracking-tight` y el span lo heredaba;
                a 18 px las letras quedaban PEGADAS ("Tiendademascotas"). Por eso este
                span fija `tracking-normal`.
                La portada es la página con más autoridad del sitio y su H1 solo decía
                la frase de marca: para Google no significaba nada. Esta segunda línea
                le da el significado sin quitarle fuerza a la primera. Va VISIBLE y en
                tamaño legible: texto escondido para posicionar es penalizable. */}
            <span className="mt-3 block text-lg font-semibold leading-snug tracking-normal text-white/90 drop-shadow md:text-xl lg:text-2xl">
              Tienda de mascotas y pet shop con domicilio en Dosquebradas y Pereira
            </span>
          </h1>

          <p className="text-base md:text-lg text-white/85 max-w-lg leading-relaxed">
            Alimento, medicamentos veterinarios, accesorios y peluquería en Samara Plaza.{' '}
            <span className="hidden sm:inline">Más que una tienda: una comunidad que busca a los perdidos, un asistente que
            responde al instante y una app con todo lo de tu mascota.</span>
          </p>

          {botones}

          {ecosistema}

          {pruebaSocial}
        </div>
      </div>

      {/* Tarjeta en vivo (escritorio): una mascota perdida de verdad. Ninguna otra
          tienda pone en su portada a quien la comunidad está buscando hoy. */}
      {buscada ? (
        <Link
          href={`/mascotas-perdidas/${buscada.id}`}
          className="group absolute right-8 top-24 z-10 hidden w-72 items-center gap-3 rounded-2xl border border-white/60 bg-white/95 p-3 shadow-2xl backdrop-blur-xl transition-transform duration-200 ease-out hover:-translate-y-0.5 lg:flex"
        >
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-muted">
            <Image src={buscada.photos![0]} alt={`${buscada.pet_name.trim()}, ${buscada.species} que la comunidad está buscando`} fill sizes="64px" className="object-cover" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-red-600">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> Se busca
            </div>
            <div className="truncate font-bold">{buscada.pet_name.trim()}</div>
            <div className="truncate text-xs text-muted-foreground">
              {[buscada.species.charAt(0).toUpperCase() + buscada.species.slice(1), buscada.color?.trim()].filter(Boolean).join(' · ')}
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-teal-700">
              <MapPin className="h-3 w-3" /> Ayuda a que vuelva a casa
            </div>
          </div>
        </Link>
      ) : (
        <div className="absolute bottom-8 right-8 hidden md:block">
          <div className="bg-white/95 backdrop-blur-xl rounded-2xl p-4 shadow-2xl border border-white/60">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-teal-700 flex items-center justify-center text-white">
                <Truck className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Envío gratis</div>
                <div className="font-bold text-sm">desde $30.000</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
