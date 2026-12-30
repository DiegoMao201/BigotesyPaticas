import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { BreadcrumbSchema } from '@/components/seo/JsonLd';
import { formatCurrency } from '@/lib/utils';
import { nivelesDePremios } from '@/lib/premios';

// 29-dic-2026: compra, acumula puntos y reclama un snack. Los niveles y los snacks salen de la
// API (los mismos que ve el cliente en su portal), con las existencias del momento.
export const revalidate = 300;

const URL = 'https://bigotesypaticas.com/premios';
const PORTAL = 'https://mi.bigotesypaticas.com';

export const metadata: Metadata = {
  title: 'Puntos Bigotes: compra y reclama snacks gratis',
  description:
    'Cada $1.000 que compras en Bigotes y Paticas suman 1 punto. Reúne puntos y reclama Churu, galletas y otros snacks gratis para tu perro o tu gato en Pereira y Dosquebradas.',
  alternates: { canonical: URL },
  openGraph: { title: 'Compra, acumula puntos y reclama un snack', description: 'La escala de premios y los snacks disponibles hoy.', url: URL },
};

const n = (x: number) => x.toLocaleString('es-CO');

export default async function PremiosPage() {
  const niveles = await nivelesDePremios();
  const primero = niveles[0];
  return (
    <>
      <BreadcrumbSchema items={[{ name: 'Inicio', url: 'https://bigotesypaticas.com' }, { name: 'Premios', url: URL }]} />
      <div className="container-wide py-10 md:py-16">
        <header className="grid items-end gap-6 md:grid-cols-[1.4fr_1fr]">
          <h1 className="font-display text-4xl font-extrabold leading-[1.05] tracking-tight text-[#0d4a45] [text-wrap:balance] md:text-6xl">
            Compra, acumula puntos y reclama un snack
          </h1>
          <div>
            <p className="max-w-md leading-relaxed text-gray-700">
              Cada $1.000 suman 1 Punto Bigotes, compres en la tienda, en la web o en la app.
              {primero && <> Con {n(primero.puntos)} puntos escoges tu primer premio.</>}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a href={`${PORTAL}/premios`} className="inline-flex items-center gap-2 rounded-full bg-[#187f77] px-6 py-3 font-semibold text-white transition-colors hover:bg-[#0d4a45]">
                Ver mis puntos <ArrowRight className="h-4 w-4" />
              </a>
              <a href={`${PORTAL}/registro`} className="rounded-full border-2 border-[#187f77]/25 px-6 py-3 font-semibold text-[#187f77] transition-colors hover:bg-[#187f77]/5">
                Crear cuenta
              </a>
            </div>
          </div>
        </header>

        {niveles.length === 0 && (
          <p className="mt-14 rounded-3xl bg-secondary/50 p-8 text-gray-700">No pudimos cargar los premios de hoy. Vuelve a intentar en unos minutos.</p>
        )}

        {niveles.map((nivel) => (
          <section key={nivel.puntos} className="mt-14">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-border pb-3">
              <h2 className="font-display text-2xl font-bold text-[#0d4a45]">{nivel.nombre} · {n(nivel.puntos)} puntos</h2>
              <p className="text-sm text-gray-600">{formatCurrency(nivel.puntos * 1000)} en compras</p>
            </div>
            {nivel.premios.length > 0 ? (
              <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5">
                {nivel.premios.map((p) => (
                  <li key={p.id}>
                    <Link href={`/producto/${p.slug}`} className="group block">
                      <span className="relative block aspect-square rounded-3xl bg-white">
                        {p.imagen && <Image src={p.imagen} alt={p.nombre} fill sizes="(min-width: 1024px) 18vw, 45vw" className="object-contain p-4 transition-transform duration-300 group-hover:scale-105" />}
                      </span>
                      <span className="mt-3 block text-sm font-semibold leading-snug group-hover:text-[#187f77]">{p.nombre}</span>
                      <span className="mt-1 block text-sm text-gray-600">Gratis con tus puntos <s className="ml-1">{formatCurrency(p.precio)}</s></span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-6 text-gray-700">Estamos reponiendo los premios de este nivel. Puedes guardar tus puntos o escoger uno de otro nivel.</p>
            )}
          </section>
        ))}

        <section className="mt-20 grid gap-10 rounded-[2rem] bg-[#0d4a45] p-8 text-white md:grid-cols-[1fr_1.4fr] md:p-12">
          <h2 className="font-display text-3xl font-bold leading-tight">Así se reclama</h2>
          <div className="space-y-5 leading-relaxed text-white/90">
            <p><b className="text-white">En la tienda, da tu cédula al pagar.</b> Los pedidos de la web y la app suman cuando te los entregamos.</p>
            <p><b className="text-white">Escoge tu snack en el portal.</b> Lo apartamos con tu nombre y te damos un código.</p>
            <p><b className="text-white">Recógelo o recíbelo.</b> Muestra el código en Samara Plaza Mall, Local 2, o te lo llevamos gratis con tu próximo pedido. Lo guardamos 30 días; si no lo recoges, tus puntos vuelven solos.</p>
            <p><b className="text-white">Suma más rápido.</b> 50 puntos al registrarte, 50 por cada baño o peluquería y 100 cuando un amigo que invitaste hace su primera compra.</p>
            <p className="text-sm text-white/75">
              Las compras en la tienda suman desde el 29 de diciembre de 2026. Los puntos duran 12 meses, no se cambian por dinero y los premios dependen de las existencias.{' '}
              <Link href="/terminos" className="underline underline-offset-2">Términos del programa</Link>
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
