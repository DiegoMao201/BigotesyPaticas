'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import Image from 'next/image';
import { Search, MessageCircle, ArrowRight } from 'lucide-react';
import { storeApi } from '@/lib/api';
import { ProductTile } from '@/components/catalog/ProductTile';
import { formatCurrency } from '@/lib/utils';
import { getWhatsAppUrl } from '@/lib/whatsapp-messages';
import { matchSitePages } from '@/lib/site-pages';

function MatchedPages({ q }: { q: string }) {
  const pages = matchSitePages(q);
  if (pages.length === 0) return null;
  return (
    <div className="mb-8 flex flex-col gap-3">
      {pages.map((p) => (
        <Link
          key={p.href}
          href={p.href}
          className="flex items-center gap-4 rounded-2xl border border-[#187f77]/25 bg-[#E6F5F1]/50 p-4 hover:bg-[#E6F5F1] transition-colors"
        >
          <span className="text-3xl shrink-0">{p.emoji}</span>
          <div className="flex-1 min-w-0">
            <p className="font-display font-bold text-[#0d4a45]">{p.title}</p>
            <p className="text-sm text-muted-foreground line-clamp-1">{p.description}</p>
          </div>
          <ArrowRight className="h-4 w-4 text-[#187f77] shrink-0" />
        </Link>
      ))}
    </div>
  );
}

function SearchResults() {
  const params = useSearchParams();
  const q = params.get('q') ?? '';

  const { data, isLoading, isError } = useQuery({
    queryKey: ['buscar', q],
    queryFn: () => storeApi.list({ q, per_page: 48 }),
    enabled: !!q,
    staleTime: 60_000,
  });

  if (!q) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground gap-3">
        <Search className="h-12 w-12 opacity-20" />
        <p className="text-lg">Escribe algo para buscar…</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="rounded-2xl bg-muted/30 animate-pulse h-64" />
        ))}
      </div>
    );
  }

  if (isError || !data) {
    return (
      <p className="text-center py-12 text-muted-foreground">
        Error buscando. Intenta de nuevo.
      </p>
    );
  }

  const matchedPages = matchSitePages(q);

  if (data.items.length === 0) {
    if (matchedPages.length > 0) {
      return (
        <div className="max-w-xl mx-auto py-6">
          <MatchedPages q={q} />
          <p className="text-center text-sm text-muted-foreground">
            No encontramos productos para &ldquo;{q}&rdquo;, pero sí esta sección.
          </p>
        </div>
      );
    }
    const waUrl = getWhatsAppUrl(
      `¡Hola! Busqué "${q}" en su sitio web y no encontré resultados. ¿Tienen algo similar disponible?`
    );
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground gap-4 text-center">
        <Search className="h-14 w-14 opacity-20" />
        <div>
          <p className="text-xl font-semibold text-foreground">Sin resultados para &ldquo;{q}&rdquo;</p>
          <p className="text-sm mt-1">Intenta con otra palabra o escríbenos por WhatsApp.</p>
        </div>
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-green-500 hover:bg-green-600 text-white font-semibold text-sm transition-colors"
        >
          <MessageCircle className="h-4 w-4" />
          Buscar por WhatsApp
        </a>
        <div className="mt-4 flex flex-wrap gap-2 justify-center">
          {['Perros', 'Gatos', 'Accesorios', 'Snacks'].map((cat) => (
            <Link
              key={cat}
              href={`/categorias/${cat.toLowerCase()}`}
              className="px-3 py-1.5 rounded-full border border-border text-sm hover:bg-secondary transition-colors"
            >
              {cat}
            </Link>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <MatchedPages q={q} />
      <p className="text-sm text-muted-foreground mb-6">
        {data.aproximado ? (
          <>No encontramos exactamente <strong>&ldquo;{q}&rdquo;</strong>. Esto es lo más parecido que tenemos:</>
        ) : (
          <>{data.total} resultado{data.total !== 1 ? 's' : ''} para <strong>&ldquo;{q}&rdquo;</strong></>
        )}
      </p>
      {/* Misma tarjeta que el catálogo: grande en celular y con botón Agregar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
        {data.items.map((p) => (
          <ProductTile key={p.id} p={p} />
        ))}
      </div>
    </>
  );
}

export default function BuscarPage() {
  return (
    <main className="container-wide py-6 md:py-10">
      <h1 className="text-xl md:text-2xl font-display font-bold mb-4 md:mb-6">Resultados de búsqueda</h1>
      <Suspense fallback={
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="rounded-2xl bg-muted/30 animate-pulse h-64" />
          ))}
        </div>
      }>
        <SearchResults />
      </Suspense>
    </main>
  );
}
