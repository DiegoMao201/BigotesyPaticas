/**
 * La foto viaja de la tarjeta al detalle (31-dic-2026). La tarjeta anota de dónde sale y la hoja,
 * al abrir, lleva una copia hasta el sitio de su foto. Solo `transform`, 320 ms, y sin copia si la
 * persona pidió menos movimiento. Si algo falta (sin foto, sin tarjeta) la hoja solo sube.
 */
let salida: { caja: DOMRect; src: string } | null = null;

export function anotarSalida(boton: HTMLElement) {
  const img = boton.querySelector('img');
  if (!img?.complete || !img.currentSrc) { salida = null; return; }
  const r = img.getBoundingClientRect();
  const borde = parseFloat(getComputedStyle(img).paddingLeft) || 0;
  salida = { caja: new DOMRect(r.left + borde, r.top + borde, r.width - 2 * borde, r.height - 2 * borde), src: img.currentSrc };
}

/** Devuelve cómo cancelarlo. `hoja` puede estar todavía subiendo: se calcula su sitio final. */
export function volarFoto(hoja: HTMLElement | null, foto: HTMLElement | null): (() => void) | undefined {
  const de = salida;
  salida = null;
  if (!de || !hoja || !foto) return;
  // La miniatura ya está descargada: tapa el hueco mientras llega la foto grande.
  const grande = foto.querySelector('img');
  if (grande && !grande.complete) {
    foto.style.background = `url("${de.src}") center / contain no-repeat`;
    grande.addEventListener('load', () => { foto.style.background = ''; }, { once: true });
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const f = foto.getBoundingClientRect();
  const dentro = f.top - hoja.getBoundingClientRect().top;
  const arriba = () => window.innerHeight - hoja.offsetHeight + dentro;
  const copia = document.createElement('img');
  copia.src = de.src;
  copia.alt = '';
  Object.assign(copia.style, {
    position: 'fixed', zIndex: '62', left: `${f.left}px`, top: `${arriba()}px`, width: `${f.width}px`, height: `${f.height}px`,
    objectFit: 'contain', borderRadius: '16px', pointerEvents: 'none', transformOrigin: '0 0',
  });
  document.body.append(copia);
  foto.style.opacity = '0';
  // Si la descripción llega a mitad de camino la hoja crece y su foto sube: la copia la sigue.
  const crece = new ResizeObserver(() => { copia.style.top = `${arriba()}px`; });
  crece.observe(hoja);
  const fin = () => { crece.disconnect(); copia.remove(); foto.style.opacity = ''; };
  const viaje = copia.animate(
    [{ transform: `translate(${de.caja.left - f.left}px, ${de.caja.top - arriba()}px) scale(${de.caja.width / f.width})` }, { transform: 'none' }],
    { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
  viaje.onfinish = fin;
  return () => { viaje.cancel(); fin(); };
}
