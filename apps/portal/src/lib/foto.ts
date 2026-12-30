/**
 * Deja la foto derecha y en máximo 1600 px antes de subirla (29-dic-2026). Las del celular
 * pasan fácil de 5 MB y la API las devolvía. Si el navegador no puede abrirla, va la original.
 */
export async function achicarFoto(file: File): Promise<File> {
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
    return blob ? new File([blob], 'foto.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}
