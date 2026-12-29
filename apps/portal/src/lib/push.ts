/**
 * Avisos push al celular (8-nov-2026): llegan aunque la app esté cerrada.
 * En la app de Android (TWA) Chrome entrega la notificación a nombre de la app.
 */
import { enAppIphone, pedirAlIphone } from './app-iphone';

const BASE = '/api/v1/portal/notifications/push';
// App de iPhone: la dirección de avisos de ESTE celular en los servidores de Apple.
const CLAVE_APPLE = 'bp_avisos_apple';

const aBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export type EstadoPush = 'no-soportado' | 'bloqueado' | 'activo' | 'apagado';

export function pushSoportado() {
  if (enAppIphone()) return true;
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function estadoPush(): Promise<EstadoPush> {
  if (!pushSoportado()) return 'no-soportado';
  if (enAppIphone()) {
    const e = await pedirAlIphone<string>('avisos.estado');
    if (e === 'bloqueado') return 'bloqueado';
    return e === 'permitido' && localStorage.getItem(CLAVE_APPLE) ? 'activo' : 'apagado';
  }
  if (Notification.permission === 'denied') return 'bloqueado';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'activo' : 'apagado';
}

/** Pide a iOS el identificador de este celular y lo guarda en la cuenta. */
async function activarApple(): Promise<EstadoPush> {
  const r = await pedirAlIphone<{ estado: string; token?: string; pruebas: boolean }>('avisos.activar');
  if (r.estado === 'bloqueado') return 'bloqueado';
  if (!r.token) throw new Error('No pudimos activar los avisos. Revisa tu conexión e intenta de nuevo.');
  const endpoint = `https://api.${r.pruebas ? 'sandbox.' : ''}push.apple.com/3/device/${r.token}`;
  const anterior = localStorage.getItem(CLAVE_APPLE);
  if (anterior && anterior !== endpoint) await darDeBaja(anterior);
  await guardar({ endpoint, keys: {} });
  localStorage.setItem(CLAVE_APPLE, endpoint);
  return 'activo';
}

/** Apple puede cambiar el identificador: si los avisos están activos, se refresca al abrir. */
export async function renovarAvisosApple() {
  if (enAppIphone() && (await estadoPush()) === 'activo') await activarApple();
}

async function guardar(subscription: unknown) {
  const r = await fetch(`${BASE}/subscribe`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription, equipo: nombreEquipo() }),
  });
  if (!r.ok) throw new Error('No pudimos activar los avisos');
}

async function darDeBaja(endpoint: string) {
  await fetch(`${BASE}/unsubscribe`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});
}

function nombreEquipo() {
  const ua = navigator.userAgent;
  if (/Android/.test(ua)) return 'Android';
  if (/iPhone|iPad/.test(ua)) return 'iPhone';
  return 'Computador';
}

/** Pide permiso (si hace falta), suscribe este celular y lo registra en la API. */
export async function activarPush(): Promise<EstadoPush> {
  if (!pushSoportado()) return 'no-soportado';
  if (enAppIphone()) return activarApple();
  const permiso = await Notification.requestPermission();
  if (permiso !== 'granted') return permiso === 'denied' ? 'bloqueado' : 'apagado';
  const { public_key } = await fetch(`${BASE}/config`).then((r) => r.json());
  if (!public_key) throw new Error('Los avisos aún no están activos');
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(public_key) });
  await guardar(sub.toJSON());
  return 'activo';
}

export async function apagarPush() {
  if (enAppIphone()) {
    const mio = localStorage.getItem(CLAVE_APPLE);
    if (mio) await darDeBaja(mio);
    localStorage.removeItem(CLAVE_APPLE);
    return;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await darDeBaja(sub.endpoint);
  await sub.unsubscribe();
}

export async function probarPush() {
  const r = await fetch(`${BASE}/test`, { method: 'POST', credentials: 'include' });
  return (await r.json()) as { enviados: number };
}
