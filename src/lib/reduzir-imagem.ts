/**
 * Prepara o arquivo no próprio celular antes de enviar (formulários públicos de cadastro).
 *
 *  * Descobre o tipo pelo conteúdo do arquivo: alguns celulares e apps (WhatsApp,
 *    Drive, gerenciador de arquivos) entregam a imagem sem tipo, como "arquivo
 *    genérico" ou como "image/jpg"; sem isso o formulário recusava fotos boas.
 *  * Reduz fotos grandes: até 1600 px em JPEG ficam com algumas centenas de KB e
 *    continuam legíveis (documentos).
 *  * Converte HEIC (iPhone) e outros formatos de imagem em JPEG quando o
 *    navegador consegue abrir.
 *  * PDF volta como veio (só com o tipo certo).
 */
const ACEITOS = ["image/jpeg", "image/png", "image/webp"];

/** Tipo pelo começo do arquivo (assinatura), ou pela extensão do nome. */
async function tipoReal(f: File): Promise<string> {
  try {
    const b = new Uint8Array(await f.slice(0, 16).arrayBuffer());
    const txt = (i: number, n: number) => String.fromCharCode(...b.slice(i, i + n));
    if (txt(0, 4) === "%PDF") return "application/pdf";
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
    if (b[0] === 0x89 && txt(1, 3) === "PNG") return "image/png";
    if (txt(0, 4) === "RIFF" && txt(8, 4) === "WEBP") return "image/webp";
    if (txt(4, 4) === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(txt(8, 4))) return "image/heic";
    if (txt(4, 4) === "ftyp" && /^avi[fs]$/.test(txt(8, 4))) return "image/avif";
    if (txt(0, 3) === "GIF") return "image/gif";
    if (txt(0, 2) === "BM") return "image/bmp";
  } catch {
    // sem leitura: usa o nome
  }
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  const porExtensao: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    jfif: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    heic: "image/heic",
    heif: "image/heic",
  };
  return porExtensao[ext] ?? f.type;
}

function comTipo(f: File, tipo: string, ext: string) {
  if (f.type === tipo) return f;
  return new File([f], `${f.name.replace(/\.[^.]+$/, "") || "arquivo"}.${ext}`, { type: tipo, lastModified: f.lastModified });
}

export async function prepararArquivo(f: File, lado = 1600, qualidade = 0.82): Promise<File> {
  const tipo = await tipoReal(f);
  if (tipo === "application/pdf") return comTipo(f, "application/pdf", "pdf");
  const ehImagem = tipo.startsWith("image/");
  if (!ehImagem) return f;
  // Já é pequena e num formato aceito: só acerta o tipo.
  if (f.size <= 1.5 * 1024 * 1024 && ACEITOS.includes(tipo)) {
    return comTipo(f, tipo, tipo === "image/jpeg" ? "jpg" : tipo.split("/")[1]);
  }
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * escala));
    const h = Math.max(1, Math.round(bmp.height * escala));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("sem canvas");
    ctx.fillStyle = "#fff"; // PNG com fundo transparente vira fundo branco
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", qualidade));
    if (!blob) throw new Error("sem imagem");
    if (blob.size >= f.size && ACEITOS.includes(tipo)) return comTipo(f, tipo, tipo === "image/jpeg" ? "jpg" : tipo.split("/")[1]);
    return new File([blob], `${f.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    // O navegador não abriu a imagem: se já é de um tipo aceito, envia como está (com o tipo certo).
    return ACEITOS.includes(tipo) ? comTipo(f, tipo, tipo === "image/jpeg" ? "jpg" : tipo.split("/")[1]) : f;
  }
}
