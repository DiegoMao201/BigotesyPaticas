'use client';

/**
 * WhatsApp: la bandeja del agente de ventas (29-nov-2026).
 *
 * Diego: *"quiero en el admin la administración completa de mensajes entrantes y
 * respuestas para ir entrenando, corrigiendo y mejorando el agente día a día"*.
 *
 * - Chats: todo lo que entra y sale, quién lo escribió (cliente, agente, Diego).
 * - Pendientes: los chats que el agente pasó ("ya te confirmo"). Arriba siempre.
 * - Corregir: en cada respuesta del agente, cómo debió decirlo y, si quieres, una
 *   regla que aprende al instante.
 * - Simulador: escribe como cliente y mira qué contesta, sin WhatsApp y sin crear pedidos.
 * - Por cumplir (30-nov): lo que quedó en "ya te confirmo / apenas me llegue te escribo",
 *   los clientes que quedaron en decidir y los que escribieron y nadie contestó. Solo
 *   lee la base: no gasta de los 1.000 mensajes del mes.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Bot, CalendarX, Check, Clock, ExternalLink, Hand, Loader2, MessageCircle, Pencil, Pin, Power,
  RotateCcw, Search, Send, Sparkles, Trash2, User, UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { whatsapp, type WaCalendario, type WaConversacion, type WaMensaje, type WaPendiente, type WaPorRevisar, type WaRegla, type WaRevision, type WaSombra } from '@/lib/api';

const FILTROS = [
  { v: 'porcumplir', t: '📌 Por cumplir' },
  { v: 'sombra', t: '👥 Modo sombra' },
  { v: 'pendientes', t: 'Te necesitan' },
  { v: 'todas', t: 'Todos' },
  { v: 'whatsapp', t: 'WhatsApp' },
  { v: 'web', t: 'Don Bigotes (web y portal)' },
  { v: 'contactos', t: 'Proveedores y equipo' },
  { v: 'diego', t: 'Atiendes tú' },
  { v: 'simulador', t: 'Simulador' },
  { v: 'reglas', t: 'Lo que aprendió' },
  { v: 'calendario', t: 'Días cerrados' },
  { v: 'promesas', t: 'Promesas en los chats' },
  { v: 'control', t: '📊 Control y costos' },
] as const;

type Filtro = (typeof FILTROS)[number]['v'];

function hora(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const hoy = new Date();
  return d.toDateString() === hoy.toDateString()
    ? d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}

function telefono(t: string) {
  const d = t.startsWith('57') ? t.slice(2) : t;
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : t;
}

export default function WhatsAppPage() {
  const [filtro, setFiltro] = useState<Filtro>('porcumplir');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);

  const lista = useQuery({
    queryKey: ['wa-convs', filtro, q],
    queryFn: () => whatsapp.conversaciones(filtro, q),
    enabled: !['reglas', 'calendario', 'porcumplir', 'promesas', 'control', 'sombra'].includes(filtro),
    refetchInterval: 15_000,
  });

  return (
    <div className="md:p-6 max-w-7xl mx-auto">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#0d4a45] flex items-center gap-2">
            <MessageCircle className="h-6 w-6" /> WhatsApp
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Lo que entra, lo que contesta el agente y lo que le vas enseñando.
          </p>
        </div>
        <Interruptor />
      </div>

      <div className="-mx-3 mb-4 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0 [&::-webkit-scrollbar]:hidden">
        {FILTROS.map((f) => (
          <button
            key={f.v}
            onClick={() => { setFiltro(f.v); setSel(null); }}
            className={`shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${
              filtro === f.v ? 'bg-[#0d4a45] text-white' : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            {f.t}
          </button>
        ))}
      </div>

      {filtro === 'porcumplir' && !sel ? (
        <PorRevisar onAbrir={(id) => setSel(id)} />
      ) : filtro === 'promesas' && !sel ? (
        <PorCumplir onAbrir={(id) => setSel(id)} />
      ) : filtro === 'promesas' && sel ? (
        <Chat id={sel} onVolver={() => setSel(null)} volverTexto="← Promesas" />
      ) : filtro === 'porcumplir' && sel ? (
        <Chat id={sel} onVolver={() => setSel(null)} volverTexto="← Por cumplir" />
      ) : filtro === 'sombra' && !sel ? (
        <Sombra onAbrir={(id) => setSel(id)} />
      ) : filtro === 'sombra' && sel ? (
        <Chat id={sel} onVolver={() => setSel(null)} volverTexto="← Modo sombra" />
      ) : filtro === 'control' ? (
        <Control />
      ) : filtro === 'reglas' ? (
        <Reglas />
      ) : filtro === 'calendario' ? (
        <DiasCerrados />
      ) : filtro === 'simulador' ? (
        <Simulador />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-4">
          <div className={`bg-white rounded-2xl shadow-sm overflow-hidden ${sel ? 'hidden lg:block' : ''}`}>
            <div className="p-3 border-b border-gray-100 relative">
              <Search className="absolute left-6 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar por nombre o número"
                className="w-full rounded-xl border border-gray-200 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <div className="max-h-[70vh] overflow-y-auto divide-y divide-gray-50">
              {lista.isLoading && <p className="p-6 text-sm text-gray-400">Cargando…</p>}
              {lista.data?.length === 0 && (
                <p className="p-6 text-sm text-gray-400">
                  {filtro === 'pendientes' ? 'Nadie te está esperando. 🐾' : 'Sin chats todavía.'}
                </p>
              )}
              {lista.data?.map((c) => (
                <FilaChat key={c.id} c={c} activa={sel === c.id} onClick={() => setSel(c.id)} />
              ))}
            </div>
          </div>
          <div className={sel ? '' : 'hidden lg:block'}>
            {sel ? (
              <Chat id={sel} onVolver={() => setSel(null)} />
            ) : (
              <div className="bg-white rounded-2xl shadow-sm h-full min-h-[300px] flex items-center justify-center text-sm text-gray-400">
                Elige un chat
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FilaChat({ c, activa, onClick }: { c: WaConversacion; activa: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`w-full text-left px-4 py-3 hover:bg-gray-50 ${activa ? 'bg-teal-50' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-sm text-gray-800 truncate">
          {c.canal !== 'whatsapp' && <span className="mr-1">{c.canal === 'portal' ? '📱' : '🌐'}</span>}
          {c.nombre || (c.canal === 'web' ? 'Visitante web' : telefono(c.telefono))}
        </span>
        <span className="text-[11px] text-gray-400 shrink-0">{hora(c.ultimo_mensaje_at)}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        {c.necesita_humano && (
          <span className="shrink-0 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5">Te necesita</span>
        )}
        {c.tipo !== 'cliente' && (
          <span className="shrink-0 rounded-full bg-gray-200 text-gray-700 text-[10px] font-bold px-2 py-0.5 capitalize">{c.tipo}</span>
        )}
        {c.atiende === 'diego' && c.tipo === 'cliente' && (
          <span className="shrink-0 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold px-2 py-0.5">Tú</span>
        )}
        <span className="text-xs text-gray-500 truncate">
          {c.ultimo ? `${c.ultimo.autor === 'cliente' ? '' : c.ultimo.autor === 'agente' ? '🤖 ' : '🧑 '}${c.ultimo.texto}` : ''}
        </span>
        {c.no_leidos > 0 && (
          <span className="ml-auto shrink-0 rounded-full bg-[#25D366] text-white text-[10px] font-bold px-1.5 py-0.5">{c.no_leidos}</span>
        )}
      </div>
    </button>
  );
}

function Chat({ id, onVolver, volverTexto }: { id: string; onVolver: () => void; volverTexto?: string }) {
  const qc = useQueryClient();
  const { data, refetch } = useQuery({
    queryKey: ['wa-conv', id],
    queryFn: () => whatsapp.conversacion(id),
    refetchInterval: 8_000,
  });
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  // Copiloto: de qué borrador del agente salió lo que hay en la caja (para saber si se corrigió).
  const [desde, setDesde] = useState<number | null>(null);
  const fin = useRef<HTMLDivElement>(null);
  useEffect(() => { fin.current?.scrollIntoView({ block: 'end' }); }, [data?.mensajes.length]);
  const [verMotivo, setVerMotivo] = useState(false);
  const [verPropuesta, setVerPropuesta] = useState(true);

  // En celular el chat ocupa toda la pantalla (29-dic-2026): antes quedaba metido en una
  // tarjeta debajo del título y las pestañas, y los mensajes se veían en una franja de dos
  // renglones. La altura sigue a la pantalla visible para que el teclado no tape la caja.
  const caja = useRef<HTMLDivElement>(null);
  const cargado = !!data;
  useEffect(() => {
    if (!cargado) return;
    const celular = window.matchMedia('(max-width: 1023px)');
    const vv = window.visualViewport;
    const ajustar = () => {
      const el = caja.current;
      if (!el) return;
      if (celular.matches && vv) {
        el.style.height = `${vv.height}px`;
        el.style.top = `${vv.offsetTop}px`;
      } else {
        el.style.height = '';
        el.style.top = '';
      }
      document.body.style.overflow = celular.matches ? 'hidden' : '';
      fin.current?.scrollIntoView({ block: 'end' });
    };
    ajustar();
    vv?.addEventListener('resize', ajustar);
    vv?.addEventListener('scroll', ajustar);
    celular.addEventListener('change', ajustar);
    return () => {
      vv?.removeEventListener('resize', ajustar);
      vv?.removeEventListener('scroll', ajustar);
      celular.removeEventListener('change', ajustar);
      document.body.style.overflow = '';
    };
  }, [cargado]);

  if (!data) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-gray-400">Cargando…</div>;

  async function accion(a: 'tomar' | 'soltar' | 'resuelto') {
    await whatsapp.modo(id, a);
    toast.success(a === 'tomar' ? 'El chat es tuyo: el agente no contesta' : a === 'soltar' ? 'El agente vuelve a atender' : 'Marcado como resuelto');
    refetch();
    qc.invalidateQueries({ queryKey: ['wa-convs'] });
    qc.invalidateQueries({ queryKey: ['wa-resumen'] });
  }

  async function enviar(directo?: { texto: string; sombra: number }) {
    const t = (directo?.texto ?? texto).trim();
    if (!t) return;
    setEnviando(true);
    try {
      await whatsapp.responder(id, t, directo?.sombra ?? desde);
      setTexto('');
      setDesde(null);
      refetch();
      qc.invalidateQueries({ queryKey: ['wa-resumen'] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo enviar');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div ref={caja} className="fixed inset-x-0 top-0 z-40 flex h-[100dvh] flex-col bg-white lg:static lg:z-auto lg:h-[78vh] lg:rounded-2xl lg:shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-100 px-3 py-2 lg:p-4">
        <button onClick={onVolver} className={`${volverTexto ? '' : 'lg:hidden '}-ml-1 shrink-0 rounded-lg px-1 py-2 text-sm text-[#187f77] font-semibold`}>{volverTexto ?? '← Chats'}</button>
        <div className="min-w-0 flex-1 lg:flex-none">
          <p className="font-bold text-gray-800 truncate">{data.nombre || (data.canal === 'web' ? 'Visitante web' : telefono(data.telefono))}</p>
          <p className="text-xs text-gray-500">
            {data.canal === 'whatsapp' ? telefono(data.telefono) : data.canal === 'web' ? '🌐 Don Bigotes en la web' : '📱 Don Bigotes en el portal'}
            {data.cliente ? ' · cliente registrado' : ' · cliente nuevo'}
            {data.atiende === 'diego' ? ' · atiendes tú' : ' · atiende el agente'}
          </p>
        </div>
        <div className="-mx-3 flex w-[calc(100%+1.5rem)] gap-2 overflow-x-auto px-3 [scrollbar-width:none] lg:mx-0 lg:ml-auto lg:w-auto lg:flex-wrap lg:px-0 [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 [&>*]:whitespace-nowrap">
          {data.canal === 'whatsapp' && (
            <select
              value={data.tipo}
              onChange={async (e) => {
                await whatsapp.tipo(id, e.target.value as WaConversacion['tipo']);
                toast.success(e.target.value === 'cliente' ? 'Cliente: lo atiende el agente' : 'Marcado: el agente nunca le contesta a este número');
                refetch(); qc.invalidateQueries({ queryKey: ['wa-convs'] });
              }}
              className="rounded-xl border border-gray-200 text-xs font-semibold px-2 py-2 bg-white text-gray-700"
              title="A proveedores, equipo y personal el agente no les contesta"
            >
              <option value="cliente">Cliente</option>
              <option value="proveedor">Proveedor</option>
              <option value="equipo">Equipo</option>
              <option value="personal">Personal</option>
            </select>
          )}
          {data.canal === 'whatsapp' && !data.pendiente && (
            <button
              onClick={async () => {
                const que = window.prompt('¿Qué quedó pendiente con este chat? (ej: avisarle cuando llegue el Gran Plus 20 kg). La IA aprende que se le pasó.');
                if (!que?.trim()) return;
                await whatsapp.pendiente(id, 'anotar', que.trim());
                toast.success('Anotado en Por cumplir 📌');
                refetch(); qc.invalidateQueries({ queryKey: ['wa-pendientes'] }); qc.invalidateQueries({ queryKey: ['wa-resumen'] });
              }}
              className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white text-gray-700 text-xs font-semibold px-3 py-2"
            >
              <Pin className="h-3.5 w-3.5" /> Anotar pendiente
            </button>
          )}
          {data.necesita_humano && (
            <button onClick={() => accion('resuelto')} className="flex items-center gap-1 rounded-xl bg-emerald-600 text-white text-xs font-semibold px-3 py-2">
              <Check className="h-3.5 w-3.5" /> Resuelto
            </button>
          )}
          {data.atiende === 'agente' ? (
            <button onClick={() => accion('tomar')} className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white text-gray-700 text-xs font-semibold px-3 py-2">
              <Hand className="h-3.5 w-3.5" /> Tomar el chat
            </button>
          ) : (
            <button onClick={() => accion('soltar')} className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white text-gray-700 text-xs font-semibold px-3 py-2">
              <Bot className="h-3.5 w-3.5" /> Devolver al agente
            </button>
          )}
        </div>
      </div>

      {data.necesita_humano && data.motivo_humano && (
        <button
          type="button"
          onClick={() => setVerMotivo((v) => !v)}
          aria-expanded={verMotivo}
          className="mx-3 mt-2 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-left text-[13px] leading-snug text-amber-900 lg:mx-4 lg:mt-3 lg:p-3 lg:text-sm"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span className={verMotivo ? '' : 'line-clamp-2 lg:line-clamp-none'}><b>El agente te pasó este chat:</b> {data.motivo_humano}</span>
        </button>
      )}

      {data.pendiente && (
        <BannerPendiente id={id} p={data.pendiente} onCambio={() => { refetch(); qc.invalidateQueries({ queryKey: ['wa-pendientes'] }); qc.invalidateQueries({ queryKey: ['wa-resumen'] }); }} />
      )}

      <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain bg-[#f4f1ea] p-3 lg:mt-3 lg:p-4">
        {data.mensajes.map((m) => (
          <div key={m.id} className="space-y-2">
            <Burbuja m={m} onCambio={refetch} />
            {data.sombras?.filter((x) => x.mensaje_id === m.id && x.veredicto !== 'reemplazado').map((x) => <BurbujaSombra key={x.id} x={x} />)}
          </div>
        ))}
        <div ref={fin} />
      </div>

      <div className="border-t border-gray-100 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:p-3">
        {data.propuesta && data.ventana_abierta && desde !== data.propuesta.id && !verPropuesta && (
          <button type="button" onClick={() => setVerPropuesta(true)} className="mb-2 flex w-full items-center gap-1 rounded-xl border border-[#187f77]/30 bg-[#187f77]/5 px-3 py-2 text-left text-xs font-semibold text-[#0d4a45]">
            <Bot className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">El agente propone: {data.propuesta.texto}</span>
          </button>
        )}
        {data.propuesta && data.ventana_abierta && desde !== data.propuesta.id && verPropuesta && (
          <div className="mb-2 max-h-[34dvh] overflow-y-auto rounded-xl border border-[#187f77]/30 bg-[#187f77]/5 p-3 lg:max-h-none">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#0d4a45] flex items-center gap-1">
              <Bot className="h-3.5 w-3.5" /> El agente contestaría esto
              <button type="button" onClick={() => setVerPropuesta(false)} className="ml-auto rounded-md px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal text-[#187f77] lg:hidden">Ocultar</button>
            </p>
            {/* Si la duda es la misma frase del aviso amarillo de arriba, no se repite. */}
            {data.propuesta.duda && data.propuesta.duda.trim() !== (data.necesita_humano ? data.motivo_humano?.trim() : '') && (
              <p className="mt-1 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                <b>Necesita tu ayuda:</b> {data.propuesta.duda}
              </p>
            )}
            <p className="mt-1 text-sm text-gray-800 whitespace-pre-wrap">{data.propuesta.texto}</p>
            {data.propuesta.fotos > 0 && (
              <p className="mt-1 text-[11px] text-gray-500">También mandaría {data.propuesta.fotos} foto(s) de producto: esas envíalas tú.</p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                onClick={() => enviar({ texto: data.propuesta!.texto, sombra: data.propuesta!.id })}
                disabled={enviando}
                className="flex items-center gap-1 rounded-xl bg-[#25D366] text-white text-xs font-semibold px-3 py-2 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" /> Enviar tal cual
              </button>
              <button
                onClick={() => { setTexto(data.propuesta!.texto); setDesde(data.propuesta!.id); }}
                className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white text-gray-700 text-xs font-semibold px-3 py-2"
              >
                <Pencil className="h-3.5 w-3.5" /> Corregir y enviar
              </button>
            </div>
          </div>
        )}
        {!data.ventana_abierta && (
          <p className="text-xs text-amber-700 mb-2">
            Pasaron más de 24 horas desde el último mensaje del cliente: WhatsApp no deja escribirle desde aquí. Hazlo desde el celular.
          </p>
        )}
        <div className="flex gap-2">
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } }}
            rows={2}
            placeholder={data.canal === 'whatsapp' ? 'Escribe como la tienda…' : 'Responde como "Equipo"…'}
            title={data.canal === 'whatsapp' ? 'Al escribir tú, el agente se calla en este chat' : 'El agente se calla 2 horas en este chat'}
            className="min-w-0 flex-1 resize-none rounded-xl border border-gray-200 bg-white px-3 py-2 text-base text-gray-900 placeholder:text-gray-400 lg:text-sm"
          />
          <button
            onClick={() => enviar()}
            disabled={enviando || !texto.trim()}
            className="rounded-xl bg-[#25D366] text-white px-4 disabled:opacity-40"
            aria-label="Enviar"
          >
            {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}

