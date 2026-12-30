'use client';

/**
 * Guía para completar los datos (29-dic-2026). Diego: "que salgan pop no invasivos, pops
 * guías, para que el usuario complete y disfrute". Una tarjeta pequeña sobre el menú, sin
 * tapar la pantalla ni bloquearla: pide UN dato a la vez, se contesta ahí mismo y al cerrarla
 * descansa tres días. Reemplaza el banner del inicio, que ofrecía puntos que nunca se daban.
 */
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Cake, Camera, Check, Home, Loader2, PawPrint, Scale, X, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { intelligence, pets as petsApi, type MeResponse, type Pet } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { tomarTurno } from '@/lib/turno';
import { ElegirFoto } from './ElegirFoto';

const PAUSA = 'bp_guia_hasta';
const DESCANSO = 3 * 24 * 3600 * 1000;

type Paso = {
  clave: string; Icono: LucideIcon; titulo: string; porque: string;
  pet?: Pet; campo?: string; tipo?: 'date' | 'text' | 'decimal'; ejemplo?: string;
};

export function siguientePaso(pets: Pet[], yo: MeResponse | null): Paso | null {
  if (pets.length === 0) return { clave: 'mascota', Icono: PawPrint, titulo: 'Registra a tu mascota', porque: 'Tendrá su carné y verás primero lo que le sirve.' };
  for (const pet of pets) {
    const n = pet.name;
    if (!pet.photo_url) return { clave: `foto-${pet.id}`, pet, Icono: Camera, titulo: `Ponle foto a ${n}`, porque: 'Sale en su carné y en tu inicio.' };
    if (!pet.birth_date) return { clave: `nace-${pet.id}`, pet, campo: 'birth_date', tipo: 'date', Icono: Cake, titulo: `¿Cuándo nació ${n}?`, porque: 'Si no sabes el día, pon uno aproximado.' };
    if (!pet.weight_kg) return { clave: `peso-${pet.id}`, pet, campo: 'weight_kg', tipo: 'decimal', ejemplo: 'Kilos, ej. 4,5', Icono: Scale, titulo: `¿Cuánto pesa ${n}?`, porque: 'Queda en su carné, a la mano para el veterinario.' };
    if (!pet.breed) return { clave: `raza-${pet.id}`, pet, campo: 'breed', tipo: 'text', ejemplo: 'Ej. criollo, siamés', Icono: PawPrint, titulo: `¿De qué raza es ${n}?`, porque: 'Queda en su carné.' };
  }
  if (yo && !yo.address) return { clave: 'direccion', campo: 'address', tipo: 'text', ejemplo: 'Calle, número y barrio', Icono: Home, titulo: '¿A dónde te llevamos los pedidos?', porque: 'Así no la escribes cada vez.' };
  return null;
}

export function Guia() {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const yo = useAuthStore((s) => s.customer);
  const [visible, setVisible] = useState(false);
  const [valor, setValor] = useState('');
  const aqui = pathname === '/dashboard' || pathname === '/pets';
  const { data: misPets } = useQuery({ queryKey: ['portal-pets'], queryFn: petsApi.list, enabled: aqui && !!yo?.terms_accepted_at });
  const paso = misPets ? siguientePaso(misPets, yo) : null;
  const hayPaso = !!paso;

  useEffect(() => {
    if (!aqui || !hayPaso) return;
    try { if (Date.now() < Number(localStorage.getItem(PAUSA) ?? 0)) return; } catch { return; }
    // Después de los demás avisos: si ya salió otro en esta visita, la guía espera.
    const t = setTimeout(() => { if (tomarTurno('guia')) setVisible(true); }, 3500);
    return () => clearTimeout(t);
  }, [aqui, hayPaso]);
  useEffect(() => setValor(''), [paso?.clave]);

  function cerrar() {
    setVisible(false);
    try { localStorage.setItem(PAUSA, String(Date.now() + DESCANSO)); } catch { /* sin espacio */ }
  }

  const { mutate: guardar, isPending } = useMutation({
    mutationFn: async (p: Paso) => {
      let v: string | number = valor.trim();
      if (p.tipo === 'decimal') {
        v = Number(v.replace(',', '.'));
        if (!(v > 0 && v < 150)) throw new Error('Escribe el peso en kilos, por ejemplo 4,5');
      }
      return intelligence.updateField(p.pet ? 'pet' : 'customer', p.pet?.id ?? null, p.campo!, v) as Promise<unknown>;
    },
    onSuccess: (_, p) => {
      toast.success('Guardado');
      if (p.pet) qc.invalidateQueries({ queryKey: ['portal-pet', p.pet.id] });
      qc.invalidateQueries({ queryKey: ['portal-pets'] });
      qc.invalidateQueries({ queryKey: ['portal-me'] });
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo guardar. Intenta otra vez.'),
  });

  return (
    <AnimatePresence>
      {visible && aqui && paso && (
        <motion.section
          key="guia"
          aria-label="Completa los datos"
          initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="guia barra-carrito fixed inset-x-3 bottom-[78px] z-[36] mx-auto max-w-[406px] rounded-3xl bg-white p-4 shadow-[0_12px_36px_rgba(13,74,69,.24)] ring-1 ring-black/5 short:bottom-[58px]"
        >
          <button type="button" onClick={cerrar} aria-label="Ahora no" className="absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center text-gray-500"><X className="h-4 w-4" /></button>
          <div className="mb-3 flex items-center gap-3 pr-8">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-100 text-accent-800"><paso.Icono className="h-[22px] w-[22px]" /></span>
            <div className="min-w-0">
              <p className="font-display text-[15px] font-bold leading-tight text-foreground">{paso.titulo}</p>
              <p className="mt-0.5 text-[13px] leading-snug text-gray-600">{paso.porque}</p>
            </div>
          </div>
          {paso.campo ? (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (valor.trim()) guardar(paso); }}>
              <input
                key={paso.clave}
                type={paso.tipo === 'date' ? 'date' : 'text'}
                inputMode={paso.tipo === 'decimal' ? 'decimal' : undefined}
                max={paso.tipo === 'date' ? new Date().toLocaleDateString('en-CA') : undefined}
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder={paso.ejemplo}
                aria-label={paso.titulo}
                className="h-12 min-w-0 flex-1 rounded-full bg-gray-100 px-4 text-base outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-primary-700"
              />
              <button type="submit" disabled={!valor.trim() || isPending} aria-label="Guardar" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-700 text-white disabled:bg-gray-300">
                {isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}
              </button>
            </form>
          ) : paso.pet ? (
            <ElegirFoto petId={paso.pet.id} onLista={() => toast.success('¡Qué belleza! Ya sale en su carné')} />
          ) : (
            <button type="button" onClick={() => { setVisible(false); router.push('/pets/new'); }} className="h-12 w-full rounded-full bg-primary-700 text-sm font-bold text-white">Registrarla ahora</button>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}
