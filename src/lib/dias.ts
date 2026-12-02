/**
 * Dias com transporte do aluno. No pedido de passe ficam como texto ("Seg, Ter, Qua"),
 * igual às planilhas antigas; no cadastro do aluno, como números (1 = segunda … 7 = domingo).
 */
export const DIAS_CURTOS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"] as const;

/** [1, 3, 5] → "Seg, Qua, Sex" */
export function textoDosDias(dias: number[]): string {
  return [...new Set(dias)]
    .filter((d) => d >= 1 && d <= 7)
    .sort((a, b) => a - b)
    .map((d) => DIAS_CURTOS[d - 1])
    .join(", ");
}

/** "Seg, Qua, sábado" → [1, 3, 6]; sem nenhum dia reconhecido → null (todos os dias). */
export function diasDoTexto(texto: string | null | undefined): number[] | null {
  const chave = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
  const dias = (texto ?? "")
    .split(",")
    .map((x) => x.trim().normalize("NFD").replace(/[̀-ͯ]/g, "").slice(0, 3).toLowerCase())
    .map((x) => chave.indexOf(x) + 1)
    .filter((d) => d > 0);
  const unicos = [...new Set(dias)].sort((a, b) => a - b);
  return unicos.length ? unicos : null;
}
