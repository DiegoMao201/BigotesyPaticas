'use client';

/** Lo que el sistema no pudo asegurar, separado por la pregunta que hay que contestar. La misma
 *  persona o la misma cuenta sale una sola vez, y lo muy seguro se confirma en bloque. */

import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '@/lib/utils';
import { asignarVenta } from './Conciliar';
import { Fila } from './Fila';
import { DecidirSalida, guardarSalida } from './Salida';
import { NO, SI, agrupar, suma, type Mov, type Tipo } from './tipos';

const PREGUNTAS: { tipo: Tipo; txt: string; nota: string; juntar?: boolean }[] = [
  { tipo: 'confirmar', txt: '¿Es esta venta?', nota: 'Encontré una venta que cuadra. Solo falta tu sí.' },
  { tipo: 'facturar', txt: 'Pudo faltar facturar', nota: 'Pagaron más de lo que dice la venta.' },
  { tipo: 'parte', txt: 'Pagaron una parte', nota: 'El pago es menor que la venta: pudo ir el resto en efectivo.' },
  { tipo: 'cliente', txt: 'Clientes sin su venta', nota: 'Ya te compran, pero este pago no tiene venta: pudo quedar sin facturar.', juntar: true },
  { tipo: 'desconocido', txt: 'Personas que no conozco', nota: 'Nunca han comprado con ese nombre. Puede ser familia, un préstamo o alguien que paga por un cliente.', juntar: true },
  { tipo: 'salida', txt: '¿Qué pagaste aquí?', nota: 'Dilo una vez por cuenta y el sistema lo recuerda.', juntar: true },
  { tipo: 'gasto', txt: 'Gastos sin registrar', nota: 'Salieron del banco y no están en Finanzas → Gastos.', juntar: true },
  { tipo: 'sentido', txt: '¿Entró o salió?', nota: 'El banco no lo dice y no suman hasta que lo aclares.' },
];
const DE_A = 8;

export function Decidir({ items, proveedores }: { items: Mov[]; proveedores: string[] }) {
  const grupos = useMemo(
    () => PREGUNTAS.map((p) => ({ ...p, ms: items.filter((m) => m.tipo === p.tipo) })).filter((p) => p.ms.length),
    [items],
  );
  // null = sin tocar: abre la primera pregunta que tenga algo
  const [abierta, setAbierta] = useState<Tipo | '' | null>(null);
  const actual = abierta ?? grupos[0]?.tipo;

  if (!grupos.length)
    return (
      <div className="rounded-2xl bg-white p-10 text-center text-gray-700 shadow-sm">
        <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
        <p className="mt-2 font-semibold">Todo está conciliado en estas fechas</p>
      </div>
    );
  return (
    <div className="space-y-3">
      {grupos.map((g) => (
        <section key={g.tipo} className="overflow-hidden rounded-2xl bg-white text-gray-800 shadow-sm">
          <button className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-gray-50"
            aria-expanded={actual === g.tipo} onClick={() => setAbierta(actual === g.tipo ? '' : g.tipo)}>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{g.txt}</span>
              <span className="block text-xs text-gray-600 text-pretty">{g.nota}</span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="block text-lg font-bold leading-tight">{g.ms.length}</span>
              <span className="block text-xs text-gray-600">{formatCurrency(suma(g.ms))}</span>
            </span>
            <ChevronDown className={`h-5 w-5 shrink-0 text-gray-500 transition-transform ${actual === g.tipo ? 'rotate-180' : ''}`} />
          </button>
          {actual === g.tipo && <Pregunta tipo={g.tipo} ms={g.ms} juntar={!!g.juntar} proveedores={proveedores} />}
        </section>
      ))}
    </div>
  );
}

function Pregunta({ tipo, ms, juntar, proveedores }: { tipo: Tipo; ms: Mov[]; juntar: boolean; proveedores: string[] }) {
  const [ver, setVer] = useState(DE_A);
  // Lo más seguro primero; lo demás, por la plata que mueve
  const bloques = useMemo<[string, Mov[]][]>(() => {
    if (juntar) return agrupar(ms, (m) => (m.generico ? `#${m.id}` : m.contraparte!));
    const orden = { alta: 0, media: 1, baja: 2 };
    const nivel = (m: Mov) => (m.conciliacion && 'propuesta' in m.conciliacion && m.conciliacion.propuesta ? orden[m.conciliacion.propuesta.confianza] : 0);
    return [...ms].sort((a, b) => nivel(a) - nivel(b)).map((m) => [String(m.id), [m]]);
  }, [ms, juntar]);

  return (
    <div className="border-t border-gray-100">
      {tipo === 'confirmar' && <EnBloque ms={ms.filter((m) => propuesta(m)?.confianza === 'alta')} />}
      {tipo === 'gasto' && <EnBloque ms={ms} gastos />}
      <ul className="divide-y divide-gray-100">
        {bloques.slice(0, ver).map(([k, suyos]) =>
          suyos.length === 1 || !juntar ? (
            <li key={k} className="px-4 py-3">
              <Fila m={suyos[0]} conFecha />
              {(tipo === 'salida' || tipo === 'gasto') && <div className="mt-2 sm:ml-11"><DecidirSalida ms={suyos} proveedores={proveedores} /></div>}
            </li>
          ) : (
            <li key={k} className="px-4 py-3">
              <Varios ms={suyos} tipo={tipo} proveedores={proveedores} />
            </li>
          ),
        )}
      </ul>
      {bloques.length > ver && (
        <div className="p-3 text-center">
          <button className={NO} onClick={() => setVer(ver + 20)}>Ver más ({bloques.length - ver})</button>
        </div>
      )}
    </div>
  );
}

