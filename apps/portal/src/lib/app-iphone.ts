/**
 * El portal dentro de la app de iPhone (dic-2026). La app agrega `BigotesApp-iOS/x` al
 * navegador; con eso se sabe que hay barra inferior nativa, avisos de Apple y Face ID.
 * En la web y en la app de Android `enAppIphone()` es falso y nada de esto corre.
 */
import { useSyncExternalStore } from 'react';

type Puente = { postMessage: (m: Record<string, unknown>) => Promise<unknown> };

export const enAppIphone = () =>
  typeof navigator !== 'undefined' && navigator.userAgent.includes('BigotesApp-iOS/');

const nada = () => () => {};
/** Igual que `enAppIphone`, para pintar: falso en el servidor, así la hidratación coincide. */
export const useAppIphone = () => useSyncExternalStore(nada, enAppIphone, () => false);

export async function pedirAlIphone<T = null>(accion: string, datos: Record<string, unknown> = {}): Promise<T> {
  const puente = (window as unknown as { webkit?: { messageHandlers?: { bigotes?: Puente } } }).webkit?.messageHandlers?.bigotes;
  if (!puente) throw new Error('Esto solo funciona en la app de iPhone');
  return (await puente.postMessage({ accion, ...datos })) as T;
}
