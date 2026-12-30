'use client';

/**
 * PREMIOS (29-dic-2026): compra, acumula y reclama un snack.
 * Los niveles y los snacks salen de la API, que solo muestra lo que hay en la tienda hoy.
 */
import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Gift, Lock, PackageCheck, ShoppingBag, Store, X } from 'lucide-react';
import { toast } from 'sonner';
import { loyalty, pets as petsApi, type MiPremio, type NivelPremio, type Premio } from '@/lib/api';
import { especieUnica } from '@/components/shop/vendidos';
import { PageHeader } from '@/components/ui/page-header';
import { formatCOP, formatDate } from '@/lib/utils';

const n = (x: number) => x.toLocaleString('es-CO');
const SALIDA = [0.22, 1, 0.36, 1] as const;

function Marcador({ saldo, niveles }: { saldo: number; niveles: NivelPremio[] }) {
  const siguiente = niveles.find((x) => x.puntos > saldo);
  const tope = niveles[niveles.length - 1]?.puntos ?? 1;
  const alcanza = niveles.filter((x) => x.puntos <= saldo && x.premios.length > 0).length > 0;
  return (
    <section className="brand-dark-card !p-5">
      <p className="text-sm font-medium text-white/70">Tus Puntos Bigotes</p>
      <p className="mt-1 font-display text-5xl font-extrabold leading-none tracking-tight text-white tabular-nums">{n(saldo)}</p>
      <div className="relative mt-5 h-2 rounded-full bg-white/15">
        <motion.div
          className="h-full origin-left rounded-full bg-amber-400"
          initial={{ scaleX: 0 }} animate={{ scaleX: Math.min(1, saldo / tope) }}
          transition={{ duration: 0.7, ease: SALIDA }}
        />
        {niveles.map((x) => (
          <span
            key={x.puntos}
            className={`absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0a3f3a] ${x.puntos <= saldo ? 'bg-amber-400' : 'bg-white/50'}`}
            style={{ left: `calc(${(x.puntos / tope) * 100}% - ${x.puntos === tope ? 8 : 0}px)` }}
          />
        ))}
      </div>
      <p className="mt-4 text-sm leading-snug text-white">
        {alcanza ? 'Ya puedes reclamar un snack gratis.' : null}{' '}
        {siguiente
          ? <>Te faltan <b>{n(siguiente.puntos - saldo)} puntos</b> para el nivel {siguiente.nombre}.</>
          : 'Llegaste al nivel más alto.'}
      </p>
    </section>
  );
}

function Snack({ p, puede, onClick }: { p: Premio; puede: boolean; onClick: () => void }) {
  return (
    <button
      type="button" onClick={onClick}
      className="flex w-[136px] shrink-0 flex-col rounded-[1.35rem] bg-white p-3 text-left shadow-[0_1px_2px_rgba(16,24,40,.04),0_4px_16px_rgba(16,24,40,.06)] transition-transform duration-150 active:scale-[0.97]"
    >
      <span className="relative block aspect-square w-full">
        {p.imagen && <Image src={p.imagen} alt="" fill sizes="112px" className="object-contain" />}
      </span>
      <span className="mt-2 line-clamp-2 min-h-[2.5em] text-[13px] font-semibold leading-tight">{p.nombre}</span>
      <span className="mt-1 flex items-baseline gap-1.5">
        <b className="text-sm text-primary-700">Gratis</b>
        <s className="text-xs text-muted">{formatCOP(p.precio)}</s>
      </span>
      <span className={`mt-2 flex h-9 items-center justify-center gap-1 rounded-full text-xs font-bold ${puede ? 'bg-primary-700 text-white' : 'bg-gray-100 text-gray-600'}`}>
        {puede ? 'Reclamar' : <><Lock className="h-3 w-3" /> Ver</>}
      </span>
    </button>
  );
}

