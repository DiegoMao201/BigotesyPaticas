'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, X, Check, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { notifications, type PortalNotification } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { enAppIphone, pedirAlIphone } from '@/lib/app-iphone';
import { AvisosCelular } from '@/components/portal/Avisos';

const TYPE_COLORS: Record<string, { bg: string; dot: string }> = {
  appt_confirmed:    { bg: '#E1F5EE', dot: '#187f77' },
  appt_rescheduled:  { bg: '#FAEEDA', dot: '#BA7517' },
  appt_cancelled:    { bg: '#FAECE7', dot: '#D85A30' },
  order_confirmed:   { bg: '#EEF2FF', dot: '#534AB7' },
  order_ready:       { bg: '#E1F5EE', dot: '#187f77' },
  order_delivered:   { bg: '#F0FDF4', dot: '#639922' },
  appointment:       { bg: '#E1F5EE', dot: '#187f77' },
  health_reminder:   { bg: '#FEF3C7', dot: '#D97706' },
  sos_nearby:        { bg: '#FDEEE9', dot: '#e8433a' },
  sos_sighting:      { bg: '#FDEEE9', dot: '#e8433a' },
  sos_found:         { bg: '#E1F5EE', dot: '#187f77' },
  default:           { bg: '#F9FAFB', dot: '#9CA3AF' },
};

