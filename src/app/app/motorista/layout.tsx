import type { Metadata } from "next";
import { metadadosApp } from "@/lib/manifestos";

/** App do motorista: manifesto próprio (instala separado do app do aluno). */
export const metadata: Metadata = metadadosApp("motorista");

export default function LayoutMotorista({ children }: { children: React.ReactNode }) {
  return children;
}
