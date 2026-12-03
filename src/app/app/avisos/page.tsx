import { redirect } from "next/navigation";

/** Os avisos do aluno agora ficam em Notificações (caixa de entrada). Links antigos chegam lá. */
export default function PaginaAvisos() {
  redirect("/app/notificacoes");
}
