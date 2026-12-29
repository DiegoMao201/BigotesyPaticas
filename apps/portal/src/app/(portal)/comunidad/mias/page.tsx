'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, MessageCircle, PawPrint } from 'lucide-react';
import { comunidad, type MiPublicacion } from '@/lib/api';
import { formatRelativeDate } from '@/lib/utils';

const RUTA: Record<MiPublicacion['tipo'], string> = {
  lost: '/sos/',
  found: '/sos/encontrados/',
  adoption: '/adopcion/',
};

const ESTADO: Record<MiPublicacion['estado'], { texto: string; clase: string }> = {
  activa: { texto: 'Publicada', clase: 'bg-teal-light text-primary' },
  resuelta: { texto: 'Final feliz', clase: 'bg-green-light text-green' },
  cerrada: { texto: 'Cerrada', clase: 'bg-gray-100 text-gray-600' },
  oculta: { texto: 'En revisión', clase: 'bg-amber-light text-accent-700' },
};

export default function MisPublicacionesPage() {
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['comunidad-mias'], queryFn: comunidad.mias });

  return (
    <div className="flex flex-col gap-5 p-4 pt-6 pb-8">
      <div className="flex items-center gap-3 pr-12">
        <button onClick={() => router.back()} aria-label="Volver" className="-ml-2 rounded-xl p-2 hover:bg-gray-100">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1 className="font-display text-xl font-bold text-foreground">Mis publicaciones</h1>
          <p className="text-xs text-muted">Lo que publicaste en la comunidad. Tú decides cuándo cerrarlo o borrarlo.</p>
        </div>
      </div>

      {isLoading && [0, 1, 2].map((i) => <div key={i} className="card h-20 animate-pulse bg-gray-100" />)}

      {isError && (
        <div className="card flex flex-col items-center gap-2 py-8 text-center">
          <p className="text-sm text-muted">No pudimos cargar tus publicaciones</p>
          <button onClick={() => refetch()} className="btn-outline px-4 py-2 text-xs">Reintentar</button>
        </div>
      )}

      {data?.length === 0 && (
        <div className="card flex flex-col items-center gap-3 py-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-light text-primary">
            <PawPrint className="h-7 w-7" />
          </span>
          <p className="font-semibold text-foreground">Todavía no has publicado nada</p>
          <p className="max-w-[260px] text-xs text-muted">
            Aquí vas a ver las mascotas perdidas, los animalitos encontrados y las adopciones que publiques.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/sos" className="btn-outline px-4 py-2 text-xs">Ir a SOS</Link>
            <Link href="/adopcion" className="btn-outline px-4 py-2 text-xs">Ir a Adopción</Link>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {data?.map((p) => (
          <Link key={`${p.tipo}-${p.id}`} href={`${RUTA[p.tipo]}${p.id}`} className="card flex items-center gap-3 py-3 transition-shadow hover:shadow-card-hover">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-teal-light text-primary">
              {p.foto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.foto} alt="" className="h-full w-full object-cover" />
              ) : (
                <PawPrint className="h-6 w-6" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display font-bold text-foreground">{p.titulo}</p>
              <p className="text-xs text-muted">{p.detalle} · {formatRelativeDate(p.creada)}</p>
              <div className="mt-1.5 flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${ESTADO[p.estado].clase}`}>{ESTADO[p.estado].texto}</span>
                {p.comentarios > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                    <MessageCircle className="h-3 w-3" /> {p.comentarios}
                  </span>
                )}
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-gray-300" />
          </Link>
        ))}
      </div>
    </div>
  );
}
