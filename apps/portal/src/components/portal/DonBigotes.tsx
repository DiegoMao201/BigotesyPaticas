'use client';

/**
 * Don Bigotes en el portal (29-nov-2026): el cliente ya entró con su cuenta, así que
 * el agente sabe quién es (su ficha, sus mascotas, lo que compra). Copia del chat de la
 * tienda (apps/store/src/components/widgets/DonBigotes.tsx) con la sesión del portal.
 *
 * El mismo agente que atiende WhatsApp, con la cara de Don Bigotes. Asesora, muestra
 * productos con foto y botón de carrito, y si hace falta toma el pedido o pasa la
 * conversación al equipo. Todo queda en la bandeja del admin para entrenarlo.
 *
 * El mensaje sale con POST y vuelve enseguida; la respuesta se trae preguntando cada
 * 2 s (el agente tarda unos segundos buscando en el catálogo).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Send, X, ShoppingCart, Check } from 'lucide-react';
import { usePortalCart } from '@/lib/cart-store';
import { useAppIphone } from '@/lib/app-iphone';

interface Producto {
  n: number;
  product_id: string;
  sku: string;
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
const SUGERENCIAS = ['Lo de siempre', 'Antipulgas', 'Agendar baño', '¿Qué me recomiendas?'];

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
  const add = usePortalCart((s) => s.addItem);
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
              onClick={() => { add({ product_id: p.product_id, sku: p.sku, name: p.nombre, image_url: p.imagen, unit_price: p.precio, quantity: 1 }); setListo(true); }}
              className="flex-1 flex items-center justify-center gap-1 rounded-lg bg-[#f5a641] text-white text-[11px] font-bold py-1.5"
            >
              {listo ? <><Check className="h-3 w-3" /> Listo</> : <><ShoppingCart className="h-3 w-3" /> Agregar</>}
            </button>
          )}
          {p.url && (
            <a href={p.url} target="_blank" rel="noreferrer" className="flex-1 text-center rounded-lg border border-gray-200 text-[11px] font-semibold py-1.5 text-gray-700">
              Ver
            </a>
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
  const [nombre, setNombre] = useState('');
  // Apple exige permiso explícito antes de pasarle datos a una IA de otra empresa (regla 5.1.2).
  const iphone = useAppIphone();
  const [permisoIA, setPermisoIA] = useState(false);
  useEffect(() => { try { setPermisoIA(!!localStorage.getItem('bp_permiso_ia')); } catch { /* se pregunta */ } }, []);
  const faltaPermiso = iphone && !permisoIA;
  // El nombre se presenta una vez por visita y después queda solo la cara: un botón
  // flotante con texto encima de la página tapaba tarjetas y botones (27-dic-2026).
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
  const fin = useRef<HTMLDivElement>(null);
  // Desde el inicio se abre con una pregunta escrita (evento «bp:don-bigotes»). Espera a que
  // haya permiso de IA y a que no esté respondiendo otra cosa; recién ahí se envía.
  const [pendiente, setPendiente] = useState('');
  useEffect(() => {
    const abrir = (e: Event) => { setAbierto(true); setPendiente((e as CustomEvent<string>).detail || ''); };
    window.addEventListener('bp:don-bigotes', abrir);
    return () => window.removeEventListener('bp:don-bigotes', abrir);
  }, []);

  const traer = useCallback(async () => {
    const r = await fetch('/api/v1/portal/chat', { credentials: 'include' });
    if (!r.ok) return;
    const j = await r.json();
    setActivo(!!j.activo);
    setNombre(j.nombre || '');
    setMensajes(j.mensajes);
    setPensando(j.pensando);
  }, []);

  useEffect(() => { traer(); }, [traer]);

  // «alDia» evita que la conversación vieja, que aún viene en camino, borre lo recién enviado.
  const [alDia, setAlDia] = useState(false);
  useEffect(() => {
    setAlDia(false);
    if (abierto) traer().catch(() => {}).finally(() => setAlDia(true));
  }, [abierto, traer]);
  // mientras está abierto: rápido si piensa, despacio si no (por si el equipo responde)
  useEffect(() => {
    if (!abierto) return;
    const id = setInterval(traer, pensando ? 2000 : 8000);
    return () => clearInterval(id);
  }, [abierto, pensando, traer]);
  useEffect(() => { fin.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [mensajes.length, pensando]);

  async function enviar(t?: string) {
    const msg = (t ?? texto).trim();
    if (!msg || pensando || faltaPermiso) return;
    setTexto('');
    setError('');
    setMensajes((m) => [...m, { id: 'tmp', de: 'cliente', tipo: 'text', texto: msg, productos: null, at: new Date().toISOString() }]);
    setPensando(true);
    try {
      const r = await fetch('/api/v1/portal/chat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto: msg }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || 'No se pudo enviar');
      if (typeof window !== 'undefined' && 'gtag' in window) {
        (window as unknown as { gtag: (...a: unknown[]) => void }).gtag('event', 'don_bigotes_mensaje', { page_path: pathname, canal: 'portal' });
      }
    } catch (e) {
      setPensando(false);
      setError(e instanceof Error ? e.message : 'No se pudo enviar');
    }
  }

  useEffect(() => {
    if (!pendiente || !alDia || !abierto || !activo || pensando || faltaPermiso) return;
    setPendiente('');
    enviar(pendiente);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendiente, alDia, abierto, activo, pensando, faltaPermiso]);

  if (!activo) return null;

  return (
    <>
      <style>{ESTILOS}</style>
      {/* En el inicio ya tiene su tarjeta: el botón flotante la taparía. */}
      {!abierto && pathname !== '/dashboard' && (
        <button
          onClick={() => setAbierto(true)}
          className="flotante fixed bottom-[5.25rem] right-4 short:bottom-16 z-30 flex items-center"
          aria-label="Pregúntale a Don Bigotes"
        >
          <span
            className={`mr-2 rounded-2xl rounded-br-md bg-[#0d4a45] px-3.5 py-2 text-left text-[13px] font-semibold leading-tight text-white shadow-xl transition-all duration-300 ${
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
            <a
              href={`https://wa.me/573206876633?text=${encodeURIComponent('¡Hola! Te escribo desde la app de Bigotes y Paticas.')}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Escribir por WhatsApp"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
            >
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-white" aria-hidden><path d="M17.5 14.4c-.3-.1-1.8-.9-2-1-.3-.1-.5-.1-.7.1-.2.3-.8 1-.9 1.2-.2.2-.3.2-.6.1-.3-.1-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.4-.5c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.3zM12 21.8c-1.8 0-3.5-.5-5-1.4l-.4-.2-3.7 1 1-3.6-.2-.4C2.7 15.6 2.2 13.8 2.2 12 2.2 6.6 6.6 2.2 12 2.2S21.8 6.6 21.8 12 17.4 21.8 12 21.8zM12 0C5.4 0 0 5.4 0 12c0 2.1.6 4.2 1.6 6L0 24l6.2-1.6c1.8 1 3.8 1.5 5.8 1.5 6.6 0 12-5.4 12-12S18.6 0 12 0z"/></svg>
            </a>
            <button onClick={() => { setAbierto(false); setPendiente(''); }} aria-label="Cerrar" className="p-1"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-3">
            {mensajes.length === 0 && !faltaPermiso && (
              <div className="space-y-3">
                <div className="rounded-2xl rounded-tl-sm bg-white px-3 py-2 shadow-sm max-w-[85%]">
                  <Texto t={`¡Hola${nombre ? `, ${nombre}` : ''}! Soy Don Bigotes 🐾 Te ayudo con la comida de siempre, lo que tu peludo necesite o una cita de baño. ¿Qué buscamos hoy?`} />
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
          {faltaPermiso && (
            <div className="bg-white border-t border-gray-100 p-4 space-y-3">
              <p className="text-sm font-bold text-gray-900">Antes de escribirle a Don Bigotes</p>
              <p className="text-[13px] leading-relaxed text-gray-600">
                Don Bigotes responde con inteligencia artificial de <strong>Anthropic</strong> (Estados Unidos). Para atenderte
                le enviamos lo que escribas, tu nombre, tus mascotas y tus compras. No le enviamos tu cédula ni tu dirección.{' '}
                <a href="https://bigotesypaticas.com/politica-privacidad" target="_blank" rel="noreferrer" className="font-semibold text-[#187f77] underline">Ver la política</a>
              </p>
              <button
                onClick={() => { try { localStorage.setItem('bp_permiso_ia', new Date().toISOString()); } catch { /* vale por esta vez */ } setPermisoIA(true); }}
                className="w-full rounded-full bg-[#187f77] py-3 text-sm font-bold text-white"
              >
                Acepto y quiero chatear
              </button>
              <button onClick={() => { setAbierto(false); setPendiente(''); }} className="w-full py-1 text-sm font-semibold text-gray-500">Ahora no</button>
            </div>
          )}
          <div className={faltaPermiso ? 'hidden' : 'p-3 bg-white border-t border-gray-100 flex gap-2'}>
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
          <p className="text-[10px] text-gray-400 text-center pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-white">
            Don Bigotes es un asistente virtual. Para salud, siempre confirma con tu veterinario.
          </p>
        </div>
      )}
    </>
  );
}
