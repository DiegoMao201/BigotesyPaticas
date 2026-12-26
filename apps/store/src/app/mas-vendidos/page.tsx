import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { storeApi } from '@/lib/api';
import { BreadcrumbSchema, ItemListSchema } from '@/components/seo/JsonLd';
import { formatCurrency } from '@/lib/utils';

// 26-dic-2026: un ranking que ninguna otra web puede copiar, porque sale de las compras
// reales de la tienda en los últimos 12 meses. Solo productos y conteos: ningún dato de
// clientes. La API lo recalcula cada hora.
export const revalidate = 3600;

const URL = 'https://bigotesypaticas.com/mas-vendidos';

export const metadata: Metadata = {
  title: 'Lo más comprado en Dosquebradas: ranking real de concentrados y arena',
  description:
    'Los concentrados, snacks y arenas que más compran las familias de Pereira y Dosquebradas en Bigotes y Paticas, contados con las ventas reales de los últimos 12 meses.',
  alternates: { canonical: URL },
  openGraph: {
    title: 'Lo más comprado en Bigotes y Paticas, con ventas reales',
    description: 'Ranking de concentrados, snacks y arenas para perro y gato, según las compras de los últimos 12 meses.',
    url: URL,
  },
};

export default async function MasVendidosPage() {
  const data = await storeApi.masVendidos();
  const grupos = data?.grupos ?? [];
  const mes = new Date().toLocaleDateString('es-CO', { month: 'long', year: 'numeric', timeZone: 'America/Bogota' });

  return (
    <>
      <BreadcrumbSchema
        items={[
          { name: 'Inicio', url: 'https://bigotesypaticas.com' },
          { name: 'Lo más comprado', url: URL },
        ]}
      />
      {grupos.map((g) => (
        <ItemListSchema
          key={g.id}
          name={`${g.titulo} más comprados en Bigotes y Paticas`}
          url={`${URL}#${g.id}`}
          items={g.items.map((i) => ({ name: i.name, url: `https://bigotesypaticas.com/producto/${i.slug}` }))}
        />
      ))}

      <div className="container mx-auto px-4 py-10 max-w-4xl">
        <header className="max-w-2xl">
          <p className="text-sm font-semibold text-brand-700">Ranking de la tienda · {mes}</p>
          <h1 className="mt-2 text-3xl md:text-4xl font-bold tracking-tight">
            Lo que más compran las familias de Pereira y Dosquebradas
          </h1>
          <p className="mt-4 text-muted-foreground leading-relaxed">
            No es una lista de publicidad. Contamos cuántas compras tuvo cada producto en nuestra tienda de Samara
            Plaza Mall y a domicilio durante los últimos 12 meses, sumando todas sus presentaciones. Así sabes qué
            eligen otras familias con perro o gato en la ciudad antes de decidir.
          </p>
        </header>

        {grupos.length > 0 && (
          <nav className="mt-8 flex flex-wrap gap-2" aria-label="Secciones del ranking">
            {grupos.map((g) => (
              <a key={g.id} href={`#${g.id}`} className="rounded-full border border-border px-3 py-1.5 text-sm hover:border-brand-400">
                {g.titulo}
              </a>
            ))}
          </nav>
        )}

        {grupos.map((g) => (
          <section key={g.id} id={g.id} className="mt-12 scroll-mt-24">
            <h2 className="text-2xl font-bold">{g.titulo}</h2>
            <ol className="mt-4 divide-y divide-border rounded-2xl border border-border">
              {g.items.map((i) => (
                <li key={i.slug}>
                  <Link href={`/producto/${i.slug}`} className="flex items-center gap-4 px-4 py-3 hover:bg-muted/40">
                    <span className="w-8 shrink-0 text-center text-lg font-bold tabular-nums text-brand-700">{i.puesto}</span>
                    {i.image ? (
                      <Image src={i.image} alt={i.name} width={56} height={56} className="h-14 w-14 shrink-0 rounded-xl object-contain bg-white" />
                    ) : (
                      <span className="h-14 w-14 shrink-0 rounded-xl bg-muted" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-snug">{i.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {i.compras_12m} compras en el último año
                      </span>
                    </span>
                    {i.price ? <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(i.price)}</span> : null}
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        ))}

        {grupos.length === 0 && (
          <p className="mt-10 text-muted-foreground">Estamos actualizando el ranking. Vuelve en unos minutos.</p>
        )}

        <p className="mt-12 text-sm text-muted-foreground">
          Solo aparecen productos que tenemos hoy en stock. Recógelos en Samara Plaza Mall, Local 2, Dosquebradas
          (lunes a sábado, 10:00 a 19:00) o pídelos a domicilio el mismo día en Pereira y Dosquebradas.
        </p>
      </div>
    </>
  );
}
