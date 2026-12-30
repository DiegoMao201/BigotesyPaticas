'use client';

/**
 * Aviso de WhatsApp: cuando el agente le dice a un cliente "ya te confirmo", Diego se
 * entera aquí, esté en la pantalla que esté. Diego (29-nov-2026): *"no queremos dejar
 * volar ninguna venta o cliente que entre por WhatsApp"*.
 *
 * Pregunta cada 30 s. Si hay un chat pendiente NUEVO (más reciente que el último que
 * ya avisó), suena, muestra un aviso y una notificación del navegador.
 */

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { whatsapp } from '@/lib/api';

const CLAVE = 'bp_wa_ultimo_aviso';
const CLAVE_EVENTO = 'bp_wa_ultimo_evento';

function sonar() {
  try {
    const ctx = new AudioContext();
    [0, 0.18].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.15);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.16);
    });
  } catch {
    // sin audio: queda el aviso visual
  }
}

export function WhatsAppAlert() {
  const router = useRouter();
  const pedido = useRef(false);
  const { data } = useQuery({
    queryKey: ['wa-resumen'],
    queryFn: whatsapp.resumen,
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
  });

  useEffect(() => {
    if (!pedido.current && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      pedido.current = true;
      Notification.requestPermission().catch(() => {});
    }
  }, []);

  // Pedido creado o cita apartada por el agente (y también los chats que pasó).
  useEffect(() => {
    const ev = data?.ultimo_evento;
    if (!ev) return;
    const visto = localStorage.getItem(CLAVE_EVENTO);
    if (!visto) { localStorage.setItem(CLAVE_EVENTO, ev.at); return; } // primera vez: no sonar por lo viejo
    if (visto >= ev.at) return;
    localStorage.setItem(CLAVE_EVENTO, ev.at);
    if (ev.tipo === 'whatsapp_handoff' && !ev.titulo.startsWith('📦')) return; // de ese avisa el efecto de abajo
    sonar();
    toast.success(ev.titulo, {
      description: ev.cuerpo,
      duration: 20_000,
      action: { label: 'Ver', onClick: () => router.push(ev.tipo === 'loyalty' ? '/premios' : ev.tipo === 'new_order' ? '/pet-monitor' : ev.tipo === 'new_appointment' ? '/pet-monitor' : '/whatsapp') },
    });
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      new Notification(ev.titulo, { body: ev.cuerpo, tag: 'bp-wa-evento' });
    }
  }, [data, router]);

  useEffect(() => {
    if (!data?.pendientes || !data.ultimo_pendiente_at) return;
    const visto = localStorage.getItem(CLAVE);
    if (visto && visto >= data.ultimo_pendiente_at) return;
    localStorage.setItem(CLAVE, data.ultimo_pendiente_at);
    const u = data.ultimo_pendiente;
    const titulo = u
      ? `💬 Necesito tu ayuda con ${u.nombre}${data.pendientes > 1 ? ` (y ${data.pendientes - 1} más)` : ''}`
      : `💬 ${data.pendientes} chat${data.pendientes === 1 ? '' : 's'} de WhatsApp te necesita${data.pendientes === 1 ? '' : 'n'}`;
    sonar();
    toast.warning(titulo, {
      description: u?.motivo || 'El agente necesita que confirmes algo.',
      duration: 20_000,
      action: { label: 'Ver', onClick: () => router.push('/whatsapp') },
    });
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      const n = new Notification(titulo, { body: 'Toca para abrir la bandeja', tag: 'bp-whatsapp' });
      n.onclick = () => { window.focus(); router.push('/whatsapp'); };
    }
  }, [data, router]);

  return null;
}
