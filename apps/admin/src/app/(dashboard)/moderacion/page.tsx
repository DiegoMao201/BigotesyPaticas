'use client';

/**
 * Reportes de la comunidad (27-dic-2026).
 *
 * Lo que la gente reporta desde la web o la app, agrupado por publicación. Tres reportes
 * de personas distintas ya la ocultaron sola; aquí se decide: dejarla oculta, volver a
 * mostrarla o descartar los reportes. Google Play revisa que estos reportes se atiendan.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, Check, ExternalLink, Eye, EyeOff, Flag, Phone, ShieldCheck, Undo2 } from 'lucide-react';
import { moderacion, type ReporteComunidad, type TipoPublicacion } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const TIPO: Record<TipoPublicacion, string> = {
  lost: 'Mascota perdida',
  found: 'Animal encontrado',
  adoption: 'Adopción',
  comment: 'Comentario',
  sighting: 'Avistamiento',
};

function hace(iso: string): string {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 60) return `hace ${Math.max(1, min)} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'ayer' : `hace ${d} días`;
}

function Fila({ r }: { r: ReporteComunidad }) {
  const qc = useQueryClient();
  const refrescar = () => qc.invalidateQueries({ queryKey: ['moderacion-cola'] });

  const { mutate: accion, isPending } = useMutation({
    mutationFn: (a: 'ocultar' | 'mostrar' | 'descartar') => moderacion.accion(r.entity_type, r.entity_id, a),
    onSuccess: (_, a) => {
      toast.success(
        a === 'ocultar'
          ? r.entity_type === 'sighting' ? 'Avistamiento borrado' : 'Publicación oculta'
          : a === 'mostrar' ? 'Publicación visible otra vez' : 'Reportes descartados',
      );
      refrescar();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const { mutate: suspender, isPending: suspendiendo } = useMutation({
    mutationFn: (s: boolean) => moderacion.suspender(r.autor!.id, s, s ? `Por reportes: ${r.motivos.join(', ')}` : undefined),
    onSuccess: (x) => {
      toast.success(x.suspendida ? 'Cuenta suspendida: ya no puede publicar' : 'Suspensión quitada');
      refrescar();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Card className={`p-4 ${r.abierto ? '' : 'opacity-60'}`}>
      <div className="flex gap-4">
        {r.fotos[0] && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={r.fotos[0]} alt="" className="h-20 w-20 shrink-0 rounded-xl bg-gray-100 object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <Badge className="bg-red-50 text-red-700">
              <Flag className="mr-1 h-3 w-3" />
              {r.reportes} reporte{r.reportes === 1 ? '' : 's'}
            </Badge>
            <Badge className="bg-teal-50 text-teal-800">{TIPO[r.entity_type]}</Badge>
            {!r.visible && <Badge className="bg-gray-800 text-white">Oculta</Badge>}
            <span>último {hace(r.ultimo)}</span>
          </div>
          <p className="font-semibold text-gray-900">{r.titulo}</p>
          {r.texto && <p className="mt-0.5 line-clamp-3 whitespace-pre-line text-sm text-gray-600">{r.texto}</p>}

          <div className="mt-2 flex flex-wrap gap-1.5">
            {r.motivos.map((m) => (
              <span key={m} className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">{m}</span>
            ))}
          </div>
          {r.detalles.length > 0 && (
            <ul className="mt-2 space-y-1 border-l-2 border-gray-200 pl-3 text-xs italic text-gray-600">
              {r.detalles.map((d, i) => <li key={i}>«{d}»</li>)}
            </ul>
          )}
          {r.oculta_motivo && <p className="mt-2 text-[11px] text-gray-500">{r.oculta_motivo}</p>}

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
            {r.autor ? (
              <span className="inline-flex items-center gap-1">
                Publicó <span className="font-medium text-gray-700">{r.autor.nombre}</span>
                {r.autor.telefono && <><Phone className="ml-1 h-3 w-3" />{r.autor.telefono}</>}
                {r.autor.suspendida && <Badge className="ml-1 bg-red-600 text-white">Suspendida</Badge>}
              </span>
            ) : (
              <span>Publicado sin cuenta{r.telefono ? ` · tel. ${r.telefono}` : ''}</span>
            )}
            {r.url && (
              <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-teal-700">
                Ver en la web <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      </div>

      {r.abierto && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
          {r.visible ? (
            <Button size="sm" className="gap-1.5 bg-gray-900 text-white hover:bg-gray-800" disabled={isPending} onClick={() => accion('ocultar')}>
              <EyeOff className="h-3.5 w-3.5" /> {r.entity_type === 'sighting' ? 'Borrar avistamiento' : 'Ocultar'}
            </Button>
          ) : (
            <Button size="sm" className="gap-1.5 bg-gray-900 text-white hover:bg-gray-800" disabled={isPending} onClick={() => accion('ocultar')}>
              <Check className="h-3.5 w-3.5" /> Dejar oculta
            </Button>
          )}
          {!r.visible && r.entity_type !== 'sighting' ? (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={isPending} onClick={() => accion('mostrar')}>
              <Eye className="h-3.5 w-3.5" /> Está bien, mostrarla
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={isPending} onClick={() => accion('descartar')}>
              <ShieldCheck className="h-3.5 w-3.5" /> Está bien, descartar
            </Button>
          )}
          {r.autor && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto gap-1.5 text-red-700"
              disabled={suspendiendo}
              onClick={() => {
                if (r.autor!.suspendida) return suspender(false);
                if (confirm(`¿Suspender a ${r.autor!.nombre}? No podrá publicar en la comunidad (sí comprar).`)) suspender(true);
              }}
            >
              {r.autor.suspendida ? <><Undo2 className="h-3.5 w-3.5" /> Quitar suspensión</> : <><Ban className="h-3.5 w-3.5" /> Suspender cuenta</>}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

export default function ModeracionPage() {
  const [estado, setEstado] = useState<'open' | 'all'>('open');
  const { data = [], isLoading } = useQuery({
    queryKey: ['moderacion-cola', estado],
    queryFn: () => moderacion.cola(estado),
    refetchInterval: 60_000,
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
          <Flag className="h-6 w-6" /> Reportes de la comunidad
        </h1>
        <p className="mt-0.5 text-sm text-gray-500">
          Lo que la gente reporta en la web y en la app. Con 3 reportes de personas distintas la publicación se oculta sola
          hasta que la revises. Quien publicó no sabe quién reportó.
        </p>
      </div>

      <div className="flex w-fit gap-1 rounded-xl bg-gray-100 p-1">
        {([['open', 'Por revisar'], ['all', 'Todos']] as const).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setEstado(k)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-all ${estado === k ? 'bg-white text-gray-900 shadow' : 'text-gray-500 hover:text-gray-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Card className="h-32 animate-pulse p-6" />
      ) : data.length === 0 ? (
        <Card className="p-10 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-teal-600" />
          <p className="mt-2 font-semibold text-gray-900">{estado === 'open' ? 'Nada por revisar' : 'Todavía no hay reportes'}</p>
          <p className="text-sm text-gray-500">Cuando alguien reporte una publicación te llega un aviso y aparece aquí.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {data.map((r) => <Fila key={`${r.entity_type}-${r.entity_id}`} r={r} />)}
        </div>
      )}
    </div>
  );
}
