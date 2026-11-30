import type { Metadata } from "next";
import { AREAS_LOGIN } from "@/lib/rotulos";
import { PaginaLogin } from "../pagina-login";
import { metadadosApp } from "@/lib/manifestos";

export const metadata: Metadata = {
  title: `Entrar · ${AREAS_LOGIN.aluno.titulo}`,
  ...metadadosApp("aluno"),
};

export default function Pagina() {
  return <PaginaLogin area="aluno" />;
}
