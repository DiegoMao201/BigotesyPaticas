import type { Metadata } from 'next';
import { Search, ShoppingCart, Truck, Scissors, ShieldCheck, Clock } from 'lucide-react';
import { BreadcrumbSchema, FAQPageSchema } from '@/components/seo/JsonLd';
import { AbrirDonBigotes } from './AbrirDonBigotes';

/**
 * /don-bigotes (29-nov-2026): la página del asesor virtual, para que Google y los
 * buscadores con IA lo encuentren y lo citen. Solo lo que Don Bigotes HACE de verdad
 * (lo probado ese día): asesorar con el catálogo real, mostrar productos con precio,
 * cotizar el domicilio, tomar pedidos, apartar citas de peluquería y pasar al equipo.
 */

const BASE = 'https://bigotesypaticas.com';
const URL = `${BASE}/don-bigotes`;

export const metadata: Metadata = {
  title: { absolute: 'Don Bigotes: asesor virtual de mascotas · Bigotes y Paticas' },
  description:
    'Pregúntale a Don Bigotes qué comida, antipulgas o accesorio necesita tu perro o gato. Te muestra productos con precio real, cotiza el domicilio en Pereira y Dosquebradas, toma tu pedido y aparta tu cita de peluquería, a cualquier hora.',
  alternates: { canonical: URL },
  openGraph: {
    title: 'Don Bigotes · el asesor virtual de Bigotes y Paticas',
    description: 'Asesoría para tu perro o gato, precios reales y pedidos a domicilio en Pereira y Dosquebradas.',
    url: URL,
    images: [{ url: `${BASE}/don-bigotes.png`, width: 192, height: 192 }],
  },
};

const HACE = [
  { icono: Search, titulo: 'Encuentra el producto exacto', texto: 'Aunque no sepas el nombre: "la comida de la bolsa morada", "antipulgas para un gato de 4 kilos". Busca en el catálogo real de la tienda.' },
  { icono: ShoppingCart, titulo: 'Precios de hoy y al carrito', texto: 'Te muestra las opciones con foto y precio actualizado, y las agregas al carrito desde el mismo chat.' },
  { icono: Truck, titulo: 'Domicilio y pedido', texto: 'Cotiza el domicilio a tu dirección en Pereira y Dosquebradas y, si quieres, toma tu pedido ahí mismo.' },
  { icono: Scissors, titulo: 'Cita de peluquería', texto: 'Mira las horas libres de baño y peluquería y te aparta la cita. El equipo te la confirma por WhatsApp.' },
  { icono: Clock, titulo: 'A cualquier hora', texto: 'Responde en segundos, también de noche y los domingos. Los pedidos salen el siguiente día que abrimos.' },
  { icono: ShieldCheck, titulo: 'Con criterio y con equipo', texto: 'En salud te orienta y siempre te recomienda confirmar con tu veterinario. Cuando hace falta, te pasa con una persona del equipo.' },
];

const FAQS = [
  {
    pregunta: '¿Quién es Don Bigotes?',
    respuesta: 'Es el asesor virtual de Bigotes y Paticas, la tienda especializada para perros y gatos de Dosquebradas. Atiende el chat de bigotesypaticas.com y del portal de clientes, con el catálogo, los precios y el horario reales de la tienda.',
  },
  {
    pregunta: '¿Don Bigotes puede tomar mi pedido?',
    respuesta: 'Sí. Te ayuda a elegir, te calcula el domicilio y, con tu nombre, dirección y celular, crea el pedido. Puedes pagar contra entrega, con link de pago (tarjeta, PSE, Nequi o Daviplata) o por transferencia.',
  },
  {
    pregunta: '¿Don Bigotes reemplaza al veterinario?',
    respuesta: 'No. Te explica para qué sirve cada producto y te ayuda a elegir por especie y peso, pero la dosis, el tratamiento o cualquier procedimiento los debe confirmar tu médico veterinario. En una urgencia te dirá que vayas de inmediato a uno.',
  },
  {
    pregunta: '¿Puedo hablar con una persona?',
    respuesta: 'Sí. Don Bigotes le pasa la conversación al equipo cuando hace falta, y también puedes escribirnos por WhatsApp al 320 687 6633.',
  },
  {
    pregunta: '¿Hasta dónde llega el domicilio?',
    respuesta: 'Pereira y Dosquebradas, gratis en compras desde $30.000. Para otras ciudades de Colombia el envío se hace por transportadora.',
  },
];

export default function DonBigotesPage() {
  return (
    <>
      <BreadcrumbSchema items={[{ name: 'Inicio', url: BASE }, { name: 'Don Bigotes', url: URL }]} />
      <FAQPageSchema faqs={FAQS} />
      <section className="container mx-auto px-4 py-12 md:py-16">
        <div className="grid md:grid-cols-[auto_1fr] gap-8 items-center max-w-4xl mx-auto">
          <div className="mx-auto h-40 w-40 md:h-52 md:w-52 rounded-full bg-white ring-4 ring-[#f5a641] shadow-xl overflow-hidden flex items-center justify-center">
            <picture>
              <source srcSet="/don-bigotes.png" media="(prefers-reduced-motion: reduce)" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/don-bigotes.webp" alt="Don Bigotes, el gatico asesor de Bigotes y Paticas" width={192} height={192} className="h-full w-full object-contain" />
            </picture>
          </div>
          <div className="text-center md:text-left space-y-4">
            <p className="text-sm font-semibold text-[#187f77] uppercase tracking-wide">Asesor virtual · Bigotes y Paticas</p>
            <h1 className="text-3xl md:text-5xl font-bold text-[#0d4a45] leading-tight">Pregúntale a Don Bigotes</h1>
            <p className="text-lg text-gray-600">
              El asesor de la tienda para tu perro o gato: encuentra el producto exacto, te dice el precio de hoy,
              cotiza el domicilio en Pereira y Dosquebradas y toma tu pedido, a cualquier hora.
            </p>
            <AbrirDonBigotes />
          </div>
        </div>
      </section>

      <section className="container mx-auto px-4 pb-12">
        <h2 className="text-2xl font-bold text-[#0d4a45] text-center mb-8">Lo que hace por ti</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-5xl mx-auto">
          {HACE.map(({ icono: I, titulo, texto }) => (
            <div key={titulo} className="rounded-2xl bg-white p-5 shadow-sm border border-gray-100">
              <I className="h-6 w-6 text-[#f5a641] mb-3" />
              <h3 className="font-bold text-gray-800">{titulo}</h3>
              <p className="text-sm text-gray-600 mt-1">{texto}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container mx-auto px-4 pb-16 max-w-3xl">
        <h2 className="text-2xl font-bold text-[#0d4a45] mb-6">Preguntas frecuentes</h2>
        <div className="space-y-3">
          {FAQS.map((f) => (
            <details key={f.pregunta} className="rounded-xl bg-white p-4 shadow-sm border border-gray-100">
              <summary className="font-semibold text-gray-800 cursor-pointer">{f.pregunta}</summary>
              <p className="text-sm text-gray-600 mt-2">{f.respuesta}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
