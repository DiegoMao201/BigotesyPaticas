import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCOP(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatRelativeDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffDays = Math.floor((date.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'Hoy';
  if (diffDays === 1) return 'Mañana';
  if (diffDays === -1) return 'Ayer';
  if (diffDays > 0 && diffDays < 7) return `En ${diffDays} días`;
  if (diffDays < 0 && diffDays > -7) return `Hace ${Math.abs(diffDays)} días`;
  return formatDate(dateStr);
}

export function getSpeciesEmoji(species: string): string {
  const map: Record<string, string> = {
    perro: '🐶', dog: '🐶',
    gato: '🐱', cat: '🐱',
    conejo: '🐰', rabbit: '🐰',
    hamster: '🐹', conejillo: '🐹',
    ave: '🐦', bird: '🐦',
    pez: '🐟', fish: '🐟',
  };
  return map[species.toLowerCase()] ?? '🐾';
}

export const WHATSAPP_NUMBER = '573206876633';

/** WhatsApp a un número cualquiera de Colombia (el de quien publicó), no al de la tienda. */
export function whatsappA(telefono: string, message: string): string {
  const n = telefono.replace(/\D/g, '');
  return `https://wa.me/${n.startsWith('57') && n.length > 10 ? n : `57${n}`}?text=${encodeURIComponent(message)}`;
}

export function whatsappLink(message: string): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

/** A dónde volver después de entrar: solo rutas de este portal. `//x` y `/\\x` son otro sitio
 *  para el navegador, así que no pasan. */
export const rutaInterna = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/dashboard');
