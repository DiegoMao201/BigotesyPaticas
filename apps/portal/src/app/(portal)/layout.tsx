'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { auth, type MeResponse } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { useAppIphone } from '@/lib/app-iphone';
import { BottomNav } from '@/components/ui/bottom-nav';
import { SOSButton } from '@/components/ui/sos-button';
import { CartButton } from '@/components/cart/CartButton';
import { PageLoader } from '@/components/ui/loading-spinner';
import { TermsModal } from '@/components/portal/TermsModal';
import { GoogleReviewPrompt } from '@/components/reviews/GoogleReviewPrompt';
import { NotificationBell } from '@/components/portal/NotificationBell';
import { LocationTracker } from '@/components/portal/LocationTracker';
import { PromoGroomer } from '@/components/portal/PromoGroomer';
import { HuellaOferta } from '@/components/auth/Huella';
import { CorreoSeguro } from '@/components/auth/CorreoSeguro';
import { AvisosOferta } from '@/components/portal/Avisos';
import { Guia } from '@/components/portal/Guia';
import { DonBigotes } from '@/components/portal/DonBigotes';
import { useVisitas } from '@/lib/visitas';

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { setCustomer, clear } = useAuthStore();
  // Abrir al instante (29-dic-2026): si este celular ya tenía la sesión guardada, la app se
  // pinta de una vez con esos datos y /auth/me se confirma por detrás. Antes cada apertura
  // esperaba esa consulta con la pantalla de carga. Se lee después de montar para que el
  // primer render coincida con el del servidor.
  const [guardado, setGuardado] = useState<MeResponse | null>(null);
  useEffect(() => setGuardado(useAuthStore.getState().customer), []);
  const pathname = usePathname();
  const enTienda = pathname === '/orders/new';
  // Otras rejillas, y el pedido con su botón de confirmar: los flotantes los tapaban.
  const enRejilla = pathname === '/premios' || pathname === '/favoritos' || pathname === '/pedido';
  // Inicio y tienda traen su cabecera con buscador, carrito y campana.
  const conCabecera = enTienda || pathname === '/dashboard';

  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['portal-me'],
    queryFn: auth.me,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    const campo = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      t.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]), textarea, [contenteditable="true"]');
    const entra = (e: FocusEvent) => campo(e.target) && document.body.classList.add('escribiendo');
    const sale = () => document.body.classList.remove('escribiendo');
    document.addEventListener('focusin', entra);
    document.addEventListener('focusout', sale);
    return () => {
      document.removeEventListener('focusin', entra);
      document.removeEventListener('focusout', sale);
      sale();
    };
  }, []);

  // Solo cuenta con la sesión confirmada por la API, no con la guardada en el celular.
  useVisitas(!!data);

  // Solo un 401 significa "no hay sesión". Un fallo de red no debe sacar a nadie de la app.
  const sinSesion = (error as { status?: number } | null)?.status === 401;
  // App de iPhone: la tienda se puede mirar sin cuenta; se pide al confirmar el pedido.
  const iphone = useAppIphone();
  const invitado = sinSesion && enTienda && iphone;

  useEffect(() => {
    if (data) setCustomer(data);
    // recuerda a dónde iba (p. ej. el QR de citas) para volver ahí después de entrar
    if (sinSesion) {
      clear();
      if (invitado) return;
      router.replace(`/login?next=${encodeURIComponent(pathname ? pathname + window.location.search : '/dashboard')}`);
    }
  }, [data, sinSesion, invitado, setCustomer, clear, router, pathname]);

  if (invitado) {
    return (
      <div className="min-h-[100dvh]">
        {children}
        <BottomNav />
      </div>
    );
  }
  if (sinSesion) return null;
  if (!data && !guardado) {
    // Sin señal o la API caída y sin sesión guardada: se dice y se deja reintentar.
    // Antes cualquier fallo de red sacaba al login.
    if (error && !isFetching) {
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 p-8 text-center">
          <p className="font-display text-lg font-bold text-foreground">No pudimos conectar</p>
          <p className="max-w-[260px] text-sm text-muted">Revisa tu conexión a internet y vuelve a intentar.</p>
          <button onClick={() => refetch()} className="btn-primary">Reintentar</button>
        </div>
      );
    }
    return <PageLoader />;
  }

  return (
    <div className="min-h-[100dvh] pb-40 short:pb-14" style={{ background: 'transparent' }}>
      <LocationTracker />
      <PromoGroomer />

      {/* Campana de notificaciones — esquina superior derecha */}
      {!conCabecera && (
        <div className="fixed top-3 right-3 z-30">
          <NotificationBell />
        </div>
      )}

      {children}
      {/* En la tienda manda la barra del carrito: tres botones flotantes encima de la
          rejilla tapaban precios y el "+" (8-nov-2026). WhatsApp sigue en el detalle
          y en "no encontramos eso". */}
      {!conCabecera && pathname !== '/favoritos' && pathname !== '/pedido' && <CartButton />}
      <BottomNav />
      {!enTienda && !enRejilla && <SOSButton />}
      {!enTienda && !enRejilla && <DonBigotes />}

      {/* Modal de términos — solo primera vez */}
      <TermsModal />
      <CorreoSeguro />
      <AvisosOferta />
      <HuellaOferta />
      <GoogleReviewPrompt />
      <Guia />
    </div>
  );
}
