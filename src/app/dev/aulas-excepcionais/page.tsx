import { notFound } from "next/navigation";
import { EditorAulas } from "@/app/painel/aulas-excepcionais/editor-aulas";

/** Prévia local (dados fictícios) da página Aulas excepcionais. */
export default function PreviaAulas() {
  if (process.env.NODE_ENV === "production") notFound();
  const v = (id: string, cidade: "campos" | "itaperuna", nome: string, sentido: "ida" | "volta", hora_saida: string) => ({ id, cidade, nome, sentido, hora_saida });
  return (
    <main data-tema="semtransp" className="p-6">
      <EditorAulas
        ano={2027}
        anoAtual={2026}
        hoje="2027-02-10"
        feriados={{ "2027-05-01": "Dia do Trabalho" }}
        reservas={{ "2027-03-06": 4 }}
        liberacoes={[{ data: "2027-03-06", motivo: "Sábado letivo", viagens: ["1", "3"], para_todos: true }]}
        viagens={[
          v("1", "campos", "LINHA EXEMPLO MANHÃ", "ida", "05:30:00"),
          v("2", "campos", "LINHA EXEMPLO NOITE", "ida", "16:30:00"),
          v("3", "campos", "LINHA EXEMPLO MANHÃ", "volta", "12:00:00"),
          v("4", "itaperuna", "LINHA EXEMPLO", "ida", "06:00:00"),
          v("5", "itaperuna", "LINHA EXEMPLO", "volta", "18:30:00"),
        ]}
      />
    </main>
  );
}
