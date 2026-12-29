'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Heart, ChevronLeft, Home, Search, PawPrint, FolderHeart } from 'lucide-react';
import { adoption } from '@/lib/api';
import { formatRelativeDate } from '@/lib/utils';

export default function AdoptionHubPage() {
  const [tipo, setTipo] = useState<'offer' | 'want'>('offer');
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['adopcion-lista', tipo],
    queryFn: () => adoption.list(tipo),
  });

  return (
    <div className="flex flex-col gap-5 pb-4">
      <div
        className="px-4 pt-6 pb-6"
        style={{
          background: 'linear-gradient(145deg, #2fc4a8 0%, #187f77 55%, #085041 100%)',
          borderRadius: '0 0 28px 28px',
          boxShadow: '0 8px 24px rgba(24,127,119,0.28)',
        }}
      >
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-white/80 text-xs font-semibold mb-2">
          <ChevronLeft className="h-3.5 w-3.5" /> Inicio
        </Link>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-white/80 text-xs font-semibold uppercase tracking-wide">Comunidad Bigotes y Paticas</p>
            <h1 className="font-display text-2xl font-extrabold text-white mt-0.5">Foro de Adopción</h1>
          </div>
          <div className="h-14 w-14 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center">
            <Heart className="h-7 w-7 text-white" strokeWidth={2.2} />
          </div>
        </div>
        <p className="text-white/90 text-sm mt-3 leading-relaxed">
          Animales que buscan hogar y personas que quieren adoptar. Lo que publiques también sale en bigotesypaticas.com.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/adopcion/publicar" className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-[#187f77] shadow-lg active:scale-95 transition-transform">
            <Home className="h-4 w-4" /> Dar en adopción
          </Link>
          <Link href="/adopcion/buscar" className="inline-flex items-center gap-2 rounded-xl bg-white/15 backdrop-blur px-4 py-3 text-sm font-bold text-white active:scale-95 transition-transform">
            <Search className="h-4 w-4" /> Busco adoptar
          </Link>
          <Link href="/comunidad/mias" className="inline-flex items-center gap-2 rounded-xl bg-white/15 backdrop-blur px-4 py-3 text-sm font-bold text-white active:scale-95 transition-transform">
            <FolderHeart className="h-4 w-4" /> Mis publicaciones
          </Link>
        </div>
      </div>

      <div className="px-4 flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-gray-100 p-1" role="tablist">
          {([['offer', 'Buscan hogar'], ['want', 'Quieren adoptar']] as const).map(([k, texto]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tipo === k}
              onClick={() => setTipo(k)}
              className={`rounded-xl py-2.5 text-sm font-semibold transition-colors ${tipo === k ? 'bg-white text-primary shadow-sm' : 'text-muted'}`}
            >
              {texto}
            </button>
          ))}
        </div>

        {isLoading && (
          <div className="grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl bg-gray-100" />)}
          </div>
        )}

        {isError && (
          <div className="card flex flex-col items-center gap-2 py-8 text-center">
            <p className="text-sm text-muted">No pudimos cargar las publicaciones</p>
            <button onClick={() => refetch()} className="btn-outline px-4 py-2 text-xs">Reintentar</button>
          </div>
        )}

        {data?.length === 0 && (
          <div className="card flex flex-col items-center gap-2 py-12 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-light text-primary"><PawPrint className="h-7 w-7" /></span>
            <p className="font-semibold text-foreground">
              {tipo === 'offer' ? 'No hay animalitos en adopción por ahora' : 'Nadie ha publicado que busca adoptar'}
            </p>
            <p className="text-xs text-muted">Sé la primera persona en publicar</p>
          </div>
        )}

        {tipo === 'offer' ? (
          <div className="grid grid-cols-2 gap-3">
            {data?.map((l) => (
              <Link key={l.id} href={`/adopcion/${l.id}`} className="card flex flex-col overflow-hidden p-0 transition-shadow hover:shadow-card-hover">
                <div className="flex aspect-square items-center justify-center overflow-hidden bg-teal-light text-primary/40">
                  {l.photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={l.photos[0]} alt={l.title} loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <PawPrint className="h-8 w-8" />
                  )}
                </div>
                <div className="p-2.5">
                  <p className="line-clamp-2 font-display text-sm font-bold leading-tight text-foreground">{l.title}</p>
                  <p className="mt-1 truncate text-[11px] text-muted">
                    {[l.species, l.breed].filter(Boolean).join(' · ') || formatRelativeDate(l.created_at)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {data?.map((l) => (
              <Link key={l.id} href={`/adopcion/${l.id}`} className="card flex flex-col gap-1 py-3 transition-shadow hover:shadow-card-hover">
                <p className="font-display font-bold text-foreground">{l.title}</p>
                {l.description && <p className="line-clamp-2 text-xs leading-relaxed text-muted">{l.description}</p>}
                <p className="text-[11px] text-muted">
                  {[l.species, l.breed, formatRelativeDate(l.created_at)].filter(Boolean).join(' · ')}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
