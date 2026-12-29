/**
 * Llaves de acceso (Face ID) en la app de iPhone. Va en este dominio y no en `mi.` porque las
 * llaves se crean para `bigotesypaticas.com` (PASSKEY_RP_ID en la API).
 */
export const dynamic = 'force-dynamic';

export function GET() {
  const equipo = process.env.APPLE_TEAM_ID;
  if (!equipo) return new Response(null, { status: 404 });
  return Response.json({ webcredentials: { apps: [`${equipo}.com.bigotesypaticas.app`] } });
}
