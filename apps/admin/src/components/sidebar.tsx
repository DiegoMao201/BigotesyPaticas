'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Package, ShoppingCart, Boxes, Users, BarChart3,
  Settings, LogOut, AlertTriangle, TrendingUp, CreditCard, Tag,
  Building2, ChevronRight, ShoppingBag, Wallet, Truck, ReceiptText, Brain, PawPrint, Star, CalendarDays, Film, Share2,
  Handshake, LifeBuoy, Heart, Music2, Search, MessageSquare, Calculator, BadgeDollarSign, MessageCircle, Landmark, Flag, Gift,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Logo } from '@/components/brand/Logo';
import { useAuth } from '@/lib/auth-store';
import { setToken, adminPortal, whatsapp, moderacion } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ShareStoreModal } from '@/components/ShareStoreModal';
import { useHayBorrador } from '@/lib/borradores';

// pantalla → prefijo de sus borradores (lib/borradores.ts): marca lo que quedó a medias
const BORRADOR_DE: Record<string, string> = {
  '/pos': 'pos', '/purchases': 'compras', '/inventory': 'inventario', '/products': 'productos',
  '/customers': 'clientes', '/expenses': 'gastos', '/cobros': 'cobros', '/nomina': 'nomina',
};

function EnCurso({ prefijo }: { prefijo: string }) {
  const hay = useHayBorrador(prefijo);
  if (!hay) return null;
  return (
    <span title="Tienes algo sin terminar aquí" className="text-[10px] font-bold bg-amber-400 text-amber-900 rounded-full px-1.5 py-0.5 leading-none">
      en curso
    </span>
  );
}

// Lo que ve un colaborador (no superadmin): solo estas pantallas, cada una con el permiso que
// pide la API. Todo lo demás del menú es solo para el superadmin.
const PANTALLA_PERMISO: Record<string, string> = {
  '/pos': 'sales:write',
  '/sales': 'sales:read',
  '/premios': 'sales:write',
  '/customers': 'customers:read',
  '/products': 'catalog:read',
  '/favoritos': 'catalog:read',
  '/inventory': 'inventory:read',
};

/** ¿Este usuario puede abrir esta ruta del admin? */
export function pantallaPermitida(pathname: string, user: { is_superadmin: boolean; permissions?: string[] } | null) {
  if (!user) return false;
  if (user.is_superadmin) return true;
  const base = Object.keys(PANTALLA_PERMISO).find((h) => pathname === h || pathname.startsWith(h + '/'));
  return !!base && (user.permissions ?? []).includes(PANTALLA_PERMISO[base]);
}

