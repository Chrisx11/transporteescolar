import "server-only";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import type { Coluna, Linha } from "@/lib/relatorios";

const FORMATO: Partial<Record<NonNullable<Coluna["tipo"]>, string>> = {
  numero: "#,##0",
  decimal: "#,##0.0",
  perc: '0.0"%"',
  data: "dd/mm/yyyy",
};

/**
 * Monta a planilha (.xlsx) no padrão dos relatórios: título, linha de filtros,
 * cabeçalho azul congelado, filtro automático e linha de totais opcional.
 */
export async function respostaExcel({
  titulo,
  subtitulo,
  colunas,
  linhas,
  totais,
  arquivo,
}: {
  titulo: string;
  subtitulo: string;
  colunas: Coluna[];
  linhas: Linha[];
  totais?: Linha;
  arquivo: string;
}): Promise<NextResponse> {
  const livro = new ExcelJS.Workbook();
  livro.creator = "Transporte Universitário de Italva";
  livro.created = new Date();
  const folha = livro.addWorksheet(titulo.slice(0, 31), { views: [{ state: "frozen", ySplit: 4 }] });
  const n = colunas.length;

  folha.mergeCells(1, 1, 1, n);
  folha.getCell(1, 1).value = `${titulo} — Prefeitura de Italva`;
  folha.getCell(1, 1).font = { bold: true, size: 14, color: { argb: "FF1E3A8A" } };
  folha.mergeCells(2, 1, 2, n);
  folha.getCell(2, 1).value = subtitulo;
  folha.getCell(2, 1).font = { size: 10, color: { argb: "FF64748B" } };

  const cab = folha.getRow(4);
  colunas.forEach((c, i) => {
    const cel = cab.getCell(i + 1);
    cel.value = c.rotulo;
    cel.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cel.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
    cel.alignment = { vertical: "middle", wrapText: true };
    folha.getColumn(i + 1).width = c.largura ?? 14;
    if (c.tipo && FORMATO[c.tipo]) folha.getColumn(i + 1).numFmt = FORMATO[c.tipo]!;
  });
  cab.height = 30;

  const valor = (c: Coluna, v: string | number | null) => {
    if (v === null || v === undefined || v === "") return null;
    if (c.tipo === "data") return new Date(`${v}T12:00:00Z`);
    if (c.tipo && c.tipo !== "texto") return Number(v);
    return String(v);
  };
  linhas.forEach((l, i) => {
    const row = folha.getRow(5 + i);
    colunas.forEach((c, j) => (row.getCell(j + 1).value = valor(c, l[c.chave] ?? null)));
  });
  if (totais && linhas.length) {
    const row = folha.getRow(5 + linhas.length);
    colunas.forEach((c, j) => {
      if (totais[c.chave] !== undefined) row.getCell(j + 1).value = valor(c, totais[c.chave]);
    });
    row.font = { bold: true };
  }
  if (linhas.length) folha.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + linhas.length, column: n } };

  const buffer = await livro.xlsx.writeBuffer();
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${arquivo}"`,
      "Cache-Control": "no-store",
    },
  });
}
