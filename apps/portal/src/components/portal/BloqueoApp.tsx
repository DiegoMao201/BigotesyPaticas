'use client';

import { useEffect, useState } from 'react';
import { ScanFace } from 'lucide-react';
import { enAppIphone, pedirAlIphone } from '@/lib/app-iphone';
import { cn } from '@/lib/utils';

/** Perfil, solo en la app de iPhone: pedir Face ID cada vez que se abre la app. */
export function BloqueoApp() {
  const [activo, setActivo] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enAppIphone()) return;
    pedirAlIphone<{ disponible: boolean; activo: boolean }>('bloqueo.estado')
      .then((e) => { if (e.disponible) setActivo(e.activo); })
      .catch(() => {});
  }, []);
  if (activo === null) return null;

  return (
    <div className="card mt-3 flex items-center gap-3">
      <div className="h-9 w-9 rounded-xl bg-primary-50 flex items-center justify-center shrink-0">
        <ScanFace className="h-4 w-4 text-primary-700" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground">Bloquear la app</p>
        <p className="text-xs text-muted">Pide Face ID o el código del iPhone al abrirla</p>
      </div>
      <button
        role="switch"
        aria-checked={activo}
        aria-label="Bloquear la app"
        onClick={async () => { setActivo(await pedirAlIphone<boolean>('bloqueo.cambiar', { activo: !activo }).catch(() => activo)); }}
        className={cn('relative h-6 w-11 rounded-full transition-colors shrink-0', activo ? 'bg-primary-700' : 'bg-gray-200')}
      >
        <span className={cn('absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', activo ? 'translate-x-[22px]' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}
