'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Fingerprint, Loader2, ScanFace } from 'lucide-react';
import { toast } from 'sonner';
import { apple, entrarConPasskey, google, passkeysDisponibles, type ConfigAcceso, type CredencialApple } from '@/lib/passkeys';
import type { LoginResponse } from '@/lib/api';
import { enAppIphone, pedirAlIphone, useAppIphone } from '@/lib/app-iphone';

type Respuesta = Omit<LoginResponse, 'status'> & { status: string; link_token?: string; email?: string };


/**
 * Botones de acceso sin escribir nada (8-nov-2026): huella/Face ID y Google.
 * El de Google solo aparece cuando la API tiene un client ID configurado; el de huella,
 * solo si el celular la soporta. La primera vez con Google se pide la cédula y el
 * teléfono para unir la cuenta (`linkRequerido`).
 */
export function AccesoRapido({
  onLogin,
  onLinkRequerido,
}: {
  onLogin: (r: LoginResponse) => void;
  onLinkRequerido: (token: string, con: 'Google' | 'Apple') => void;
}) {
  const [huella, setHuella] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [googleId, setGoogleId] = useState<string | null>(null);
  const iphone = useAppIphone();
  const [nativo, setNativo] = useState<ConfigAcceso | null>(null);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    passkeysDisponibles().then(setHuella);
    google.config().then((c) => {
      // En el iPhone, Apple y Google se abren con sus hojas nativas, no con el botón web.
      if (enAppIphone()) setNativo(c);
      else setGoogleId(c.client_id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!googleId || !caja.current) return;
    const pintar = () => {
      (window as any).google?.accounts.id.initialize({
        client_id: googleId,
        callback: async ({ credential }: { credential: string }) => {
          try {
            const r = await google.login<Respuesta>(credential);
            if (r.status === 'link_required' && r.link_token) onLinkRequerido(r.link_token, 'Google');
            else onLogin(r as LoginResponse);
          } catch (e) {
            toast.error((e as Error).message);
          }
        },
        ux_mode: 'popup',
        use_fedcm_for_prompt: true,
      });
      (window as any).google?.accounts.id.renderButton(caja.current, {
        theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', locale: 'es', width: caja.current!.offsetWidth || 320,
      });
    };
    if ((window as any).google?.accounts) return pintar();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = pintar;
    document.head.appendChild(s);
  }, [googleId, onLogin, onLinkRequerido]);

  async function conHuella() {
    setCargando(true);
    try {
      onLogin(await entrarConPasskey<LoginResponse>());
    } catch (e) {
      const m = (e as Error).message || '';
      if (!/abort|cancel|NotAllowed/i.test(m + (e as Error).name)) toast.error(m || 'No pudimos verificar tu huella');
    } finally {
      setCargando(false);
    }
  }

  async function conNativo(con: 'Google' | 'Apple') {
    setCargando(true);
    try {
      let r: Respuesta;
      if (con === 'Apple') {
        const c = await pedirAlIphone<CredencialApple | null>('entrar.apple');
        if (!c) return;   // canceló
        r = await apple.login<Respuesta>(c);
      } else {
        const credential = await pedirAlIphone<string | null>('entrar.google', { cliente: nativo?.ios_client_id });
        if (!credential) return;
        r = await google.login<Respuesta>(credential);
      }
      if (r.status === 'link_required' && r.link_token) onLinkRequerido(r.link_token, con);
      else onLogin(r as LoginResponse);
    } catch (e) {
      toast.error((e as Error).message || `No pudimos entrar con ${con}`);
    } finally {
      setCargando(false);
    }
  }

  if (iphone) {
    if (!huella && !nativo?.apple) return null;
    const pildora = 'flex h-[50px] items-center justify-center gap-2.5 rounded-full text-[16px] font-semibold disabled:opacity-60';
    return (
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-3 text-xs text-gray-400">
          <span className="h-px flex-1 bg-gray-100" /> o entra sin escribir <span className="h-px flex-1 bg-gray-100" />
        </div>
        {huella && (
          <motion.button type="button" whileTap={{ scale: 0.97 }} onClick={conHuella} disabled={cargando} className={`${pildora} bg-primary-50 text-primary-700`}>
            <ScanFace className="h-5 w-5" /> Entrar con Face ID
          </motion.button>
        )}
        {nativo?.apple && (
          <motion.button type="button" whileTap={{ scale: 0.97 }} onClick={() => conNativo('Apple')} disabled={cargando} className={`${pildora} bg-black text-white`}>
            <svg viewBox="0 0 24 24" className="-mt-0.5 h-5 w-5" fill="currentColor" aria-hidden="true"><path d="M17.05 12.54c-.03-2.85 2.33-4.22 2.43-4.29-1.32-1.94-3.38-2.2-4.12-2.23-1.75-.18-3.42 1.03-4.31 1.03-.89 0-2.26-1-3.71-.98-1.91.03-3.67 1.11-4.65 2.82-1.98 3.44-.51 8.53 1.42 11.32.95 1.37 2.07 2.9 3.55 2.85 1.43-.06 1.96-.92 3.69-.92 1.72 0 2.21.92 3.71.89 1.53-.03 2.5-1.39 3.44-2.77 1.08-1.59 1.53-3.13 1.55-3.21-.03-.01-2.98-1.14-3-4.51ZM14.22 4.17c.78-.95 1.31-2.27 1.17-3.58-1.13.05-2.49.75-3.3 1.7-.72.84-1.36 2.18-1.19 3.47 1.26.1 2.54-.64 3.32-1.59Z" /></svg>
            Continuar con Apple
          </motion.button>
        )}
        {nativo?.apple && nativo.ios_client_id && (
          <motion.button type="button" whileTap={{ scale: 0.97 }} onClick={() => conNativo('Google')} disabled={cargando} className={`${pildora} border border-[#747775] bg-white text-[#1f1f1f]`}>
            <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" /><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" /></svg>
            Continuar con Google
          </motion.button>
        )}
      </div>
    );
  }

  if (!huella && !googleId) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3 text-xs text-gray-400">
        <span className="h-px flex-1 bg-gray-100" /> o entra sin escribir <span className="h-px flex-1 bg-gray-100" />
      </div>
      {huella && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={conHuella}
          disabled={cargando}
          className="flex h-12 items-center justify-center gap-2 rounded-full border-2 border-gray-900 text-sm font-bold text-gray-900"
        >
          {cargando ? <Loader2 className="h-5 w-5 animate-spin" /> : <Fingerprint className="h-5 w-5" />}
          Entrar con huella o Face ID
        </motion.button>
      )}
      {googleId && <div ref={caja} className="flex min-h-[44px] justify-center" />}
    </div>
  );
}
