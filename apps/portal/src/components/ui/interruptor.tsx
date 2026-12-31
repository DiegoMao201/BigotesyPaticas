import { cn } from '@/lib/utils';

export function Interruptor({ activo, etiqueta, disabled, onChange }: { activo: boolean; etiqueta: string; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      disabled={disabled}
      onClick={() => onChange(!activo)}
      className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors before:absolute before:-inset-2.5 disabled:opacity-60', activo ? 'bg-primary-700' : 'bg-gray-200')}
    >
      <span className={cn('absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', activo ? 'translate-x-[22px]' : 'translate-x-0.5')} />
    </button>
  );
}
