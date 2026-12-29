'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { registrarVisita, type OrigenVisita } from './api';

const CLAVE = 'bp_origen';
const MEDIA_HORA = 30 * 60_000;

/**
 * De dónde se abrió el portal: la app de Google Play, el acceso directo instalado desde el
 * navegador, o el navegador. La app de Play entra por `/dashboard?utm_source=app` (queda
 * fijo dentro del archivo de la app) y el acceso directo por `?utm_source=pwa` (manifest).
 * Se guarda en sessionStorage, que es de esta ventana; localStorage no sirve porque la app
 * de Play comparte el almacenamiento con Chrome.
 */
export function origenVisita(): OrigenVisita {
  try {
    const ya = sessionStorage.getItem(CLAVE);
    if (ya === 'app' || ya === 'pwa' || ya === 'web') return ya;
    const utm = new URLSearchParams(window.location.search).get('utm_source');
    const origen: OrigenVisita =
      utm === 'app' || utm === 'app_ios' || document.referrer.startsWith('android-app://com.bigotesypaticas.app')
        ? 'app'
        : utm === 'pwa' || window.matchMedia('(display-mode: standalone)').matches
          ? 'pwa'
          : 'web';
    sessionStorage.setItem(CLAVE, origen);
    return origen;
  } catch {
    return 'web';
  }
}

/** Avisa una apertura por sesión (y otra si vuelve después de media hora) y, al salir,
 *  cuántas pantallas vio. Solo corre con sesión iniciada. */
export function useVisitas(activo: boolean) {
  const pathname = usePathname();
  const pantallas = useRef(0);

  useEffect(() => {
    if (activo) pantallas.current += 1;
  }, [pathname, activo]);

  useEffect(() => {
    if (!activo) return;
    const origen = origenVisita();
    registrarVisita({ origen, apertura: true });
    let oculto = 0;
    const cambio = () => {
      if (document.visibilityState === 'hidden') {
        oculto = Date.now();
        if (pantallas.current) registrarVisita({ origen, pantallas: pantallas.current });
        pantallas.current = 0;
      } else if (oculto && Date.now() - oculto > MEDIA_HORA) {
        registrarVisita({ origen, apertura: true });
        pantallas.current = 1;
      }
    };
    document.addEventListener('visibilitychange', cambio);
    return () => document.removeEventListener('visibilitychange', cambio);
  }, [activo]);
}