/** `clara`: blanca y sin fondo, para ir dentro de la cabecera verde. */
export function NotificationBell({ clara = false }: { clara?: boolean }) {
  const { customer } = useAuthStore();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [montada, setMontada] = useState(false);
  useEffect(() => setMontada(true), []);
  const evtRef = useRef<EventSource | null>(null);

  const { data: countData, dataUpdatedAt } = useQuery({
    queryKey: ['notif-count'],
    queryFn: notifications.unreadCount,
    refetchInterval: 30 * 1000,
    refetchOnWindowFocus: enAppIphone() ? 'always' : false, // al volver a la app, el número al día
    enabled: !!customer,
  });

  // El número rojo sobre el ícono del iPhone es el mismo de la campana.
  useEffect(() => {
    if (countData && enAppIphone()) pedirAlIphone('insignia', { numero: countData.unread }).catch(() => {});
  }, [countData, dataUpdatedAt]); // en cada consulta, aunque la cuenta no cambie

  const { data: notifList } = useQuery({
    queryKey: ['notif-list'],
    queryFn: () => notifications.list(),
    enabled: open,
    staleTime: 10 * 1000,
  });

  // SSE — reconectar si cae
  const connectSSE = useCallback(() => {
    if (!customer) return;
    if (evtRef.current) evtRef.current.close();
    const url = `/api/v1/portal/notifications/events`;
    const es = new EventSource(url, { withCredentials: true });
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        // Sin título no es un aviso (p. ej. «error» cuando se corta el canal):
        // mostrarlo dejaba una tarjeta en blanco tapando la pantalla.
        if (data.type === 'connected' || !data.title) return;
        qc.invalidateQueries({ queryKey: ['notif-count'] });
        qc.invalidateQueries({ queryKey: ['notif-list'] });
        toast(data.title, {
          description: data.body,
          duration: 6000,
          position: 'top-center',
          action: { label: 'Ver', onClick: () => { window.location.href = data.url || '/dashboard'; } },
        });
      } catch {}
    };
    es.onerror = () => {
      es.close();
      setTimeout(connectSSE, 5000);
    };
    evtRef.current = es;
  }, [customer, qc]);

  useEffect(() => {
    connectSSE();
    return () => evtRef.current?.close();
  }, [connectSSE]);

  async function markAll() {
    await notifications.markAllRead();
    qc.invalidateQueries({ queryKey: ['notif-count'] });
    qc.invalidateQueries({ queryKey: ['notif-list'] });
  }

  const unread = countData?.unread ?? 0;
  const router = useRouter();

  /** Tocar una notificación: se marca leída y lleva a lo que avisa (pedido, cita, SOS…). */
  async function abrir(n: PortalNotification) {
    setOpen(false);
    if (!n.read_at) {
      notifications.markRead(n.id).catch(() => {});
      qc.setQueryData<{ unread: number }>(['notif-count'], (d) => ({ unread: Math.max(0, (d?.unread ?? 1) - 1) }));
      qc.invalidateQueries({ queryKey: ['notif-list'] });
    }
    router.push(n.url || '/dashboard');
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notificaciones"
        className={clara
          ? 'relative flex h-11 w-10 shrink-0 items-center justify-center text-white transition-transform active:scale-95'
          : 'relative rounded-full bg-white/90 p-2 shadow-[0_2px_10px_rgba(16,24,40,.12)] backdrop-blur transition-transform active:scale-95'}
      >
        <Bell className={clara ? 'h-6 w-6' : 'h-5 w-5 text-foreground'} />
        <AnimatePresence>
          {unread > 0 && (
            <motion.span
              key="badge"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              className="absolute -right-0.5 top-0 h-4.5 min-w-[18px] px-1 rounded-full text-white text-[10px] font-bold flex items-center justify-center"
              style={{ background: '#D85A30', fontSize: 10, lineHeight: '18px', height: 18 }}
            >
              {unread > 9 ? '9+' : unread}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      {/* Va directo al body: dentro de la cabecera fija quedaría debajo del menú inferior. */}
      {montada && createPortal(<AnimatePresence>
        {open && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[100] bg-black/30"
              onClick={() => setOpen(false)}
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              className="fixed top-0 right-0 bottom-0 z-[101] w-full max-w-sm bg-white shadow-2xl flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            >
              {/* Header */}
              <div className="flex items-center justify-between p-4 border-b border-border">
                <div className="flex items-center gap-2">
                  <Bell className="h-5 w-5 text-foreground" />
                  <h2 className="font-display font-bold text-foreground">
                    Notificaciones
                  </h2>
                  {unread > 0 && (
                    <span className="text-[10px] font-bold bg-red-100 text-red-700 px-2 py-0.5 rounded-full">
                      {unread} nuevas
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {unread > 0 && (
                    <button
                      onClick={markAll}
                      className="text-xs text-primary-700 font-semibold flex items-center gap-1 hover:text-primary-800"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Todas leídas
                    </button>
                  )}
                  <button onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-gray-100">
                    <X className="h-4 w-4 text-muted" />
                  </button>
                </div>
              </div>

              <AvisosCelular compacto />

              {/* Lista */}
              <div className="flex-1 overflow-y-auto divide-y divide-border">
                {!notifList || notifList.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 py-16 text-center px-6">
                    <span className="text-4xl">🔔</span>
                    <p className="font-semibold text-foreground text-sm">Sin notificaciones</p>
                    <p className="text-muted text-xs">Aquí aparecerán actualizaciones de tus pedidos y citas.</p>
                  </div>
                ) : (
                  notifList.map((n) => (
                    <NotifItem key={n.id} notif={n} onAbrir={() => abrir(n)} />
                  ))
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>, document.body)}
    </>
  );
}

function NotifItem({ notif, onAbrir }: { notif: PortalNotification; onAbrir: () => void }) {
  const colors = TYPE_COLORS[notif.type] ?? TYPE_COLORS.default;
  const isUnread = !notif.read_at;

  return (
    <button
      type="button"
      onClick={onAbrir}
      className="flex w-full items-start gap-3.5 p-4 text-left transition-colors active:bg-gray-50"
      style={{ background: isUnread ? colors.bg : 'white' }}
    >
      <div
        className="h-2.5 w-2.5 rounded-full shrink-0 mt-1.5"
        style={{ background: isUnread ? colors.dot : '#E5E7EB' }}
      />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-foreground text-sm leading-tight">{notif.title}</p>
        <p className="text-muted text-xs mt-0.5 leading-relaxed">{notif.body}</p>
        <p className="text-[10px] text-muted mt-1">
          {new Date(notif.created_at).toLocaleDateString('es-CO', {
            day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
          })}
        </p>
      </div>
      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted" />
    </button>
  );
}