const AUTOR: Record<WaMensaje['autor'], { t: string; cls: string }> = {
  cliente: { t: 'Cliente', cls: 'bg-white' },
  agente: { t: 'Agente', cls: 'bg-[#d9fdd3]' },
  diego: { t: 'Tú (celular)', cls: 'bg-sky-100' },
  admin: { t: 'Tú (admin)', cls: 'bg-sky-100' },
  sistema: { t: 'Sistema', cls: 'bg-gray-100' },
};

function Burbuja({ m, onCambio }: { m: WaMensaje; onCambio: () => void }) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const sale = m.direccion === 'out';
  const a = AUTOR[m.autor];
  return (
    <div className={`flex ${sale ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] md:max-w-[70%] rounded-2xl px-3 py-2 shadow-sm ${a.cls}`}>
        <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-0.5">{a.t}</p>
        {m.tipo === 'image' && m.media?.url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.media.url} alt="" className="rounded-lg mb-1 max-h-48 object-contain bg-white" />
        )}
        {m.tipo === 'image' && !m.media?.url && m.direccion === 'in' && <p className="text-xs text-gray-500">📷 Foto del cliente</p>}
        {(m.tipo === 'image' || m.tipo === 'sticker') && m.media?.descripcion && (
          <p className="text-xs text-gray-500 italic">{m.tipo === 'sticker' ? '🏷️ Sticker' : '👁️ Lo que se ve'}: {m.media.descripcion}</p>
        )}
        {m.tipo === 'audio' && <p className="text-xs text-gray-500">🎤 Nota de voz{m.texto ? ' (transcrita)' : ' (escúchala en el celular)'}</p>}
        {m.tipo === 'productos' && m.media?.items && (
          <div className="flex gap-2 overflow-x-auto mb-1">
            {m.media.items.map((p) => (
              <div key={p.n} className="w-24 shrink-0 rounded-lg bg-white border border-gray-100 p-1 text-[10px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {p.imagen && <img src={p.imagen} alt="" className="h-14 w-full object-contain" />}
                <p className="line-clamp-2 font-semibold">{p.n}. {p.nombre}</p>
                <p className="text-[#0d4a45] font-bold">${p.precio.toLocaleString('es-CO')}</p>
              </div>
            ))}
          </div>
        )}
        {m.tipo === 'location' && m.media?.lat != null && (
          <a href={`https://www.google.com/maps?q=${m.media.lat},${m.media.lng}`} target="_blank" rel="noreferrer" className="text-xs text-[#187f77] underline">
            📍 Ubicación compartida
          </a>
        )}
        {m.texto && m.tipo !== 'productos' && <p className="text-sm whitespace-pre-wrap text-gray-800">{m.texto}</p>}
        <div className="mt-1 flex items-center gap-2 text-[10px] text-gray-400">
          <span>{hora(m.created_at)}</span>
          {sale && <span>{m.estado === 'leido' ? '✓✓ leído' : m.estado === 'entregado' ? '✓✓' : m.estado === 'enviado' ? '✓' : m.estado}</span>}
          {m.uso?.herramientas && m.uso.herramientas.length > 0 && (
            <span title={m.uso.herramientas.join(', ')}>· usó {m.uso.herramientas.length} herramienta(s)</span>
          )}
          {m.autor === 'agente' && m.tipo === 'text' && (
            <button onClick={() => setCorrigiendo(true)} className="ml-auto flex items-center gap-0.5 text-[#187f77] font-semibold">
              <Pencil className="h-3 w-3" /> Corregir
            </button>
          )}
        </div>
        {m.error && <p className="text-[11px] text-red-600 mt-1">No salió: {m.error}</p>}
        {m.correccion && (
          <div className="mt-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-xs text-amber-900">
            <b>Debió decir:</b> {m.correccion}
          </div>
        )}
        {corrigiendo && <Corregir m={m} onCerrar={() => { setCorrigiendo(false); onCambio(); }} />}
      </div>
    </div>
  );
}