const NAV_GROUPS = [
  {
    label: 'Principal',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/analytics', label: 'Analítica', icon: BarChart3 },
      { href: '/intelligence', label: 'Inteligencia', icon: Brain, highlight: true },
      { href: '/pet-monitor', label: 'Portal Monitor', icon: PawPrint, highlight: true },
      { href: '/perdidos', label: 'Mascotas Perdidas', icon: Search, highlight: true },
      { href: '/rescates', label: 'Rescates SOS', icon: LifeBuoy, highlight: true },
      { href: '/adopcion', label: 'Foro de Adopción', icon: Heart, highlight: true },
      { href: '/comentarios', label: 'Comentarios', icon: MessageSquare },
      { href: '/moderacion', label: 'Reportes', icon: Flag },
    ],
  },
  {
    label: 'Comercial',
    items: [
      { href: '/pos', label: 'Punto de Venta', icon: ShoppingBag, highlight: true },
      { href: '/whatsapp', label: 'WhatsApp', icon: MessageCircle, highlight: true },
      { href: '/sales', label: 'Ventas', icon: ShoppingCart },
      { href: '/pagos-bold', label: 'Pagos con tarjeta', icon: CreditCard, highlight: true },
      { href: '/premios', label: 'Premios por puntos', icon: Gift, highlight: true },
      { href: '/customers', label: 'Clientes', icon: Users },
      { href: '/partners', label: 'Aliados', icon: Handshake, highlight: true },
    ],
  },
  {
    label: 'Catálogo',
    items: [
      { href: '/products', label: 'Productos', icon: Package },
      { href: '/favoritos', label: 'Favoritos', icon: Heart },
      { href: '/reviews', label: 'Reseñas', icon: Star, highlight: true },
      { href: '/inventory', label: 'Inventario', icon: Boxes },
    ],
  },
  {
    label: 'Finanzas',
    items: [
      { href: '/finance', label: 'P&L y Cash Flow', icon: TrendingUp },
      { href: '/movimientos', label: 'Movimientos del correo', icon: Landmark, highlight: true },
      { href: '/expenses', label: 'Gastos', icon: Wallet },
      { href: '/nomina', label: 'Nómina', icon: BadgeDollarSign },
      { href: '/equilibrio', label: 'Punto de equilibrio', icon: Calculator },
      { href: '/cash-closings', label: 'Cierres de Caja', icon: ReceiptText },
      { href: '/envios', label: 'Envíos nacionales', icon: Truck },
    ],
  },
  {
    label: 'Compras',
    items: [
      { href: '/purchases', label: 'Compras', icon: ReceiptText },
      { href: '/replenishment', label: 'Reabastecimiento', icon: Truck, highlight: true },
      { href: '/suppliers', label: 'Proveedores', icon: Building2 },
    ],
  },
  {
    label: 'Redes Sociales',
    items: [
      { href: '/content/calendar', label: 'Contenido IA', icon: CalendarDays, highlight: true },
      { href: '/content/stories', label: 'Stories IA', icon: Film, highlight: true },
      { href: '/content/tiktok', label: 'TikTok', icon: Music2 },
    ],
  },
  {
    label: 'Sistema',
    items: [
      { href: '/settings', label: 'Configuración', icon: Settings },
    ],
  },
];