function MiPremioTarjeta({ p, onCancelar, cancelando }: { p: MiPremio; onCancelar: () => void; cancelando: boolean }) {
  const [seguro, setSeguro] = useState(false);
  return (
    <div className="rounded-[1.35rem] bg-white p-4 shadow-card">
      <div className="flex items-center gap-3">
        <span className="relative h-16 w-16 shrink-0">{p.imagen && <Image src={p.imagen} alt="" fill sizes="64px" className="object-contain" />}</span>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-semibold leading-tight">{p.producto}</p>
          <p className="mt-1 text-xs text-muted">
            {p.entrega === 'tienda' ? `Recógelo antes del ${formatDate(p.vence)}` : `Va gratis con tu próximo pedido, hasta el ${formatDate(p.vence)}`}
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between rounded-2xl bg-primary-50 px-4 py-3">
        <span className="text-xs font-medium text-primary-900">{p.entrega === 'tienda' ? 'Muestra este código en la caja' : 'Código de tu premio'}</span>
        <b className="font-display text-lg tracking-wider text-primary-900">{p.codigo}</b>
      </div>
      <div className="mt-2 flex items-center justify-end gap-2 text-sm">
        {p.entrega === 'pedido' && <Link href="/orders/new" className="mr-auto py-2 font-semibold text-primary-700">Hacer un pedido</Link>}
        {seguro ? (
          <>
            <button onClick={() => setSeguro(false)} className="px-3 py-2 font-medium text-gray-600">Conservarlo</button>
            <button onClick={onCancelar} disabled={cancelando} className="px-3 py-2 font-bold text-red-700 disabled:opacity-50">{cancelando ? 'Cancelando…' : 'Sí, cancelar'}</button>
          </>
        ) : (
          <button onClick={() => setSeguro(true)} className="py-2 font-medium text-gray-600">Cancelar y recuperar mis puntos</button>
        )}
      </div>
    </div>
  );
}

const ESTADO = { entregado: 'Entregado', cancelado: 'Cancelado, puntos devueltos', vencido: 'Venció, puntos devueltos', pendiente: '' };

