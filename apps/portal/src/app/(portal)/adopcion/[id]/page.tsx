'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MapPin, MessageCircle, PartyPopper, PawPrint, Phone, Truck } from 'lucide-react';
import { adoption } from '@/lib/api';
import { formatRelativeDate, whatsappA } from '@/lib/utils';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { PhotoLightbox } from '@/components/PhotoLightbox';
import { AccionesPublicacion, AvisoOculto } from '@/components/portal/Comunidad';
import { Compartir, ControlPublicacion, Foro } from '@/components/portal/Foro';

export default function AdoptionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [foto, setFoto] = useState<number | null>(null);

  const { data: l, isLoading, isError } = useQuery({
    queryKey: ['adopcion-detalle', id],
    queryFn: () => adoption.get(id),
    retry: false,
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError || !l) {
    return (
      <div className="flex flex-col items-center gap-3 p-8 pt-20 text-center">
        <p className="font-semibold text-foreground">Esta publicación ya no está disponible</p>
        <button onClick={() => router.replace('/adopcion')} className="btn-outline px-4 py-2 text-xs">Ver el foro de adopción</button>
      </div>
    );
  }

  const ofrece = l.post_type === 'offer';
  const resuelta = l.outcome === 'matched';
  const abierta = l.status === 'open' && !resuelta;
  const wa = whatsappA(
    l.contact_phone,
    ofrece
      ? `Hola, vi en Bigotes y Paticas tu publicación "${l.title}" y me interesa adoptar. ¿Sigue disponible?`
      : `Hola, vi en Bigotes y Paticas que buscas adoptar ("${l.title}"). Tengo un animalito que podría interesarte.`
  );

  return (
    <div className="flex flex-col gap-4 p-4 pt-6 pb-8">
      <div className="flex items-center gap-3">
        <button onClick={() => router.back()} aria-label="Volver" className="-ml-2 rounded-xl p-2 hover:bg-gray-100">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="rounded-full bg-teal-light px-2.5 py-1 text-[11px] font-bold text-primary">
          {ofrece ? 'En adopción' : 'Busca adoptar'}
        </span>
      </div>

      {l.es_mio && l.oculto && <AvisoOculto />}

      {l.photos.length > 0 && (
        <div className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 scrollbar-hide">
          {l.photos.map((url, i) => (
            <button key={url} onClick={() => setFoto(i)} className={`shrink-0 snap-center overflow-hidden rounded-2xl bg-teal-light ${l.photos.length === 1 ? 'w-full' : 'w-[82%]'}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`${l.title} — foto ${i + 1}`} className="aspect-[4/3] w-full object-cover" />
            </button>
          ))}
        </div>
      )}

      <div className="card flex flex-col gap-2">
        <h1 className="font-display text-xl font-bold leading-tight text-foreground">{l.title}</h1>
        <p className="text-xs text-muted">
          {[l.species, l.breed, `Publicado ${formatRelativeDate(l.created_at).toLowerCase()}`].filter(Boolean).join(' · ')}
        </p>
        {l.description && <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700">{l.description}</p>}
        {l.address && (
          <p className="flex items-start gap-1.5 border-t border-border pt-2 text-xs text-muted">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {l.address}
          </p>
        )}
        {l.delivery_notes && (
          <p className="flex items-start gap-1.5 text-xs text-muted">
            <Truck className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {l.delivery_notes}
          </p>
        )}
        {l.photos.length === 0 && ofrece && (
          <p className="flex items-center gap-1.5 text-xs text-muted"><PawPrint className="h-3.5 w-3.5" /> Sin fotos todavía</p>
        )}
      </div>

      {resuelta && (
        <div className="completion-banner flex items-center gap-3 text-white">
          <PartyPopper className="h-6 w-6 shrink-0" />
          <p className="text-sm font-semibold">{ofrece ? '¡Ya encontró hogar!' : '¡Ya encontró a su compañero!'} Gracias a la comunidad.</p>
        </div>
      )}

      {abierta && !l.es_mio && (
        <div className="card flex flex-col gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Contactar a quien publicó</p>
          <div className="grid grid-cols-2 gap-3">
            <a href={`tel:${l.contact_phone}`} className="btn-outline text-sm"><Phone className="h-4 w-4" /> Llamar</a>
            <a href={wa} target="_blank" rel="noopener noreferrer" className="btn-primary text-sm"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
          </div>
          <p className="text-[11px] leading-relaxed text-muted">
            Bigotes y Paticas conecta a las personas; la adopción la acuerdan entre ustedes. Nunca pagues por un animal.
          </p>
        </div>
      )}

      {abierta && (
        <Compartir tipo="adoption" id={l.id} texto={ofrece ? `En adopción: ${l.title}.` : `${l.title}.`} />
      )}

      {l.es_mio && (
        <ControlPublicacion
          tipo="adoption"
          id={l.id}
          activa={abierta}
          onResuelta={() => qc.invalidateQueries({ queryKey: ['adopcion-detalle', id] })}
          onEliminada={() => router.replace('/comunidad/mias')}
        />
      )}

      <Foro tipo="adoption" id={l.id} ayuda="Nadie ha comentado. Pregunta lo que necesites saber o cuenta si puedes ayudar." />

      <AccionesPublicacion tipo="adoption" id={l.id} esMio={l.es_mio} conAutor={l.con_cuenta !== false} onBloqueado={() => router.replace('/adopcion')} />

      {foto !== null && (
        <PhotoLightbox
          photos={l.photos.map((url) => ({ url, caption: null }))}
          index={foto}
          onClose={() => setFoto(null)}
          onIndexChange={setFoto}
        />
      )}
    </div>
  );
}
