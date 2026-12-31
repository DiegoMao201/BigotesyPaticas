import type { Conciliacion, VentaLibre } from './Conciliar';

export type Dir = 'entra' | 'sale' | 'interno' | 'revisar';
export type Grupo = 'decidir' | 'ventas' | 'tarjeta' | 'proveedores' | 'gastos' | 'no_ventas' | 'internas';
export type Tipo = 'confirmar' | 'facturar' | 'parte' | 'cliente' | 'desconocido' | 'salida' | 'gasto' | 'sentido';
export type Clase = 'proveedor' | 'gasto' | 'deuda' | 'personal' | 'interna';

/** Qué fue un pago que salió (apps/api/app/services/clasificar.py) */
export interface Salida {
  grupo: Grupo;
  proveedor?: string;
  compras?: { folio: string; total: number; fecha: string }[];
  motivo?: string;
  clase?: Clase;
  nota?: string | null;
  categoria?: string;
  registrado?: boolean;
  sugerencia?: string | null;
  de_la_tienda?: boolean;
  /** lo dijo una persona: se puede deshacer */
  mia?: boolean;
}

export interface Mov {
  id: number;
  cuenta: 'negocio' | 'personal';
  fuente: string;
  direccion: Dir;
  monto: number;
  fecha: string;
  contraparte: string | null;
  descripcion: string | null;
  duplicado_de: number | null;
  conciliacion: Conciliacion | null;
  /** El banco no dice a quién ("App Davivienda"): no se agrupa ni se recuerda */
  generico: boolean;
  grupo: Grupo;
  tipo?: Tipo | null;
  salida?: Salida | null;
  venta_bold?: string | null;
  persona?: { pagos: number; con_venta: number; cliente: string | null; cliente_id: string | null } | null;
}

export interface Resp {
  items: Mov[];
  dias: { dia: string; entra: number; sale: number; neto: number; n_entra: number; n_sale: number }[];
  totales: { entra: number; sale: number; neto: number; interno: number; por_revisar: number };
  ventas_sin_aviso: VentaLibre[];
  proveedores: string[];
  fuentes: string[];
  ultima_lectura: string | null;
}

export const BASE = '/v1/finance/movimientos-correo';
export const BOTON = 'rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50';
export const SI = `${BOTON} bg-[#187f77] text-white hover:bg-[#126059]`;
export const NO = `${BOTON} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`;
export const TEXTO = 'py-1 text-xs text-gray-600 underline hover:text-gray-900 disabled:opacity-50';
export const CATEGORIAS = ['Servicios', 'Arriendo', 'Nómina', 'Transporte', 'Insumos', 'Publicidad', 'Mantenimiento', 'Impuestos', 'Alimentos', 'Otros'];

export const suma = (ms: { monto: number }[]) => ms.reduce((a, m) => a + m.monto, 0);

/** Agrupa y deja primero lo que más plata mueve */
export function agrupar(ms: Mov[], clave: (m: Mov) => string): [string, Mov[]][] {
  const g = new Map<string, Mov[]>();
  for (const m of ms) {
    const k = clave(m);
    const ya = g.get(k);
    if (ya) ya.push(m);
    else g.set(k, [m]);
  }
  return [...g].sort((a, b) => suma(b[1]) - suma(a[1]));
}
