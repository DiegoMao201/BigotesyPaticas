'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Gift } from 'lucide-react';
import { loyalty } from '@/lib/api';

/** Puntos en el inicio: cuántos hay, qué falta y los snacks que se pueden reclamar (29-dic-2026). */
export function TarjetaPuntos() {
  const { data } = useQuery({ queryKey: ['portal-premios'], queryFn: loyalty.premios, staleTime: 30_000 });
  if (!data) return null;
  const { saldo, niveles, mis_premios } = data;
  const conPremios = niveles.filter((x) => x.premios.length > 0);
  if (conPremios.length === 0) return null;
  const alcanza = [...conPremios].reverse().find((x) => x.puntos <= saldo);
  const siguiente = conPremios.find((x) => x.puntos > saldo);
  const pendiente = mis_premios.filter((p) => p.estado === 'pendiente').length;
  const meta = siguiente ?? alcanza!;
  const fotos = (alcanza ?? meta).premios.filter((p) => p.imagen).slice(0, 3);

  return (
    <Link href="/premios" className="brand-dark-card block !p-5 transition-transform duration-150 active:scale-[0.99]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-white/70">Puntos Bigotes</p>
          <p className="mt-1 font-display text-4xl font-extrabold leading-none tracking-tight text-white tabular-nums">{saldo.toLocaleString('es-CO')}</p>
        </div>
        <div className="flex -space-x-3">
          {fotos.map((p) => (
            <span key={p.id} className="relative h-14 w-14 overflow-hidden rounded-2xl bg-white ring-2 ring-[#0a3f3a]">
              <Image src={p.imagen!} alt="" fill sizes="56px" className="object-contain p-1" />
            </span>
          ))}
        </div>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/15">
        <div className="h-full rounded-full bg-amber-400" style={{ width: `${Math.min(100, (saldo / meta.puntos) * 100)}%` }} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 text-sm text-white">
        <span className="flex items-center gap-1.5 leading-snug">
          <Gift className="h-4 w-4 shrink-0 text-amber-400" />
          {pendiente > 0
            ? `Tienes ${pendiente === 1 ? 'un premio' : `${pendiente} premios`} por recibir`
            : alcanza
              ? 'Ya puedes reclamar un snack gratis'
              : `Te faltan ${(meta.puntos - saldo).toLocaleString('es-CO')} para un snack gratis`}
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-white/70" />
      </div>
    </Link>
  );
}
