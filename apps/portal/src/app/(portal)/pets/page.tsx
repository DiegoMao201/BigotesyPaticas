'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Plus, ChevronRight, AlertCircle, Download } from 'lucide-react';
import { pets } from '@/lib/api';
import { PET_THEME_COLORS } from '@/lib/pet-store';
import { getSpeciesEmoji } from '@/lib/utils';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { PageHeader } from '@/components/ui/page-header';

import { Logo } from '@/components/brand/Logo';
import { CarnetBoton } from '@/components/portal/CarnetBoton';

export default function PetsPage() {
  const router = useRouter();
  const { data: petsData, isLoading } = useQuery({
    queryKey: ['portal-pets'],
    queryFn: pets.list,
  });

  if (isLoading) return <LoadingSpinner />;

  return (
    <div className="p-4 pt-6 flex flex-col gap-5">
      <PageHeader
        title="Mis mascotas"
        subtitle={petsData && petsData.length > 0 ? `${petsData.length} registrada${petsData.length !== 1 ? 's' : ''}` : undefined}
        action={
          <Link href="/pets/new" className="btn-primary py-2 px-4 text-xs">
            <Plus className="h-4 w-4" /> Nueva
          </Link>
        }
      />

      {petsData?.length === 0 && (
        <div className="card flex flex-col items-center gap-4 py-12 text-center">
          <Logo size={80} />
          <p className="font-semibold text-foreground">Aún no tienes mascotas registradas</p>
          <Link href="/pets/new" className="btn-primary">Registrar mascota</Link>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {petsData?.map((pet, i) => {
          const theme = PET_THEME_COLORS[pet.color_theme];
          const overdueAlerts = pet.health_records.filter((r) => r.alert_level === 'overdue');
          const soonAlerts = pet.health_records.filter((r) => r.alert_level === 'soon');

          return (
            <motion.div
              key={pet.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <div
                role="link"
                tabIndex={0}
                onClick={() => router.push(`/pets/${pet.id}`)}
                onKeyDown={(e) => e.key === 'Enter' && router.push(`/pets/${pet.id}`)}
                className="card flex items-center gap-4 py-4 hover:shadow-card-hover transition-shadow cursor-pointer"
              >
                <div
                  className="h-14 w-14 overflow-hidden rounded-2xl flex items-center justify-center text-2xl shrink-0 shadow-sm"
                  style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.dark})` }}
                >
                  {pet.photo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pet.photo_url} alt="" className="h-full w-full object-cover" />
                  ) : getSpeciesEmoji(pet.species)}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-display font-bold text-foreground">{pet.name}</p>
                    {overdueAlerts.length > 0 && (
                      <span className="flex items-center gap-0.5 text-xs text-red-600 font-semibold">
                        <AlertCircle className="h-3 w-3" />
                        {overdueAlerts.length} vencida{overdueAlerts.length > 1 ? 's' : ''}
                      </span>
                    )}
                    {soonAlerts.length > 0 && overdueAlerts.length === 0 && (
                      <span className="text-xs text-amber-600 font-semibold">
                        {soonAlerts.length} próxima{soonAlerts.length > 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-muted first-letter:uppercase">
                    {pet.species}
                    {pet.breed ? ` • ${pet.breed}` : ''}
                    {pet.age_years != null ? ` • ${pet.age_years} año${pet.age_years !== 1 ? 's' : ''}` : ''}
                  </p>
                  {pet.food_brand && (
                    <p className="text-xs text-muted mt-0.5">🍖 {pet.food_brand}</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <CarnetBoton
                    pet={pet}
                    className="flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[13px] font-bold"
                    style={{ background: theme.light, color: theme.dark }}
                  >
                    <Download className="h-4 w-4" /> Carné
                  </CarnetBoton>
                  <ChevronRight className="h-5 w-5 text-muted" />
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
