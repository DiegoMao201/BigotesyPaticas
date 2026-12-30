'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { enAppIphone, pedirAlIphone } from '@/lib/app-iphone';
import { useAuthStore } from '@/lib/auth-store';
import { notifications } from '@/lib/api';

/**
 * Le cuenta a la app de iPhone en qué pantalla está el portal y si la barra inferior nativa
 * debe verse. La barra web sigue montada pero transparente: si al centro de ella hay otra
 * cosa encima (una hoja, el chat, una ventana), la nativa se esconde para no taparla.
 */
export function PuenteIphone() {
  const router = useRouter();
  const ruta = usePathname();
  const qc = useQueryClient();
  const sesion = useAuthStore((s) => !!s.customer);

  useEffect(() => {
    if (!enAppIphone()) return;
    // Tocar un aviso trae `?aviso=<id>`: se marca leído y la dirección queda limpia.
    const leerAviso = (r: string) => {
      const u = new URL(r, window.location.origin);
      const id = u.searchParams.get('aviso');
      if (id) {
        u.searchParams.delete('aviso');
        notifications.markRead(id).then(() => qc.invalidateQueries({ queryKey: ['notif-count'] })).catch(() => {});
      }
      return u.pathname + u.search;
    };
    (window as unknown as { bigotesIr?: (r: string) => void }).bigotesIr = (r) => router.push(leerAviso(r));
    if (window.location.search.includes('aviso=')) window.history.replaceState(null, '', leerAviso(window.location.href));
    // Deja que la página use el borde inferior (la rayita del iPhone) y que env() lo mida.
    const vista = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
    if (vista && !vista.content.includes('viewport-fit')) vista.content += ', viewport-fit=cover';
  }, [router, ruta, qc]);

  useEffect(() => {
    if (!enAppIphone()) return;
    let anterior = '';
    let cuadro = 0;
    let repaso = 0;
    const medir = () => {
      cancelAnimationFrame(cuadro);
      cuadro = requestAnimationFrame(() => {
        const nav = document.querySelector('.bottom-nav');
        const caja = nav?.getBoundingClientRect();
        const encima = caja && document.elementFromPoint(caja.left + caja.width / 2, caja.top + caja.height / 2);
        const barra = !!encima && nav!.contains(encima);
        const ahora = `${ruta}|${barra}|${sesion}`;
        if (ahora === anterior) return;
        anterior = ahora;
        pedirAlIphone('pantalla', { ruta, barra, sesion }).catch(() => {});
      });
    };
    // Se mide al cambiar la página y otra vez cuando terminan las animaciones de entrada.
    const avisar = () => {
      medir();
      clearTimeout(repaso);
      repaso = window.setTimeout(medir, 400);
    };
    avisar();
    const mira = new MutationObserver(avisar);
    // Una sola llamada: observar dos veces el mismo elemento reemplaza la primera.
    mira.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', avisar);
    return () => {
      cancelAnimationFrame(cuadro);
      clearTimeout(repaso);
      mira.disconnect();
      window.removeEventListener('resize', avisar);
    };
  }, [ruta, sesion]);

  return null;
}