export function Sidebar({
  mobile = false,
  onNavigate,
}: {
  mobile?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useAuth((s) => s.user);
  const clear = useAuth((s) => s.clear);
  const [shareOpen, setShareOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const jefe = !!user?.is_superadmin; // los avisos de abajo son de pantallas que solo él abre

  const { data: pendingNotifs } = useQuery({
    queryKey: ['pending-notifs'],
    enabled: jefe,
    queryFn: () => adminPortal.pendingNotifications(60),
    refetchInterval: 5 * 60 * 1000,
    staleTime: 4 * 60 * 1000,
  });
  // + citas por confirmar (misma consulta que PendingAppointmentsAlert, comparten caché)
  const { data: pendingAppts } = useQuery({
    queryKey: ['admin-pending-appointments'],
    enabled: jefe,
    queryFn: async () => {
      const rows = await adminPortal.appointments({ status: 'pending', date_from: new Date().toISOString() });
      return rows.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    },
    refetchInterval: 2 * 60 * 1000,
  });
  const pendingCount = (pendingNotifs?.length ?? 0) + (pendingAppts?.length ?? 0);

  const { data: pendingStories } = useQuery({
    queryKey: ['stories-pending-count'],
    enabled: jefe,
    queryFn: async () => {
      const { stories: s } = await import('@/lib/api');
      return s.list('pending_approval');
    },
    refetchInterval: 2 * 60 * 1000,
    staleTime: 90 * 1000,
  });
  const storiesPendingCount = pendingStories?.stories?.length ?? 0;
  // misma consulta que WhatsAppAlert: comparten caché
  const { data: waResumen } = useQuery({ queryKey: ['wa-resumen'], queryFn: whatsapp.resumen, refetchInterval: 30_000, enabled: jefe });

  // Reportes de la comunidad sin revisar (Google Play exige atenderlos)
  const { data: reportes } = useQuery({
    queryKey: ['moderacion-cola', 'open'],
    queryFn: () => moderacion.cola('open'),
    enabled: jefe,
    refetchInterval: 2 * 60 * 1000,
  });

  function logout() {
    setToken(null);
    clear();
    onNavigate?.();
    router.push('/login');
  }

  return (
    <aside
      className={cn(
        'shrink-0 border-r border-border bg-card/95 backdrop-blur-sm flex flex-col',
        mobile ? 'w-72 h-full' : 'hidden lg:flex w-64 h-screen sticky top-0',
      )}
    >
      {/* Logo */}
      <div className="p-5 border-b border-border/60">
        <Link href={jefe ? '/dashboard' : '/pos'} className="flex items-center gap-3 group" onClick={onNavigate}>
          <Logo size={36} priority />
          <div>
            <div className="font-display font-bold text-sm leading-tight">Bigotes y Paticas</div>
            <div className="text-[10px] text-brand-600 uppercase tracking-widest font-medium">Nexus Pro</div>
          </div>
        </Link>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-3 space-y-4 overflow-y-auto scrollbar-thin">
        {NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => pantallaPermitida(i.href, user)) }))
          .filter((g) => g.items.length > 0)
          .map((group) => (
          <div key={group.label}>
            <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = pathname.startsWith(item.href);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      'flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-all group',
                      active
                        ? 'bg-brand/10 text-brand-700'
                        : item.highlight
                          ? 'gradient-brand text-white shadow-sm hover:opacity-90'
                          : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className={cn('h-4 w-4', active ? 'text-brand-700' : item.highlight && !active ? 'text-white' : '')} />
                      {item.label}
                    </div>
                    <div className="flex items-center gap-1">
                      {mounted && BORRADOR_DE[item.href] && <EnCurso prefijo={BORRADOR_DE[item.href]} />}
                      {item.href === '/pet-monitor' && pendingCount > 0 && (
                        <span className="text-[10px] font-bold bg-amber-400 text-amber-900 rounded-full px-1.5 py-0.5 leading-none">
                          {pendingCount}
                        </span>
                      )}
                      {item.href === '/whatsapp' && (waResumen?.por_cumplir ?? 0) > 0 && (
                        <span className="text-[10px] font-bold bg-amber-400 text-amber-900 rounded-full px-1.5 py-0.5 leading-none">
                          {waResumen!.por_cumplir}
                        </span>
                      )}
                      {item.href === '/moderacion' && (reportes?.length ?? 0) > 0 && (
                        <span className="text-[10px] font-bold bg-red-500 text-white rounded-full px-1.5 py-0.5 leading-none">
                          {reportes!.length}
                        </span>
                      )}
                      {item.href === '/content/stories' && storiesPendingCount > 0 && (
                        <span className="text-[10px] font-bold bg-amber-400 text-amber-900 rounded-full px-1.5 py-0.5 leading-none">
                          {storiesPendingCount}
                        </span>
                      )}
                      {active && <ChevronRight className="h-3 w-3 text-brand-400" />}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* User footer */}
      <div className="p-3 border-t border-border/60 space-y-2">
        {/* Compartir tienda — acceso rápido */}
        <button
          onClick={() => setShareOpen(true)}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold bg-[#25D366] text-white hover:bg-[#20b358] transition-all shadow-sm"
        >
          <Share2 className="h-4 w-4" />
          Compartir por WhatsApp
        </button>

        {user && (
          <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-brand/5">
            <div className="w-8 h-8 rounded-full gradient-brand flex items-center justify-center text-white text-xs font-bold shrink-0">
              {(user.full_name ?? user.email ?? '?').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="font-medium text-sm truncate">{user.full_name ?? user.email}</div>
              <div className="text-[11px] text-muted-foreground truncate">{user.email}</div>
            </div>
          </div>
        )}
        <button
          onClick={logout}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all"
        >
          <LogOut className="h-4 w-4" />
          Cerrar sesión
        </button>
      </div>

      {/* Modal fuera del aside para evitar que backdrop-blur-sm capture position:fixed */}
      {mounted && createPortal(
        <ShareStoreModal open={shareOpen} onClose={() => setShareOpen(false)} />,
        document.body,
      )}
    </aside>
  );
}
