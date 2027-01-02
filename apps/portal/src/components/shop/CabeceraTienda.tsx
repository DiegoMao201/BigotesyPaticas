'use client';

/**
 * Buscador y carrito siempre arriba (29-dic-2026). Diego: "el buscador al inicio de la app
 * hace mucha falta, el carrito al lado del buscador". La misma cabecera en Inicio y en la
 * Tienda: al tocar el buscador se abre un panel con lo más vendido y las categorías, y al
 * escribir salen los productos con su "+", sin cambiar de página.
 */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Clock, Search, SearchX, ShoppingCart, X } from 'lucide-react';
import { catalog, pets as petsApi } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { usePortalCart } from '@/lib/cart-store';
import { CartDrawer } from '@/components/cart/CartDrawer';
import { NotificationBell } from '@/components/portal/NotificationBell';
import { ProductCard, ProductCardSkeleton } from './ProductCard';
import { ProductSheet } from './ProductSheet';
import { FichaCategoria, useCategorias } from './categorias';
import { useMasVendidos } from './vendidos';
import { toShop, type ShopProduct } from './types';

const RECIENTES = 'bp_busquedas';
const leerRecientes = (): string[] => {
  try { return JSON.parse(localStorage.getItem(RECIENTES) ?? '[]'); } catch { return []; }
};