function Corregir({ m, onCerrar }: { m: WaMensaje; onCerrar: () => void }) {
  const [correccion, setCorreccion] = useState(m.correccion || '');
  const [regla, setRegla] = useState('');
  const [guardando, setGuardando] = useState(false);
  async function guardar() {
    setGuardando(true);
    try {
      const r = await whatsapp.corregir(m.id, correccion.trim(), regla.trim() || null);
      toast.success(r.regla_id ? 'Corregido. El agente ya aprendió la regla.' : 'Corrección guardada');
      onCerrar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-white border border-gray-200 p-3">
      <label className="block text-xs font-semibold text-gray-600">¿Cómo debió responder?</label>
      <textarea value={correccion} onChange={(e) => setCorreccion(e.target.value)} rows={3}
        className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
      <label className="block text-xs font-semibold text-gray-600">
        Regla para que aprenda <span className="font-normal text-gray-400">(opcional: se aplica desde el próximo mensaje)</span>
      </label>
      <textarea value={regla} onChange={(e) => setRegla(e.target.value)} rows={2}
        placeholder="Ej: Cuando pregunten por arena, ofrece primero la Fresh Step de 14 lb."
        className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
      <div className="flex justify-end gap-2">
        <button onClick={onCerrar} className="text-xs text-gray-500 px-3 py-1.5">Cancelar</button>
        <button onClick={guardar} disabled={guardando || correccion.trim().length < 2}
          className="rounded-lg bg-[#0d4a45] text-white text-xs font-semibold px-3 py-1.5 disabled:opacity-40">
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
    </div>
  );
}

function Interruptor() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['wa-ajustes'], queryFn: whatsapp.ajustes });
  const [numeros, setNumeros] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  useEffect(() => { if (data) setNumeros(data.numeros_prueba.map(telefono).join(', ')); }, [data]);
  if (!data) return null;

  async function guardar(modo: 'apagado' | 'prueba' | 'fuera_horario' | 'activo') {
    if (modo === 'activo' && !confirm('¿Activar el agente para TODOS los clientes? Antes apaga la IA de Meta en la app de WhatsApp Business para que no contesten dos.')) return;
    try {
      await whatsapp.guardarAjustes({
        modo,
        modo_web: data!.modo_web,
        numeros_prueba: numeros.split(/[,;\n]/).map((n) => n.trim()).filter(Boolean),
        horas_pausa: data!.horas_pausa,
      });
      toast.success(modo === 'apagado' ? 'Agente apagado' : modo === 'prueba' ? 'Agente en prueba: solo contesta a los números de prueba' : modo === 'fuera_horario' ? 'El agente contesta de 7 p. m. a 8 a. m., de 12 a 2, y todo el día domingos, festivos y días cerrados' : 'Agente activo para todos');
      qc.invalidateQueries({ queryKey: ['wa-ajustes'] });
      qc.invalidateQueries({ queryKey: ['wa-resumen'] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar');
    }
  }

  async function subirContactos(input: HTMLInputElement) {
    if (!input.files?.length) return;
    setSubiendo(true);
    try {
      const r = await whatsapp.importarContactos(input.files);
      toast.success(`${r.contactos} contactos leídos: ${r.con_chat} chats ya salen con tu nombre guardado`);
      qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setSubiendo(false);
      input.value = '';
    }
  }

  const MODOS = [
    { v: 'apagado', t: 'Apagado', cls: 'bg-gray-700' },
    { v: 'prueba', t: 'Prueba', cls: 'bg-amber-500' },
    { v: 'fuera_horario', t: 'Fuera de horario', cls: 'bg-emerald-600' },
    { v: 'activo', t: 'Siempre', cls: 'bg-emerald-600' },
  ] as const;

  return (
    <div className="bg-white rounded-2xl shadow-sm p-3 space-y-2 w-full sm:w-auto">
      <div className="flex items-center gap-2">
        <Power className="h-4 w-4 text-gray-500" />
        <span className="text-xs font-semibold text-gray-600">Agente</span>
        <div className="flex rounded-xl bg-gray-100 p-0.5">
          {MODOS.map((m) => (
            <button key={m.v} onClick={() => guardar(m.v)}
              className={`rounded-lg px-3 py-1 text-xs font-semibold ${data.modo === m.v ? `${m.cls} text-white` : 'text-gray-500'}`}>
              {m.t}
            </button>
          ))}
        </div>
      </div>
      {data.modo === 'fuera_horario' && (
        <p className="text-[11px] text-emerald-700 font-semibold">Contesta de 7 p. m. a 8 a. m., de 12 a 2, y todo el día domingos, festivos y días que marques cerrados. El resto, Angela.</p>
      )}
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold text-gray-600">🐾 Don Bigotes (web y portal)</span>
        <button
          onClick={async () => {
            await whatsapp.guardarAjustes({ modo: data.modo, modo_web: data.modo_web === 'activo' ? 'apagado' : 'activo',
              numeros_prueba: data.numeros_prueba, horas_pausa: data.horas_pausa });
            qc.invalidateQueries({ queryKey: ['wa-ajustes'] });
            toast.success(data.modo_web === 'activo' ? 'Don Bigotes apagado: el chat desaparece de la web y el portal' : 'Don Bigotes activo en la web y el portal');
          }}
          className={`rounded-lg px-3 py-1 text-xs font-semibold text-white ${data.modo_web === 'activo' ? 'bg-emerald-600' : 'bg-gray-700'}`}>
          {data.modo_web === 'activo' ? 'Activo' : 'Apagado'}
        </button>
      </div>
      {data.modo !== 'activo' && (
        <input value={numeros} onChange={(e) => setNumeros(e.target.value)} onBlur={() => data.modo === 'prueba' && guardar('prueba')}
          placeholder="Números de prueba: 320 504 6277"
          className="w-full rounded-lg border border-gray-200 px-2 py-1 text-xs" />
      )}
      <p className={`text-[11px] ${data.mensajes_mes >= data.gratis_mes * 0.8 ? 'text-red-600 font-semibold' : 'text-gray-500'}`}
        title="Desde oct-2026 Meta cobra los mensajes que salen por la API después de 1.000 al mes. Sin método de pago, al pasar el tope dejan de llegar. Lo que escribes desde el celular no cuenta.">
        Mensajes por la API este mes: {data.mensajes_mes.toLocaleString('es-CO')} de {data.gratis_mes.toLocaleString('es-CO')} gratis
      </p>
      <label className={`flex items-center justify-between gap-2 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-[#0d4a45] cursor-pointer ${subiendo ? 'opacity-50 pointer-events-none' : ''}`}
        title="Exporta los contactos del celular de la tienda (.vcf) o de Google Contactos (.csv)">
        <span>{subiendo ? 'Leyendo contactos…' : '📇 Subir contactos del celular'}</span>
        <span className="font-normal text-gray-500">{data.contactos ?? 0} con nombre</span>
        <input type="file" accept=".vcf,.csv,text/vcard,text/x-vcard,text/csv" multiple className="hidden" onChange={(e) => subirContactos(e.target)} />
      </label>
      <p className={`text-[11px] ${data.conectado ? 'text-emerald-700' : 'text-amber-700'}`}>
        {data.conectado ? '● Conectado a WhatsApp' : '● Aún sin conectar a WhatsApp (falta el paso en Meta). El simulador sí funciona.'}
      </p>
    </div>
  );
}

function Simulador() {
  const [chat] = useState('1');
  const [convId, setConvId] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const { data, refetch } = useQuery({
    queryKey: ['wa-conv', convId],
    queryFn: () => whatsapp.conversacion(convId!),
    enabled: !!convId,
  });
  const lista = useQuery({ queryKey: ['wa-convs', 'simulador', ''], queryFn: () => whatsapp.conversaciones('simulador') });
  useEffect(() => {
    if (!convId && lista.data?.length) setConvId(lista.data[0].id);
  }, [lista.data, convId]);
  const fin = useRef<HTMLDivElement>(null);
  useEffect(() => { fin.current?.scrollIntoView({ block: 'end' }); }, [data?.mensajes.length, pensando]);

  async function enviar() {
    const t = texto.trim();
    if (!t) return;
    setTexto('');
    setPensando(true);
    try {
      const r = await whatsapp.simular(t, chat);
      setConvId(r.conversacion_id);
      await refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'El agente no respondió');
    } finally {
      setPensando(false);
    }
  }

  async function reiniciar() {
    await whatsapp.reiniciarSimulador(chat);
    setConvId(null);
    lista.refetch();
    toast.success('Conversación nueva');
  }

  const mensajes = useMemo(() => (convId ? data?.mensajes ?? [] : []), [convId, data]);

  return (
    <div className="bg-white rounded-2xl shadow-sm flex flex-col h-[78vh] max-w-3xl">
      <div className="p-4 border-b border-gray-100 flex items-center gap-3">
        <Sparkles className="h-5 w-5 text-[#187f77]" />
        <div>
          <p className="font-bold text-gray-800">Simulador</p>
          <p className="text-xs text-gray-500">Escribe como si fueras un cliente. No sale nada por WhatsApp y los pedidos no se guardan.</p>
        </div>
        <button onClick={reiniciar} className="ml-auto flex items-center gap-1 rounded-xl border border-gray-200 text-xs font-semibold px-3 py-2">
          <RotateCcw className="h-3.5 w-3.5" /> Empezar de nuevo
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-[#f4f1ea]">
        {mensajes.length === 0 && !pensando && (
          <p className="text-sm text-gray-500 text-center mt-10">Prueba con algo como: “hola tienen la comida pro plan para gato castrado?”</p>
        )}
        {mensajes.map((m) => <Burbuja key={m.id} m={m} onCambio={refetch} />)}
        {pensando && (
          <div className="flex justify-end"><div className="rounded-2xl bg-[#d9fdd3] px-3 py-2 text-sm text-gray-500 flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> El agente está buscando…
          </div></div>
        )}
        <div ref={fin} />
      </div>
      <div className="p-3 border-t border-gray-100 flex gap-2">
        <User className="h-4 w-4 text-gray-400 self-center" />
        <input value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && enviar()}
          disabled={pensando} placeholder="Mensaje del cliente…"
          className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        <button onClick={enviar} disabled={pensando || !texto.trim()} className="rounded-xl bg-[#25D366] text-white px-4 disabled:opacity-40" aria-label="Enviar">
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function Reglas() {
  const { data, refetch } = useQuery({ queryKey: ['wa-reglas'], queryFn: whatsapp.reglas });
  const [nueva, setNueva] = useState('');
  const [aprendiendo, setAprendiendo] = useState(false);
  async function esponja(fn: () => Promise<{ propuestas: string[] }>) {
    setAprendiendo(true);
    try {
      const r = await fn();
      toast.success(r.propuestas.length ? `${r.propuestas.length} reglas propuestas: revísalas y activa las buenas` : 'No encontró reglas nuevas');
      refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo aprender');
    } finally {
      setAprendiendo(false);
    }
  }
  async function crear() {
    if (nueva.trim().length < 3) return;
    await whatsapp.crearRegla(nueva.trim());
    setNueva('');
    toast.success('Regla guardada: aplica desde el próximo mensaje');
    refetch();
  }
  async function alternar(r: WaRegla) {
    await whatsapp.editarRegla(r.id, r.texto, !r.activa);
    refetch();
  }
  async function borrar(r: WaRegla) {
    if (!confirm('¿Borrar esta regla?')) return;
    await whatsapp.borrarRegla(r.id);
    refetch();
  }
  return (
    <div className="bg-white rounded-2xl shadow-sm p-5 max-w-3xl space-y-4">
      <div>
        <p className="font-bold text-gray-800 flex items-center gap-2"><UserCheck className="h-4 w-4" /> Lo que le has enseñado</p>
        <p className="text-xs text-gray-500 mt-1">
          Cada regla entra a la cabeza del agente desde su próximo mensaje. Escríbelas como se las dirías a un empleado nuevo.
        </p>
      </div>
      <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
        <p className="text-sm font-semibold text-amber-900">🧽 Que aprenda de cómo respondes tú</p>
        <p className="text-xs text-amber-900/80">
          Lee tus chats y propone reglas. Entran <b>pausadas</b>: activa solo las que estén bien. Para chats viejos:
          en la app del celular abre el chat → Más → Exportar chat → Sin archivos, y súbelo aquí (.txt o .zip).
        </p>
        <div className="flex flex-wrap gap-2">
          <button disabled={aprendiendo} onClick={() => esponja(() => whatsapp.aprender(7))}
            className="rounded-lg bg-[#0d4a45] text-white text-xs font-semibold px-3 py-2 disabled:opacity-40">
            {aprendiendo ? 'Leyendo…' : 'Aprender de mis chats de la última semana'}
          </button>
          <label className={`rounded-lg border border-[#0d4a45] text-[#0d4a45] text-xs font-semibold px-3 py-2 cursor-pointer ${aprendiendo ? 'opacity-40 pointer-events-none' : ''}`}>
            Subir chats exportados
            <input type="file" accept=".txt,.zip" multiple className="hidden"
              onChange={(e) => e.target.files?.length && esponja(() => whatsapp.aprenderArchivo(e.target.files!))} />
          </label>
        </div>
      </div>
      <div className="flex gap-2">
        <input value={nueva} onChange={(e) => setNueva(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && crear()}
          placeholder="Ej: Si preguntan por Chunky, recuerda que el de 4 kg rinde más."
          className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        <button onClick={crear} className="rounded-xl bg-[#0d4a45] text-white text-sm font-semibold px-4">Agregar</button>
      </div>
      <div className="divide-y divide-gray-100">
        {data?.length === 0 && <p className="text-sm text-gray-400 py-4">Todavía no hay reglas.</p>}
        {data?.map((r) => (
          <div key={r.id} className="py-3 flex items-start gap-3">
            <button onClick={() => alternar(r)}
              className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${r.activa ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-500'}`}>
              {(r.creada_por || '').startsWith('corrección de Angela') ? `${r.activa ? '' : 'Pausada · '}${r.creada_por}` : r.activa ? ((r.creada_por || '').includes('aprendida sola') ? 'Activa · aprendida sola' : 'Activa') : (r.creada_por || '').includes('frenada') ? `Frenada (${(r.creada_por || '').split('frenada: ')[1] ?? ''})` : (r.creada_por || '').includes('fusionada') ? 'Fusionada' : (r.creada_por || '').startsWith('aprendizaje') ? 'Propuesta · activar' : 'Pausada'}
            </button>
            <p className={`flex-1 text-sm ${r.activa ? 'text-gray-800' : 'text-gray-400 line-through'}`}>{r.texto}</p>
            <button onClick={() => borrar(r)} className="text-gray-300 hover:text-red-500" aria-label="Borrar"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function fechaLarga(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
}

const horaCorta = (h: number) => `${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'p. m.' : 'a. m.'}`;

function DiasCerrados() {
  const { data, refetch } = useQuery<WaCalendario>({ queryKey: ['wa-calendario'], queryFn: whatsapp.calendario });
  const [fecha, setFecha] = useState('');
  const [motivo, setMotivo] = useState('');
  const [hasta, setHasta] = useState(''); // '' = cerrado todo el día
  async function cerrar() {
    if (!fecha) return;
    try {
      await whatsapp.cerrarDia(fecha, motivo.trim() || (hasta ? 'Horario especial' : 'Cerrado'), hasta ? Number(hasta) : undefined);
      setFecha(''); setMotivo(''); setHasta('');
      toast.success('Guardado: el agente y la agenda de peluquería ya lo saben');
      refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar');
    }
  }
  async function abrir(f: string) {
    await whatsapp.abrirDia(f);
    toast.success('Ese día vuelve a ser normal');
    refetch();
  }
  if (!data) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-gray-400">Cargando…</div>;
  return (
    <div className="grid gap-4 md:grid-cols-2 max-w-5xl">
      <div className="bg-white rounded-2xl shadow-sm p-5 space-y-4">
        <div>
          <p className="font-bold text-gray-800 flex items-center gap-2"><CalendarX className="h-4 w-4" /> Cerrar un día o cerrar más temprano</p>
          <p className="text-xs text-gray-500 mt-1">
            Ese día el agente contesta el WhatsApp todo el día y toma pedidos, pero dice que salen el próximo día que abramos, y no
            ofrece citas de peluquería. Si eliges «hasta la 1», ese día contesta Angela hasta esa hora y después sigue el agente. Los domingos y festivos ya están cerrados solos.
          </p>
        </div>
        <p className={`text-sm rounded-xl px-3 py-2 ${data.hoy_cerrado ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>
          Hoy: {data.hoy_cerrado ? `cerrado (${data.hoy_cerrado})` : data.hoy_hasta ? `abierto solo hasta ${horaCorta(data.hoy_hasta)}` : 'abierto'} · próximo día abierto: {fechaLarga(data.proximo_abierto)}
        </p>
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
          <input type="date" value={fecha} min={data.hoy} onChange={(e) => setFecha(e.target.value)}
            className="rounded-xl border border-gray-200 px-3 py-2 text-sm" />
          <select value={hasta} onChange={(e) => setHasta(e.target.value)} aria-label="Hasta qué hora se abre"
            className="rounded-xl border border-gray-200 px-3 py-2 text-sm bg-white">
            <option value="">Cerrado todo el día</option>
            {[11, 12, 13, 14, 15, 16, 17, 18].map((h) => <option key={h} value={h}>Abierto hasta {horaCorta(h)}</option>)}
          </select>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (ej: inventario, viaje)"
            className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm" />
          <button onClick={cerrar} disabled={!fecha} className="rounded-xl bg-[#0d4a45] text-white text-sm font-semibold px-4 py-2 disabled:opacity-40">
            Guardar
          </button>
        </div>
        <div className="divide-y divide-gray-100">
          {data.cerrados.length === 0 && <p className="text-sm text-gray-400 py-3">No has cerrado ningún día.</p>}
          {data.cerrados.map((c) => (
            <div key={c.fecha} className="py-2.5 flex items-center gap-3">
              <span className="text-sm font-semibold text-gray-800 capitalize">{fechaLarga(c.fecha)}</span>
              <span className="text-xs text-gray-500 flex-1">{c.hasta ? `Hasta ${horaCorta(c.hasta)} · ` : ''}{c.motivo}</span>
              <button onClick={() => abrir(c.fecha)} className="text-xs text-[#187f77] font-semibold">{c.hasta ? 'Quitar' : 'Abrir'}</button>
            </div>
          ))}
        </div>
      </div>
      <div className="bg-white rounded-2xl shadow-sm p-5">
        <p className="font-bold text-gray-800">Festivos que vienen (cerrado)</p>
        <p className="text-xs text-gray-500 mt-1 mb-3">Calculados con la ley colombiana de festivos.</p>
        <div className="divide-y divide-gray-50 max-h-[50vh] overflow-y-auto">
          {data.festivos.map((f) => (
            <div key={f.fecha} className="py-2 flex gap-3 text-sm">
              <span className="capitalize text-gray-800 w-48 shrink-0">{fechaLarga(f.fecha)}</span>
              <span className="text-gray-500">{f.nombre}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


// ── Por cumplir ─────────────────────────────────────────────────────────────
function haceCuanto(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d === 1 ? '' : 's'}`;
}

function cuandoToca(p: WaPendiente, vencido: boolean) {
  const f = p.pospuesto || p.para;
  if (!f) return vencido ? { t: 'Sin respuesta desde ayer', cls: 'bg-red-100 text-red-800' } : null;
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  if (f < hoy) return { t: 'Vencido', cls: 'bg-red-100 text-red-800' };
  if (f === hoy) return { t: 'Para hoy', cls: 'bg-amber-100 text-amber-900' };
  const dia = new Date(`${f}T12:00:00`).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'short' });
  return { t: `Para el ${dia}`, cls: 'bg-sky-100 text-sky-800' };
}

const TIPO_PEND: Record<string, string> = {
  disponibilidad: '📦', precio: '💲', despacho: '🛵', encargo: '🧾', cita: '📅', cobro: '💰', otro: '📌',
};

function waLink(tel: string) {
  return `https://wa.me/${tel}`;
}

function PorRevisar({ onAbrir }: { onAbrir: (id: string) => void }) {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ['wa-por-revisar'], queryFn: whatsapp.porRevisar, refetchInterval: 20_000 });

  async function revisado(c: WaPorRevisar) {
    try {
      if (c.clase === 'anotado' || c.pendiente?.manual) await whatsapp.pendiente(c.id, 'cumplido');
      await whatsapp.modo(c.id, 'resuelto');
      toast.success('Revisado ✓');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo');
    }
    qc.invalidateQueries({ queryKey: ['wa-por-revisar'] });
    qc.invalidateQueries({ queryKey: ['wa-resumen'] });
  }

  if (isError) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-red-700">No se pudo cargar la lista. Recarga la página.</div>;
  if (isLoading || !data) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-gray-400">Cargando…</div>;
  if (!data.length) return <div className="bg-white rounded-2xl shadow-sm p-8 text-center text-sm text-gray-400">Todo revisado. 🐾</div>;

  return (
    <div className="space-y-5">
      {([['paso', '🔴 Te los pasó el agente', 'Necesitan algo que solo tú sabes: contéstales.'],
         ['contesto', '🌙 Contestó fuera de horario', 'Ya les respondió. Dale una mirada y márcalo revisado.'],
         ['anotado', '📌 Lo anotaste tú', 'Pendientes escritos a mano.']] as const).map(([clase, titulo, sub]) => {
        const items = data.filter((c) => c.clase === clase);
        return (
          <Seccion key={clase} titulo={titulo} sub={`${sub} Salen solos de la lista cuando les escribes.`} n={items.length}>
            {items.map((c) => (
              <div key={c.id} className={`rounded-2xl bg-white shadow-sm p-4 border-l-4 ${clase === 'paso' ? 'border-red-400' : 'border-[#187f77]'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-gray-800">{c.nombre || (c.canal === 'whatsapp' ? telefono(c.telefono) : 'Visitante de la web')}</p>
                  {c.dijo_at && <span className="ml-auto text-xs text-gray-500">{haceCuanto(c.dijo_at)}</span>}
                </div>
                {clase === 'paso' && c.motivo_humano && <p className="mt-2 rounded-lg bg-amber-50 text-amber-900 text-sm px-2.5 py-1.5">{c.motivo_humano}</p>}
                {c.pendiente?.manual && <p className="mt-2 text-sm text-gray-700">📌 {c.pendiente.que}</p>}
                {c.dijo && <p className="mt-2 text-sm text-gray-600 line-clamp-3 break-words"><b>Cliente:</b> {c.dijo}</p>}
                {c.contesto && <p className="mt-1 text-sm text-gray-600 line-clamp-4 break-words whitespace-pre-line"><b>El agente contestó:</b> {c.contesto}</p>}
                {c.fallo && <p className="mt-1 text-sm font-semibold text-red-700">⚠️ Ese mensaje no le llegó: escríbele tú.</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {c.canal === 'whatsapp' ? <Acciones c={c} onAbrir={onAbrir} />
                    : <button onClick={() => onAbrir(c.id)} className="rounded-xl border border-gray-200 text-xs font-semibold px-3 py-2">Ver chat</button>}
                  <button onClick={() => revisado(c)} className="flex items-center gap-1 rounded-xl bg-emerald-600 text-white text-xs font-semibold px-3 py-2">
                    <Check className="h-3.5 w-3.5" /> Revisado
                  </button>
                </div>
              </div>
            ))}
          </Seccion>
        );
      })}
    </div>
  );
}

function PorCumplir({ onAbrir }: { onAbrir: (id: string) => void }) {
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({ queryKey: ['wa-pendientes'], queryFn: whatsapp.porCumplir, refetchInterval: 30_000 });
  const rev = useQuery({
    queryKey: ['wa-revision'],
    queryFn: whatsapp.revision,
    refetchInterval: (q) => (q.state.data?.estado === 'leyendo' ? 4000 : 60_000),
  });
  const revisando = rev.data?.estado === 'leyendo';
  const antes = useRef<string | undefined>(undefined);
  useEffect(() => {
    // cuando termina una revisión, se refresca la lista
    if (rev.data?.estado === 'listo' && antes.current === 'leyendo') { refetch(); qc.invalidateQueries({ queryKey: ['wa-resumen'] }); }
    antes.current = rev.data?.estado;
  }, [rev.data?.estado, refetch, qc]);

  async function marcar(id: string, accion: 'cumplido' | 'manana' | 'no_era') {
    let motivo: string | undefined;
    if (accion === 'no_era') {
      const r = window.prompt('¿Por qué no era pendiente? (opcional, la IA aprende de esto)');
      if (r === null) return;
      motivo = r.trim() || undefined;
    }
    await whatsapp.pendiente(id, accion, undefined, motivo);
    toast.success(accion === 'cumplido' ? 'Cumplido ✓' : accion === 'no_era' ? 'Corregido: la IA aprende de esto' : 'Te lo recuerdo mañana');
    refetch();
    qc.invalidateQueries({ queryKey: ['wa-resumen'] });
  }

  async function revisar() {
    try {
      const r = await whatsapp.revisarPendientes();
      toast.success(r.ya_estaba ? 'Ya estoy revisando, espera un momento.' : 'Revisando todos los chats y cruzándolos con el admin…');
      rev.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo');
    }
  }

  if (isLoading || !data) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-gray-400">Cargando…</div>;
  const nada = !data.prometidos.length && !data.seguimiento.length && !data.sin_responder.length && !data.ventas_sin_cliente.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white shadow-sm p-4">
        <p className="text-sm text-gray-600 max-w-2xl">
          Leo tus chats y te junto aquí lo que quedó en <i>“ya te confirmo”</i>, <i>“apenas me llegue te escribo”</i> o <i>“mañana te lo envío”</i>.
          Cruzo cada chat con lo que ya está en el admin: ventas, pedidos, citas, compras al proveedor y existencias. Apenas Angela factura, entrega, atiende la cita o lo cierra por WhatsApp, el pendiente sale solo de la lista; si llega lo que un cliente espera, te aviso.
          Solo lee: <b>no gasta de los 1.000 mensajes</b>.
        </p>
        <button onClick={revisar} disabled={revisando} className="flex items-center gap-1.5 rounded-xl border border-gray-200 text-xs font-semibold px-3 py-2 disabled:opacity-50">
          {revisando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} {revisando ? 'Revisando…' : 'Revisar chats ahora'}
        </button>
      </div>

      {rev.data?.estado && <ResumenRevision r={rev.data} />}

      {nada && <div className="bg-white rounded-2xl shadow-sm p-8 text-center text-sm text-gray-400">No quedó nada pendiente. 🐾</div>}

      {([[1, '🔴 Atiende ya', 'Vencido, para hoy, ya llegó lo que esperan, o te escribieron y nadie contestó.'],
         [2, '🟡 Hoy', 'Prometido hoy sin fecha, para mañana, o ventas que ya es buen momento de rescatar.'],
         [3, '⚪ Puede esperar', 'Para más adelante, o clientes que apenas quedaron en confirmar.']] as const).map(([pr, titulo, sub]) => {
        const items = (data.lista ?? []).filter((x) => x.prioridad === pr);
        return (
          <Seccion key={pr} titulo={titulo} sub={`${sub} Del más antiguo al más nuevo.`} n={items.length}>
            {items.map((c) => (
              <div key={`${c.clase}-${c.id}`} className="space-y-1">
                <p className="text-[11px] text-gray-500 px-1">
                  <b>{new Date(c.espera_desde).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Bogota' })}{' '}
                  {new Date(c.espera_desde).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' })}</b>
                  {' · '}{c.clase === 'sin_responder' ? 'sin contestar' : c.clase === 'seguimiento' ? 'quedó en confirmarte' : 'le prometiste'} · {c.motivo}
                </p>
                <p className="rounded-lg bg-[#187f77]/10 text-[#0d4a45] text-xs font-semibold px-2.5 py-1.5">👉 {c.sugerencia}</p>
                {c.clase === 'sin_responder' || !c.pendiente ? (
                  <div className="rounded-2xl bg-white shadow-sm p-4 flex flex-wrap items-start gap-3 border-l-4 border-red-400">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-gray-800">{c.nombre || telefono(c.telefono)} <span className="text-xs font-normal text-gray-400">· {haceCuanto(c.espera_desde)}</span></p>
                      <p className="text-sm text-gray-600 mt-1 line-clamp-2">“{c.texto}”</p>
                    </div>
                    <Acciones c={c} onAbrir={onAbrir} />
                  </div>
                ) : (
                  <TarjetaPendiente c={c} p={c.pendiente} vencido={!!c.vencido} onAbrir={onAbrir} onMarcar={marcar} />
                )}
              </div>
            ))}
          </Seccion>
        );
      })}

      <Seccion titulo="Ventas que quedaron sin cliente" sub="El recibo se mandó por WhatsApp, pero en el POS no se escogió el cliente. Un clic y queda a su nombre (no se anula nada)." n={data.ventas_sin_cliente.length}>
        {data.ventas_sin_cliente.map((c) => (
          <div key={c.id} className="rounded-2xl bg-white shadow-sm p-4 border-l-4 border-violet-300">
            <p className="font-semibold text-gray-800">{c.nombre || telefono(c.telefono)}</p>
            {c.ventas_sin_cliente?.map((v) => (
              <div key={v.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-gray-700">🧾 {v.numero} · {v.fecha} · {formatoPesos(v.total)}</span>
                <button
                  onClick={async () => {
                    try {
                      const r = await whatsapp.asignarVenta(c.id, v.id);
                      toast.success(`${r.order_number} quedó a nombre de ${r.cliente ?? 'el cliente'}`);
                      refetch();
                    } catch (e) { toast.error(e instanceof Error ? e.message : 'No se pudo'); }
                  }}
                  className="rounded-xl bg-violet-600 text-white text-xs font-semibold px-3 py-1.5"
                >
                  Asignar a {c.nombre?.split(' ')[0] || 'este cliente'}
                </button>
              </div>
            ))}
          </div>
        ))}
      </Seccion>

    </div>
  );
}

function Seccion({ titulo, sub, n, children }: { titulo: string; sub: string; n: number; children: React.ReactNode }) {
  if (!n) return null;
  return (
    <section>
      <h2 className="text-base font-bold text-[#0d4a45]">{titulo} <span className="ml-1 rounded-full bg-[#0d4a45] text-white text-xs px-2 py-0.5 align-middle">{n}</span></h2>
      <p className="text-xs text-gray-500 mb-2">{sub}</p>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">{children}</div>
    </section>
  );
}

function Acciones({ c, onAbrir }: { c: WaConversacion; onAbrir: (id: string) => void }) {
  return (
    <div className="flex gap-2 shrink-0">
      <button onClick={() => onAbrir(c.id)} className="rounded-xl border border-gray-200 text-xs font-semibold px-3 py-2">Ver chat</button>
      <a href={waLink(c.telefono)} target="_blank" rel="noreferrer" title="Abre el chat en tu WhatsApp (gratis: no cuenta en los 1.000)"
        className="flex items-center gap-1 rounded-xl bg-[#25D366] text-white text-xs font-semibold px-3 py-2">
        <ExternalLink className="h-3.5 w-3.5" /> WhatsApp
      </a>
    </div>
  );
}

function TarjetaPendiente({ c, p, vencido, onAbrir, onMarcar }: {
  c: WaConversacion; p: WaPendiente; vencido: boolean;
  onAbrir: (id: string) => void; onMarcar: (id: string, a: 'cumplido' | 'manana' | 'no_era') => void;
}) {
  const cuando = cuandoToca(p, vencido);
  return (
    <div className={`rounded-2xl bg-white shadow-sm p-4 border-l-4 ${vencido ? 'border-red-400' : 'border-amber-300'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold text-gray-800">{c.nombre || telefono(c.telefono)}</p>
        {c.tipo !== 'cliente' && <span className="rounded-full bg-gray-200 text-gray-700 text-[10px] font-bold px-2 py-0.5 capitalize">{c.tipo}</span>}
        {cuando && <span className={`rounded-full text-[10px] font-bold px-2 py-0.5 ${cuando.cls}`}>{cuando.t}</span>}
        <span className="ml-auto text-[11px] text-gray-400">{haceCuanto(p.desde)}</span>
      </div>
      {p.listo && (
        <p className="mt-2 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-800">
          📦 Ya llegó a la tienda: avísale.
        </p>
      )}
      <p className="mt-2 text-sm text-gray-700">{TIPO_PEND[p.tipo] ?? '📌'} {p.que}</p>
      {!!p.productos_ids?.length && (
        <ul className="mt-1.5 space-y-0.5">
          {p.productos_ids.map((x) => (
            <li key={x.id ?? x.nombre} className="text-xs text-gray-500">
              {x.hay ? '🟢' : '⚪'} {x.nombre} · {x.existencia}
            </li>
          ))}
        </ul>
      )}
      {p.por_que && <p className="mt-1 text-[11px] text-gray-400">Por qué: {p.por_que}</p>}
      <button
        onClick={() => ensenar(c)}
        className="mt-1 text-[11px] font-semibold text-[#187f77] underline"
        title="Si leyó mal un producto o una palabra del cliente, enséñale"
      >
        ¿Leyó mal un producto? Enséñale
      </button>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Acciones c={c} onAbrir={onAbrir} />
        <button onClick={() => onMarcar(c.id, 'no_era')} title="La IA lo leyó mal: aprende de esto" className="rounded-xl border border-gray-200 text-xs font-semibold px-3 py-2 text-gray-500">
          No era
        </button>
        <button onClick={() => onMarcar(c.id, 'manana')} className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white text-gray-700 text-xs font-semibold px-3 py-2">
          <Clock className="h-3.5 w-3.5" /> Mañana
        </button>
        <button onClick={() => onMarcar(c.id, 'cumplido')} className="flex items-center gap-1 rounded-xl bg-emerald-600 text-white text-xs font-semibold px-3 py-2">
          <Check className="h-3.5 w-3.5" /> Cumplido
        </button>
      </div>
    </div>
  );
}

function BannerPendiente({ id, p, onCambio }: { id: string; p: WaPendiente; onCambio: () => void }) {
  async function marcar(a: 'cumplido' | 'manana' | 'no_era') {
    let motivo: string | undefined;
    if (a === 'no_era') {
      const r = window.prompt('¿Por qué no era pendiente? (opcional, la IA aprende de esto)');
      if (r === null) return;
      motivo = r.trim() || undefined;
    }
    await whatsapp.pendiente(id, a, undefined, motivo);
    toast.success(a === 'cumplido' ? 'Cumplido ✓' : a === 'no_era' ? 'Corregido: la IA aprende de esto' : 'Te lo recuerdo mañana');
    onCambio();
  }
  return (
    <div className="mx-4 mt-3 rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-900 flex flex-wrap items-center gap-2">
      <Pin className="h-4 w-4 shrink-0" />
      <span className="flex-1 min-w-[200px]"><b>{p.quien === 'cliente' ? 'Quedó en confirmarte:' : 'Pendiente:'}</b> {p.que}</span>
      <button onClick={() => marcar('no_era')} className="rounded-lg border border-sky-200 bg-white text-xs font-semibold px-2.5 py-1.5 text-gray-500">No era</button>
      <button onClick={() => marcar('manana')} className="rounded-lg border border-sky-200 bg-white text-xs font-semibold px-2.5 py-1.5">Mañana</button>
      <button onClick={() => marcar('cumplido')} className="rounded-lg bg-emerald-600 text-white text-xs font-semibold px-2.5 py-1.5">Cumplido</button>
    </div>
  );
}


// ── Control y costos ────────────────────────────────────────────────────────
const TAREA: Record<string, string> = {
  agente: 'Angela respondiendo WhatsApp', don_bigotes: 'Don Bigotes (web y portal)', simulador: 'Simulador y pruebas',
  pendientes: 'Leer pendientes', aprender: 'Esponja (aprender de tus chats, cada hora si hay algo nuevo)', examen: 'Examen del agente (Sonnet)',
  fotos: 'Leer fotos y stickers', medir_fotos: 'Medición de fotos (30-nov)',
};

function usd(n: number | null | undefined) {
  const v = n ?? 0;
  return `US$${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`;
}

function Control() {
  const [dias, setDias] = useState(30);
  const { data } = useQuery({ queryKey: ['wa-control', dias], queryFn: () => whatsapp.control(dias), refetchInterval: 60_000 });
  if (!data) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-gray-400">Cargando…</div>;
  const p = data.pendientes;
  const ev = p.eventos;
  const max = Math.max(...data.por_dia.map((d) => d.usd), 0.0001);
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {[1, 7, 30].map((d) => (
          <button key={d} onClick={() => setDias(d)} className={`rounded-full px-3 py-1 text-xs font-semibold ${dias === d ? 'bg-[#0d4a45] text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>
            {d === 1 ? 'Últimas 24 h' : `Últimos ${d} días`}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Dato t="Gasto de IA hoy" v={usd(data.usd_hoy)} />
        <Dato t={`Gasto de IA (${dias} d)`} v={usd(data.usd_total)} />
        <Dato t="Acierto leyendo pendientes" v={p.acierto == null ? 'Aún sin correcciones' : `${p.acierto}%`}
          sub={`${p.errores} error(es) de ${p.detectados}`} />
        <Dato t="Chats sin leer" v={String(p.chats_sin_leer)} sub={p.chats_sin_leer ? 'el barrido de 10 min los lee' : 'todo al día'} alerta={p.chats_sin_leer > 0} />
      </div>

      <section className="bg-white rounded-2xl shadow-sm p-4">
        <h2 className="font-bold text-[#0d4a45]">En qué se va la IA</h2>
        <p className="text-xs text-gray-500 mb-3">Medido llamada por llamada con los tokens que devuelve Anthropic. {data.precios} WhatsApp no cobra nada de esto: los mensajes se cuentan aparte (1.000 gratis al mes).</p>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-gray-500"><th className="py-1">Tarea</th><th>Llamadas</th><th>Tokens entrada / salida</th><th>Hoy</th><th className="text-right">Total</th></tr></thead>
          <tbody className="divide-y divide-gray-50">
            {data.gasto.map((g) => (
              <tr key={g.tarea}>
                <td className="py-1.5">{TAREA[g.tarea] ?? g.tarea}</td>
                <td>{g.llamadas}</td>
                <td className="text-gray-500">{Number(g.entrada).toLocaleString('es-CO')} / {Number(g.salida).toLocaleString('es-CO')}</td>
                <td>{usd(g.usd_hoy)}</td>
                <td className="text-right font-semibold">{usd(g.usd)}</td>
              </tr>
            ))}
            {!data.gasto.length && <tr><td colSpan={5} className="py-3 text-gray-400">Sin llamadas en este periodo.</td></tr>}
          </tbody>
        </table>
        {data.por_dia.length > 1 && (
          <div className="mt-4 flex items-end gap-1 h-20" aria-label="Gasto por día">
            {data.por_dia.map((d) => (
              <div key={d.dia} className="flex-1 bg-[#187f77]/70 rounded-t" style={{ height: `${Math.max(4, (d.usd / max) * 100)}%` }}
                title={`${d.dia}: ${usd(d.usd)} · ${d.llamadas} llamadas`} />
            ))}
          </div>
        )}
      </section>

      <Jerga />

      <section className="bg-white rounded-2xl shadow-sm p-4">
        <h2 className="font-bold text-[#0d4a45]">Cómo va leyendo los pendientes</h2>
        <p className="text-xs text-gray-500 mb-3">Cada vez que marcas “No era” o anotas uno que se le pasó, queda como ejemplo y la IA lo tiene en cuenta en la siguiente lectura.</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <Mini t="Detectó" v={ev.detectado ?? 0} />
          <Mini t="Se cerraron solos (cumpliste en el chat)" v={ev.cerrado_solo ?? 0} />
          <Mini t="Marcaste cumplidos" v={ev.cumplido ?? 0} />
          <Mini t="Pospuestos a mañana" v={ev.manana ?? 0} />
          <Mini t="No eran (leyó mal)" v={ev.no_era ?? 0} malo />
          <Mini t="Se le pasaron (los anotaste tú)" v={ev.anotado ?? 0} malo />
          <Mini t="Chats leídos" v={p.chats_leidos} sub={`${p.lecturas_con_ia} lecturas con IA en el periodo`} />
          <Mini t="Notas de voz pasadas a texto" v={p.audios_transcritos} sub={`de ${p.audios}`} malo={p.audios_transcritos < p.audios} />
        </div>
      </section>
    </div>
  );
}

function Dato({ t, v, sub, alerta }: { t: string; v: string; sub?: string; alerta?: boolean }) {
  return (
    <div className={`rounded-2xl shadow-sm p-4 ${alerta ? 'bg-amber-50' : 'bg-white'}`}>
      <p className="text-xs text-gray-500">{t}</p>
      <p className="text-xl font-bold text-[#0d4a45] mt-1">{v}</p>
      {sub && <p className="text-[11px] text-gray-400 mt-0.5">{sub}</p>}
    </div>
  );
}

function Mini({ t, v, sub, malo }: { t: string; v: number; sub?: string; malo?: boolean }) {
  return (
    <div className="rounded-xl bg-gray-50 p-3">
      <p className={`text-lg font-bold ${malo && v > 0 ? 'text-red-700' : 'text-gray-800'}`}>{v}</p>
      <p className="text-[11px] text-gray-500">{t}</p>
      {sub && <p className="text-[10px] text-gray-400">{sub}</p>}
    </div>
  );
}


function ResumenRevision({ r }: { r: WaRevision }) {
  if (r.estado === 'leyendo') {
    return (
      <div className="rounded-2xl bg-sky-50 border border-sky-200 p-4 text-sm text-sky-900 flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Leyendo cada chat (también notas de voz, fotos y stickers) y cruzándolo con ventas, pedidos, citas, compras y existencias…
      </div>
    );
  }
  const bloques: [string, { nombre: string; que: string }[] | undefined, string][] = [
    ['Nuevos pendientes', r.nuevos, 'text-amber-800'],
    ['Se resolvieron', r.resueltos, 'text-emerald-700'],
    ['Cambiaron', r.cambiaron, 'text-sky-800'],
    ['📦 Ya llegó: avísales', r.listos, 'text-emerald-800'],
  ];
  return (
    <details className="rounded-2xl bg-white shadow-sm p-4 text-sm">
      <summary className="cursor-pointer text-gray-700">
        <b>Última revisión</b> {r.fin ? hora(r.fin) : ''}: {r.revisados ?? 0} chats leídos · {r.nuevos?.length ?? 0} nuevos ·{' '}
        {r.resueltos?.length ?? 0} resueltos · {r.listos?.length ?? 0} listos para avisar
        {r.errores ? <span className="text-red-700"> · {r.errores} no se pudieron leer</span> : null}
      </summary>
      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
        {bloques.filter(([, l]) => l?.length).map(([t, l, cls]) => (
          <div key={t}>
            <p className={`font-semibold ${cls}`}>{t}</p>
            <ul className="mt-1 space-y-1">
              {l!.map((x, i) => <li key={i} className="text-xs text-gray-600"><b>{x.nombre}:</b> {x.que}</li>)}
            </ul>
          </div>
        ))}
        {!bloques.some(([, l]) => l?.length) && <p className="text-xs text-gray-500">Nada cambió desde la revisión anterior.</p>}
      </div>
    </details>
  );
}


async function ensenar(c: WaConversacion) {
  const dice = window.prompt('¿Qué palabra usaron en el chat? (ej: carnitas, esterilizado, el de siempre)');
  if (!dice?.trim()) return;
  const es = window.prompt(`¿Qué producto es «${dice.trim()}»? (ej: comida húmeda Pro Plan en sobre)`);
  if (!es?.trim()) return;
  const soloEste = window.confirm(`¿Solo con ${c.nombre || 'este contacto'}?\n\nAceptar = solo con este contacto\nCancelar = con todos los clientes`);
  try {
    await whatsapp.ensenarJerga(dice.trim(), es.trim(), soloEste ? c.id : undefined);
    toast.success('Aprendido. Vuelvo a leer este chat con eso.');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'No se pudo');
  }
}

function Jerga() {
  const { data, refetch } = useQuery({ queryKey: ['wa-jerga'], queryFn: whatsapp.jerga });
  async function agregar() {
    const dice = window.prompt('¿Qué palabra usan los clientes? (ej: carnitas)');
    if (!dice?.trim()) return;
    const es = window.prompt(`¿Qué producto es «${dice.trim()}»?`);
    if (!es?.trim()) return;
    await whatsapp.ensenarJerga(dice.trim(), es.trim());
    refetch();
  }
  return (
    <section className="bg-white rounded-2xl shadow-sm p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-[#0d4a45]">Cómo le dicen a los productos</h2>
        <button onClick={agregar} className="rounded-xl border border-gray-200 text-xs font-semibold px-3 py-1.5">+ Enseñar</button>
      </div>
      <p className="text-xs text-gray-500 mb-2">Lo usan Angela, la lectura de pendientes y la búsqueda del producto. Lo que es de un solo contacto dice “solo con…”.</p>
      <ul className="divide-y divide-gray-50 text-sm">
        {data?.map((j, i) => (
          <li key={i} className="py-1.5 flex items-center gap-2">
            <span className="flex-1"><b>«{j.dice}»</b> = {j.es}{j.conversacion_id ? <span className="text-xs text-gray-400"> · solo con un contacto</span> : null}</span>
            <button onClick={async () => { await whatsapp.borrarJerga(i); refetch(); }} className="text-gray-400 hover:text-red-600" aria-label="Borrar">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
        {!data?.length && <li className="py-2 text-xs text-gray-400">Todavía nada.</li>}
      </ul>
    </section>
  );
}


// ── Modo sombra ─────────────────────────────────────────────────────────────
const VEREDICTO: Record<string, { t: string; cls: string }> = {
  igual: { t: 'Igual que la Angela real', cls: 'bg-emerald-100 text-emerald-800' },
  parecida: { t: 'Parecida', cls: 'bg-sky-100 text-sky-800' },
  distinta: { t: 'Distinta', cls: 'bg-amber-100 text-amber-900' },
  sin_respuesta: { t: 'Nadie alcanzó a contestar', cls: 'bg-violet-100 text-violet-800' },
  reemplazado: { t: 'Reemplazada', cls: 'bg-gray-100 text-gray-500' },
  paso_bien: { t: 'Solo ella lo sabía: el agente lo pasó', cls: 'bg-teal-100 text-teal-800' },
  no_comparable: { t: 'No cuenta (sticker, recibo o chat personal)', cls: 'bg-gray-100 text-gray-500' },
};

function BurbujaSombra({ x }: { x: WaSombra }) {
  const v = (x.veredicto && VEREDICTO[x.veredicto]) || { t: 'Esperando tu respuesta', cls: 'bg-gray-100 text-gray-600' };
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] md:max-w-[70%] rounded-2xl px-3 py-2 border-2 border-dashed border-[#187f77]/40 bg-white/70">
        <p className="text-[10px] font-bold uppercase tracking-wide text-[#187f77] mb-0.5 flex items-center gap-1.5">
          👥 El agente habría dicho (no se envió) <span className={`rounded-full px-1.5 py-0.5 normal-case ${v.cls}`}>{v.t}</span>
        </p>
        <p className="text-sm text-gray-700 whitespace-pre-wrap">{x.borrador}</p>
        {x.error_angela && <p className="mt-1 text-xs text-red-700">⚠️ {x.error_angela}</p>}
        {x.leccion && <p className="mt-1 text-xs text-gray-500">💡 {x.leccion}</p>}
        {x.catalogo_vs_diego && <p className="mt-1 text-xs text-amber-800">🏷️ {x.catalogo_vs_diego}</p>}
      </div>
    </div>
  );
}

function Sombra({ onAbrir }: { onAbrir: (id: string) => void }) {
  const qc = useQueryClient();
  const [dias, setDias] = useState(7);
  const [filtro, setFiltro] = useState('todas');
  const { data, refetch } = useQuery({ queryKey: ['wa-sombra', dias, filtro], queryFn: () => whatsapp.sombra(dias, filtro), refetchInterval: 30_000 });
  if (!data) return <div className="bg-white rounded-2xl shadow-sm p-6 text-sm text-gray-400">Cargando…</div>;
  const e = data.estados;
  const de100 = (n: number) => (data.comparadas ? String(Math.round((100 * n) / data.comparadas)) : '—');

  async function calificar(x: WaSombra, c: 'bien' | 'mal') {
    let nota: string | undefined;
    if (c === 'mal') {
      const r = window.prompt('¿Cómo debió responder Angela? (opcional: queda como regla propuesta para que la apruebes)');
      if (r === null) return;
      nota = r.trim() || undefined;
    }
    await whatsapp.calificarSombra(x.id, c, nota);
    toast.success(c === 'bien' ? 'Anotado: Angela lo hizo bien' : nota ? 'Anotado, y quedó como regla propuesta' : 'Anotado');
    refetch();
    qc.invalidateQueries({ queryKey: ['wa-reglas'] });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white shadow-sm p-4 flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-gray-600 max-w-3xl">
          El agente aprende solo a ser una copia de la Angela real. Su forma de escribir (largo, saludo, emojis, frases) se mide en
          los mensajes de ella y se actualiza cada hora; para cada mensaje nuevo mira cómo contestó ella a mensajes parecidos; y en cada
          chat redacta en silencio lo que habría dicho y lo compara con lo que ella contestó. Cada domingo presenta el mismo examen
          para saber si avanza. <b>No tienes que calificar nada</b>; los botones 👍/👎 son opcionales.
          <b>Nada se envía</b>: no gasta de los 1.000 mensajes.
        </p>
        <button
          onClick={async () => { await whatsapp.prenderSombra(!data.activa); refetch(); }}
          className={`rounded-xl text-xs font-semibold px-3 py-2 ${data.activa ? 'bg-[#187f77] text-white' : 'border border-gray-200'}`}
        >
          {data.activa ? 'Modo sombra: encendido' : 'Modo sombra: apagado'}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {[1, 7, 30].map((d) => (
          <button key={d} onClick={() => setDias(d)} className={`rounded-full px-3 py-1 text-xs font-semibold ${dias === d ? 'bg-[#0d4a45] text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>
            {d === 1 ? 'Hoy' : `${d} días`}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Dato t="Manejó bien el chat" v={de100((e.igual ?? 0) + (e.parecida ?? 0) + (e.paso_bien ?? 0))}
          sub={`de cada 100 (${data.comparadas} respuestas): ${de100((e.igual ?? 0) + (e.parecida ?? 0))} las resolvió como Angela y ${de100(e.paso_bien ?? 0)} se las pasó porque solo ella lo sabía`} />
        <Dato t="Contestó otra cosa" v={de100(e.distinta ?? 0)} sub={`de cada 100: esto es lo que hay que bajar · ${e.no_comparable ?? 0} no cuentan (sticker, recibo, chat personal)`} />
        <Dato t="Habría hecho daño" v={String(data.errores)} alerta={data.errores > 0} sub="dato falso, producto equivocado o promesa que no se cumple" />
        <Dato t="Nadie alcanzó a contestar" v={String(e.sin_respuesta ?? 0)} sub="ahí el agente sí habría respondido" />
        <Dato t="Esperando la respuesta real" v={String(e.esperando ?? 0)} />
      </div>
      {(data.examen?.length ?? 0) > 0 && (() => {
        const u = data.examen[data.examen.length - 1];
        return (
          <div className="rounded-2xl bg-white shadow-sm p-4">
            <p className="text-sm font-semibold text-[#0d4a45]">El examen de los domingos: ¿avanza o retrocede?</p>
            <p className="text-xs text-gray-500 mb-3">
              Siempre los mismos {u.medibles} momentos reales, contestados con lo que el agente sabe ese día y comparados con lo que contestó Angela.
              Las preguntas no cambian, pero el agente no contesta idéntico dos veces: una diferencia de menos de 10 puntos entre dos barras
              no significa nada (el juez tampoco califica idéntico dos veces). La barra completa es lo que manejó bien; la parte oscura,
              lo que resolvió como Angela; la clara, lo que le pasó porque solo ella lo sabía. Desde el 28 de diciembre pedir la foto para el
              precio del baño y confirmar cuándo llega un producto cuentan como bien manejados: no compares esas barras con las de antes.
            </p>
            <div className="flex items-end gap-1.5 h-32">
              {data.examen.map((x) => (
                <div key={x.fecha} className="flex-1 h-full flex flex-col items-center justify-end gap-1" title={`${x.fecha.slice(0, 10)}: manejó bien ${x.acierto ?? '—'}% (resolvió como Angela ${x.copia ?? '—'}%) · habría hecho daño en ${x.errores}`}>
                  <span className="text-[10px] text-gray-500">{x.acierto ?? x.copia ?? '—'}%</span>
                  <div className="w-full bg-[#187f77]/40 rounded-t" style={{ height: `${Math.max(0, ((x.acierto ?? 0) - (x.copia ?? 0)) * 0.7)}%` }} />
                  <div className="w-full bg-[#187f77] -mt-1" style={{ height: `${Math.max(3, (x.copia ?? 0) * 0.7)}%` }} />
                  <span className="text-[10px] text-gray-400">{x.fecha.slice(8, 10)} · {x.fecha.slice(11, 16)}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-600 mt-3">
              Última vez: manejó bien <b>{u.acierto ?? '—'}%</b> · de eso, resolvió como ella <b>{u.copia ?? '—'}%</b>{u.copia_min != null && u.copia_max != null ? ` (entre ${u.copia_min}% y ${u.copia_max}% en ${u.corridas} corridas)` : ''} · habría hecho daño en <b>{u.errores}</b>.
              Su voz: escribe mensajes de <b>{u.largo_agente}</b> caracteres (Angela, <b>{u.largo_ella}</b>) y usa emojis en <b>{u.emojis_agente ?? '—'}%</b> (Angela, <b>{u.emojis_ella ?? '—'}%</b>).
            </p>
          </div>
        );
      })()}
      {data.por_dia.length > 0 && (
        <div className="rounded-2xl bg-white shadow-sm p-4">
          <p className="text-sm font-semibold text-[#0d4a45]">En los chats de cada día (cambian a diario: mira el examen para la tendencia)</p>
          <p className="text-xs text-gray-500 mb-2">Reglas que aprendió sola y ya aplica: <b>{data.reglas_solas}</b></p>
          <div className="flex items-end gap-1.5 h-32">
            {data.por_dia.map((d) => (
              <div key={d.dia} className="flex-1 h-full flex flex-col items-center justify-end gap-1" title={`${d.dia}: manejó bien ${d.bien ?? '—'}% (resolvió como Angela ${d.parecido ?? '—'}%) en ${d.comparadas} respuestas`}>
                <span className="text-[10px] text-gray-500">{d.bien ?? '—'}%</span>
                <div className="w-full bg-[#187f77]/40 rounded-t" style={{ height: `${Math.max(0, ((d.bien ?? 0) - (d.parecido ?? 0)) * 0.7)}%` }} />
                <div className="w-full bg-[#187f77] -mt-1" style={{ height: `${Math.max(3, (d.parecido ?? 0) * 0.7)}%` }} />
                <span className="text-[10px] text-gray-400">{d.dia.slice(8)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {(data.copiloto?.length ?? 0) > 0 && (
        <div className="rounded-2xl bg-white shadow-sm p-4">
          <p className="text-sm font-semibold text-[#0d4a45]">Copiloto: lo que enviaste desde un borrador del agente (30 días)</p>
          <p className="text-xs text-gray-500 mb-2">Cuando un tema llegue a 95 de cada 100 enviados sin tocar, se puede soltar solo. Hoy nada sale solo.</p>
          <div className="space-y-1">
            {data.copiloto!.map((t) => {
              const n = t.tal_cual + t.corregido;
              return (
                <div key={t.tema} className="flex items-center gap-2 text-xs">
                  <span className="w-44 shrink-0 text-gray-700">{t.tema.replace(/_/g, ' ')}</span>
                  <div className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                    <div className="h-full bg-[#25D366]" style={{ width: `${n ? (100 * t.tal_cual) / n : 0}%` }} />
                  </div>
                  <span className="w-40 shrink-0 text-right text-gray-600">{t.tal_cual} sin tocar · {t.corregido} corregidos</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {(data.saber?.length ?? 0) > 0 && (
        <details className="rounded-2xl bg-white shadow-sm p-4">
          <summary className="text-sm font-semibold text-[#0d4a45] cursor-pointer">
            Lo que ya sabe de la tienda: {data.saber!.length} datos sacados de lo que Angela dijo en los chats
          </summary>
          <p className="text-xs text-gray-500 my-2">
            Precios de servicios, qué marcas maneja y cómo opera la tienda. Cada dato salió de palabras exactas de ella; no entran existencias
            del día, horarios ni vacunas. Si alguno está mal, quítalo con la ✕.
          </p>
          <ul className="space-y-1 max-h-96 overflow-y-auto">
            {data.saber!.map((h) => (
              <li key={h.h} className="flex items-start gap-2 text-xs text-gray-700">
                <span className="shrink-0 rounded bg-[#187f77]/10 text-[#0d4a45] px-1.5 py-0.5">{h.t}</span>
                <span className="flex-1">{h.h} <span className="text-gray-400">({h.f})</span></span>
                <button className="shrink-0 text-gray-400 hover:text-red-600" title="Quitar este dato"
                  onClick={async () => { await whatsapp.borrarSaber(h.h); refetch(); }}>✕</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-xs text-gray-500">
        Mejor respuesta según la comparación: la Angela real {data.mejor.diego ?? 0} · el agente {data.mejor.angela ?? 0} · empate {data.mejor.empate ?? 0}.
        Tus calificaciones: bien {data.calificaciones.bien ?? 0} · mal {data.calificaciones.mal ?? 0}.
      </p>

      <div className="flex flex-wrap gap-2">
        {[['todas', 'Todas'], ['distintas', 'Distintas'], ['errores', 'Habría hecho daño'], ['catalogo', `Catálogo ≠ lo que dijiste (${data.catalogo})`], ['sin_respuesta', 'No alcanzaste'], ['esperando', 'Esperando']].map(([v, t]) => (
          <button key={v} onClick={() => setFiltro(v)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filtro === v ? 'bg-[#187f77] text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>{t}</button>
        ))}
      </div>

      {!data.filas.length && (
        <div className="bg-white rounded-2xl shadow-sm p-8 text-center text-sm text-gray-400">
          Todavía no hay comparaciones. Apenas un cliente escriba, Angela empieza a redactar en silencio. 🐾
        </div>
      )}
      <div className="space-y-3">
        {data.filas.map((x) => {
          const v = (x.veredicto && VEREDICTO[x.veredicto]) || { t: 'Esperando tu respuesta', cls: 'bg-gray-100 text-gray-600' };
          return (
            <div key={x.id} className="rounded-2xl bg-white shadow-sm p-4">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-gray-800">{x.nombre}</p>
                <span className={`rounded-full text-[10px] font-bold px-2 py-0.5 ${v.cls}`}>{v.t}</span>
                {x.mejor && x.veredicto !== 'sin_respuesta' && <span className="text-[11px] text-gray-500">mejor: {x.mejor === 'diego' ? 'la Angela real' : x.mejor === 'angela' ? 'el agente' : 'empate'}</span>}
                <span className="ml-auto text-[11px] text-gray-400">{hora(x.at_cliente)}</span>
              </div>
              {x.cliente_dijo && <p className="mt-2 text-sm text-gray-600">🗨️ <i>“{x.cliente_dijo}”</i></p>}
              <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                <div className="rounded-xl border-2 border-dashed border-[#187f77]/40 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-[#187f77]">👥 El agente habría dicho</p>
                  <p className="text-sm text-gray-700 whitespace-pre-wrap">{x.borrador}</p>
                  {!!x.herramientas?.fotos?.length && <p className="text-[11px] text-gray-400 mt-1">+ {x.herramientas.fotos.length} foto(s) de productos</p>}
                  {x.herramientas?.paso_a_diego && <p className="text-[11px] text-gray-400 mt-1">+ te habría pasado el chat: {x.herramientas.paso_a_diego}</p>}
                </div>
                <div className="rounded-xl bg-sky-50 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-sky-800">🧑 La Angela real contestó</p>
                  <p className="text-sm text-gray-700 whitespace-pre-wrap">{x.respuesta_real || (x.veredicto === 'sin_respuesta' ? 'Nadie contestó en 24 horas.' : '…')}</p>
                </div>
              </div>
              {x.error_angela && <p className="mt-2 text-xs text-red-700">⚠️ Se habría equivocado: {x.error_angela}</p>}
              {x.catalogo_vs_diego && <p className="mt-1 text-xs text-amber-800">🏷️ Revisa el catálogo: {x.catalogo_vs_diego}</p>}
              {!!x.herramientas?.catalogo?.length && (
                <details className="mt-1 text-[11px] text-gray-500"><summary className="cursor-pointer">Lo que Angela vio en el catálogo</summary>
                  <ul className="mt-1 space-y-0.5">{x.herramientas.catalogo.map((c, i) => <li key={i}>{c}</li>)}</ul>
                </details>
              )}
              {x.leccion && <p className="mt-1 text-xs text-gray-600">💡 Lección: {x.leccion}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button onClick={() => onAbrir(x.conversacion_id!)} className="rounded-xl border border-gray-200 text-xs font-semibold px-3 py-1.5">Ver chat</button>
                <button onClick={() => calificar(x, 'bien')} className={`rounded-xl text-xs font-semibold px-3 py-1.5 ${x.calificacion_diego === 'bien' ? 'bg-emerald-600 text-white' : 'border border-gray-200'}`}>👍 Bien dicho</button>
                <button onClick={() => calificar(x, 'mal')} className={`rounded-xl text-xs font-semibold px-3 py-1.5 ${x.calificacion_diego === 'mal' ? 'bg-red-600 text-white' : 'border border-gray-200'}`}>👎 Así no</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}


function formatoPesos(n: number) {
  return `$${Math.round(n).toLocaleString('es-CO')}`;
}
