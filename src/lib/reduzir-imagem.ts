/**
 * Reduz fotos no próprio celular antes de enviar (formulários públicos de cadastro).
 * Fotos de celular costumam ter de 3 a 15 MB; reduzidas para até 1600 px em JPEG,
 * ficam com algumas centenas de KB e continuam legíveis (documentos).
 * PDF e arquivos que não abrem como imagem voltam como vieram.
 * Também converte HEIC (iPhone) em JPEG quando o navegador consegue abrir.
 */
const ACEITOS = ["image/jpeg", "image/png", "image/webp"];

export async function prepararArquivo(f: File, lado = 1600, qualidade = 0.82): Promise<File> {
  const ehImagem = f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name);
  if (!ehImagem) return f;
  // Já é pequena e num formato aceito: não mexe.
  if (f.size <= 1.5 * 1024 * 1024 && ACEITOS.includes(f.type)) return f;
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * escala));
    const h = Math.max(1, Math.round(bmp.height * escala));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return f;
    ctx.fillStyle = "#fff"; // PNG com fundo transparente vira fundo branco
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", qualidade));
    if (!blob) return f;
    if (blob.size >= f.size && ACEITOS.includes(f.type)) return f;
    return new File([blob], `${f.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    return f;
  }
}
