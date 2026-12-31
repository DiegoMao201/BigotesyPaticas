'use client';

import { useEffect, useState } from 'react';
import { esAnioNuevo } from '@/lib/temporada';

/** Saludo de Año Nuevo en el inicio. Se quita solo el 16-ene-2027 (ver lib/temporada.ts). */
export function BannerAnioNuevo() {
  const [visible, setVisible] = useState(() => esAnioNuevo(new Date()));
  useEffect(() => setVisible(esAnioNuevo(new Date())), []);
  if (!visible) return null;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/tienda/feliz-2027-movil.webp"
      alt="¡Feliz Año 2027! Bigotes siempre estará para sus familias bigotonas y peluditas. Tres gatos y un perrito blanco de fiesta bajo los fuegos artificiales"
      width={1080}
      height={960}
      className="mx-auto h-auto w-full max-w-xl rounded-3xl shadow-sm"
    />
  );
}
