/**
 * /resena → la página de reseña de la ficha de Google (21-dic-2026).
 *
 * El WhatsApp de cada venta lleva el enlace para reseñar. Con g.page directo, WhatsApp
 * armaba una vista previa vacía ("g.page", sin imagen) que se veía poco confiable.
 * Este puente responde 200 con título, descripción y el ícono de la marca (cuadrado:
 * WhatsApp lo muestra pequeño, como un favicon) y luego lleva a la persona a Google.
 * No es un 302 a propósito: WhatsApp seguiría la redirección y volvería la vista fea.
 */
const DESTINO = 'https://g.page/r/CfL67OgLB-10EBM/review';
const BASE = 'https://bigotesypaticas.com';

export const dynamic = 'force-static';

export function GET() {
  const titulo = 'Califica tu experiencia en Bigotes y Paticas ⭐';
  const desc = 'Tu opinión en Google ayuda a más familias de Pereira y Dosquebradas a encontrarnos. Te toma un minuto.';
  const html = `<!DOCTYPE html>
<html lang="es"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title>
<meta name="description" content="${desc}">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="${BASE}/icon-32.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bigotes y Paticas">
<meta property="og:title" content="${titulo}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${BASE}/resena">
<meta property="og:image" content="${BASE}/icono-resena.png">
<meta property="og:image:width" content="512">
<meta property="og:image:height" content="512">
<meta property="og:image:alt" content="Bigotes y Paticas">
<meta name="twitter:card" content="summary">
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#f6faf9;color:#0d4a45;text-align:center}
main{padding:32px 24px;max-width:360px}
img{width:96px;height:96px;border-radius:24px;box-shadow:0 8px 24px rgba(13,74,69,.18)}
h1{font-size:20px;margin:20px 0 8px}
p{margin:0 0 24px;color:#3d5f5b;line-height:1.45}
a{display:inline-block;background:#0F7E77;color:#fff;text-decoration:none;font-weight:700;padding:14px 24px;border-radius:14px}
</style>
</head><body><main>
<img src="/icono-resena.png" alt="Bigotes y Paticas">
<h1>Gracias por calificarnos ⭐</h1>
<p>Te estamos llevando a Google para que escribas tu reseña…</p>
<a href="${DESTINO}">Escribir mi reseña</a>
</main>
<script>setTimeout(function(){location.replace(${JSON.stringify(DESTINO)})},400)</script>
</body></html>`;
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}
