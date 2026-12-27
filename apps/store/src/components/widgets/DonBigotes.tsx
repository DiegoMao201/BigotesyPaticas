'use client';

/**
 * Don Bigotes: el chat de la tienda (29-nov-2026).
 *
 * El mismo agente que atiende WhatsApp, con la cara de Don Bigotes. Asesora, muestra
 * productos con foto y botón de carrito, y si hace falta toma el pedido o pasa la
 * conversación al equipo. Todo queda en la bandeja del admin para entrenarlo.
 *
 * El mensaje sale con POST y vuelve enseguida; la respuesta se trae preguntando cada
 * 2 s (el agente tarda unos segundos buscando en el catálogo).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Send, X, ShoppingCart, Check } from 'lucide-react';
import { useCart } from '@/lib/cart-store';

interface Producto {
  n: number;
  product_id: string;
  slug: string;
  nombre: string;
  precio: number;
  imagen: string | null;
  disponible: boolean;
  url: string | null;
}
interface Mensaje {
  id: string;
  de: 'cliente' | 'bigotes' | 'equipo';
  tipo: string;
  texto: string | null;
  productos: Producto[] | null;
  at: string;
}

const CLAVE = 'bp_don_bigotes';
/** El gatico animado (avatar que hizo Diego, 29-nov). Con "reducir movimiento" queda quieto. */
function Avatar({ size }: { size: number }) {
  return (
    <picture>
      <source srcSet="/don-bigotes.png" media="(prefers-reduced-motion: reduce)" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/don-bigotes.webp" alt="Don Bigotes" width={size} height={size}
        style={{ width: size, height: size }} className="object-contain select-none" draggable={false} />
    </picture>
  );
}

const ESTILOS = `
@keyframes db-flotar { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-5px) } }
@keyframes db-halo { 0% { box-shadow: 0 0 0 0 rgba(245,166,65,.55) } 70% { box-shadow: 0 0 0 14px rgba(245,166,65,0) } 100% { box-shadow: 0 0 0 0 rgba(245,166,65,0) } }
@keyframes db-entrar { from { opacity: 0; transform: translateY(16px) scale(.97) } to { opacity: 1; transform: none } }
@media (prefers-reduced-motion: no-preference) {
  .db-flota { animation: db-flotar 3.2s ease-in-out infinite }
  .db-halo { animation: db-halo 2.6s cubic-bezier(.2,.8,.2,1) infinite }
  .db-entra { animation: db-entrar .28s cubic-bezier(.2,.8,.2,1) both }
}`;

const pesos = (n: number) => '$' + n.toLocaleString('es-CO');
const SUGERENCIAS = ['Comida para gato castrado', 'Antipulgas para mi perro', 'Agendar baño', '¿Hacen domicilio?'];

