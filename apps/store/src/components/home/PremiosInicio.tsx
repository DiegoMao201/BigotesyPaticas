import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { nivelesDePremios } from '@/lib/premios';

/** "Compra, acumula y reclama" en la portada (29-dic-2026), con los snacks que hay hoy. */
export async function PremiosInicio() {
  const niveles = (await nivelesDePremios()).filter((x) => x.premios.length > 0);
  if (niveles.length === 0) return null;
  return (
    <section className="container-wide py-16">
      <div className="grid gap-8 rounded-[2.5rem] bg-amber-100 p-8 md:grid-cols-[1fr_1.3fr] md:items-center md:p-12">
        <div>
          <h2 className="font-display text-3xl font-extrabold leading-tight text-[#0d4a45] md:text-4xl">Tus compras se vuelven snacks</h2>
          <p className="mt-3 max-w-sm leading-relaxed text-gray-800">
            Cada $1.000 suman 1 punto. Desde {niveles[0].puntos.toLocaleString('es-CO')} puntos reclamas un snack gratis para tu perro o tu gato.
          </p>
          <Link href="/premios" className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#0d4a45] px-6 py-3 font-semibold text-white transition-colors hover:bg-[#187f77]">
            Ver los premios <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <ul className="grid grid-cols-3 gap-3 md:gap-5">
          {niveles.slice(0, 3).map((x) => {
            const p = x.premios.find((y) => y.imagen);
            return (
              <li key={x.puntos}>
                <span className="relative block aspect-square rounded-3xl bg-white">
                  {p?.imagen && <Image src={p.imagen} alt={p.nombre} fill sizes="(min-width: 768px) 16vw, 28vw" className="object-contain p-3" />}
                </span>
                <span className="mt-3 block font-display text-base font-extrabold leading-tight text-[#0d4a45] md:text-xl">{x.puntos.toLocaleString('es-CO')} puntos</span>
                <span className="block text-sm text-gray-700">{x.nombre}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
