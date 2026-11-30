import { CascaAuth } from "./casca-auth";

/** Telas de acesso (logins, cadastro, primeiro acesso, senha, termo, instalar): moldura com a cor de cada área. */
export default function LayoutAuth({ children }: { children: React.ReactNode }) {
  return <CascaAuth>{children}</CascaAuth>;
}
