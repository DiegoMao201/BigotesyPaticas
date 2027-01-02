'use client';

/**
 * TIENDA DEL PORTAL. 8-nov-2026: de un top 5 escondido a una tienda de verdad.
 * 29-dic-2026 (Diego, mirando Laika): "que sean los más vendidos… que para la gente sea
 * fácil buscar lo que entró a mirar… el buscador, el carrito al lado". Ahora se entra por
 * pasos: buscador y carrito fijos, para quién es (perro o gato), lo más vendido, categorías
 * con foto y marcas. Al elegir categoría o marca la pantalla queda solo con esos productos,
 * y siempre lo más vendido primero.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Bath, ChevronDown, Heart, RotateCcw, X } from 'lucide-react';
import { orders, pets as petsApi } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { useMisFavoritos } from '@/lib/favoritos';
import { ProductCard, ProductCardSkeleton } from '@/components/shop/ProductCard';
import { ProductSheet } from '@/components/shop/ProductSheet';
import { CartBar } from '@/components/shop/CartBar';
import { BrandSheet, type Marca } from '@/components/shop/BrandSheet';
import { CabeceraTienda } from '@/components/shop/CabeceraTienda';
import { FichaCategoria, NOMBRE_CATEGORIA, useCategorias } from '@/components/shop/categorias';
import { especieUnica } from '@/components/shop/vendidos';
import { toShop, type ShopProduct } from '@/components/shop/types';

const ORDEN = [
  { v: 'popular', l: 'Más vendidos' },
  { v: 'price_asc', l: 'Menor precio' },
  { v: 'price_desc', l: 'Mayor precio' },
  { v: 'newest', l: 'Nuevos' },
];
const PARA = [
  { v: 'dog', l: 'Perros', foto: '/tienda/perro.webp', fondo: 'bg-[#ffd9a0]' },
  { v: 'cat', l: 'Gatos', foto: '/tienda/gato.webp', fondo: 'bg-[#a9e3dc]' },
];

export default function TiendaPage() {
  const [cat, setCat] = useState<string | null>(null);
  const [petType, setPetType] = useState<string | null>(null);
  const [orden, setOrden] = useState('popular');
  const [abierto, setAbierto] = useState<ShopProduct | null>(null);
  const [marca, setMarca] = useState<string | null>(null);
  const [verMarcas, setVerMarcas] = useState(false);
  const especieElegida = useRef(false);
  const customer = useAuthStore((s) => s.customer);
  const { data: favoritos = [] } = useMisFavoritos();

  const { data: misPets = [] } = useQuery({ queryKey: ['portal-pets'], queryFn: petsApi.list, enabled: !!customer });
  const { data: top = [] } = useQuery({ queryKey: ['top-products'], queryFn: () => orders.topProducts(8), staleTime: 5 * 60 * 1000, enabled: !!customer });

  // Desde el inicio se llega con la categoría elegida (?cat=snacks&para=cat) o la marca (?marca=pro-plan).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const c = p.get('cat');
    const para = p.get('para');
    const m = p.get('marca');
    if (m) setMarca(m);
    if (c && NOMBRE_CATEGORIA[c]) setCat(c);
    if (para === 'dog' || para === 'cat') { setPetType(para); especieElegida.current = true; }
  }, []);

  // La mascota decide la vitrina: si todas son perros (o todas gatos), se abre filtrada.
  useEffect(() => {
    const e = especieUnica(misPets);
    if (e && !especieElegida.current) { setPetType(e); especieElegida.current = true; }
  }, [misPets]);

  function elegirEspecie(v: string | null) {
    especieElegida.current = true;
    setPetType(v);
  }
  /** Entrar o salir de una categoría o marca es cambiar de pantalla: se empieza arriba. */
  function filtrar(c: string | null, m: string | null) {
    setCat(c);
    setMarca(m);
    window.scrollTo({ top: 0 });
  }

  const { data: categorias = [] } = useCategorias(petType);
  const { data: marcas = [] } = useQuery({
    queryKey: ['tienda-marcas', cat, petType],
    queryFn: async () => {
      const qs = new URLSearchParams({ in_stock: 'true' });
      if (cat) qs.set('category_slug', cat);
      if (petType) qs.set('pet_type', petType);
      const r = await fetch(`/api/v1/products/catalog/brands?${qs}`);
      if (!r.ok) throw new Error('marcas');
      return (await r.json()) as Marca[];
    },
    staleTime: 5 * 60 * 1000,
  });
  const marcaElegida = marcas.find((m) => m.slug === marca) ?? null;
  // Si al cambiar de mascota o de categoría la marca ya no tiene nada, se suelta sola.
  useEffect(() => {
    if (marca && marcas.length > 0 && !marcas.some((m) => m.slug === marca)) setMarca(null);
  }, [marca, marcas]);

  const lista = useInfiniteQuery({
    queryKey: ['tienda', cat, petType, orden, marca],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams({ in_stock: 'true', page: String(pageParam), page_size: '24', sort: orden });
      if (cat) qs.set('category_slug', cat);
      if (petType) qs.set('pet_type', petType);
      if (marca) qs.set('brand', marca);
      const r = await fetch(`/api/v1/products/catalog?${qs}`);
      if (!r.ok) throw new Error('catálogo');
      const d = (await r.json()) as { items: Record<string, unknown>[]; total: number; page: number; page_size: number };
      return { items: d.items.map(toShop), total: d.total, page: d.page, size: d.page_size };
    },
    getNextPageParam: (last) => (last.page * last.size < last.total ? last.page + 1 : undefined),
    staleTime: 2 * 60 * 1000,
  });

  const productos = useMemo(() => lista.data?.pages.flatMap((p) => p.items) ?? [], [lista.data]);
  const total = lista.data?.pages[0]?.total ?? 0;
  const filtrando = !!cat || !!marca;
  // En la portada los diez primeros van en el carrusel y la rejilla sigue desde el once.
  const conCarrusel = !filtrando && orden === 'popular';
  const carrusel = conCarrusel ? productos.slice(0, 10) : [];
  const rejilla = conCarrusel ? productos.slice(10) : productos;

  // Carga la siguiente página al acercarse al final, sin botón.
  const centinela = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = lista;
  useEffect(() => {
    const el = centinela.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => {
      if (e[0].isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage();
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const repetir = top.filter((p) => p.propio && p.image_url && !/baño|peluquer/i.test(p.name));
  const especie = petType === 'dog' ? 'para perros' : petType === 'cat' ? 'para gatos' : '';
  const titulo = [cat ? NOMBRE_CATEGORIA[cat] : null, marcaElegida?.name].filter(Boolean).join(' · ');

  return (
    <div className="min-h-[100dvh] bg-[#f6f7f5] pb-40">
      <CabeceraTienda petType={petType} onCategoria={(c) => filtrar(c, null)}>
        {filtrando && (
          <div className="mx-auto flex max-w-3xl items-center gap-1 px-2 pb-2.5 text-white">
            <button type="button" onClick={() => filtrar(null, null)} aria-label="Volver a la tienda" className="flex h-10 w-9 shrink-0 items-center justify-center">
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="min-w-0 flex-1 truncate font-display text-lg font-bold">{titulo}</h1>
            <div className="flex shrink-0 rounded-full bg-black/20 p-0.5" role="group" aria-label="Para quién">
              {[{ v: null as string | null, l: 'Todo' }, ...PARA].map((o) => (
                <button key={o.l} type="button" aria-pressed={petType === o.v} onClick={() => elegirEspecie(o.v)}
                  className={`h-9 rounded-full px-3 text-[13px] font-semibold ${petType === o.v ? 'bg-white text-primary-800' : 'text-white'}`}>
                  {o.l}
                </button>
              ))}
            </div>
          </div>
        )}
      </CabeceraTienda>

      <div className="mx-auto max-w-3xl">
        {!filtrando && (
          <>
            <section className="px-4 pt-4">
              <h1 className="mb-2.5 font-display text-[19px] font-extrabold tracking-tight">¿Para quién compras hoy?</h1>
              <div className="grid grid-cols-2 gap-3">
                {PARA.map((o) => {
                  const activa = petType === o.v;
                  return (
                    <button
                      key={o.v}
                      type="button"
                      aria-pressed={activa}
                      onClick={() => elegirEspecie(activa ? null : o.v)}
                      className={`relative h-[88px] overflow-hidden rounded-2xl text-left transition-transform duration-150 active:scale-[0.98] ${o.fondo} ${activa ? 'ring-[3px] ring-primary-700' : ''}`}
                    >
                      <Image src={o.foto} alt="" width={90} height={116} className="absolute -bottom-7 right-1 h-[112px] w-auto" priority />
                      <span className="absolute bottom-2.5 left-3.5 font-display text-base font-extrabold text-gray-900">{o.l}</span>
                      {activa && <span className="absolute left-3 top-2.5 rounded-full bg-primary-700 p-1 text-white"><X className="h-3 w-3" strokeWidth={3} /></span>}
                    </button>
                  );
                })}
              </div>
            </section>

            {conCarrusel && (
              <section className="mt-5">
                <h2 className="mb-2.5 px-4 font-display text-[17px] font-bold">Los más vendidos {especie}</h2>
                <div className="flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
                  {lista.isLoading
                    ? Array.from({ length: 3 }).map((_, i) => <div key={i} className="w-[150px] shrink-0"><ProductCardSkeleton /></div>)
                    : carrusel.map((p) => <div key={p.id} className="w-[150px] shrink-0"><ProductCard p={p} onOpen={setAbierto} /></div>)}
                </div>
              </section>
            )}

            {categorias.length > 0 && (
              <section className="mt-4 px-4">
                <h2 className="mb-2.5 font-display text-[17px] font-bold">¿Qué estás buscando?</h2>
                <div className="grid grid-cols-3 gap-2.5">
                  {categorias.map((c) => <FichaCategoria key={c.slug} c={c} onClick={() => filtrar(c.slug, null)} />)}
                  <Link href="/appointments/new" className="flex flex-col items-center gap-1.5 rounded-2xl bg-primary-50 px-2 pb-2.5 pt-3 ring-1 ring-primary-700/15 transition-transform duration-150 active:scale-[0.97]">
                    <span className="flex h-16 items-center text-primary-700"><Bath className="h-9 w-9" strokeWidth={1.75} /></span>
                    <span className="flex min-h-[2.4em] items-center text-center text-[12.5px] font-semibold leading-tight text-primary-900">Baño y peluquería</span>
                  </Link>
                </div>
              </section>
            )}

            {favoritos.length > 0 && (
              <section className="mt-5">
                <div className="mb-1 flex items-center justify-between px-4">
                  <h2 className="flex items-center gap-1.5 font-display text-[17px] font-bold"><Heart className="h-4 w-4 text-primary-700" /> Tus favoritos</h2>
                  <Link href="/favoritos" className="py-2 text-sm font-semibold text-primary-700">Ver todos</Link>
                </div>
                <div className="flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
                  {favoritos.slice(0, 10).map((p) => <div key={p.id} className="w-[150px] shrink-0"><ProductCard p={p} onOpen={setAbierto} /></div>)}
                </div>
              </section>
            )}

            {repetir.length > 0 && (
              <section className="mt-5">
                <h2 className="mb-2.5 flex items-center gap-1.5 px-4 font-display text-[17px] font-bold">
                  <RotateCcw className="h-4 w-4 text-primary-700" /> Lo de siempre
                </h2>
                <div className="flex gap-3 overflow-x-auto px-4 pb-2 scrollbar-hide">
                  {repetir.map((p) => (
                    <div key={p.id} className="w-[150px] shrink-0">
                      <ProductCard p={toShop(p as unknown as Record<string, unknown>)} onOpen={setAbierto} />
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {marcas.length > 0 && (
          <section className="mt-5">
            <div className="mb-1 flex items-center justify-between px-4">
              <h2 className="font-display text-[17px] font-bold">¿Qué marca prefieres?</h2>
              <button type="button" onClick={() => setVerMarcas(true)} className="py-2 text-sm font-semibold text-primary-700">Ver las {marcas.length}</button>
            </div>
            <div className="flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-hide">
              {marcaElegida && (
                <button type="button" onClick={() => setMarca(null)} className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-gray-900 px-4 text-sm font-semibold text-white">
                  {marcaElegida.name}<X className="h-3.5 w-3.5" />
                </button>
              )}
              {marcas.slice(0, 12).filter((m) => m.slug !== marca).map((m) => (
                <button key={m.slug} type="button" onClick={() => filtrar(cat, m.slug)} className="h-10 shrink-0 rounded-full bg-white px-4 text-sm font-semibold text-gray-700 ring-1 ring-black/5">
                  {m.name}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="mt-5 px-4">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <h2 className="font-display text-[17px] font-bold">
              {filtrando ? (lista.isLoading ? 'Cargando…' : `${total} ${total === 1 ? 'producto' : 'productos'}`) : conCarrusel ? 'Más para mirar' : 'Todos los productos'}
            </h2>
            <label className="relative shrink-0">
              <span className="sr-only">Ordenar</span>
              <select
                value={orden}
                onChange={(e) => setOrden(e.target.value)}
                className="h-10 appearance-none rounded-full bg-white pl-4 pr-9 text-base font-semibold text-gray-700 outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-primary-700/40"
              >
                {ORDEN.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {lista.isLoading
              ? Array.from({ length: 6 }).map((_, i) => <ProductCardSkeleton key={i} />)
              : rejilla.map((p) => <ProductCard key={p.id} p={p} onOpen={setAbierto} />)}
            {isFetchingNextPage && Array.from({ length: 2 }).map((_, i) => <ProductCardSkeleton key={`m${i}`} />)}
          </div>

          {lista.isError && (
            <div className="flex flex-col items-center py-12 text-center">
              <p className="font-semibold">No pudimos cargar los productos</p>
              <button type="button" onClick={() => lista.refetch()} className="btn-primary mt-3">Reintentar</button>
            </div>
          )}
          {lista.isSuccess && productos.length === 0 && (
            <div className="flex flex-col items-center py-12 text-center">
              <p className="font-semibold">Aquí no hay productos disponibles ahora</p>
              <button type="button" onClick={() => filtrar(null, null)} className="btn-primary mt-3">Ver toda la tienda</button>
            </div>
          )}
          <div ref={centinela} className="h-4" />
        </section>
      </div>

      <ProductSheet
        product={abierto}
        pets={misPets.map((p) => ({ id: p.id, name: p.name, species: p.species }))}
        onClose={() => setAbierto(null)}
      />
      <BrandSheet abierta={verMarcas} marcas={marcas} elegida={marca} onElegir={(m) => filtrar(cat, m)} onClose={() => setVerMarcas(false)} />
      <CartBar />
    </div>
  );
}
