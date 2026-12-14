/** Foto grande de documento fica menor antes de enviar (lado maior até 1600 px, JPEG). PDF vai como está. */
export async function prepararArquivo(arquivo: File): Promise<Blob> {
  if (!arquivo.type.startsWith("image/")) return arquivo;
  const img = await createImageBitmap(arquivo).catch(() => null);
  if (!img) return arquivo;
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * escala);
  canvas.height = Math.round(img.height * escala);
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok) => canvas.toBlob((b) => ok(b ?? arquivo), "image/jpeg", 0.85));
}
