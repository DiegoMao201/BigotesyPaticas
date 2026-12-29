'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { Sidebar, pantallaPermitida } from '@/components/sidebar';
import { PendingPortalOrdersAlert } from '@/components/PendingPortalOrdersAlert';
import { PendingAppointmentsAlert } from '@/components/PendingAppointmentsAlert';
import { WhatsAppAlert } from '@/components/WhatsAppAlert';
import { WhatsAppLinkInterceptor } from '@/components/WhatsAppLinkInterceptor';
import { useAuth } from '@/lib/auth-store';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const token = useAuth((s) => s.token);
  const user = useAuth((s) => s.user);
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const jefe = !!user?.is_superadmin;
  const permitida = pantallaPermitida(pathname, user);

  useEffect(() => {
    // En el primer render `token` llega vacío (el HTML del servidor no conoce la sesión).
    // Se mira la sesión guardada: sin esto, recargar cualquier pantalla mandaba al login.
    if (!token && !useAuth.getState().token) router.replace('/login');
    // colaborador: si entra a una pantalla que no es suya (el inicio es /dashboard), va a la caja
    else if (user && !permitida) router.replace('/pos');
  }, [token, user, permitida, router]);

  useEffect(() => {
    if (!token) setMobileOpen(false);
  }, [token]);

  return (
    <div className="flex min-h-screen bg-background">
      {token && jefe && <PendingPortalOrdersAlert />}
      {token && jefe && <PendingAppointmentsAlert />}
      {token && jefe && <WhatsAppAlert />}
      <WhatsAppLinkInterceptor />
      <Sidebar />

      <div className="flex-1 min-w-0">
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between border-b border-border bg-background/95 backdrop-blur px-3 py-2">
          <button
            onClick={() => setMobileOpen(true)}
            className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm"
            aria-label="Abrir menu"
          >
            <Menu className="h-4 w-4" /> Menu
          </button>
          <div className="text-sm font-semibold">Bigotes y Paticas</div>
          <div className="w-[72px]" />
        </header>

        <main className="overflow-x-hidden">
          <div className="container max-w-7xl px-3 sm:px-6 py-4 sm:py-8 animate-slide-up">{user && !permitida ? null : children}</div>
        </main>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label="Cerrar menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative h-full w-72 max-w-[85vw] bg-background shadow-2xl">
            <button
              className="absolute right-2 top-2 rounded-md p-1.5 text-muted-foreground hover:bg-accent"
              onClick={() => setMobileOpen(false)}
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
            <Sidebar mobile onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
