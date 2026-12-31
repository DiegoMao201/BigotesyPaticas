'use client';

/** Tus favoritos (31-dic-2026): lo guardado en este navegador, con precio y existencias de hoy. */
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BellRing, Heart } from 'lucide-react';
import { ProductTile } from '@/components/catalog/ProductTile';
import { Button, buttonVariants } from '@/components/ui/button';
import { storeApi } from '@/lib/api';
import { useFavoritos } from '@/lib/favoritos-store';
import { useMounted } from '@/lib/use-mounted';
import { formatCurrency } from '@/lib/utils';

const PORTAL = process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://mi.bigotesypaticas.com';

export default function FavoritosPage() {
  const mounted = useMounted();
  const items = useFavoritos((s) => s.items);
  const quitar = useFavoritos((s) => s.quitar);
  const ids = items.map((i) => i.id);
  const { data, isError, isPending, refetch } = useQuery({
    queryKey: ['favoritos', ids],
    queryFn: () => storeApi.porIds(ids),
    enabled: mounted && ids.length > 0,
    placeholderData: keepPreviousData, // al quitar uno, los demás no parpadean
  });

  if (!mounted) return <div className="container-wide min-h-[60vh] py-16" />;

  if (items.length === 0) {
    return (
      <div className="container-tight flex min-h-[60vh] flex-col items-center justify-center py-16 text-center">
        <Heart className="h-12 w-12 text-[#187f77]" strokeWidth={1.5} />
        <h1 className="mt-4 font-display text-3xl font-bold">Aún no tienes favoritos</h1>
        <p className="mt-2 max-w-sm text-muted-foreground">
          Toca el corazón de un producto y lo encuentras aquí la próxima vez, con su precio del día.
        </p>
        <Link href="/categorias/todos" className={buttonVariants({ size: 'lg', className: 'mt-6' })}>Ver el catálogo</Link>
      </div>
    );
  }

  const porId = new Map(data?.map((p) => [p.id, p]));
  const hay = items.filter((i) => porId.has(i.id));
  const retirados = data ? items.filter((i) => !porId.has(i.id)) : [];

  return (
    <div className="container-wide min-h-[60vh] py-10">
      <h1 className="font-display text-3xl font-extrabold md:text-4xl">Tus favoritos</h1>
      <p className="mt-1 text-muted-foreground">
        {items.length} {items.length === 1 ? 'producto guardado' : 'productos guardados'} en este navegador.
      </p>

      <div className="mt-6 flex flex-col gap-4 rounded-2xl bg-[#187f77]/[0.07] p-5 sm:flex-row sm:items-center">
        <BellRing className="h-6 w-6 shrink-0 text-[#187f77]" />
        <p className="flex-1 text-sm leading-relaxed text-foreground">
          <strong>Llévalos a tu cuenta.</strong> Los ves en cualquier celular y, si quieres, te avisamos cuando uno vuelva o baje de precio.
        </p>
        <a href={`${PORTAL}/favoritos?guardar=${ids.join(',')}`} className={buttonVariants()}>Guardar en mi cuenta</a>
      </div>

      {isError ? (
        <div className="py-16 text-center">
          <p className="font-semibold">No pudimos traer los precios de hoy</p>
          <p className="mt-1 text-sm text-muted-foreground">Tus favoritos siguen guardados. Revisa tu conexión.</p>
          <Button className="mt-4" onClick={() => refetch()}>Reintentar</Button>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {isPending
            ? items.slice(0, 10).map((i) => <div key={i.id} className="h-72 animate-pulse rounded-2xl bg-muted/50" />)
            : hay.map((i) => {
                const p = porId.get(i.id)!;
                const bajo = i.price - Number(p.price);
                return (
                  <div key={i.id}>
                    <ProductTile p={p} />
                    {bajo > 0 && (
                      <p className="mt-1.5 px-1 text-xs font-semibold text-emerald-700">
                        Bajó {formatCurrency(bajo)} desde que lo guardaste
                      </p>
                    )}
                  </div>
                );
              })}
        </div>
      )}

      {retirados.length > 0 && !isError && (
        <section className="mt-10">
          <h2 className="font-display text-lg font-bold">Ya no están en la tienda</h2>
          <ul className="mt-2 divide-y divide-border">
            {retirados.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                <span className="text-muted-foreground">{i.name}</span>
                <button type="button" onClick={() => quitar(i.id)} className="min-h-11 shrink-0 px-2 font-semibold text-[#187f77] underline underline-offset-2">Quitar</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
