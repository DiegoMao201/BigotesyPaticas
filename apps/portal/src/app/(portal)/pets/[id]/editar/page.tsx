'use client';

/** Editar la ficha de la mascota, cambiarle el color o eliminarla (1-ene-2027). */
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { pets, type PetCreate } from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { PageHeader } from '@/components/ui/page-header';
import { PetForm } from '@/components/portal/PetForm';

export default function EditPetPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [seguro, setSeguro] = useState(false);
  const { data: pet, isLoading } = useQuery({ queryKey: ['portal-pet', id], queryFn: () => pets.get(id) });

  const guardar = useMutation({
    mutationFn: (d: PetCreate) => pets.update(id, d),
    onSuccess: (p) => {
      qc.setQueryData(['portal-pet', id], p);
      qc.invalidateQueries({ queryKey: ['portal-pets'] });
      toast.success('Cambios guardados');
      if (window.history.length > 1) router.back(); else router.replace(`/pets/${id}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const eliminar = useMutation({
    mutationFn: () => pets.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['portal-pets'] });
      toast.success(`Eliminaste la ficha de ${pet?.name}`);
      router.replace('/pets');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <LoadingSpinner />;
  if (!pet) return <p className="p-6 text-muted">Mascota no encontrada.</p>;
  const n = pet.health_records.length;

  return (
    <div className="p-4 pt-6 flex flex-col gap-5">
      <PageHeader title={`Editar a ${pet.name}`} back />
      <PetForm pet={pet} boton="Guardar cambios" guardando={guardar.isPending} onGuardar={(d) => guardar.mutate(d)} />

      <div className="mt-2 border-t border-border pt-5">
        {seguro ? (
          <div role="alert">
            <p className="font-display text-lg font-bold">¿Eliminar la ficha de {pet.name}?</p>
            <p className="mt-1 text-sm leading-relaxed text-gray-600">
              Salen de tu cuenta su carné{n > 0 ? `, su foto y ${n === 1 ? 'su registro' : `sus ${n} registros`} de salud` : ' y su foto'}. No se puede deshacer. Tus puntos y tus pedidos siguen igual.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button type="button" autoFocus onClick={() => setSeguro(false)} className="btn-outline">Conservarla</button>
              <button type="button" disabled={eliminar.isPending} onClick={() => eliminar.mutate()} className="min-h-12 rounded-xl bg-red-700 text-sm font-bold text-white disabled:opacity-50">
                {eliminar.isPending ? 'Eliminando…' : 'Sí, eliminar'}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setSeguro(true)} className="flex min-h-12 w-full items-center justify-center gap-2 text-sm font-semibold text-red-700">
            <Trash2 className="h-4 w-4" /> Eliminar la ficha de {pet.name}
          </button>
        )}
      </div>
    </div>
  );
}
