import { timingSafeEqual } from 'node:crypto';
import { revalidatePath, revalidateTag } from 'next/cache';

function autorizado(auth: string | null) {
  const clave = process.env.REVALIDATE_TOKEN;
  if (!clave || !auth) return false; // sin clave configurada no entra nadie
  const a = Buffer.from(auth);
  const b = Buffer.from(`Bearer ${clave}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!autorizado(request.headers.get('authorization'))) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { path, paths, tag } = body as {
    path?: string;
    paths?: string[];
    tag?: string;
  };

  if (path) revalidatePath(path);
  if (paths && Array.isArray(paths)) {
    paths.filter(Boolean).forEach((p) => revalidatePath(p));
  }
  if (tag) revalidateTag(tag);

  return Response.json({
    revalidated: true,
    now: Date.now(),
    cleared: path ?? paths ?? tag ?? null,
  });
}
