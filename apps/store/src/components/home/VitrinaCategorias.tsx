import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

/**
 * VITRINA DE CATEGORÍAS (27-dic-2026). Diego vio la versión de empaques en abanico:
 * "muy feo… perro son perros, gatos son gatos… algo más dinámico… eso parece Canva".
 * Ahora cada categoría es un escenario a todo color con su animal recortado que se SALE
 * por arriba de la tarjeta, dos productos reales flotando, el conteo real y una cinta
 * con las marcas que de verdad hay en esa categoría.
 * Los animales son ilustraciones fotográficas propias hechas en el Mac con FLUX.2 klein
 * (licencia Apache, uso comercial) y recortadas con rembg: no son fotos de bancos ajenos.
 */

export type CategoriaVitrina = {
  slug: string;
  name: string;
  bajada: string;
  animal: string;
  fondo: string;
  total: number;
  fotos: { src: string; alt: string }[];
  marcas: string[];
  grande: boolean;
  /** Alto del animal en celular para tarjetas chicas (el de snacks lleva la galleta arriba y debe quedar bajo el título). */
  altoMovil?: string;
};

export function VitrinaCategorias({ categorias }: { categorias: CategoriaVitrina[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-14 pt-10 lg:grid-cols-4 lg:gap-x-5 lg:gap-y-16">
      {categorias.map((c) => (
        <Link
          key={c.slug}
          href={`/categorias/${c.slug}`}
          className={`group relative block ${c.grande ? 'col-span-2 h-[270px] sm:h-[320px] lg:h-[400px]' : 'col-span-1 h-[230px] lg:col-span-2 lg:h-[260px]'} focus-visible:outline-none`}
        >
          {/* Escenario: color, palabra gigante de fondo, brillo y cinta de marcas */}
          <div className={`absolute inset-0 overflow-hidden rounded-[2rem] bg-gradient-to-br ${c.fondo} shadow-[0_20px_50px_-20px_rgba(0,0,0,.35)] ring-1 ring-black/5 transition-shadow duration-500 group-hover:shadow-[0_30px_60px_-20px_rgba(0,0,0,.45)] group-focus-visible:ring-4 group-focus-visible:ring-amber-300`}>
            <span
              aria-hidden
              className={`pointer-events-none absolute -bottom-4 left-3 select-none font-display font-black uppercase leading-none text-white/[0.09] ${c.grande ? 'text-[5.5rem] sm:text-[8rem] lg:text-[10rem]' : 'text-[4rem] lg:text-[6rem]'}`}
            >
              {c.name}
            </span>
            <span aria-hidden className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/15 blur-3xl" />
            {/* Barrido de luz al pasar el cursor */}
            <span
              aria-hidden
              className="absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent opacity-0 transition-all duration-700 ease-out group-hover:left-[120%] group-hover:opacity-100 motion-reduce:hidden"
            />
            {c.grande && c.marcas.length > 2 && (
              <div className="absolute inset-x-0 bottom-0 hidden overflow-hidden border-t border-white/15 bg-black/10 py-2 backdrop-blur-sm sm:block">
                <div className="flex w-max animate-marquee whitespace-nowrap motion-reduce:animate-none" style={{ animationDuration: '40s' }}>
                  {[...c.marcas, ...c.marcas].map((m, i) => (
                    <span key={i} className="mx-4 text-xs font-bold uppercase tracking-[0.2em] text-white/75">
                      {m}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Texto */}
          <div className={`relative z-20 flex h-full flex-col p-5 ${c.grande ? 'sm:p-8 lg:p-10' : 'lg:p-7'}`}>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold text-white ring-1 ring-white/30 backdrop-blur-md">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-70 motion-reduce:hidden" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
              </span>
              {c.total > 0 ? `${c.total} productos` : 'Ver productos'}
            </span>
            <h3 className={`mt-3 font-display font-black leading-[0.95] tracking-tight text-white drop-shadow-sm ${c.grande ? 'text-4xl sm:text-5xl lg:text-6xl' : 'text-2xl lg:text-4xl'}`}>
              {c.name}
            </h3>
            <p className={`mt-2 text-white/85 ${c.grande ? 'max-w-[10.5rem] text-sm sm:max-w-[14rem] sm:text-base' : 'hidden max-w-[13rem] text-sm lg:block'}`}>
              {c.bajada}
            </p>
            <span className={`mt-auto w-fit items-center gap-1.5 rounded-full bg-white font-bold text-gray-900 shadow-lg transition-[gap,transform] duration-300 ease-out group-hover:gap-2.5 group-active:scale-95 ${c.grande ? 'inline-flex px-5 py-2.5 text-sm sm:mb-8' : 'hidden px-3.5 py-2 text-xs lg:inline-flex'}`}>
              Ver {c.name.toLowerCase()} <ArrowRight className="h-4 w-4" />
            </span>
          </div>

          {/* Productos reales flotando (solo en las grandes) */}
          {c.grande &&
            c.fotos.slice(0, 2).map((f, i) => (
              <div
                key={f.src}
                className={`absolute z-10 hidden aspect-square overflow-hidden rounded-2xl bg-white p-1.5 shadow-xl ring-1 ring-black/5 sm:block ${
                  i === 0 ? 'right-[38%] top-[12%] w-20 -rotate-6 lg:w-28' : 'right-[41%] top-[50%] w-16 rotate-6 lg:w-24'
                }`}
              >
                <div
                  className="relative h-full w-full animate-flotar motion-reduce:animate-none"
                  style={{ animationDelay: `${i * -2.2}s` }}
                >
                  <Image src={f.src} alt={f.alt} fill sizes="112px" className="object-contain" />
                </div>
              </div>
            ))}

          {/* El animal: se sale por arriba de la tarjeta y queda recortado abajo con
              las mismas esquinas redondas (clip-path con el borde de arriba libre). */}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[118%]"
            style={{ clipPath: 'inset(-20% 0 0 0 round 0 0 2rem 2rem)' }}
          >
            <div className={`vitrina-animal absolute inset-x-0 bottom-0 ${c.grande ? 'h-full' : `${c.altoMovil ?? 'h-[74%]'} lg:h-full`}`}>
            <div className={`absolute bottom-0 right-0 h-full transition-transform duration-500 ease-out group-hover:-translate-y-2 group-hover:scale-[1.04] motion-reduce:transform-none ${c.grande ? 'w-[54%] sm:w-[50%] lg:w-[46%]' : 'w-[78%] lg:w-[44%]'}`} style={{ transformOrigin: 'bottom center' }}>
              <Image src={c.animal} alt="" fill sizes="(min-width: 1024px) 40vw, 60vw" className="object-contain object-bottom drop-shadow-[0_18px_25px_rgba(0,0,0,.35)]" />
            </div>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
