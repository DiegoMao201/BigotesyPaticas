/** Las categorías de la tienda, con su nombre para la gente y su foto (1-ene-2027). */
export const NOMBRE_CATEGORIA: Record<string, string> = {
  'alimento-seco': 'Concentrado',
  'alimento-humedo': 'Comida húmeda',
  snacks: 'Snacks',
  'higiene-y-cuidado': 'Arena y aseo',
  medicamentos: 'Medicamentos',
  'alimento-medicado': 'Dietas veterinarias',
  accesorios: 'Accesorios',
  juguetes: 'Juguetes',
  'alimento-natural': 'Comida natural',
  'otras-mascotas': 'Otras mascotas',
};

/** Fotos de estudio propias: una foto de producto hacía creer que la categoría era esa marca. */
export function dibujo(slug: string, petType?: string | null) {
  const quien = slug !== 'otras-mascotas' && (petType === 'dog' || petType === 'cat') ? petType : 'both';
  return `/categorias-dibujos/${slug}-${quien}.webp?v=2`;
}

export const paraEspecie = (petType?: string | null) =>
  petType === 'dog' ? 'para perros' : petType === 'cat' ? 'para gatos' : '';
