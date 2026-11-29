'use client';

/** Abre el chat flotante de Don Bigotes (components/widgets/DonBigotes.tsx escucha el evento). */
export function AbrirDonBigotes() {
  return (
    <button
      onClick={() => window.dispatchEvent(new Event('abrir-don-bigotes'))}
      className="inline-flex items-center gap-2 rounded-full bg-[#f5a641] hover:bg-[#e8952c] text-white font-bold px-6 py-3 shadow-lg transition-colors"
    >
      🐾 Hablar con Don Bigotes
    </button>
  );
}