export default function PremiosPage() {
  const qc = useQueryClient();
  const [elegido, setElegido] = useState<{ p: Premio; nivel: NivelPremio } | null>(null);
  const [entrega, setEntrega] = useState<'tienda' | 'pedido'>('tienda');
  const [listo, setListo] = useState<MiPremio | null>(null);
  const [verTodo, setVerTodo] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['portal-premios'], queryFn: loyalty.premios });
  const { data: misPets = [] } = useQuery({ queryKey: ['portal-pets'], queryFn: petsApi.list });
  const especie = especieUnica(misPets);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['portal-premios'] });
    qc.invalidateQueries({ queryKey: ['portal-loyalty'] });
  };
  const reclamar = useMutation({
    mutationFn: () => loyalty.reclamar(elegido!.p.id, entrega),
    onSuccess: (r) => { setListo(r); refrescar(); },
    onError: (e: Error) => { toast.error(e.message); refrescar(); },
  });
  const cancelar = useMutation({
    mutationFn: (id: string) => loyalty.cancelarPremio(id),
    onSuccess: () => { toast.success('Tus puntos están de vuelta'); refrescar(); },
    onError: (e: Error) => { toast.error(e.message); refrescar(); },
  });
  const cerrar = () => { if (reclamar.isPending) return; setElegido(null); setListo(null); };

  const saldo = data?.saldo ?? 0;
  const pendientes = data?.mis_premios.filter((p) => p.estado === 'pendiente') ?? [];
  const cerrados = data?.mis_premios.filter((p) => p.estado !== 'pendiente') ?? [];
  const movimientos = data?.historial ?? [];

  return (
    <div className="flex flex-col gap-6 p-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))]">
      <PageHeader title="Premios" subtitle="Compra, acumula puntos y reclama un snack." back />

      {isLoading && <div className="h-44 animate-pulse rounded-2xl bg-white" />}
      {isError && (
        <div className="rounded-2xl bg-white p-6 text-center text-sm text-muted">
          No pudimos cargar tus premios. <button onClick={() => refetch()} className="font-bold text-primary-700">Reintentar</button>
        </div>
      )}

      {data && (
        <>
          <Marcador saldo={saldo} niveles={data.niveles} />

          {pendientes.length > 0 && (
            <section>
              <h2 className="mb-2.5 font-display text-[17px] font-bold">Tienes {pendientes.length === 1 ? 'un premio' : `${pendientes.length} premios`} por recibir</h2>
              <div className="space-y-3">
                {pendientes.map((p) => (
                  <MiPremioTarjeta key={p.id} p={p} cancelando={cancelar.isPending && cancelar.variables === p.id} onCancelar={() => cancelar.mutate(p.id)} />
                ))}
              </div>
            </section>
          )}

          {data.niveles.map((nivel) => {
            const deLaEspecie = especie ? nivel.premios.filter((p) => !p.especie || p.especie === especie || p.especie === 'both') : nivel.premios;
            const lista = deLaEspecie;
            const primero = data.niveles[0];
            const puede = saldo >= nivel.puntos;
            return (
              <section key={nivel.puntos}>
                <div className="mb-2.5 flex items-baseline justify-between gap-3">
                  <h2 className="font-display text-[17px] font-bold">{nivel.nombre} · {n(nivel.puntos)} puntos</h2>
                  {!puede && <span className="shrink-0 text-xs text-muted">te faltan {n(nivel.puntos - saldo)}</span>}
                </div>
                {lista.length ? (
                  <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-3 scrollbar-hide">
                    {lista.map((p) => <Snack key={p.id} p={p} puede={puede} onClick={() => { setListo(null); setElegido({ p, nivel }); }} />)}
                  </div>
                ) : (
                  <p className="rounded-2xl bg-white p-4 text-sm leading-relaxed text-muted">
                    {nivel.premios.length > 0
                      ? `Hoy no hay premios de ${especie === 'cat' ? 'gato' : 'perro'} en este nivel.`
                      : 'Estamos reponiendo los premios de este nivel.'}{' '}
                    Tus puntos siguen guardados{nivel !== primero && ` y también puedes reclamar varios del nivel ${primero.nombre}`}.
                  </p>
                )}
              </section>
            );
          })}

          <section className="rounded-2xl bg-white p-5 shadow-card">
            <h2 className="font-display text-[17px] font-bold">Cómo funciona</h2>
            <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-gray-700">
              <li><b>Compra.</b> Cada $1.000 suman 1 punto, en la tienda, en la web o en la app. En la tienda, da tu cédula al pagar. En un pedido, suman al entregarlo.</li>
              <li><b>Acumula más.</b> 50 puntos por cada baño o peluquería y 100 cuando un amigo que invitaste hace su primera compra.</li>
              <li><b>Reclama.</b> Escoge tu snack y recógelo en la tienda, o te lo llevamos gratis con tu próximo pedido. Lo guardamos 30 días.</li>
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Las compras en la tienda suman desde el 29 de diciembre de 2026. Los puntos duran 12 meses, no se cambian por dinero y los premios dependen de las existencias.
            </p>
          </section>

          {(movimientos.length > 0 || cerrados.length > 0) && (
            <section>
              <button onClick={() => setVerTodo((v) => !v)} aria-expanded={verTodo} className="flex w-full items-center justify-between py-2 font-display text-[17px] font-bold">
                Mis movimientos <ChevronDown className={`h-5 w-5 text-muted transition-transform duration-200 ${verTodo ? 'rotate-180' : ''}`} />
              </button>
              {verTodo && (
                <ul className="divide-y divide-gray-100 rounded-2xl bg-white px-4 shadow-card">
                  {[
                    ...movimientos.map((m) => ({ id: m.id, texto: m.description ?? 'Puntos', nota: '', fecha: m.created_at, puntos: m.points })),
                    ...data.mis_premios.filter((p) => p.estado === 'pendiente' || p.estado === 'entregado').map((p) => ({ id: p.id, texto: p.producto, nota: ESTADO[p.estado] || 'Por recibir', fecha: p.creado, puntos: -p.puntos })),
                    ...cerrados.filter((p) => p.estado !== 'entregado').map((p) => ({ id: p.id, texto: p.producto, nota: ESTADO[p.estado], fecha: p.creado, puntos: 0 })),
                  ].sort((a, b) => b.fecha.localeCompare(a.fecha)).map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-3">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{m.texto}</span>
                        <span className="text-xs text-muted">{formatDate(m.fecha)}{m.nota && ` · ${m.nota}`}</span>
                      </span>
                      {m.puntos !== 0 && <b className={`shrink-0 text-sm tabular-nums ${m.puntos > 0 ? 'text-primary-700' : 'text-gray-600'}`}>{m.puntos > 0 ? '+' : '−'}{n(Math.abs(m.puntos))}</b>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      <AnimatePresence>
        {elegido && (
          <>
            <motion.div className="fixed inset-0 z-[60] bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={cerrar} />
            <motion.div
              role="dialog" aria-modal="true" aria-label={elegido.p.nombre}
              className="fixed inset-x-0 bottom-0 z-[61] mx-auto max-h-[92dvh] max-w-[430px] overflow-y-auto rounded-t-[1.75rem] bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5"
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            >
              <button onClick={cerrar} aria-label="Cerrar" className="absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-gray-100 text-gray-600"><X className="h-4 w-4" /></button>
              {listo ? (
                <div className="pt-4 text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary-700 text-white"><Check className="h-7 w-7" /></span>
                  <h2 className="mt-4 font-display text-2xl font-extrabold">Tu premio está apartado</h2>
                  <p className="mx-auto mt-1 max-w-[300px] text-sm text-gray-600">{listo.producto}</p>
                  <p className="mt-5 font-display text-4xl font-extrabold tracking-wider text-primary-900">{listo.codigo}</p>
                  <p className="mx-auto mt-3 max-w-[310px] text-sm leading-relaxed text-gray-600">
                    {listo.entrega === 'tienda'
                      ? `Muestra este código en Samara Plaza Mall, Local 2. Te lo guardamos hasta el ${formatDate(listo.vence)}.`
                      : `Haz tu próximo pedido antes del ${formatDate(listo.vence)} y te lo llevamos gratis.`}
                  </p>
                  <div className="mt-6 flex gap-2">
                    {listo.entrega === 'pedido' && <Link href="/orders/new" className="flex h-12 flex-1 items-center justify-center rounded-full bg-primary-50 text-sm font-bold text-primary-800">Hacer un pedido</Link>}
                    <button onClick={cerrar} className="h-12 flex-1 rounded-full bg-primary-700 text-sm font-bold text-white">Listo</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="relative mx-auto h-44 w-44">{elegido.p.imagen && <Image src={elegido.p.imagen} alt="" fill sizes="176px" className="object-contain" />}</div>
                  <h2 className="mt-3 pr-8 font-display text-xl font-bold leading-tight">{elegido.p.nombre}</h2>
                  <p className="mt-1 text-sm text-gray-600">Nivel {elegido.nivel.nombre} · {n(elegido.nivel.puntos)} puntos · en la tienda vale {formatCOP(elegido.p.precio)}</p>
                  {saldo >= elegido.nivel.puntos ? (
                    <>
                      <fieldset className="mt-5 space-y-2">
                        <legend className="mb-2 text-sm font-semibold">¿Cómo lo quieres recibir?</legend>
                        {([
                          ['tienda', Store, 'Lo recojo en la tienda', 'Samara Plaza Mall, Local 2'],
                          ['pedido', PackageCheck, 'Con mi próximo pedido', 'Llega gratis junto a lo que pidas'],
                        ] as const).map(([v, Icono, t, d]) => (
                          <label key={v} className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 p-3.5 ${entrega === v ? 'border-primary-700 bg-primary-50' : 'border-gray-200'}`}>
                            <input type="radio" name="entrega" className="sr-only" checked={entrega === v} onChange={() => setEntrega(v)} />
                            <Icono className="h-5 w-5 shrink-0 text-primary-700" />
                            <span className="flex-1"><b className="block text-sm">{t}</b><span className="text-xs text-gray-600">{d}</span></span>
                            {entrega === v && <Check className="h-5 w-5 text-primary-700" />}
                          </label>
                        ))}
                      </fieldset>
                      <button onClick={() => reclamar.mutate()} disabled={reclamar.isPending} className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary-700 text-sm font-bold text-white disabled:opacity-60">
                        <Gift className="h-4 w-4" /> {reclamar.isPending ? 'Apartando…' : `Reclamar por ${n(elegido.nivel.puntos)} puntos`}
                      </button>
                      <p className="mt-2 text-center text-xs text-muted">Te quedarán {n(saldo - elegido.nivel.puntos)} puntos.</p>
                    </>
                  ) : (
                    <>
                      <p className="mt-5 rounded-2xl bg-primary-50 p-4 text-sm leading-relaxed text-primary-900">
                        Te faltan <b>{n(elegido.nivel.puntos - saldo)} puntos</b>. Son {formatCOP((elegido.nivel.puntos - saldo) * 1000)} en compras.
                      </p>
                      <Link href="/orders/new" className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary-700 text-sm font-bold text-white"><ShoppingBag className="h-4 w-4" /> Ir a la tienda</Link>
                    </>
                  )}
                </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