const propuesta = (m: Mov) => (m.conciliacion && 'propuesta' in m.conciliacion ? m.conciliacion.propuesta : null);

/** Varios pagos de la misma persona o a la misma cuenta */
function Varios({ ms, tipo, proveedores }: { ms: Mov[]; tipo: Tipo; proveedores: string[] }) {
  const [abierto, setAbierto] = useState(false);
  const salida = tipo === 'salida' || tipo === 'gasto';
  const p = ms[0].persona;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold break-words">{ms[0].contraparte}</p>
        <p className={`shrink-0 text-sm font-semibold tabular-nums ${salida ? 'text-rose-700' : 'text-emerald-700'}`}>
          {salida ? '−' : '+'}{formatCurrency(suma(ms))}
        </p>
      </div>
      <p className="text-xs text-gray-600">
        {ms.length} pagos{p && p.con_venta > 0 && ` · otros ${p.con_venta} sí tienen su venta`}{' · '}
        <button className="underline hover:text-gray-900" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
          {abierto ? 'Ocultarlos' : salida ? 'Ver los pagos' : 'Decidir uno por uno'}
        </button>
      </p>
      {salida ? <div className="mt-2"><DecidirSalida ms={ms} proveedores={proveedores} /></div> : null}
      {(abierto || !salida) && (
        <ul className="mt-2 space-y-3 border-l-2 border-gray-100 pl-3">
          {(abierto ? ms : ms.slice(0, 1)).map((m) => <li key={m.id}><Fila m={m} conFecha varios /></li>)}
        </ul>
      )}
    </div>
  );
}

/** Confirmar de una vez lo que es muy seguro, o registrar todos los gastos */
function EnBloque({ ms, gastos }: { ms: Mov[]; gastos?: boolean }) {
  const qc = useQueryClient();
  const [van, setVan] = useState(0);
  const lote = useMutation({
    mutationFn: async () => {
      let bien = 0;
      for (const m of ms) {
        try {
          if (gastos) await guardarSalida(m.id, { clase: 'gasto', nota: m.salida?.categoria ?? 'Servicios', registrar: true });
          else await asignarVenta(m.id, { ventas: propuesta(m)!.ventas });
          bien++;
        } catch { /* cambió mientras tanto: se queda en la lista para verlo */ }
        setVan((n) => n + 1);
      }
      return bien;
    },
    onSuccess: (n) => {
      if (n < ms.length) toast.warning(`${n} de ${ms.length} listos. Los demás cambiaron: míralos uno por uno`);
      else toast.success(gastos ? `${n} gastos registrados` : `${n} pagos quedaron en su venta`);
    },
    onSettled: () => {
      setVan(0);
      for (const k of ['movimientos-correo', 'orders', 'pos-history', 'cash-closing-today', 'cash-closings', 'expenses', 'finance'])
        qc.invalidateQueries({ queryKey: [k] });
    },
  });
  if (ms.length < 2) return null;
  const txt = gastos ? `Registrar los ${ms.length} gastos` : `Confirmar los ${ms.length} muy seguros`;
  return (
    <div className="flex flex-wrap items-center gap-3 bg-emerald-50 px-4 py-3">
      <button className={SI} disabled={lote.isPending}
        onClick={() => {
          if (confirm(gastos
            ? `Se anotan ${ms.length} gastos por ${formatCurrency(suma(ms))}. Si alguno es personal, márcalo antes. ¿Seguir?`
            : `${ms.length} pagos por ${formatCurrency(suma(ms))} quedan en su venta. Las que decían Efectivo pasan a Transferencia. ¿Seguir?`)) lote.mutate();
        }}>
        {lote.isPending ? `Van ${van} de ${ms.length}…` : txt}
      </button>
      <span className="text-xs text-emerald-900">{formatCurrency(suma(ms))} · cada uno se puede deshacer</span>
    </div>
  );
}
