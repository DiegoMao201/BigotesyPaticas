'use client';

import { useSyncExternalStore } from 'react';
import { APP_STORE_URL, PORTAL_URL } from '@/lib/app-iphone';
import { trackEvent } from '@/lib/analytics';

const nada = () => () => {};
const equipo = () =>
  /Android/i.test(navigator.userAgent) ? 'android' : /iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'iphone' : 'pc';

/** Insignia oficial de Apple. `lugar` dice en Analytics desde qué parte salió el toque. */
export function InsigniaAppStore({ lugar, className = '' }: { lugar: string; className?: string }) {
  return (
    <a
      href={APP_STORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackEvent('app_store_clic', { lugar })}
      className={`inline-block rounded-[10px] transition-transform active:scale-[0.97] ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/app/app-store.svg" alt="Descárgalo en el App Store" width={168} height={56} className="h-14 w-auto" />
    </a>
  );
}

/** La app para quien tiene iPhone; el portal para Android, donde la app aún no está publicada. */
export function Descargar({ lugar, oscuro }: { lugar: string; oscuro?: boolean }) {
  const gris = oscuro ? 'text-white/85' : 'text-gray-700';
  const en = useSyncExternalStore(nada, equipo, () => 'pc');
  const portal = (
    <a
      href={PORTAL_URL}
      onClick={() => trackEvent('portal_clic', { lugar })}
      className={
        en === 'android'
          ? `inline-flex min-h-14 items-center rounded-full px-7 font-semibold transition-colors ${oscuro ? 'bg-[#FBB03F] text-[#0d4a45] hover:bg-[#f5a21f]' : 'bg-[#187f77] text-white hover:bg-[#0d4a45]'}`
          : `font-semibold underline underline-offset-4 ${oscuro ? 'text-[#FBB03F]' : 'text-[#187f77]'}`
      }
    >
      {en === 'android' ? 'Pedir desde mi navegador' : 'mi.bigotesypaticas.com'}
    </a>
  );
  if (en === 'android')
    return (
      <div>
        {portal}
        <p className={`mt-3 max-w-sm text-sm leading-relaxed ${gris}`}>
          Por ahora la app se descarga en iPhone. Desde tu Android entras a lo mismo por el navegador, con tu pedido de siempre y tus puntos.
        </p>
      </div>
    );
  return (
    <div className={`flex items-center gap-6 ${oscuro ? 'text-left' : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {en === 'pc' && <img src="/app/qr.svg" alt="Código QR para abrir esta página en el celular" width={112} height={112} className="hidden h-28 w-28 shrink-0 rounded-xl bg-white p-1.5 md:block" />}
      <div>
        <InsigniaAppStore lugar={lugar} />
        <p className={`mt-3 max-w-xs text-sm leading-relaxed ${gris}`}>
          Gratis, para iPhone con iOS 17 o más reciente. ¿Tienes Android? Entra por {portal}.
        </p>
      </div>
    </div>
  );
}
