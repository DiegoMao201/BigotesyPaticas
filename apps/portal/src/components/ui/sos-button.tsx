'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LifeBuoy } from 'lucide-react';
import { motion } from 'framer-motion';

export function SOSButton() {
  const pathname = usePathname();
  const active = /^\/(sos|adopcion|comunidad|pedido)/.test(pathname);
  // Dentro de SOS el botón sobra, y al confirmar el pedido tapaba los campos.
  if (active) return null;

  return (
    <Link
      href="/sos"
      aria-label="SOS — Reportar mascota perdida"
      className="flotante fixed bottom-[5.25rem] left-4 short:bottom-16 z-30"
    >
      {/* Pastilla compacta (27-dic-2026): antes era un círculo con una etiqueta debajo que
          tapaba el contenido; ahora ocupa lo mismo que Don Bigotes al otro lado. */}
      <motion.div
        whileTap={{ scale: 0.92 }}
        className="relative flex h-12 items-center gap-1.5 rounded-full pl-3 pr-4 text-white"
        style={{
          background: 'linear-gradient(135deg, #ff7a63, #e8433a)',
          boxShadow: '0 10px 24px rgba(232, 67, 58, 0.38)',
        }}
      >
        <LifeBuoy className="h-5 w-5" strokeWidth={2.4} />
        <span className="text-[13px] font-extrabold tracking-wider">SOS</span>
        {!active && (
          <span className="absolute -right-0.5 -top-0.5 flex h-3 w-3" aria-hidden>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ff7a63] opacity-70" />
            <span className="relative inline-flex h-3 w-3 rounded-full border-2 border-white bg-[#e8433a]" />
          </span>
        )}
      </motion.div>
    </Link>
  );
}
