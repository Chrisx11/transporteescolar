"use client";

import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { cx } from "@/components/ui";

export type ModeloHorario = { id: string; cidade: "campos" | "itaperuna"; sentido: "ida" | "volta"; nome: string; hora_saida: string };

const NOME_CIDADE = { campos: "Campos", itaperuna: "Itaperuna" } as const;
const hora = (h: string) => h.slice(0, 5);

/** Idas que combinam com o turno (manhã: até 9h59; tarde: 10h às 14h59; noite: a partir das 15h). */
function doTurno(h: string, turno: string) {
  if (turno === "manha") return h < "10:00";
  if (turno === "tarde") return h >= "10:00" && h < "15:00";
  if (turno === "noite") return h >= "15:00";
  return true;
}

/**
 * Cadastro: depois da cidade e do turno, o aluno escolhe a linha da ida e o horário da volta.
 * Na aprovação do pedido, essas rotas já ficam liberadas para ele.
 */
export function EscolherHorarios({
  modelos,
  cidade,
  turno,
  erro,
  aoMudar,
}: {
  modelos: ModeloHorario[];
  cidade: "campos" | "itaperuna";
  turno: string;
  erro?: string | null;
  aoMudar: () => void;
}) {
  const daCidade = modelos.filter((m) => m.cidade === cidade);
  const idasTurno = daCidade.filter((m) => m.sentido === "ida" && doTurno(hora(m.hora_saida), turno));
  const idas = (idasTurno.length ? idasTurno : daCidade.filter((m) => m.sentido === "ida")).sort((a, b) => a.hora_saida.localeCompare(b.hora_saida) || a.nome.localeCompare(b.nome));
  // Voltas: uma opção por horário (o ponto de embarque escolhido na reserva decide o ônibus).
  const voltas = [...new Map(daCidade.filter((m) => m.sentido === "volta").sort((a, b) => a.hora_saida.localeCompare(b.hora_saida)).map((m) => [hora(m.hora_saida), m])).values()];

  const opcao = (grupo: string, valor: string, titulo: string, texto: string, cor: "azul" | "verde") => (
    <label
      key={grupo + valor}
      className={cx(
        "flex cursor-pointer items-center gap-3 rounded-xl bg-white px-3 py-2.5 ring-1 ring-inset ring-slate-200 transition-colors",
        cor === "azul" ? "has-[:checked]:bg-azul-50 has-[:checked]:ring-2 has-[:checked]:ring-azul-500" : "has-[:checked]:bg-emerald-50 has-[:checked]:ring-2 has-[:checked]:ring-emerald-500",
      )}
    >
      <input type="radio" name={grupo} value={valor} onChange={aoMudar} className={cx("size-4", cor === "azul" ? "accent-azul-600" : "accent-emerald-600")} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-slate-900">{titulo}</span>
        <span className="block text-xs text-slate-500">{texto}</span>
      </span>
    </label>
  );

  return (
    <fieldset id="campo-horarios" className={cx("flex scroll-mt-24 flex-col gap-4 rounded-2xl p-3 ring-1", erro ? "bg-red-50/60 ring-red-300" : "bg-slate-50 ring-slate-100")}>
      <legend className="sr-only">Horários do transporte</legend>
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <ArrowUpRight className="size-4 text-azul-600" /> Ida (Italva → {NOME_CIDADE[cidade]}) <span className="text-red-600">*</span>
        </p>
        {idas.map((m) => opcao("ida_modelo_id", m.id, `${hora(m.hora_saida)} · ${m.nome}`, "Ônibus que leva até a faculdade", "azul"))}
        {opcao("ida_modelo_id", "nenhuma", "Não vou usar a ida", "Só vou precisar da volta", "azul")}
      </div>
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <ArrowDownLeft className="size-4 text-emerald-600" /> Volta ({NOME_CIDADE[cidade]} → Italva) <span className="text-red-600">*</span>
        </p>
        {voltas.map((m) => opcao("volta_modelo_id", m.id, `Volta ${hora(m.hora_saida)}`, "Horário em que você volta para Italva", "verde"))}
        {opcao("volta_modelo_id", "nenhuma", "Não vou usar a volta", "Só vou precisar da ida", "verde")}
      </div>
      {erro && <p className="text-xs font-semibold text-red-700">{erro}</p>}
    </fieldset>
  );
}
