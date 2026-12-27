'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState, useEffect } from 'react';
import { ArrowRight, Star, Truck, VolumeX, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

const CDN = 'https://catalogo-ferreinox.nyc3.cdn.digitaloceanspaces.com/bigotesypaticas/branding';
const VIDEO_MP4  = process.env.NEXT_PUBLIC_HERO_VIDEO_MP4  ?? `${CDN}/login-bg.mp4`;
const VIDEO_WEBM = process.env.NEXT_PUBLIC_HERO_VIDEO_WEBM ?? `${CDN}/login-bg.webm`;
const VIDEO_POSTER = process.env.NEXT_PUBLIC_HERO_VIDEO_POSTER ?? `${CDN}/login-poster.jpg`;

export function HeroSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [rating, setRating] = useState<number | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [enableVideo, setEnableVideo] = useState(false);

  useEffect(() => {
    fetch('/api/v1/public/gbp-reviews?limit=1')
      .then((r) => r.json())
      .then((d) => { if (d?.aggregate?.avg) setRating(d.aggregate.avg); })
      .catch(() => null);
  }, []);

  useEffect(() => {
    // El video de fondo (~1-2.7 MB) es el LCP más pesado del sitio y en 4G lento
    // (throttling de Lighthouse mobile) compite por ancho de banda justo en la
    // ventana crítica de LCP. La imagen del poster ya se sirve optimizada por
    // next/image y cubre el LCP en todos los dispositivos; el video solo se
    // monta después, en cliente, en pantallas grandes con buena conexión.
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData) return;
    if (conn?.effectiveType && ['slow-2g', '2g'].includes(conn.effectiveType)) return;
    const mq = window.matchMedia('(min-width: 768px)');
    setEnableVideo(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setEnableVideo(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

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
          {/* Badge */}
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 backdrop-blur-sm border border-white/20 text-white text-xs font-semibold">
            ✨ Nueva temporada · Productos premium 2026
          </div>

          {/* Headline */}
          <h1 className="text-5xl md:text-6xl lg:text-7xl font-display font-extrabold text-white leading-[1.05] tracking-tight drop-shadow-2xl">
            El amor que se<br />
            <span className="text-amber-300">merece tu mascota.</span>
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

          <p className="text-lg md:text-xl text-white/85 max-w-lg leading-relaxed">
            Tu petshop de confianza en Samara Plaza Mall: alimento premium, accesorios,
            medicamentos veterinarios y peluquería para perros y gatos.
            Entregamos el mismo día en Pereira y Dosquebradas, y enviamos a toda Colombia por transportadora.
          </p>

          {/* CTAs */}
          <div className="flex flex-wrap gap-3 pt-2">
            <Link href="/categorias/perros">
              <Button size="lg" className="!bg-none !bg-white text-teal-800 hover:!bg-white/90 shadow-xl font-bold text-sm">
                Comprar ahora <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/nosotros">
              <Button size="lg" variant="outline" className="border-white/40 text-white hover:bg-white/10 backdrop-blur-sm">
                Conoce la marca
              </Button>
            </Link>
          </div>

          {/* Stats */}
          <div className="flex flex-wrap items-center gap-6 pt-2">
            {rating !== null && (
              <div className="flex items-center gap-1.5">
                {[1,2,3,4,5].map((i) => (
                  <Star key={i} className="h-4 w-4 fill-amber-400 text-amber-400" />
                ))}
                <span className="text-white font-bold ml-1">{rating % 1 === 0 ? rating.toFixed(0) : rating.toFixed(1)}</span>
              </div>
            )}
            <div className="text-white/75 text-sm">+500 productos disponibles</div>
            <div className="flex items-center gap-1.5 text-white/75 text-sm">
              <Truck className="h-4 w-4 text-teal-300" />
              Entrega el mismo día
            </div>
          </div>
        </div>
      </div>

      {/* Free shipping badge — desktop only */}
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
    </section>
  );
}
