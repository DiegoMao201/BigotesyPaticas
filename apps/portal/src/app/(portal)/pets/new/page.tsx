'use client';

import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { pets } from '@/lib/api';
import { PageHeader } from '@/components/ui/page-header';
import { PetForm } from '@/components/portal/PetForm';

export default function NewPetPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: pets.create,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['portal-pets'] });
      toast.success('¡Mascota registrada!');
      router.push('/pets');
    },
    onError: (err: Error) => toast.error(err.message),
  });
  return (
    <div className="p-4 pt-6 flex flex-col gap-5">
      <PageHeader title="Nueva mascota" subtitle="Lleva su carné y su salud al día" back />
      <PetForm boton="Registrar mascota" guardando={isPending} onGuardar={mutate} />
    </div>
  );
}
