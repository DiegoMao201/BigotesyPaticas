'use client';

/**
 * Foro y control de lo propio (29-dic-2026).
 *
 * - <Foro>: la conversación de una publicación (perdido, encontrado o adopción). Se comenta
 *   con la cuenta, con el primer nombre; cada quien borra lo suyo y quien publicó puede
 *   quitar cualquier comentario de su publicación. Lo ajeno se puede reportar.
 * - <ControlPublicacion>: solo para quien publicó. Contar el final feliz (sale de las listas
 *   y se celebra 30 días en la web) o eliminar la publicación del todo.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, MessageCircle, PartyPopper, Send, Share2, Trash2 } from 'lucide-react';
import { comunidad, type ComentarioForo, type TipoForo } from '@/lib/api';
import { AceptarReglas, Hoja, ReportarMini, useEstadoReglas, useRefrescarReglas } from './Comunidad';

function hace(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d < 30) return `hace ${d} d`;
  return new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
}

export function Foro({ tipo, id, ayuda }: { tipo: TipoForo; id: string; ayuda: string }) {
  const qc = useQueryClient();
  const clave = ['foro', tipo, id];
  const [texto, setTexto] = useState('');
  const [acepta, setAcepta] = useState(false);
  const { data: estado } = useEstadoReglas();
  const refrescarReglas = useRefrescarReglas();
  const puede = estado?.aceptadas === true || acepta;

  const { data: comentarios, isLoading } = useQuery({
    queryKey: clave,
    queryFn: () => comunidad.foro(tipo, id),
    refetchInterval: 30_000,
  });

  const { mutate: enviar, isPending: enviando } = useMutation({
    mutationFn: () => comunidad.comentar(tipo, id, texto.trim(), acepta || undefined),
    onSuccess: (nuevo) => {
      qc.setQueryData<ComentarioForo[]>(clave, (v) => [...(v ?? []), nuevo]);
      setTexto('');
      refrescarReglas();
    },
    onError: (e: Error) => toast.error(e.message ?? 'No se pudo enviar el comentario'),
  });

  const { mutate: borrar, variables: borrando } = useMutation({
    mutationFn: (cid: string) => comunidad.borrarComentario(cid),
    onSuccess: (_r, cid) => qc.setQueryData<ComentarioForo[]>(clave, (v) => (v ?? []).filter((c) => c.id !== cid)),
    onError: (e: Error) => toast.error(e.message ?? 'No se pudo borrar'),
  });

  const total = comentarios?.length ?? 0;

  return (
    <section className="flex flex-col gap-3" aria-label="Foro de la publicación">
      <p className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted">
        <MessageCircle className="h-3.5 w-3.5" /> Foro {total > 0 && `· ${total}`}
      </p>

      {isLoading && <div className="card h-16 animate-pulse bg-gray-100" />}

      {!isLoading && total === 0 && (
        <p className="px-1 text-xs leading-relaxed text-muted">{ayuda}</p>
      )}

      {comentarios?.map((c) => (
        <div key={c.id} className="card py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-foreground">
              <span className="truncate">{c.es_mio ? 'Tú' : c.autor}</span>
              {c.es_del_autor && (
                <span className="shrink-0 rounded-full bg-teal-light px-2 py-0.5 text-[10px] font-bold text-primary">
                  Quien publicó
                </span>
              )}
            </p>
            <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted">
              {hace(c.creado)}
              {c.es_mio ? (
                <button
                  type="button"
                  aria-label="Borrar mi comentario"
                  onClick={() => borrar(c.id)}
                  disabled={borrando === c.id}
                  className="-m-2 rounded-full p-2 text-gray-400 hover:bg-gray-100 hover:text-coral"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : (
                <ReportarMini tipo="comment" id={c.id} />
              )}
            </span>
          </div>
          <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-gray-700">{c.texto}</p>
        </div>
      ))}

      <div className="card flex flex-col gap-3">
        <div className="flex items-end gap-2">
          <textarea
            className="input-field min-h-[46px] flex-1 resize-none"
            rows={texto.length > 60 ? 3 : 1}
            maxLength={500}
            placeholder="Escribe algo que ayude…"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
          <button
            type="button"
            aria-label="Enviar comentario"
            onClick={() => enviar()}
            disabled={enviando || texto.trim().length < 2 || !puede}
            className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl bg-primary-700 text-white transition-transform active:scale-95 disabled:opacity-40"
          >
            {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
        <AceptarReglas valor={acepta} onChange={setAcepta} />
      </div>
    </section>
  );
}

const TEXTOS: Record<TipoForo, { resuelto: string; titulo: string; pista: string; hecho: string }> = {
  lost: {
    resuelto: 'Ya apareció',
    titulo: '¡Qué alegría! ¿Ya está en casa?',
    pista: 'Cuéntale a la comunidad cómo apareció (opcional)',
    hecho: '¡Qué buena noticia! Les avisamos a los vecinos que estaban pendientes',
  },
  found: {
    resuelto: 'Ya volvió con su familia',
    titulo: '¿Ya volvió con su familia?',
    pista: 'Cuenta cómo fue el reencuentro (opcional)',
    hecho: '¡Gracias por cuidarlo! Quedó como final feliz',
  },
  adoption: {
    resuelto: 'Ya encontró hogar',
    titulo: '¿Ya se concretó la adopción?',
    pista: 'Cuenta cómo le fue (opcional)',
    hecho: '¡Qué buena noticia! Quedó como final feliz',
  },
};

export function ControlPublicacion({
  tipo,
  id,
  activa,
  onResuelta,
  onEliminada,
}: {
  tipo: TipoForo;
  id: string;
  /** Sigue abierta: se puede dar por resuelta. Eliminar se puede siempre. */
  activa: boolean;
  onResuelta: () => void;
  onEliminada: () => void;
}) {
  const qc = useQueryClient();
  const t = TEXTOS[tipo];
  const [hoja, setHoja] = useState<'resolver' | 'eliminar' | null>(null);
  const [nota, setNota] = useState('');

  const refrescar = () => {
    for (const k of ['comunidad-mias', 'sos-nearby', 'rescues-list', 'adopcion-lista']) {
      qc.invalidateQueries({ queryKey: [k] });
    }
  };

  const { mutate: resolver, isPending: resolviendo } = useMutation({
    mutationFn: () => comunidad.resolver(tipo, id, nota.trim()),
    onSuccess: () => {
      toast.success(t.hecho);
      setHoja(null);
      refrescar();
      onResuelta();
    },
    onError: (e: Error) => toast.error(e.message ?? 'No se pudo actualizar'),
  });

  const { mutate: eliminar, isPending: eliminando } = useMutation({
    mutationFn: () => comunidad.eliminar(tipo, id),
    onSuccess: () => {
      toast.success('Publicación eliminada');
      setHoja(null);
      refrescar();
      onEliminada();
    },
    onError: (e: Error) => toast.error(e.message ?? 'No se pudo eliminar'),
  });

  return (
    <div className="card flex flex-col gap-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Tu publicación</p>
      {activa && (
        <button type="button" onClick={() => setHoja('resolver')} className="btn-primary bg-emerald-600 hover:bg-emerald-700">
          <PartyPopper className="h-4 w-4" /> {t.resuelto}
        </button>
      )}
      <button
        type="button"
        onClick={() => setHoja('eliminar')}
        className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-coral transition-colors hover:bg-coral/10 active:scale-95"
      >
        <Trash2 className="h-4 w-4" /> Eliminar publicación
      </button>

      <Hoja abierta={hoja === 'resolver'} onCerrar={() => !resolviendo && setHoja(null)}>
        <h2 className="font-display text-lg font-bold leading-tight">{t.titulo}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          La publicación sale de las listas y queda 30 días como final feliz en bigotesypaticas.com.
        </p>
        <textarea
          className="input-field mt-4 min-h-[90px] resize-none"
          maxLength={500}
          placeholder={t.pista}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
        />
        <button type="button" onClick={() => resolver()} disabled={resolviendo} className="btn-primary mt-4 w-full bg-emerald-600 hover:bg-emerald-700">
          {resolviendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <PartyPopper className="h-4 w-4" />} {t.resuelto}
        </button>
        <button type="button" onClick={() => setHoja(null)} disabled={resolviendo} className="mt-2 w-full py-3 text-sm font-semibold text-gray-600">
          Todavía no
        </button>
      </Hoja>

      <Hoja abierta={hoja === 'eliminar'} onCerrar={() => !eliminando && setHoja(null)}>
        <h2 className="font-display text-lg font-bold leading-tight">¿Eliminar esta publicación?</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Se borra de la app y de la web, con sus comentarios. No se puede deshacer.
        </p>
        <button
          type="button"
          onClick={() => eliminar()}
          disabled={eliminando}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-coral px-5 py-3 text-sm font-semibold text-white active:scale-95 disabled:opacity-50"
        >
          {eliminando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Sí, eliminar
        </button>
        <button type="button" onClick={() => setHoja(null)} disabled={eliminando} className="mt-2 w-full py-3 text-sm font-semibold text-gray-600">
          Conservarla
        </button>
      </Hoja>
    </div>
  );
}

const PUBLICA: Record<TipoForo, string> = {
  lost: 'https://bigotesypaticas.com/mascotas-perdidas/',
  found: 'https://bigotesypaticas.com/mascotas-encontradas/',
  adoption: 'https://bigotesypaticas.com/adopcion/',
};

/** Compartir la publicación (WhatsApp, redes…) con su enlace público: es lo que más ayuda. */
export function Compartir({ tipo, id, texto }: { tipo: TipoForo; id: string; texto: string }) {
  const url = `${PUBLICA[tipo]}${id}`;
  async function compartir() {
    try {
      if (navigator.share) await navigator.share({ text: texto, url });
      else {
        await navigator.clipboard.writeText(`${texto} ${url}`);
        toast.success('Enlace copiado');
      }
    } catch {
      /* la persona cerró el menú de compartir */
    }
  }
  return (
    <button type="button" onClick={compartir} className="btn-outline w-full">
      <Share2 className="h-4 w-4" /> Compartir para que más gente ayude
    </button>
  );
}
