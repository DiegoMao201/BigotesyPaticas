'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { enAppIphone, pedirAlIphone } from '@/lib/app-iphone';
import { useAuthStore } from '@/lib/auth-store';

/**
 * Le cuenta a la app de iPhone en qué pantalla está el portal y si la barra inferior nativa
 * debe verse. La barra web sigue montada pero transparente: si al centro de ella hay otra
 * cosa encima (una hoja, el chat, una ventana), la nativa se esconde para no taparla.
 */
export function PuenteIphone() {
  const router = useRouter();
  const ruta = usePathname();
  const sesion = useAuthStore((s) => !!s.customer);

  useEffect(() => {
    if (!enAppIphone()) return;
    (window as unknown as { bigotesIr?: (r: string) => void }).bigotesIr = (r) => router.push(r);
    // Deja que la página use el borde inferior (la rayita del iPhone) y que env() lo mida.
    const vista = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
    if (vista && !vista.content.includes('viewport-fit')) vista.content += ', viewport-fit=cover';
  }, [router, ruta]);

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
