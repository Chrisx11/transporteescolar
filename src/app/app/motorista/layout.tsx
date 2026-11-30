import type { Metadata, Viewport } from "next";
import { metadadosApp } from "@/lib/manifestos";

/** App do motorista: manifesto próprio (instala separado do app do aluno). */
export const metadata: Metadata = metadadosApp("motorista");

/** Barra do celular na cor do app do motorista. */
export const viewport: Viewport = { themeColor: "#ea580c" };

export default function LayoutMotorista({ children }: { children: React.ReactNode }) {
  return children;
}
