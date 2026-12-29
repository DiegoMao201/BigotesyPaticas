'use client';

/**
 * Comunidad segura (27-dic-2026): reglas, reportar y bloquear.
 *
 * Google Play pide, en apps donde la gente publica, tres cosas: reglas que se aceptan
 * antes de publicar, un botón para reportar dentro de la app y una forma de bloquear a
 * quien publica. Las reglas y los motivos vienen de la API (una sola fuente: la misma
 * lista se ve en la web, en la app y en los términos).
 */

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { Ban, Check, ChevronRight, Flag, Loader2, ShieldCheck, UserX } from 'lucide-react';
import { comunidad, type TipoPublicacion } from '@/lib/api';

const RESORTE = { type: 'spring', stiffness: 380, damping: 38 } as const;

function useReglas() {
  return useQuery({ queryKey: ['comunidad-reglas'], queryFn: comunidad.reglas, staleTime: 3_600_000 });
}

export function useEstadoReglas() {
  return useQuery({ queryKey: ['comunidad-estado'], queryFn: comunidad.estado, staleTime: 300_000 });
}

/** Hoja inferior común: fondo que oscurece, sube con resorte, se cierra tocando afuera. */
export function Hoja({ abierta, onCerrar, children }: { abierta: boolean; onCerrar: () => void; children: ReactNode }) {
  // Se pinta en <body>: dentro de una `.card` (que lleva backdrop-filter) un `fixed` queda
  // encerrado en la tarjeta en vez de cubrir la pantalla (29-dic-2026).
  const [montada, setMontada] = useState(false);
  useEffect(() => setMontada(true), []);
  if (!montada) return null;
  return createPortal(
    <AnimatePresence>
      {abierta && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={(e) => {
            e.stopPropagation();
            onCerrar();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[430px] max-h-[88dvh] overflow-y-auto rounded-t-[1.75rem] bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={RESORTE}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto -mt-2 mb-4 h-1 w-10 rounded-full bg-gray-200" />
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

/** Las reglas, numeradas. Se usa en la hoja de reglas y donde haga falta leerlas. */
export function ListaReglas() {
  const { data, isLoading } = useReglas();
  if (isLoading) return <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-primary" />;
  return (
    <ol className="flex flex-col gap-3">
      {data?.reglas.map((r, i) => (
        <li key={r.titulo} className="flex gap-3">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-light text-xs font-bold text-primary">
            {i + 1}
          </span>
          <div>
            <p className="text-sm font-semibold text-foreground">{r.titulo}</p>
            <p className="text-[13px] leading-relaxed text-gray-600">{r.texto}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * Casilla "Acepto las reglas" para los formularios de publicar. Si la persona ya aceptó
 * la versión vigente, se queda como una línea discreta (no se le vuelve a pedir).
 * `onChange` recibe true cuando puede publicar.
 */
export function AceptarReglas({ valor, onChange }: { valor: boolean; onChange: (v: boolean) => void }) {
  const { data: estado } = useEstadoReglas();
  const [verReglas, setVerReglas] = useState(false);
  const yaAceptadas = estado?.aceptadas === true;

  return (
    <>
      {yaAceptadas ? (
        <button
          type="button"
          onClick={() => setVerReglas(true)}
          className="flex items-center gap-2 text-left text-xs text-muted"
        >
          <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
          Publicas bajo las <span className="font-semibold text-primary underline underline-offset-2">reglas de la comunidad</span>
        </button>
      ) : (
        <div className="flex items-start gap-3 rounded-2xl border border-border bg-teal-light/60 p-3">
          <button
            type="button"
            role="checkbox"
            aria-checked={valor}
            onClick={() => onChange(!valor)}
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors ${
              valor ? 'border-primary bg-primary' : 'border-gray-300 bg-white'
            }`}
          >
            {valor && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
          </button>
          <p className="text-xs leading-relaxed text-gray-700">
            Leí y acepto las{' '}
            <button type="button" onClick={() => setVerReglas(true)} className="font-semibold text-primary underline underline-offset-2">
              reglas de la comunidad
            </button>
            : publico animales reales, no vendo animales y respeto a los demás. Si las incumplo, la tienda puede
            ocultar mi publicación o suspender mi cuenta.
          </p>
        </div>
      )}
      <Hoja abierta={verReglas} onCerrar={() => setVerReglas(false)}>
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-light">
            <ShieldCheck className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold leading-tight">Reglas de la comunidad</h2>
            <p className="text-xs text-muted">Para que esto siga siendo un lugar seguro para los animales</p>
          </div>
        </div>
        <ListaReglas />
        {!yaAceptadas && (
          <button
            type="button"
            onClick={() => {
              onChange(true);
              setVerReglas(false);
            }}
            className="btn-primary mt-5 w-full"
          >
            Acepto las reglas
          </button>
        )}
        <button type="button" onClick={() => setVerReglas(false)} className="mt-2 w-full py-3 text-sm font-semibold text-gray-600">
          Cerrar
        </button>
      </Hoja>
    </>
  );
}

/** Tras publicar, el estado cambia: se refresca para que la casilla no vuelva a salir. */
export function useRefrescarReglas() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['comunidad-estado'] });
}

/** Hoja para reportar: motivo (de la API) + detalle opcional. */
function HojaReportar({
  abierta,
  onCerrar,
  tipo,
  id,
}: {
  abierta: boolean;
  onCerrar: () => void;
  tipo: TipoPublicacion;
  id: string;
}) {
  const { data } = useReglas();
  const [motivo, setMotivo] = useState<string | null>(null);
  const [detalle, setDetalle] = useState('');
  const { mutate, isPending } = useMutation({
    mutationFn: () => comunidad.reportar({ entity_type: tipo, entity_id: id, reason: motivo!, details: detalle.trim() || undefined }),
    onSuccess: (r) => {
      toast.success(r.ya_reportado ? 'Ya la habías reportado' : 'Reporte enviado', { description: r.mensaje });
      setMotivo(null);
      setDetalle('');
      onCerrar();
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo enviar el reporte'),
  });

  return (
    <Hoja abierta={abierta} onCerrar={() => !isPending && onCerrar()}>
      <h2 className="font-display text-lg font-bold">¿Qué pasa con esta publicación?</h2>
      <p className="mt-1 text-xs text-muted">
        La tienda revisa cada reporte. Quien publicó no sabe quién reportó.
      </p>
      <div className="mt-4 flex flex-col gap-1.5" role="radiogroup">
        {data?.motivos.map((m) => {
          const activo = motivo === m.codigo;
          return (
            <button
              key={m.codigo}
              type="button"
              role="radio"
              aria-checked={activo}
              onClick={() => setMotivo(m.codigo)}
              className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm transition-colors ${
                activo ? 'border-coral bg-coral-light font-semibold text-coral' : 'border-border text-foreground'
              }`}
            >
              {m.texto}
              {activo && <Check className="h-4 w-4 shrink-0" strokeWidth={3} />}
            </button>
          );
        })}
      </div>
      {motivo && (
        <textarea
          className="input-field mt-3 min-h-[72px] resize-none"
          maxLength={1000}
          placeholder="Si quieres, cuéntanos más (opcional)"
          value={detalle}
          onChange={(e) => setDetalle(e.target.value)}
        />
      )}
      <button
        type="button"
        disabled={!motivo || isPending}
        onClick={() => mutate()}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-coral py-3.5 text-sm font-bold text-white disabled:opacity-40"
      >
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flag className="h-4 w-4" />}
        Enviar reporte
      </button>
      <button type="button" disabled={isPending} onClick={onCerrar} className="mt-2 w-full py-3 text-sm font-semibold text-gray-600">
        Cancelar
      </button>
    </Hoja>
  );
}

/** Confirmación antes de bloquear: se dice qué pasa y que se puede deshacer. */
function HojaBloquear({
  abierta,
  onCerrar,
  tipo,
  id,
  onBloqueado,
}: {
  abierta: boolean;
  onCerrar: () => void;
  tipo: TipoPublicacion;
  id: string;
  onBloqueado?: () => void;
}) {
  const qc = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: () => comunidad.bloquear(tipo, id),
    onSuccess: (r) => {
      toast.success(`Bloqueaste a ${r.nombre}`, { description: 'Lo puedes deshacer en Mi perfil › Usuarios bloqueados.' });
      qc.invalidateQueries({ queryKey: ['comunidad-bloqueados'] });
      onCerrar();
      onBloqueado?.();
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo bloquear'),
  });
  return (
    <Hoja abierta={abierta} onCerrar={() => !isPending && onCerrar()}>
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gray-100">
        <UserX className="h-5 w-5 text-gray-700" />
      </div>
      <h2 className="mt-3 font-display text-lg font-bold">¿Bloquear a esta persona?</h2>
      <ul className="mt-2 space-y-1.5 text-sm text-gray-600">
        <li>• Dejas de ver sus publicaciones y avisos en la app.</li>
        <li>• Ya no podrá enviarte avistamientos en tus reportes.</li>
        <li>• No le avisamos que la bloqueaste, y lo puedes deshacer cuando quieras.</li>
      </ul>
      <p className="mt-3 text-xs text-muted">
        Si la publicación incumple las reglas, mejor repórtala: así la tienda la revisa para todos.
      </p>
      <button
        type="button"
        disabled={isPending}
        onClick={() => mutate()}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-gray-900 py-3.5 text-sm font-bold text-white disabled:opacity-40"
      >
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
        Bloquear
      </button>
      <button type="button" disabled={isPending} onClick={onCerrar} className="mt-2 w-full py-3 text-sm font-semibold text-gray-600">
        Cancelar
      </button>
    </Hoja>
  );
}

/**
 * Pie de una publicación ajena: "Reportar" y, si la publicó alguien con cuenta,
 * "Bloquear". En lo propio no se muestra nada.
 */
export function AccionesPublicacion({
  tipo,
  id,
  esMio,
  conAutor = true,
  onBloqueado,
}: {
  tipo: TipoPublicacion;
  id: string;
  esMio?: boolean;
  conAutor?: boolean;
  onBloqueado?: () => void;
}) {
  const [hoja, setHoja] = useState<'reportar' | 'bloquear' | null>(null);
  if (esMio) return null;
  return (
    <>
      <div className="flex items-center justify-center gap-1 pt-1 text-xs text-muted">
        <button type="button" onClick={() => setHoja('reportar')} className="flex items-center gap-1.5 rounded-full px-3 py-2 hover:bg-gray-100">
          <Flag className="h-3.5 w-3.5" /> Reportar
        </button>
        {conAutor && (
          <>
            <span aria-hidden className="text-gray-300">·</span>
            <button type="button" onClick={() => setHoja('bloquear')} className="flex items-center gap-1.5 rounded-full px-3 py-2 hover:bg-gray-100">
              <Ban className="h-3.5 w-3.5" /> Bloquear
            </button>
          </>
        )}
      </div>
      <HojaReportar abierta={hoja === 'reportar'} onCerrar={() => setHoja(null)} tipo={tipo} id={id} />
      {conAutor && (
        <HojaBloquear abierta={hoja === 'bloquear'} onCerrar={() => setHoja(null)} tipo={tipo} id={id} onBloqueado={onBloqueado} />
      )}
    </>
  );
}

/** Botón chico de reportar, para un avistamiento o comentario dentro de una lista. */
export function ReportarMini({ tipo, id }: { tipo: TipoPublicacion; id: string }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Reportar"
        onClick={() => setAbierta(true)}
        className="-m-2 rounded-full p-2 text-gray-400 hover:bg-gray-100 hover:text-coral"
      >
        <Flag className="h-3.5 w-3.5" />
      </button>
      <HojaReportar abierta={abierta} onCerrar={() => setAbierta(false)} tipo={tipo} id={id} />
    </>
  );
}

/** Aviso en lo propio cuando la tienda o los reportes lo ocultaron. */
export function AvisoOculto() {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-amber/40 bg-amber-light p-3 text-xs leading-relaxed text-gray-700">
      <Flag className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
      <p>
        <span className="font-semibold">Esta publicación está oculta mientras la tienda la revisa.</span> Solo tú la ves.
        Si crees que es un error, escríbenos por WhatsApp.
      </p>
    </div>
  );
}

/** Perfil › Usuarios bloqueados. */
export function UsuariosBloqueados() {
  const qc = useQueryClient();
  const [abierta, setAbierta] = useState(false);
  const { data = [] } = useQuery({ queryKey: ['comunidad-bloqueados'], queryFn: comunidad.bloqueados });
  const { mutate: desbloquear, isPending, variables } = useMutation({
    mutationFn: (id: string) => comunidad.desbloquear(id),
    onSuccess: () => {
      toast.success('Desbloqueado');
      qc.invalidateQueries({ queryKey: ['comunidad-bloqueados'] });
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo desbloquear'),
  });

  return (
    <>
      <button onClick={() => setAbierta(true)} className="card flex w-full items-center gap-3 py-3 text-left">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-100">
          <UserX className="h-4 w-4 text-gray-700" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold">Usuarios bloqueados</p>
          <p className="text-xs text-muted">{data.length ? `${data.length} bloqueado${data.length === 1 ? '' : 's'}` : 'No has bloqueado a nadie'}</p>
        </div>
        <ChevronRight className="h-4 w-4 text-gray-400" />
      </button>
      <Hoja abierta={abierta} onCerrar={() => setAbierta(false)}>
        <h2 className="font-display text-lg font-bold">Usuarios bloqueados</h2>
        <p className="mt-1 text-xs text-muted">No ves sus publicaciones y no te pueden enviar avistamientos.</p>
        {data.length === 0 ? (
          <p className="my-8 text-center text-sm text-muted">No has bloqueado a nadie.</p>
        ) : (
          <ul className="mt-4 divide-y divide-border">
            {data.map((u) => (
              <li key={u.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-semibold">{u.nombre}</p>
                  <p className="text-[11px] text-muted">Desde el {new Date(u.desde).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                </div>
                <button
                  type="button"
                  disabled={isPending && variables === u.id}
                  onClick={() => desbloquear(u.id)}
                  className="rounded-full border border-border px-4 py-2 text-xs font-semibold text-foreground disabled:opacity-40"
                >
                  {isPending && variables === u.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Desbloquear'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={() => setAbierta(false)} className="mt-2 w-full py-3 text-sm font-semibold text-gray-600">
          Cerrar
        </button>
      </Hoja>
    </>
  );
}
