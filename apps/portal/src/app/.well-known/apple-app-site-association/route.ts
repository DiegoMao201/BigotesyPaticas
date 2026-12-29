/** Une este dominio con la app de iPhone: los enlaces del portal se abren en la app. */
export const dynamic = 'force-dynamic';

export function GET() {
  const equipo = process.env.APPLE_TEAM_ID;
  if (!equipo) return new Response(null, { status: 404 });
  return Response.json({
    applinks: {
      details: [{
        appIDs: [`${equipo}.com.bigotesypaticas.app`],
        components: [{ '/': '/api/*', exclude: true }, { '/': '/_next/*', exclude: true }, { '/': '/*' }],
      }],
    },
  });
}
