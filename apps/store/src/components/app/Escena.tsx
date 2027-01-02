import Image from 'next/image';
import { Movil } from './Movil';

const ALT = 'Inicio de la app con «Pide lo de siempre» y el botón Pedir ahora';

/** El perro y el gato mirando el celular. En vertical, ellos quedan DELANTE del teléfono. */
export function Escena({ priority }: { priority?: boolean }) {
  return (
    <>
      <div className="relative mx-auto aspect-[39/62] w-full max-w-[520px] overflow-hidden md:hidden">
        <Image src="/app/fondo-alto.webp" alt="" width={896} height={1120} priority={priority} sizes="100vw" className="escena-alta absolute inset-x-0 bottom-0 h-auto w-full" />
        <Movil src="/app/inicio.webp" alt={ALT} priority={priority} sizes="60vw" className="absolute left-1/2 top-[3%] w-[60%] -translate-x-1/2" />
        <Image src="/app/fondo-alto-corte.webp" alt="Un golden retriever y un gato atigrado" width={896} height={1120} priority={priority} sizes="100vw" className="absolute inset-x-0 bottom-0 h-auto w-full" />
      </div>
      <div className="relative mx-auto hidden aspect-[1344/704] w-full max-w-[1500px] overflow-hidden md:block">
        <Image src="/app/fondo-ancho.webp" alt="Un golden retriever y un gato atigrado miran la app" fill priority={priority} sizes="(max-width: 1500px) 100vw, 1500px" className="escena-ancha object-cover" />
        <Movil src="/app/inicio.webp" alt={ALT} priority={priority} sizes="30vw" className="absolute left-1/2 top-[5%] w-[28%] -translate-x-1/2" />
      </div>
    </>
  );
}
