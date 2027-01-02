'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  ArrowLeft, Download, Plus, AlertCircle,
  CheckCircle, Clock, ChevronDown, ChevronUp,
  Pencil, Trash2, Syringe, ShieldPlus, Stethoscope, Hospital, ClipboardList, Utensils, type LucideIcon,
} from 'lucide-react';
import { pets, type HealthRecord, type HealthRecordIn } from '@/lib/api';
import { PET_THEME_COLORS } from '@/lib/pet-store';
import { getSpeciesEmoji, formatDate, formatRelativeDate, cn } from '@/lib/utils';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { CarnetBoton } from '@/components/portal/CarnetBoton';
import { PetPhotoUploader } from '@/components/portal/PetPhotoUploader';

const VACIO = () => ({
  record_type: 'vacuna', name: '', applied_at: new Date().toLocaleDateString('en-CA'), next_due_at: '', vet_name: '', notes: '',
});

export default function PetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const { data: pet, isLoading } = useQuery({
    queryKey: ['portal-pet', id],
    queryFn: () => pets.get(id),
  });

  const [showAddHealth, setShowAddHealth] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [seguro, setSeguro] = useState(false);
  const [healthForm, setHealthForm] = useState(VACIO);
  const cerrar = () => { setShowAddHealth(false); setEditando(null); setSeguro(false); setHealthForm(VACIO()); };
  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['portal-pet', id] });
    qc.invalidateQueries({ queryKey: ['portal-pets'] });
  };

  const { mutate: saveRecord, isPending } = useMutation({
    mutationFn: (f: ReturnType<typeof VACIO>) => {
      const data: HealthRecordIn = { ...f, next_due_at: f.next_due_at || null, vet_name: f.vet_name || null, notes: f.notes || null };
      return editando ? pets.updateHealthRecord(id, editando, data) : pets.addHealthRecord(id, data);
    },
    onSuccess: () => { refrescar(); toast.success(editando ? 'Registro actualizado' : 'Registro guardado'); cerrar(); },
    onError: (err: Error) => toast.error(err.message),
  });
  const { mutate: borrarRegistro, isPending: borrando } = useMutation({
    mutationFn: (rid: string) => pets.deleteHealthRecord(id, rid),
    onSuccess: () => { refrescar(); toast.success('Registro eliminado'); cerrar(); },
    onError: (err: Error) => toast.error(err.message),
  });

  function editar(hr: HealthRecord) {
    setHealthForm({ record_type: hr.record_type, name: hr.name, applied_at: hr.applied_at, next_due_at: hr.next_due_at ?? '', vet_name: hr.vet_name ?? '', notes: hr.notes ?? '' });
    setEditando(hr.id);
    setSeguro(false);
    setShowAddHealth(true);
    setTimeout(() => document.getElementById('registro-salud')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
  }

  if (isLoading) return <LoadingSpinner />;
  if (!pet) return <p className="p-6 text-muted">Mascota no encontrada.</p>;

  const theme = PET_THEME_COLORS[pet.color_theme];

  return (
    <div data-pet-theme={pet.color_theme} className="flex flex-col">
      {/* Header con color de mascota */}
      <div
        className="px-4 pt-10 pb-8 rounded-b-3xl"
        style={{ background: `linear-gradient(160deg, ${theme.primary}, ${theme.dark})` }}
      >
        {/* Barra superior: atrás + descargar */}
        <div className="flex items-center justify-between mb-6">
          <button
            onClick={() => router.back()}
            aria-label="Volver"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/20 text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <Link href={`/pets/${id}/editar`} className="flex h-11 items-center gap-1.5 rounded-xl bg-white/20 px-4 text-sm font-semibold text-white">
            <Pencil className="h-4 w-4" /> Editar
          </Link>
        </div>

        {/* Avatar centrado + nombre */}
        <div className="flex flex-col items-center text-center">
          <div className="relative w-28 h-28 mb-4">
            {/* Halo exterior */}
            <div className="absolute inset-0 rounded-full bg-white/15 backdrop-blur-sm" />
            {/* Contenedor foto */}
            <div className="absolute inset-1.5 rounded-full overflow-hidden ring-2 ring-white/35 shadow-xl">
              {pet.photo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={pet.photo_url}
                  alt={`Foto de ${pet.name}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-4xl bg-white/10">
                  {getSpeciesEmoji(pet.species)}
                </div>
              )}
            </div>
          </div>

          <h1 className="font-display text-3xl font-semibold text-white tracking-tight drop-shadow-lg">
            {pet.name}
          </h1>

          <p className="text-white/80 text-sm mt-1.5">
            {[
              pet.species,
              pet.breed,
              pet.age_years != null
                ? `${pet.age_years} año${pet.age_years !== 1 ? 's' : ''}${pet.age_months ? ` y ${pet.age_months} mes${pet.age_months !== 1 ? 'es' : ''}` : ''}`
                : null,
              pet.weight_kg ? `${String(pet.weight_kg).replace('.', ',')} kg` : null,
            ].filter(Boolean).join(' · ')}
          </p>

          {pet.food_brand && (
            <p className="text-white/65 text-xs mt-1.5 flex items-center gap-1"><Utensils className="h-3 w-3" /> {pet.food_brand}</p>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-4 flex flex-col gap-5">
        <CarnetBoton pet={pet} className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-bold text-white" style={{ background: theme.primary }}>
          <Download className="h-[18px] w-[18px]" /> Descargar su carné
        </CarnetBoton>

        {/* Foto de mascota */}
        <div>
          <h2 className="font-display font-bold text-foreground mb-3">Foto de {pet.name}</h2>
          <PetPhotoUploader
            petId={pet.id}
            currentPhotoUrl={pet.photo_url}
            petName={pet.name}
            accentColor={theme.primary}
          />
        </div>

        {/* Registro de salud */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display font-bold text-foreground">Historial de salud</h2>
            <button
              onClick={() => (showAddHealth ? cerrar() : setShowAddHealth(true))}
              aria-expanded={showAddHealth}
              className="flex min-h-11 items-center gap-1 rounded-xl px-3.5 text-[13px] font-semibold"
              style={{ backgroundColor: theme.light, color: theme.dark }}
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar
              {showAddHealth ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {/* Formulario add registro */}
          {showAddHealth && (
            <motion.div
              id="registro-salud"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="card mb-4 flex flex-col gap-3 border-2"
              style={{ borderColor: theme.primary }}
            >
              <select
                className="input-field"
                value={healthForm.record_type}
                onChange={(e) => setHealthForm((f) => ({ ...f, record_type: e.target.value }))}
              >
                <option value="vacuna">Vacuna</option>
                <option value="desparasitacion">Desparasitación</option>
                <option value="consulta">Consulta veterinaria</option>
                <option value="cirugia">Cirugía</option>
                <option value="otro">Otro</option>
              </select>
              <input
                className="input-field"
                placeholder="Nombre / descripción *"
                value={healthForm.name}
                onChange={(e) => setHealthForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-muted mb-1 block">Fecha aplicación</label>
                  <input
                    type="date"
                    className="input-field"
                    value={healthForm.applied_at}
                    onChange={(e) => setHealthForm((f) => ({ ...f, applied_at: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted mb-1 block">Próxima dosis</label>
                  <input
                    type="date"
                    className="input-field"
                    value={healthForm.next_due_at}
                    onChange={(e) => setHealthForm((f) => ({ ...f, next_due_at: e.target.value }))}
                  />
                </div>
              </div>
              <input
                className="input-field"
                placeholder="Veterinario"
                value={healthForm.vet_name}
                onChange={(e) => setHealthForm((f) => ({ ...f, vet_name: e.target.value }))}
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={cerrar}
                  className="btn-outline flex-1"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isPending || !healthForm.name.trim()}
                  onClick={() => saveRecord(healthForm)}
                  className="btn-primary flex-1"
                  style={{ backgroundColor: theme.primary }}
                >
                  {isPending ? 'Guardando…' : editando ? 'Guardar cambios' : 'Guardar'}
                </button>
              </div>
              {editando && (
                <button type="button" disabled={borrando} onClick={() => (seguro ? borrarRegistro(editando) : setSeguro(true))} className={cn('flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:opacity-50', seguro ? 'bg-red-700 text-white' : 'text-red-700')}>
                  <Trash2 className="h-4 w-4" /> {borrando ? 'Eliminando…' : seguro ? 'Toca otra vez para eliminarlo' : 'Eliminar este registro'}
                </button>
              )}
            </motion.div>
          )}

          {/* Lista registros */}
          {pet.health_records.length === 0 ? (
            <p className="text-muted text-sm text-center py-6">
              Sin registros de salud aún. ¡Agrega vacunas y desparasitaciones!
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {pet.health_records.map((hr) => (
                <HealthRecordCard key={hr.id} record={hr} theme={theme} onEditar={() => editar(hr)} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HealthRecordCard({
  record,
  theme,
  onEditar,
}: {
  record: HealthRecord;
  onEditar: () => void;
  theme: { primary: string; light: string; dark: string };
}) {
  const alertIcon =
    record.alert_level === 'overdue' ? (
      <AlertCircle className="h-4 w-4 text-red-500" />
    ) : record.alert_level === 'soon' ? (
      <Clock className="h-4 w-4 text-amber-500" />
    ) : record.next_due_at ? (
      <CheckCircle className="h-4 w-4 text-green-500" />
    ) : null;

  const RECORD_ICONS: Record<string, LucideIcon> = {
    vacuna: Syringe,
    desparasitacion: ShieldPlus,
    consulta: Stethoscope,
    cirugia: Hospital,
    otro: ClipboardList,
  };
  const IconoRegistro = RECORD_ICONS[record.record_type] ?? ClipboardList;

  return (
    <button type="button" onClick={onEditar} aria-label={`Editar ${record.name}`} className="card flex w-full items-start gap-3 py-3 text-left">
      <div
        className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ backgroundColor: theme.light, color: theme.dark }}
      >
        <IconoRegistro className="h-4 w-4" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground">{record.name}</p>
        <p className="text-xs text-muted">
          {formatDate(record.applied_at)}
          {record.vet_name ? ` • Dr/a. ${record.vet_name}` : ''}
        </p>
        {record.next_due_at && (
          <p className="text-xs mt-0.5" style={{ color: record.alert_level === 'overdue' ? '#dc2626' : record.alert_level === 'soon' ? '#d97706' : '#16a34a' }}>
            Próx. dosis: {formatRelativeDate(record.next_due_at)}
          </p>
        )}
      </div>
      {alertIcon}
      <Pencil className="h-4 w-4 shrink-0 text-muted" />
    </button>
  );
}
