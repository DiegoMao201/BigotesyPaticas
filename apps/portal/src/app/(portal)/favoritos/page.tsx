'use client';

/** MIS FAVORITOS (31-dic-2026): lo que guardó con el corazón, con precio de hoy, y el permiso
 *  para avisarle cuando algo vuelva o baje de precio (apagado hasta que lo prenda). */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import { toast } from 'sonner';
import { favoritos, pets as petsApi, portalLocation } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { CLAVE_FAVORITOS, useMisFavoritos } from '@/lib/favoritos';
import { AvisosCelular } from '@/components/portal/Avisos';
import { CartBar } from '@/components/shop/CartBar';
import { ProductCard, ProductCardSkeleton } from '@/components/shop/ProductCard';
import { ProductSheet } from '@/components/shop/ProductSheet';
import type { ShopProduct } from '@/components/shop/types';
import { Interruptor } from '@/components/ui/interruptor';
import { PageHeader } from '@/components/ui/page-header';
import { formatCOP } from '@/lib/utils';

const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Los que trae de bigotesypaticas.com (?guardar=id,id). Se guardan solo si lo confirma. */
function DesdeLaWeb({ nuevos, onListo }: { nuevos: string[]; onListo: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const guardar = useMutation({
    mutationFn: () => favoritos.guardar(nuevos),
    onSuccess: (r) => {
      const n = r.guardados.length;
      toast.success(n === 1 ? 'Guardamos 1 favorito en tu cuenta' : `Guardamos ${n} favoritos en tu cuenta`);
      onListo();
      router.replace('/favoritos');
      qc.invalidateQueries({ queryKey: CLAVE_FAVORITOS });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <section className="my-4 rounded-2xl bg-primary-700 p-4 text-white">
      <p className="font-display text-lg font-bold leading-tight">
        {nuevos.length === 1 ? 'Traes 1 favorito de la web' : `Traes ${nuevos.length} favoritos de la web`}
      </p>
      <p className="mt-1 text-sm text-white/85">Guárdalos en tu cuenta para verlos en cualquier celular.</p>
      <button type="button" disabled={guardar.isPending} onClick={() => guardar.mutate()} className="mt-3 h-11 w-full rounded-full bg-white text-sm font-bold text-primary-800 disabled:opacity-60">
        {guardar.isPending ? 'Guardando…' : 'Guardar en mi cuenta'}
      </button>
    </section>
  );
}

export default function FavoritosPage() {
  const router = useRouter();
  const { customer, setCustomer } = useAuthStore();
  const [abierto, setAbierto] = useState<ShopProduct | null>(null);
  const { data = [], isPending, isError, refetch } = useMisFavoritos();
  const [traidos, setTraidos] = useState<string[]>([]);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('guardar') ?? '';
    setTraidos([...new Set(v.split(',').filter((x) => UUID.test(x)))].slice(0, 100));
  }, []);
  const nuevos = traidos.filter((id) => !data.some((f) => f.id === id));
  const { data: misPets = [] } = useQuery({ queryKey: ['portal-pets'], queryFn: petsApi.list });
  const avisar = customer?.notification_prefs?.favoritos === true;
  const cambiar = useMutation({
    mutationFn: (v: boolean) => portalLocation.updatePreferences({ favoritos: v }),
    onSuccess: (r) => { if (customer) setCustomer({ ...customer, notification_prefs: r.notification_prefs }); },
    onError: () => toast.error('No se pudo guardar el cambio'),
  });

  return (
    <div className="mx-auto min-h-[100dvh] max-w-3xl p-4 pt-6">
      <PageHeader title="Mis favoritos" back />
      {!isPending && !isError && nuevos.length > 0 && <DesdeLaWeb nuevos={nuevos} onListo={() => setTraidos([])} />}

      {data.length > 0 && (
        <section className="my-4 rounded-2xl bg-white p-4 shadow-card">
          <div className="flex items-center gap-3">
            <div className="flex-1">
              <p className="text-sm font-semibold">Avísame de mis favoritos</p>
              <p className="text-xs leading-relaxed text-muted">Cuando uno vuelva a la tienda o baje de precio. Máximo un aviso al día.</p>
            </div>
            <Interruptor etiqueta="Avísame de mis favoritos" activo={avisar} disabled={cambiar.isPending} onChange={(v) => cambiar.mutate(v)} />
          </div>
          {avisar && <div className="mt-3 border-t border-border pt-1 empty:hidden"><AvisosCelular /></div>}
        </section>
      )}

      {isError ? (
        <div className="flex flex-col items-center py-16 text-center">
          <p className="font-semibold">No pudimos cargar tus favoritos</p>
          <button type="button" onClick={() => refetch()} className="btn-primary mt-3">Reintentar</button>
        </div>
      ) : !isPending && data.length === 0 ? nuevos.length === 0 && (
        <div className="flex flex-col items-center py-16 text-center">
          <Heart className="h-11 w-11 text-primary-700" strokeWidth={1.5} />
          <p className="mt-3 font-display text-lg font-bold">Aún no guardas nada</p>
          <p className="mt-1 max-w-[270px] text-sm text-muted">Toca el corazón de un producto y lo tendrás aquí para la próxima compra.</p>
          <button type="button" onClick={() => router.push('/orders/new')} className="btn-primary mt-4">Ir a la tienda</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {isPending
            ? Array.from({ length: 4 }).map((_, i) => <ProductCardSkeleton key={i} />)
            : data.map((f) => (
                <div key={f.id} className="flex flex-col">
                  <div className="flex-1"><ProductCard p={f} onOpen={setAbierto} /></div>
                  {f.precio_guardado > f.price && (
                    <p className="mt-1.5 px-1 text-xs font-semibold text-primary-700">Bajó {formatCOP(f.precio_guardado - f.price)} desde que lo guardaste</p>
                  )}
                </div>
              ))}
        </div>
      )}
      <ProductSheet product={abierto} pets={misPets.map((p) => ({ id: p.id, name: p.name, species: p.species }))} onClose={() => setAbierto(null)} />
      <CartBar />
    </div>
  );
}
