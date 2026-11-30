import { notFound } from "next/navigation";
import { Activity, Bus, UsersRound } from "lucide-react";
import { Botao, Estatistica, Marca, Selo } from "@/components/ui";

const TEMAS = [
  { tema: undefined, nome: "Aluno" },
  { tema: "motorista", nome: "Motorista" },
  { tema: "semeduc", nome: "SEMEDUC" },
  { tema: "semtransp", nome: "SEMTRANSP" },
  { tema: "admin", nome: "Administração" },
];

/** Prévia das cores de cada área (só no servidor local; 404 em produção). */
export default function PreviaTemas() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="grid gap-4 p-4 md:grid-cols-5">
      {TEMAS.map((t) => (
        <section key={t.nome} data-tema={t.tema} className="overflow-hidden rounded-2xl bg-white shadow-elevada">
          <div className="flex h-40 flex-col gap-1 bg-gradient-to-b from-azul-900 via-azul-950 to-[var(--tema-fundo)] p-3 text-sm text-white">
            <div className="mb-2 flex items-center gap-2">
              <Marca className="size-7" />
              <span className="text-xs font-bold">{t.nome}</span>
            </div>
            <span className="flex items-center gap-2 rounded-lg bg-white/10 px-2 py-1.5"><Activity className="size-4 text-destaque-400" /> Item ativo</span>
            <span className="flex items-center gap-2 px-2 py-1.5 text-azul-200/70"><Bus className="size-4" /> Outro item</span>
          </div>
          <div className="bg-gradient-to-br from-azul-600 via-azul-700 to-azul-900 p-3 text-sm font-bold text-white">Faixa de boas-vindas</div>
          <div className="flex flex-col gap-2 p-3">
            <Botao>Botão principal</Botao>
            <a className="text-sm font-semibold text-azul-700">Link de ação</a>
            <Selo cor="azul">Selo</Selo>
            <Estatistica rotulo="Contador" valor={42} icone={UsersRound} cor="azul" />
          </div>
        </section>
      ))}
    </main>
  );
}
