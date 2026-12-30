'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, ImagePlus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { pets, type Pet } from '@/lib/api';
import { achicarFoto } from '@/lib/foto';

/** Tomar o elegir la foto de una mascota y subirla de una vez. */
export function ElegirFoto({ petId, onLista }: { petId: string; onLista: (p: Pet) => void }) {
  const qc = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: async (f: File) => pets.uploadPhoto(petId, await achicarFoto(f)),
    onSuccess: (p) => {
      qc.setQueryData(['portal-pet', petId], p);
      qc.invalidateQueries({ queryKey: ['portal-pets'] });
      onLista(p);
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo subir la foto. Intenta otra vez.'),
  });

  const boton = 'relative flex h-12 flex-1 items-center justify-center gap-2 overflow-hidden rounded-full text-sm font-bold';
  if (isPending) {
    return <div role="status" className={`${boton} bg-primary-50 text-primary-800`}><Loader2 className="h-4 w-4 animate-spin" /> Subiendo la foto…</div>;
  }
  return (
    <div className="flex gap-2.5">
      {[
        { l: 'Tomar foto', I: Camera, camara: true, c: 'bg-primary-700 text-white' },
        { l: 'Galería', I: ImagePlus, camara: false, c: 'bg-primary-50 text-primary-800' },
      ].map(({ l, I, camara, c }) => (
        <label key={l} className={`${boton} ${c} cursor-pointer focus-within:ring-2 focus-within:ring-accent`}>
          <I className="h-[18px] w-[18px]" /> {l}
          <input
            type="file"
            accept="image/*"
            {...(camara && { capture: 'environment' as const })}
            className="absolute inset-0 cursor-pointer opacity-0"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) mutate(f); }}
          />
        </label>
      ))}
    </div>
  );
}
