import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Política de Privacidad',
  description: 'Política de tratamiento de datos personales de Bigotes y Paticas (web y app), conforme a la Ley 1581 de 2012.',
  alternates: { canonical: 'https://bigotesypaticas.com/politica-privacidad' },
};

const H2 = ({ children }: { children: React.ReactNode }) => (
  <h2 className="text-xl font-bold text-gray-900 mb-3">{children}</h2>
);
const correo = (
  <a href="mailto:bigotesypaticasdosquebradas@gmail.com" className="text-teal-600 hover:underline">
    bigotesypaticasdosquebradas@gmail.com
  </a>
);

// Se regenera cada hora: así Cloudflare nunca guarda esta página un año entero (27-dic-2026,
// tras quedar sirviendo HTML viejo que pedía archivos ya borrados).
export const revalidate = 3600;

/**
 * Versión 5 (29-dic-2026): registro propio de uso de la app (días y número de pantallas).
 * Versión 4 (28-dic-2026): se dice completo lo que se envía a Meta (registro y pedido,
 * datos de contacto cifrados) y el plazo de conservación de las facturas (10 años).
 * Versión 3 (27-dic-2026): chat Don Bigotes (Anthropic como encargado, 12 meses de
 * conservación), ubicación general redondeada vs. ubicación de una publicación, reglas,
 * reportes y bloqueos de la comunidad.
 * Versión 2 (8-nov-2026): app de Android, ubicación, huella, Google, Bold y eliminación de cuenta.
 */

