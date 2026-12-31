'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { esAnioNuevo } from '@/lib/temporada';

/** Saludo de Año Nuevo en la portada. Se quita solo el 16-ene-2027 (ver lib/temporada.ts). */
export function BannerAnioNuevo() {
  // La página se regenera cada 10 min: el valor inicial sale en el HTML (sin salto de
  // diseño) y el efecto corrige si el HTML guardado quedó de otro día.
  const [visible, setVisible] = useState(() => esAnioNuevo(new Date()));
  useEffect(() => setVisible(esAnioNuevo(new Date())), []);
  if (!visible) return null;

  return (
    <section className="container-wide py-4 short:hidden" aria-label="Feliz Año 2027">
      <Link href="/categorias/todos" className="block overflow-hidden rounded-3xl shadow-warm">
        <picture>
          <source media="(min-width: 768px)" srcSet="/vitrina/feliz-2027-ancho.webp" width={1920} height={680} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/vitrina/feliz-2027-movil.webp"
            alt="¡Feliz Año 2027! Bigotes siempre estará para sus familias bigotonas y peluditas. Tres gatos y un perrito blanco de fiesta bajo los fuegos artificiales"
            width={1080}
            height={960}
            className="h-auto w-full"
          />
        </picture>
      </Link>
    </section>
  );
}
