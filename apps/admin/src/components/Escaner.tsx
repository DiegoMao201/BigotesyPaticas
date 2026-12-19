'use client';
// Lector de códigos con la cámara del celular, el mismo de FerreCentral (Ferreinox).
// Usa el lector nativo del navegador cuando existe (Chrome en Android) y, si no (iPhone),
// el motor ZXing en WebAssembly servido desde este mismo dominio (public/vendor, lo copia
// scripts/copiar-wasm.mjs al compilar y verifica su huella).
import { Camera, Flashlight, FlashlightOff, SwitchCamera, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'itf', 'qr_code', 'data_matrix'];
let detectorListo: Promise<Detector> | null = null;

async function crearDetector(): Promise<Detector> {
  const Nativo = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (Nativo) {
    try {
      const soportados = await Nativo.getSupportedFormats();
      const usar = FORMATOS.filter((f) => soportados.includes(f));
      if (usar.includes('ean_13') && usar.includes('code_128')) return new Nativo({ formats: usar });
    } catch { /* se usa el respaldo */ }
  }
  const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
  prepareZXingModule({ overrides: { locateFile: (p: string, prefijo: string) => (p.endsWith('.wasm') ? '/vendor/zxing_reader.wasm' : prefijo + p) } });
  return new BarcodeDetector({ formats: FORMATOS as never }) as unknown as Detector;
}

/** El visor de la cámara. Llama a `alLeer` con cada código; el mismo código seguido se ignora 1,6 s. */
export function Escaner({ alLeer, alCerrar }: { alLeer: (codigo: string) => void; alCerrar: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [linterna, setLinterna] = useState<boolean | null>(null);
  const [trasera, setTrasera] = useState(true);
  const [leido, setLeido] = useState(false);
  const ultimo = useRef({ codigo: '', en: 0 });
  const callback = useRef(alLeer);
  callback.current = alLeer;
  const pista = useRef<MediaStreamTrack | null>(null);

  useEffect(() => {
    let vivo = true, flujo: MediaStream | null = null, timer = 0;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador no permite usar la cámara. Usa la pistola o el buscador.');
        flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: trasera ? 'environment' : 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (!vivo) { flujo.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = flujo; await v.play();
        pista.current = flujo.getVideoTracks()[0];
        const cap = (pista.current.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] };
        setLinterna(cap.torch ? false : null);
        if (cap.focusMode?.includes('continuous')) pista.current.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
        detectorListo ??= crearDetector();
        const detector = await detectorListo;
        const ciclo = async () => {
          if (!vivo) return;
          if (v.readyState >= 2) {
            try {
              const r = await detector.detect(v);
              const codigo = r[0]?.rawValue?.trim();
              const ahora = Date.now();
              // El mismo código seguido se ignora 1,6 s: así un producto no entra dos veces por accidente.
              if (codigo && (codigo !== ultimo.current.codigo || ahora - ultimo.current.en > 1600)) {
                ultimo.current = { codigo, en: ahora };
                setLeido(true); setTimeout(() => setLeido(false), 350);
                navigator.vibrate?.(60);
                callback.current(codigo);
              }
            } catch { /* cuadro ilegible */ }
          }
          timer = window.setTimeout(ciclo, 110);
        };
        ciclo();
      } catch (e) {
        detectorListo = null; // que el próximo intento vuelva a probar
        const n = (e as Error).name;
        setError(n === 'NotAllowedError' ? 'No hay permiso para la cámara. Actívalo en el candado de la barra de direcciones.' : n === 'NotFoundError' ? 'No se encontró cámara en este equipo.' : (e as Error).message || 'No se pudo abrir la cámara.');
      }
    })();
    return () => { vivo = false; clearTimeout(timer); flujo?.getTracks().forEach((t) => t.stop()); pista.current = null; };
  }, [trasera]);

  const alternarLinterna = async () => {
    if (!pista.current || linterna === null) return;
    try { await pista.current.applyConstraints({ advanced: [{ torch: !linterna } as MediaTrackConstraintSet] }); setLinterna(!linterna); } catch { setLinterna(null); }
  };

  if (error) {
    return (
      <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 flex items-center justify-between gap-3">
        <span>{error}</span>
        <button type="button" onClick={alCerrar} className="shrink-0 rounded-md border border-red-200 bg-white px-2 py-1 text-xs">Cerrar</button>
      </div>
    );
  }
  const boton = 'w-11 h-11 rounded-md bg-black/60 text-white grid place-items-center';
  return (
    <div className="relative w-full overflow-hidden rounded-xl bg-black aspect-[16/10] max-h-[38svh]">
      <video ref={video} playsInline muted aria-label="Cámara para leer códigos" className="w-full h-full object-cover block" />
      {/* La mira: lo de afuera se oscurece; al leer, destella verde */}
      <div aria-hidden className={`absolute inset-y-[24%] inset-x-[9%] rounded border-2 transition-colors duration-150 ${leido ? 'border-emerald-400 shadow-[0_0_0_999px_rgba(16,120,80,.45)]' : 'border-white/90 shadow-[0_0_0_999px_rgba(0,0,0,.34)]'}`}>
        <div className="absolute left-[4%] right-[4%] top-1/2 h-0.5 bg-brand-400 shadow-[0_0_14px] shadow-brand-400 animate-[barrido_1.5s_ease-in-out_infinite_alternate] motion-reduce:animate-none" />
      </div>
      <div className="absolute right-2 top-2 flex gap-2">
        {linterna !== null && (
          <button type="button" onClick={alternarLinterna} className={boton} aria-label={linterna ? 'Apagar linterna' : 'Encender linterna'}>
            {linterna ? <FlashlightOff className="w-5 h-5" /> : <Flashlight className="w-5 h-5" />}
          </button>
        )}
        <button type="button" onClick={() => setTrasera((t) => !t)} className={boton} aria-label="Cambiar de cámara"><SwitchCamera className="w-5 h-5" /></button>
        <button type="button" onClick={alCerrar} className={boton} aria-label="Cerrar cámara"><X className="w-5 h-5" /></button>
      </div>
    </div>
  );
}

/** Botón para abrir la cámara junto a un campo de pistola. */
export function BotonCamara({ abierta, onClick, className = '' }: { abierta: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={abierta}
      title={abierta ? 'Cerrar la cámara' : 'Leer con la cámara del celular'}
      className={`shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg border-2 px-3 text-sm font-medium transition-colors ${abierta ? 'border-brand-500 bg-brand-500 text-white' : 'border-brand-300 bg-brand-50/30 text-brand-700 hover:bg-brand-50'} ${className}`}
    >
      <Camera className="w-4 h-4" /> <span className="hidden sm:inline">{abierta ? 'Cerrar' : 'Cámara'}</span>
    </button>
  );
}