export default function PoliticaPrivacidadPage() {
  return (
    <div className="container-tight py-16 max-w-3xl">
      <h1 className="text-3xl font-display font-bold mb-2">Política de Tratamiento de Datos Personales</h1>
      <p className="text-muted-foreground text-sm mb-8">Versión 6 · vigente desde el 31 de diciembre de 2026 · aplica a bigotesypaticas.com, mi.bigotesypaticas.com y la app Bigotes y Paticas</p>

      <div className="prose prose-sm max-w-none space-y-6 text-gray-700 leading-relaxed">
        <section>
          <H2>1. Responsable del tratamiento</H2>
          <p>
            <strong>Diego Mauricio García Rengifo</strong>, persona natural, C.C. 1088266407, NIT <strong>1088266407-7</strong>,
            propietario del establecimiento de comercio <strong>Bigotes y Paticas</strong> (matrícula mercantil 68875,
            Cámara de Comercio de Dosquebradas). Régimen ordinario, no responsable de IVA.<br />
            Dirección: Cl. 15 #3A-07, C.C. Samara Plaza, Local 2, Dosquebradas, Risaralda, Colombia.<br />
            Contacto: {correo} · WhatsApp +57 320 687 6633 · lunes a sábado de 10:00 a 19:00.
          </p>
        </section>

        <section>
          <H2>2. Qué datos recogemos y para qué</H2>
          <ul className="list-disc pl-5 space-y-2">
            <li><strong>Cédula, nombre, teléfono, correo y dirección:</strong> identificarte, entregar tus pedidos, facturar y atenderte.</li>
            <li><strong>Datos de tus mascotas</strong> (nombre, especie, raza, fotos, vacunas e historial): carnet digital, recordatorios y citas de peluquería.</li>
            <li><strong>Pedidos, pagos, puntos y reseñas:</strong> procesar compras, el programa de puntos y mejorar el servicio.</li>
            <li><strong>Favoritos:</strong> los productos que guardas con el corazón. En la web quedan solo en tu navegador; si los guardas en tu cuenta, los usamos para mostrártelos, para saber qué productos traer y, solo si lo activas, para avisarte cuando uno vuelve o baja de precio. Se borran al eliminar tu cuenta.</li>
            <li><strong>Ubicación general, solo si la autorizas:</strong> avisarte de mascotas perdidas cerca de ti. Se pide con la app abierta, nunca en segundo plano. Guardamos solo una ubicación redondeada (a cerca de 1 km), nunca la exacta, y nunca se muestra a otros clientes. Puedes quitar el permiso cuando quieras desde tu celular.</li>
            <li><strong>Ubicación de una publicación:</strong> cuando reportas una mascota perdida, un animal encontrado, das uno en adopción o avisas que viste una mascota perdida, la ubicación que envías con ese reporte (por ejemplo, dónde se vio por última vez) se guarda exacta y se muestra en esa publicación, para que la comunidad sepa dónde buscar. No se usa para nada más.</li>
            <li><strong>Cuenta de Google</strong> (nombre, correo e identificador), si eliges entrar con Google: iniciar sesión.</li>
            <li><strong>Cuenta de Apple</strong> (identificador y, si los compartes, nombre y correo), si eliges entrar con Apple en la app de iPhone: iniciar sesión. Si ocultas tu correo, no guardamos la dirección temporal que da Apple.</li>
            <li><strong>Huella o Face ID (llave de acceso):</strong> iniciar sesión. Tu huella o tu cara <strong>nunca salen de tu celular</strong>; solo guardamos una llave pública que no permite reconstruirlas.</li>
            <li><strong>Mensajes del chat con Don Bigotes</strong> (nuestro asistente en la web y en la app): responder tus preguntas y ayudarte con pedidos. Las respuestas las genera un sistema de inteligencia artificial y una persona de la tienda puede leer la conversación y responderte. Si escribes desde tu cuenta, el asistente usa tu nombre, tus mascotas y tus compras para atenderte; no le enviamos tu cédula ni tu dirección. No escribas en el chat datos de tarjetas ni contraseñas.</li>
            <li><strong>Publicaciones de la comunidad</strong> (mascotas perdidas, animales encontrados, adopción, avistamientos y comentarios): lo que publiques, con el teléfono de contacto que pongas, lo verán otras personas en la web y en la app. Antes de publicar aceptas las <Link href="/terminos#reglas-comunidad" className="text-teal-600 hover:underline">reglas de la comunidad</Link> y guardamos la fecha en que las aceptaste.</li>
            <li><strong>Reportes y bloqueos:</strong> si reportas una publicación guardamos el motivo y, si no tienes cuenta, solo una huella cifrada de tu conexión (no tu dirección IP) para que un mismo reporte no se cuente dos veces. Quien publicó nunca sabe quién lo reportó. Si bloqueas a alguien, guardamos ese bloqueo para no mostrarte lo que publica.</li>
            <li><strong>Datos de uso</strong> (páginas vistas, dispositivo, cookies): medir la web y la app con Google Analytics (en la web) y el píxel de Meta (en la web y en la app), para saber qué funciona y medir nuestra publicidad. <strong>En la app de iPhone no usamos el píxel de Meta ni Google Analytics.</strong> Además, cuando entras con tu cuenta guardamos nosotros mismos qué días abriste la app o el portal y cuántas pantallas viste (no cuáles ni qué buscaste), para saber si la app se usa y mejorarla; ese registro no se comparte con nadie y se borra al eliminar tu cuenta.</li>
          </ul>
          <p className="mt-3">
            <strong>No pedimos ni guardamos los datos de tu tarjeta.</strong> Los pagos en línea los procesa Bold; nosotros solo recibimos la confirmación del pago.
            No tratamos datos sensibles ni datos de menores de edad: la app es para mayores de 18 años.
          </p>
        </section>

        <section>
          <H2>3. Con quién compartimos datos</H2>
          <p>Solo con quienes nos ayudan a prestar el servicio (encargados), y únicamente lo necesario:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Bold</strong> — pagos en línea (Colombia).</li>
            <li><strong>Hetzner</strong> (Alemania) — servidores donde vive la base de datos.</li>
            <li><strong>DigitalOcean</strong> (Estados Unidos) — almacenamiento de imágenes.</li>
            <li><strong>Cloudflare</strong> — entrega segura y rápida de la web.</li>
            <li><strong>Google</strong> — inicio de sesión con Google, analítica de la web y envío de correos.</li>
            <li><strong>Meta</strong> — medición de publicidad y atención por WhatsApp. Además del píxel, cuando te registras o haces un pedido en el portal o en la app le enviamos a Meta tu correo, tu teléfono, tu primer nombre y un identificador de cliente, todos cifrados (SHA-256), junto con el producto, la cantidad y el valor del pedido. Sirve para medir nuestra publicidad; no le enviamos tu cédula, tu dirección ni los datos de tus mascotas. Si te registras o pides desde la app de iPhone, no le enviamos nada de esto.</li>
            <li><strong>Apple</strong> — inicio de sesión con Apple y entrega de los avisos en la app de iPhone, si los activas: recibe el identificador de tu celular y el texto del aviso.</li>
            <li><strong>Anthropic</strong> (Estados Unidos) — procesa los mensajes del chat Don Bigotes, con tu nombre, tus mascotas y tus compras, para generar las respuestas. En la app de iPhone te pedimos permiso antes del primer mensaje.</li>
            <li><strong>Transportadoras</strong> — solo para envíos fuera de Pereira y Dosquebradas.</li>
            <li>Autoridades, cuando la ley lo exija.</li>
          </ul>
          <p className="mt-3">
            Algunos de estos proveedores están fuera de Colombia, por lo que tus datos pueden almacenarse en el exterior
            (transferencia o transmisión internacional). Al aceptar esta política lo autorizas, y exigimos a esos proveedores
            medidas de seguridad adecuadas. <strong>No vendemos ni alquilamos tus datos.</strong>
          </p>
        </section>

        <section>
          <H2>4. Tus derechos (Ley 1581 de 2012 y Decreto 1377 de 2013)</H2>
          <ul className="list-disc pl-5 space-y-1">
            <li>Conocer, actualizar y rectificar tus datos.</li>
            <li>Pedir prueba de la autorización que nos diste.</li>
            <li>Saber cómo hemos usado tus datos.</li>
            <li>Revocar la autorización y pedir que borremos tus datos, cuando no exista un deber legal de conservarlos.</li>
            <li>Presentar quejas ante la Superintendencia de Industria y Comercio (SIC), después de haber acudido a nosotros.</li>
            <li>Acceder gratis a tus datos.</li>
          </ul>
          <p className="mt-3">
            Escríbenos a {correo} con el asunto &quot;Protección de datos&quot; o por WhatsApp. Las <strong>consultas</strong> se responden
            en máximo 10 días hábiles y los <strong>reclamos</strong> en máximo 15 días hábiles, como manda la ley.
          </p>
        </section>

        <section>
          <H2>5. Eliminar tu cuenta</H2>
          <p>
            Desde la app (<strong>Perfil → Eliminar mi cuenta</strong>) o en{' '}
            <Link href="/eliminar-cuenta" className="text-teal-600 hover:underline">bigotesypaticas.com/eliminar-cuenta</Link>.
            La cuenta se cierra de inmediato y no se puede volver a entrar con ella. En máximo 15 días hábiles borramos tus datos
            personales, tus mascotas, tu ubicación, tus llaves de acceso y tus puntos; tu chat con Don Bigotes se borra en ese mismo momento. Las facturas y los registros contables de
            tus compras se conservan 10 años, que es lo que exige la ley comercial (Ley 962 de 2005, artículo 28), y después se eliminan.
          </p>
        </section>

        <section>
          <H2>6. Seguridad</H2>
          <p>
            Todo viaja cifrado (HTTPS). La sesión usa cookies seguras que otro sitio no puede leer. Puedes entrar con huella o
            Face ID. Solo el personal que lo necesita accede a los datos. Si ocurre un incidente de seguridad que afecte tus datos,
            lo informaremos a la SIC y a los afectados como exige la ley.
          </p>
        </section>

        <section>
          <H2>7. Cookies</H2>
          <p>
            Usamos cookies propias para mantener tu sesión y tu carrito, y cookies de Google Analytics y Meta para medición.
            Puedes borrarlas o bloquearlas desde tu navegador; la sesión y el carrito dejarían de recordarse.
          </p>
        </section>

        <section>
          <H2>8. Tiempo de conservación</H2>
          <p>
            Guardamos tus datos mientras tengas cuenta o una relación comercial con nosotros, y después solo lo que la ley
            obliga a conservar: las facturas y los registros contables, durante 10 años (Ley 962 de 2005, artículo 28). Los mensajes del chat con Don Bigotes se borran solos a los
            12 meses. Las publicaciones resueltas (la mascota apareció o fue adoptada) dejan de mostrarse 30 días después.
          </p>
        </section>

        <section>
          <H2>9. Cambios a esta política</H2>
          <p>
            Si la cambiamos, publicamos la nueva versión aquí con su fecha y te avisamos en la app o por correo antes de que rija.
          </p>
        </section>
      </div>

      <div className="mt-10 pt-6 border-t border-border flex flex-wrap gap-4 text-sm text-muted-foreground">
        <Link href="/terminos" className="hover:text-brand">Términos y Condiciones</Link>
        <Link href="/devoluciones" className="hover:text-brand">Devoluciones y retracto</Link>
        <Link href="/eliminar-cuenta" className="hover:text-brand">Eliminar mi cuenta</Link>
        <Link href="/contacto" className="hover:text-brand">Contacto</Link>
      </div>
    </div>
  );
}
