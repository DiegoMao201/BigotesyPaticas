'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { useEffect, useState } from 'react';
import { origenVisita } from '@/lib/visitas';
import { PuenteIphone } from '@/components/portal/PuenteIphone';

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30 * 1000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  // Se anota de dónde se abrió antes de que el login se lleve el parámetro de la dirección.
  useEffect(() => {
    origenVisita();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <PuenteIphone />
      {/* A quien pidió «reducir movimiento» en su celular, todo aparece sin desplazarse. */}
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </QueryClientProvider>
  );
}
