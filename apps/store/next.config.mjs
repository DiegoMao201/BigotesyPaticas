/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: { optimizePackageImports: ['lucide-react', 'framer-motion'] },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**.bigotesypaticas.com' },
      { protocol: 'https', hostname: 'cdn.bigotesypaticas.com' },
      { protocol: 'https', hostname: '**.digitaloceanspaces.com' },
      { protocol: 'https', hostname: 'catalogo-ferreinox.nyc3.cdn.digitaloceanspaces.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: '**.googleusercontent.com' },
    ],
  },
  async headers() {
    return [
      {
        // 24-oct-2026: HSTS. Le dice al navegador "a este dominio, siempre por HTTPS"
        // y corta el primer salto en http:// donde se puede interceptar. Todos los
        // subdominios (api, admin, mi, aliados, www) ya sirven HTTPS: por eso se
        // puede incluirlos. Sin 'preload' a propósito: esa lista es casi irreversible.
        source: '/:path*',
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
        ],
      },
      {
        // Iconos, manifest y demás estáticos servidos desde /public no cambian
        // de contenido sin un rename/redeploy — cache larga es segura.
        source: '/:path(icon-.*\\.png|apple-touch-icon\\.png|favicon\\.ico|icon\\.svg|site\\.webmanifest|opengraph-image\\.png)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },
  async redirects() {
    return [
      // www → non-www (301 permanente para que Google unifique autoridad SEO)
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.bigotesypaticas.com' }],
        destination: 'https://bigotesypaticas.com/:path*',
        permanent: true,
      },
      // /ofertas no existe — redirige a catálogo general
      { source: '/ofertas', destination: '/categorias/todos', permanent: true },
      // Nombres de categoría viejos, sin productos: a la que sí los tiene (1-ene-2027)
      ...Object.entries({ concentrado: 'alimento-seco', arena: 'higiene', arenas: 'higiene', aseo: 'higiene', medicamento: 'medicamentos', snack: 'snacks' })
        .map(([de, a]) => ({ source: `/categorias/${de}`, destination: `/categorias/${a}`, permanent: true })),
      // /legal/privacidad no existe — la página real es /politica-privacidad
      { source: '/legal/privacidad', destination: '/politica-privacidad', permanent: true },
      // /pet-shop-pereira era contenido casi duplicado de /pereira-dosquebradas-mascotas
      // (mismas marcas, mismo FAQ, sin enlaces internos) — Google lo marcaba como
      // canónica distinta / rastreada sin indexar. Se consolida en una sola página.
      { source: '/pet-shop-pereira', destination: '/pereira-dosquebradas-mascotas', permanent: true },
      // 21-nov-2026 (core update): tres landings peleaban «tienda de mascotas pereira» con
      // /pereira-dosquebradas-mascotas. La canónica del 7-nov no bastó (Google rotó 7 URL);
      // la redirección permanente le pasa toda la señal a una sola página.
      // domicilio-mascotas-pereira: 405 impresiones y 0 clics en 90 días, puesto 11.
      { source: '/landing/tienda-mascotas-risaralda', destination: '/pereira-dosquebradas-mascotas', permanent: true },
      { source: '/landing/mejor-tienda-mascotas-pereira', destination: '/pereira-dosquebradas-mascotas', permanent: true },
      { source: '/landing/domicilio-mascotas-pereira', destination: '/pereira-dosquebradas-mascotas', permanent: true },
      // Post Jul 2 publicado con producto inexistente en catálogo
      { source: '/producto/royal-canin-maxi-adult-15kg', destination: '/categorias/perros', permanent: false },
    ];
  },
  async rewrites() {
    const api = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000';
    return [{ source: '/api/v1/:path*', destination: `${api}/v1/:path*` }];
  },
};
export default nextConfig;
