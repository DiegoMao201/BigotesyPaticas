'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { Pet, PetCreate } from '@/lib/api';
import { PET_THEME_COLORS } from '@/lib/pet-store';
import { cn } from '@/lib/utils';

const SPECIES = [
  { value: 'perro', emoji: '🐶', label: 'Perro' },
  { value: 'gato', emoji: '🐱', label: 'Gato' },
  { value: 'conejo', emoji: '🐰', label: 'Conejo' },
  { value: 'hamster', emoji: '🐹', label: 'Hámster' },
  { value: 'ave', emoji: '🐦', label: 'Ave' },
  { value: 'otro', emoji: '🐾', label: 'Otro' },
];

/** El mismo formulario para registrar y para editar una mascota. */
export function PetForm({ pet, boton, guardando, onGuardar }: { pet?: Pet; boton: string; guardando: boolean; onGuardar: (d: PetCreate) => void }) {
  const [form, setForm] = useState<Partial<PetCreate>>(
    pet
      ? { name: pet.name, species: pet.species, breed: pet.breed, birth_date: pet.birth_date, food_brand: pet.food_brand, color_theme: pet.color_theme, notes: pet.notes }
      : { species: 'perro', color_theme: 'teal' },
  );
  // Como texto: el campo numérico borraba la coma al escribir 4,5 y quedaba 45.
  const [peso, setPeso] = useState(pet?.weight_kg ? String(pet.weight_kg).replace('.', ',') : '');
  const hoy = new Date().toLocaleDateString('en-CA');
  // Una especie escrita de otra forma ("Gatico") no se pierde: queda como una opción más.
  const especies = pet && !SPECIES.some((s) => s.value === pet.species) ? [{ value: pet.species, emoji: '🐾', label: pet.species }, ...SPECIES] : SPECIES;

  const set = (k: keyof PetCreate, v: string) => setForm((f) => ({ ...f, [k]: v }));

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name?.trim()) { toast.error('Escribe su nombre'); return; }
    const kg = peso.trim() ? Number(peso.trim().replace(',', '.')) : null;
    if (kg !== null && !(kg > 0 && kg < 150)) { toast.error('Escribe el peso en kilos, por ejemplo 4,5'); return; }
    onGuardar({ ...form, birth_date: form.birth_date || null, weight_kg: kg } as PetCreate);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      {/* Nombre */}
      <div>
        <label htmlFor="pet-name" className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">Nombre *</label>
        <input id="pet-name"
          className="input-field"
          placeholder="Nombre de tu mascota"
          value={form.name ?? ''}
          onChange={(e) => set('name', e.target.value)}
          required
        />
      </div>

      {/* Especie */}
      <div>
        <label className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">Especie *</label>
        <div className="grid grid-cols-3 gap-2">
          {especies.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => set('species', s.value)}
              className={cn(
                'flex flex-col items-center gap-1.5 rounded-xl p-3 border-2 text-xs font-medium transition-all',
                form.species === s.value
                  ? 'border-primary-700 bg-primary-50 text-primary-700'
                  : 'border-border bg-white text-muted'
              )}
            >
              <span className="text-2xl">{s.emoji}</span>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Raza */}
      <div>
        <label htmlFor="pet-breed" className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">Raza</label>
        <input id="pet-breed"
          className="input-field"
          placeholder="Opcional"
          value={form.breed ?? ''}
          onChange={(e) => set('breed', e.target.value)}
        />
      </div>

      {/* Fecha nacimiento + peso */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="pet-birth_date" className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">Nacimiento</label>
          <input id="pet-birth_date"
            type="date"
            max={hoy}
            className="input-field"
            value={form.birth_date ?? ''}
            onChange={(e) => set('birth_date', e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="pet-peso" className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">Peso (kg)</label>
          <input id="pet-peso"
            inputMode="decimal"
            className="input-field"
            placeholder="Ej: 4,5"
            value={peso}
            onChange={(e) => setPeso(e.target.value)}
          />
        </div>
      </div>

      {/* Alimento */}
      <div>
        <label htmlFor="pet-food_brand" className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">
          Marca de alimento
        </label>
        <input id="pet-food_brand"
          className="input-field"
          placeholder="Ej: Royal Canin, Purina..."
          value={form.food_brand ?? ''}
          onChange={(e) => set('food_brand', e.target.value)}
        />
      </div>

      {/* Color de su ficha */}
      <div>
        <label className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">
          Color de su ficha
        </label>
        <div className="flex gap-2.5 flex-wrap">
          {Object.entries(PET_THEME_COLORS).map(([key, t]) => (
            <button
              key={key}
              type="button"
              aria-label={t.label}
              aria-pressed={form.color_theme === key}
              onClick={() => set('color_theme', key)}
              className={cn(
                'h-11 w-11 rounded-full border-4 transition-[border-color,transform] duration-150',
                form.color_theme === key ? 'border-foreground scale-110' : 'border-transparent'
              )}
              style={{ backgroundColor: t.primary }}
            />
          ))}
        </div>
      </div>

      {/* Notas */}
      <div>
        <label htmlFor="pet-notes" className="text-xs font-semibold text-muted uppercase tracking-wide mb-1.5 block">Notas</label>
        <textarea id="pet-notes"
          className="input-field min-h-[80px] resize-none"
          placeholder="Alergias, comportamiento, veterinario preferido..."
          value={form.notes ?? ''}
          onChange={(e) => set('notes', e.target.value)}
        />
      </div>

      <button type="submit" disabled={guardando} className="btn-primary" style={{ backgroundColor: PET_THEME_COLORS[form.color_theme ?? 'teal'].dark }}>
        {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : boton}
      </button>
    </form>
  );
}