function Texto({ t }: { t: string }) {
  // enlaces y *negrita* de WhatsApp, sin HTML crudo
  const partes = t.split(/(https?:\/\/[^\s)]+|\*[^*\n]+\*)/g);
  return (
    <p className="whitespace-pre-wrap text-[14px] leading-relaxed">
      {partes.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target={p.includes('bigotesypaticas.com') ? '_self' : '_blank'} rel="noreferrer"
            className="underline break-all text-[#187f77] font-medium">
            {p.replace(/^https?:\/\/(www\.)?/, '')}
          </a>
        ) : /^\*[^*]+\*$/.test(p) ? (
          <strong key={i}>{p.slice(1, -1)}</strong>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

function Tarjeta({ p }: { p: Producto }) {
  const add = useCart((s) => s.add);
  const [listo, setListo] = useState(false);
  return (
    <div className="w-40 shrink-0 rounded-xl bg-white border border-gray-100 shadow-sm overflow-hidden">
      <div className="relative h-28 bg-gray-50">
        {p.imagen ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imagen} alt={p.nombre} className="h-full w-full object-contain p-2" loading="lazy" />
        ) : (
          <div className="h-full flex items-center justify-center text-3xl">🐾</div>
        )}
        <span className="absolute top-1 left-1 rounded-full bg-[#0d4a45] text-white text-[10px] font-bold w-5 h-5 flex items-center justify-center">{p.n}</span>
      </div>
      <div className="p-2 space-y-1">
        <p className="text-[12px] font-semibold text-gray-800 line-clamp-2 min-h-[2rem]">{p.nombre}</p>
        <p className="text-[13px] font-bold text-[#0d4a45]">{pesos(p.precio)}</p>
        {!p.disponible && <p className="text-[10px] text-amber-700">Por encargo</p>}
        <div className="flex gap-1">
          {p.disponible && (
            <button
              onClick={() => { add({ productId: p.product_id, slug: p.slug, name: p.nombre, price: p.precio, image: p.imagen }); setListo(true); }}
              className="flex-1 flex items-center justify-center gap-1 rounded-lg bg-[#f5a641] text-white text-[11px] font-bold py-1.5"
            >
              {listo ? <><Check className="h-3 w-3" /> Listo</> : <><ShoppingCart className="h-3 w-3" /> Agregar</>}
            </button>
          )}
          {p.url && (
            <Link href={p.url.replace('https://bigotesypaticas.com', '')} className="flex-1 text-center rounded-lg border border-gray-200 text-[11px] font-semibold py-1.5 text-gray-700">
              Ver
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function DonBigotes() {
  const pathname = usePathname();
  const [activo, setActivo] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [pensando, setPensando] = useState(false);
  const [texto, setTexto] = useState('');
  const [error, setError] = useState('');
  // Se presenta 5 s una vez por visita y luego queda solo la cara (27-dic-2026): la
  // pastilla con texto tapaba los botones del inicio en el celular.
  const [etiqueta, setEtiqueta] = useState(false);
  useEffect(() => {
    if (!activo) return;
    try {
      if (sessionStorage.getItem('bp_db_presentado')) return;
      sessionStorage.setItem('bp_db_presentado', '1');
    } catch { /* sin storage: se presenta igual */ }
    setEtiqueta(true);
    const t = setTimeout(() => setEtiqueta(false), 5000);
    return () => clearTimeout(t);
  }, [activo]);
  const sesion = useRef<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sesion.current = localStorage.getItem(CLAVE);
    fetch('/api/v1/public/chat/estado').then((r) => r.json()).then((j) => setActivo(!!j.activo)).catch(() => {});
  }, []);

  const traer = useCallback(async () => {
    if (!sesion.current) return;
    const r = await fetch(`/api/v1/public/chat/${sesion.current}`);
    if (r.status === 404) { localStorage.removeItem(CLAVE); sesion.current = null; setMensajes([]); return; }
    if (!r.ok) return;
    const j = await r.json();
    setMensajes(j.mensajes);
    setPensando(j.pensando);
  }, []);

  useEffect(() => { if (abierto) traer(); }, [abierto, traer]);
  // la página /don-bigotes (y cualquier botón) lo abre con este evento
  useEffect(() => {
    const abrir = () => setAbierto(true);
    window.addEventListener('abrir-don-bigotes', abrir);
    return () => window.removeEventListener('abrir-don-bigotes', abrir);
  }, []);
  // mientras está abierto: rápido si piensa, despacio si no (por si el equipo responde)
  useEffect(() => {
    if (!abierto || !sesion.current) return;
    const id = setInterval(traer, pensando ? 2000 : 8000);
    return () => clearInterval(id);
  }, [abierto, pensando, traer]);
  useEffect(() => { fin.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [mensajes.length, pensando]);

  async function enviar(t?: string) {
    const msg = (t ?? texto).trim();
    if (!msg || pensando) return;
    setTexto('');
    setError('');
    setMensajes((m) => [...m, { id: 'tmp', de: 'cliente', tipo: 'text', texto: msg, productos: null, at: new Date().toISOString() }]);
    setPensando(true);
    try {
      const r = await fetch('/api/v1/public/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sesion: sesion.current, texto: msg, pagina: pathname }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || 'No se pudo enviar');
      sesion.current = j.sesion;
      localStorage.setItem(CLAVE, j.sesion);
      if (typeof window !== 'undefined' && 'gtag' in window) {
        (window as unknown as { gtag: (...a: unknown[]) => void }).gtag('event', 'don_bigotes_mensaje', { page_path: pathname });
      }
    } catch (e) {
      setPensando(false);
      setError(e instanceof Error ? e.message : 'No se pudo enviar');
    }
  }

  if (!activo || pathname === '/checkout') return null;

  return (
    <>
      <style>{ESTILOS}</style>
      {!abierto && (
        <button
          onClick={() => setAbierto(true)}
          className="group fixed bottom-24 right-6 short:bottom-16 short:right-3 z-50 flex items-center"
          aria-label="Pregúntale a Don Bigotes"
        >
          <span
            className={`mr-2 rounded-2xl rounded-br-md bg-[#0d4a45] px-3.5 py-2 text-left text-[13px] font-semibold leading-tight text-white shadow-xl transition-all duration-300 md:group-hover:translate-x-0 md:group-hover:opacity-100 ${
              etiqueta ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-3 opacity-0'
            }`}
          >
            ¿Te ayudo?<br /><span className="text-[#f5a641]">Soy Don Bigotes</span>
          </span>
          <span className="db-flota db-halo h-14 w-14 rounded-full bg-white ring-[2.5px] ring-[#f5a641] shadow-[0_10px_24px_rgba(13,74,69,.35)] flex items-center justify-center overflow-hidden">
            <Avatar size={56} />
          </span>
        </button>
      )}
      {abierto && (
        <div className="db-entra fixed z-[60] inset-0 sm:inset-auto sm:bottom-6 sm:right-6 sm:w-[390px] sm:h-[600px] sm:max-h-[85vh] bg-[#f7f4ee] sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          <div className="bg-[#0d4a45] text-white px-4 py-3 flex items-center gap-3">
            <span className="h-12 w-12 rounded-full bg-white ring-2 ring-[#f5a641] flex items-center justify-center overflow-hidden shrink-0">
              <Avatar size={48} />
            </span>
            <div className="flex-1">
              <p className="font-bold leading-tight">Don Bigotes</p>
              <p className="text-[11px] text-white/70">Asesor de Bigotes y Paticas · responde en segundos</p>
            </div>
            <button onClick={() => setAbierto(false)} aria-label="Cerrar" className="p-1"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-3">
            {mensajes.length === 0 && (
              <div className="space-y-3">
                <div className="rounded-2xl rounded-tl-sm bg-white px-3 py-2 shadow-sm max-w-[85%]">
                  <Texto t={'¡Hola! Soy Don Bigotes 🐾 Te ayudo a encontrar lo que tu perrito o gatico necesita, te cuento precios y te lo llevamos a domicilio en Pereira y Dosquebradas. ¿Qué buscas hoy?'} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {SUGERENCIAS.map((s) => (
                    <button key={s} onClick={() => enviar(s)} className="rounded-full border border-[#187f77]/30 bg-white px-3 py-1.5 text-xs text-[#0d4a45] font-medium">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {mensajes.map((m) =>
              m.productos ? (
                <div key={m.id} className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                  {m.productos.map((p) => <Tarjeta key={p.product_id} p={p} />)}
                </div>
              ) : (
                <div key={m.id} className={`flex ${m.de === 'cliente' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3 py-2 shadow-sm ${
                    m.de === 'cliente' ? 'bg-[#187f77] text-white rounded-tr-sm' : 'bg-white text-gray-800 rounded-tl-sm'}`}>
                    {m.de === 'equipo' && <p className="text-[10px] font-bold text-[#187f77] mb-0.5">Equipo Bigotes y Paticas</p>}
                    {m.texto && <Texto t={m.texto} />}
                  </div>
                </div>
              ),
            )}
            {pensando && (
              <div className="flex justify-start">
                <div className="flex items-end gap-2">
                  <span className="h-8 w-8 rounded-full bg-white ring-1 ring-[#f5a641]/60 overflow-hidden shrink-0"><Avatar size={32} /></span>
                  <div className="rounded-2xl rounded-tl-sm bg-white px-3 py-2 shadow-sm text-sm text-gray-500">
                    Don Bigotes está buscando <span className="inline-block animate-bounce">🐾</span>
                  </div>
                </div>
              </div>
            )}
            {error && <p className="text-xs text-red-600 text-center">{error}</p>}
            <div ref={fin} />
          </div>
          <div className="p-3 bg-white border-t border-gray-100 flex gap-2">
            <input
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && enviar()}
              maxLength={1500}
              placeholder="Escribe tu pregunta…"
              className="flex-1 rounded-xl border border-gray-200 px-3 py-2.5 text-[16px] sm:text-sm focus:outline-none focus:border-[#187f77]"
            />
            <button onClick={() => enviar()} disabled={pensando || !texto.trim()} aria-label="Enviar"
              className="rounded-xl bg-[#f5a641] text-white px-4 disabled:opacity-40">
              <Send className="h-4 w-4" />
            </button>
          </div>
          <p className="text-[10px] text-gray-400 text-center pb-2 bg-white">
            Don Bigotes es un asistente virtual. Para salud, siempre confirma con tu veterinario.
          </p>
        </div>
      )}
    </>
  );
}
