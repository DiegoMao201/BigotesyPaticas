import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { InsigniaAppStore } from '@/components/app/Descargar';
import { Escena } from '@/components/app/Escena';

/** La app en la portada (1-ene-2027): una sola promesa, pedir lo de siempre en dos toques. */
export function PortalCTA() {
  return (
    <section className="container-wide py-16">
      <div className="escena-cielo overflow-hidden rounded-[2rem] text-white md:rounded-[2.5rem]">
        <div className="relative z-10 flex flex-col items-center px-5 pt-10 text-center md:pt-14">
          <h2 className="font-display text-[2.6rem] font-extrabold leading-none tracking-[-0.03em] [text-wrap:balance] md:text-6xl">Su comida, en dos toques</h2>
          <p className="mt-4 max-w-md text-base leading-relaxed text-white/90 md:text-lg">La app recuerda qué le compras, a dónde lo llevas y cómo pagas. Tú solo confirmas.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
            <InsigniaAppStore lugar="portada" />
            <Link href="/app?c=portada" className="inline-flex min-h-14 items-center gap-2 font-semibold text-[#FBB03F] underline-offset-4 hover:underline">Mira cómo funciona <ArrowRight className="h-4 w-4" /></Link>
          </div>
          <a href="https://mi.bigotesypaticas.com" className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-white/85 underline underline-offset-4">¿Android? Entra por el navegador</a>
        </div>
        <Escena />
      </div>
    </section>
  );
}
