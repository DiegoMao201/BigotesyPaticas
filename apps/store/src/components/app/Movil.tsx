import Image from 'next/image';

/** Un iPhone con una pantalla real de la app (capturas de 590 × 1279 en /public/app). */
export function Movil({ src, alt, sizes, className = '', priority }: { src: string; alt: string; sizes: string; className?: string; priority?: boolean }) {
  // El borde se mide contra el ancho del propio celular (cqw), no del contenedor de afuera.
  return (
    <div className={`[container-type:inline-size] ${className}`}>
      <div className="rounded-[15.5cqw] bg-[#0b0f0e] p-[2.6cqw] shadow-[0_30px_60px_-12px_rgba(0,0,0,.55)] ring-1 ring-white/25">
        <Image src={src} alt={alt} width={590} height={1279} sizes={sizes} priority={priority} className="h-auto w-full rounded-[13cqw]" />
      </div>
    </div>
  );
}
