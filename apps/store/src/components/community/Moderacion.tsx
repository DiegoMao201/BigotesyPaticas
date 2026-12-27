'use client';

/**
 * Reportar publicaciones y aceptar las reglas de la comunidad en la web (27-dic-2026).
 *
 * Sin cuenta: el reporte se cuenta una vez por conexión y 3 personas distintas ocultan
 * la publicación mientras la tienda la revisa. Los motivos vienen de la API (los mismos
 * de la app), así que no hay dos listas que se desincronicen.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Flag, Loader2, X } from 'lucide-react';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || '';

type Tipo = 'lost' | 'found' | 'adoption' | 'comment';
type Motivo = { codigo: string; texto: string };

let motivosCache: Motivo[] | null = null;

function useMotivos(activo: boolean) {
  const [motivos, setMotivos] = useState<Motivo[] | null>(motivosCache);
  useEffect(() => {
    if (!activo || motivosCache) return;
    fetch(`${API_BASE}/v1/community/reglas`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.motivos) {
          motivosCache = d.motivos;
          setMotivos(d.motivos);
        }
      })
      .catch(() => {});
  }, [activo]);
  return motivos;
}

function Dialogo({ tipo, id, onCerrar }: { tipo: Tipo; id: string; onCerrar: () => void }) {
  const motivos = useMotivos(true);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [detalle, setDetalle] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !enviando && onCerrar();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [enviando, onCerrar]);

  async function enviar() {
    if (!motivo) return;
    setEnviando(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/v1/community/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity_type: tipo, entity_id: id, reason: motivo, details: detalle.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'No se pudo enviar el reporte');
      setResultado(data.mensaje ?? 'Gracias. La tienda revisará la publicación.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={() => !enviando && onCerrar()}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reportar-titulo"
        className="relative w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-2xl"
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Cerrar"
          onClick={onCerrar}
          className="absolute right-4 top-4 rounded-full p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
        >
          <X className="h-4 w-4" />
        </button>
        {resultado ? (
          <div className="py-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#E6F5F1]">
              <Check className="h-6 w-6 text-[#187f77]" strokeWidth={3} />
            </div>
            <h2 id="reportar-titulo" className="mt-3 font-display text-lg font-bold">Reporte recibido</h2>
            <p className="mt-1 text-sm text-gray-600">{resultado}</p>
            <button type="button" onClick={onCerrar} className="mt-5 w-full rounded-xl bg-[#187f77] py-3 text-sm font-bold text-white">
              Listo
            </button>
          </div>
        ) : (
          <>
            <h2 id="reportar-titulo" className="pr-8 font-display text-lg font-bold">¿Qué pasa con esta publicación?</h2>
            <p className="mt-1 text-xs text-gray-500">La tienda revisa cada reporte. Quien publicó no sabe quién reportó.</p>
            <div className="mt-4 flex flex-col gap-1.5" role="radiogroup">
              {!motivos && <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-[#187f77]" />}
              {motivos?.map((m) => {
                const activo = motivo === m.codigo;
                return (
                  <button
                    key={m.codigo}
                    type="button"
                    role="radio"
                    aria-checked={activo}
                    onClick={() => setMotivo(m.codigo)}
                    className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition-colors ${
                      activo ? 'border-[#e05252] bg-[#fef2f2] font-semibold text-[#c03636]' : 'border-gray-200 hover:border-gray-300'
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
                value={detalle}
                onChange={(e) => setDetalle(e.target.value)}
                maxLength={1000}
                rows={3}
                placeholder="Si quieres, cuéntanos más (opcional)"
                className="mt-3 w-full resize-none rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#187f77]/40"
              />
            )}
            {error && <p className="mt-2 text-xs font-medium text-red-600">{error}</p>}
            <button
              type="button"
              disabled={!motivo || enviando}
              onClick={enviar}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#e05252] py-3 text-sm font-bold text-white disabled:opacity-40"
            >
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flag className="h-4 w-4" />}
              Enviar reporte
            </button>
            <p className="mt-3 text-center text-[11px] text-gray-400">
              Ver las{' '}
              <Link href="/terminos#reglas-comunidad" className="underline">
                reglas de la comunidad
              </Link>
            </p>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

/** Enlace "Reportar publicación" (o solo el icono, para comentarios). */
export function ReportarPublicacion({ tipo, id, compacto = false }: { tipo: Tipo; id: string; compacto?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        aria-label="Reportar publicación"
        className={
          compacto
            ? 'rounded-full p-1.5 text-gray-300 hover:bg-gray-100 hover:text-[#e05252] transition-colors'
            : 'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-gray-500 hover:bg-gray-100 hover:text-[#c03636] transition-colors'
        }
      >
        <Flag className={compacto ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5'} />
        {!compacto && 'Reportar publicación'}
      </button>
      <AnimatePresence>{abierto && <Dialogo tipo={tipo} id={id} onCerrar={() => setAbierto(false)} />}</AnimatePresence>
    </>
  );
}

/** Casilla de reglas para los formularios públicos (foro rápido, comentarios). */
export function CasillaReglas({
  checked,
  onChange,
  texto = 'Leí y acepto las',
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  texto?: string;
}) {
  return (
    <label className="flex items-start gap-2.5 text-xs text-gray-500 leading-relaxed">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[#187f77]"
      />
      <span>
        {texto}{' '}
        <Link href="/terminos#reglas-comunidad" target="_blank" className="underline">
          reglas de la comunidad
        </Link>
        : animales reales, sin venta de animales y con respeto. La tienda puede ocultar lo que las incumpla.
      </span>
    </label>
  );
}