export function CabeceraTienda({
  petType, onCategoria, children,
}: {
  petType: string | null;
  /** En la tienda filtra ahí mismo; en el resto lleva a la tienda. */
  onCategoria?: (slug: string) => void;
  /** Fila extra bajo el buscador (los filtros de la tienda). */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const customer = useAuthStore((s) => s.customer);
  const enCarrito = usePortalCart((s) => s.itemCount());
  const [montado, setMontado] = useState(false);
  const [q, setQ] = useState('');
  const [qd, setQd] = useState('');
  const [abierta, setAbierta] = useState(false);
  const [carrito, setCarrito] = useState(false);
  const [producto, setProducto] = useState<ShopProduct | null>(null);
  const [recientes, setRecientes] = useState<string[]>([]);
  const campo = useRef<HTMLInputElement>(null);

  useEffect(() => { setMontado(true); setRecientes(leerRecientes()); }, []);
  useEffect(() => { const t = setTimeout(() => setQd(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  // Con el panel abierto se mueve el panel, no la página de atrás.
  useEffect(() => {
    document.body.classList.toggle('buscando', abierta);
    return () => document.body.classList.remove('buscando');
  }, [abierta]);

  const buscando = qd.length > 1;
  const { data: misPets = [] } = useQuery({ queryKey: ['portal-pets'], queryFn: petsApi.list, enabled: !!customer });
  const { data: categorias = [] } = useCategorias(petType);
  const { data: vendidos = [] } = useMasVendidos(petType);
  const { data: hallados = [], isLoading, isError } = useQuery({
    queryKey: ['tienda-buscar', qd],
    enabled: buscando,
    queryFn: async () => {
      const r = await catalog.list(qd);
      const l = r.items.map((p) => toShop(p as unknown as Record<string, unknown>));
      // Lo agotado se muestra, pero después de lo que sí se puede pedir.
      return [...l.filter((p) => p.in_stock !== false), ...l.filter((p) => p.in_stock === false)];
    },
    staleTime: 60 * 1000,
  });

  function cerrar() {
    setAbierta(false);
    setQ('');
    setQd('');
    campo.current?.blur();
  }
  function recordar() {
    if (!buscando || hallados.length === 0) return;
    const l = [qd, ...recientes.filter((r) => r.toLowerCase() !== qd.toLowerCase())].slice(0, 6);
    setRecientes(l);
    try { localStorage.setItem(RECIENTES, JSON.stringify(l)); } catch { /* sin espacio: no se recuerda */ }
  }
  function abrirProducto(p: ShopProduct) {
    recordar();
    campo.current?.blur();
    setProducto(p);
  }
  function categoria(slug: string) {
    cerrar();
    if (onCategoria) onCategoria(slug);
    else router.push(`/orders/new?cat=${slug}${petType ? `&para=${petType}` : ''}`);
  }

  return (
    <>
      <header className="sticky top-0 z-[35] bg-primary-700 pt-[env(safe-area-inset-top)] shadow-[0_2px_12px_rgba(13,74,69,.18)]">
        <div className="mx-auto flex max-w-3xl items-center gap-2.5 px-3 py-2.5">
          {abierta && (
            <button type="button" onClick={cerrar} aria-label="Cerrar búsqueda" className="-mr-1 flex h-11 w-9 shrink-0 items-center justify-center text-white">
              <ArrowLeft className="h-6 w-6" />
            </button>
          )}
          <form
            role="search"
            className="relative min-w-0 flex-1"
            onSubmit={(e) => { e.preventDefault(); recordar(); campo.current?.blur(); }}
          >
            <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-gray-500" />
            <input
              ref={campo}
              value={q}
              onFocus={() => setAbierta(true)}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Busca producto o marca"
              aria-label="Buscar en la tienda"
              type="text"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              className={`h-11 w-full rounded-full border-0 bg-white pl-11 text-base text-foreground outline-none ring-accent placeholder:text-gray-500 focus:ring-2 ${q ? 'pr-10' : 'pr-3'}`}
            />
            {q && (
              <button type="button" onClick={() => { setQ(''); campo.current?.focus(); }} aria-label="Borrar búsqueda" className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center">
                <span className="rounded-full bg-gray-200 p-1 text-gray-700"><X className="h-3.5 w-3.5" /></span>
              </button>
            )}
          </form>
          <button
            type="button"
            onClick={() => setCarrito(true)}
            aria-label={montado && enCarrito ? `Ver carrito, ${enCarrito} productos` : 'Ver carrito'}
            className="relative flex h-11 w-10 shrink-0 items-center justify-center text-white transition-transform duration-150 active:scale-95"
          >
            <ShoppingCart className="h-6 w-6" />
            {montado && enCarrito > 0 && (
              <span className="absolute right-0 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-extrabold tabular-nums text-gray-900">
                {enCarrito > 99 ? '99+' : enCarrito}
              </span>
            )}
          </button>
          {customer && !abierta && <NotificationBell clara />}
        </div>
        {!abierta && children}

        {abierta && (
          <div
            className="absolute inset-x-0 top-full h-[calc(100dvh-100%)] overflow-y-auto overscroll-contain bg-[#f6f7f5]"
            // Con el teclado abierto, el primer toque en el iPhone solo lo cerraba y el "+" no
            // agregaba. El campo conserva el foco al tocar y lo suelta al deslizar.
            onMouseDown={(e) => e.preventDefault()}
            onScroll={() => campo.current?.blur()}
          >
            <div className="mx-auto max-w-3xl px-4 pb-44 pt-4">
              {buscando ? (
                <>
                  <p className="mb-3 text-sm text-muted" role="status">
                    {isLoading ? 'Buscando…' : isError ? 'No pudimos buscar. Revisa tu conexión e intenta otra vez.' : `${hallados.length} ${hallados.length === 1 ? 'resultado' : 'resultados'} para “${qd}”`}
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {isLoading
                      ? Array.from({ length: 4 }).map((_, i) => <ProductCardSkeleton key={i} />)
                      : hallados.map((p) => <ProductCard key={p.id} p={p} onOpen={abrirProducto} />)}
                  </div>
                  {!isLoading && !isError && hallados.length === 0 && (
                    <div className="flex flex-col items-center py-12 text-center">
                      <SearchX className="h-9 w-9 text-primary-700" />
                      <p className="mt-3 font-semibold text-foreground">No encontramos eso</p>
                      <p className="mt-1 max-w-[270px] text-sm text-muted">Prueba con la marca o escríbenos por WhatsApp y te ayudamos a conseguirlo.</p>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col gap-6">
                  {recientes.length > 0 && (
                    <section>
                      <h2 className="mb-2.5 font-display text-[17px] font-bold">Lo que has buscado</h2>
                      <div className="flex flex-wrap gap-2">
                        {recientes.map((r) => (
                          <button key={r} type="button" onClick={() => { setQ(r); setQd(r); }} className="flex min-h-10 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-medium text-gray-700 ring-1 ring-black/5">
                            <Clock className="h-3.5 w-3.5 text-gray-500" />{r}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  <section>
                    <h2 className="mb-2.5 font-display text-[17px] font-bold">Los más vendidos</h2>
                    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
                      {vendidos.map((p) => (
                        <div key={p.id} className="w-[150px] shrink-0"><ProductCard p={p} onOpen={abrirProducto} /></div>
                      ))}
                    </div>
                  </section>
                  <section>
                    <h2 className="mb-2.5 font-display text-[17px] font-bold">Busca por categoría</h2>
                    <div className="grid grid-cols-3 gap-2.5">
                      {categorias.map((c) => <FichaCategoria key={c.slug} c={c} petType={petType ?? null} onClick={() => categoria(c.slug)} />)}
                    </div>
                  </section>
                </div>
              )}
            </div>
          </div>
        )}
      </header>
      {/* Fuera de la cabecera: adentro quedarían por debajo del menú inferior. */}
      <CartDrawer open={carrito} onClose={() => setCarrito(false)} />
      <ProductSheet product={producto} pets={misPets.map((p) => ({ id: p.id, name: p.name, species: p.species }))} onClose={() => setProducto(null)} />
    </>
  );
}
