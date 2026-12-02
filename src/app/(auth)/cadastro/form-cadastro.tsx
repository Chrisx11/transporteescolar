"use client";

import { EscolherHorarios, type ModeloHorario } from "./escolher-horarios";
import { DIAS_CURTOS } from "@/lib/dias";
import { prepararArquivo } from "@/lib/reduzir-imagem";
import Link from "next/link";
import { useRef, useState } from "react";
import { CheckCircle2, FileCheck2, IdCard, Loader2, Paperclip, Send, UserRoundPlus, X } from "lucide-react";
import { Aviso, Botao, Campo, Entrada, Selecao, cx } from "@/components/ui";
import { criarClienteNavegador } from "@/lib/supabase/client";
import { mascaraCpf } from "@/lib/mascaras";
import { concluirCadastro, iniciarEnvio, type Campo as CampoArquivo, type DadosCadastro } from "./acoes";

export type Instituicao = { id: string; nome: string; cidade: "campos" | "itaperuna" };

const MAX_MB = 10;
const OUTRA = "outra";

export function mascaraTelefone(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : "";
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
}

export function FormCadastro({ instituicoes, modelos = [] }: { instituicoes: Instituicao[]; modelos?: ModeloHorario[] }) {
  const [turno, setTurno] = useState("");
  const [erroHorarios, setErroHorarios] = useState<string | null>(null);
  const [cpf, setCpf] = useState("");
  const [telefone, setTelefone] = useState("");
  const [cidade, setCidade] = useState<"" | "campos" | "itaperuna">("");
  const [instituicao, setInstituicao] = useState("");
  const [arquivos, setArquivos] = useState<Partial<Record<CampoArquivo, File>>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [erroDias, setErroDias] = useState(false);
  const [etapa, setEtapa] = useState<"preenchendo" | "enviando" | "pronto">("preenchendo");
  const form = useRef<HTMLFormElement>(null);

  const daCidade = instituicoes.filter((i) => i.cidade === cidade);

  // Fotos são reduzidas no próprio celular antes de enviar (evita o limite de tamanho).
  const [preparando, setPreparando] = useState(0);
  // Problema em cada documento: aparece no próprio documento e no aviso perto do botão.
  const [errosDoc, setErrosDoc] = useState<Partial<Record<CampoArquivo, string>>>({});
  function falhaDoc(campo: CampoArquivo, msg: string) {
    setErrosDoc((x) => ({ ...x, [campo]: msg }));
    setErro(`${NOME_DOCUMENTO[campo]}: ${msg}`);
    mostrarDocumento(campo);
  }
  async function escolher(campo: CampoArquivo, original: File | undefined) {
    setErro(null);
    setErrosDoc((x) => ({ ...x, [campo]: undefined }));
    if (!original) {
      setArquivos((a) => ({ ...a, [campo]: undefined }));
      return;
    }
    setPreparando((n) => n + 1);
    const f = await prepararArquivo(original);
    setPreparando((n) => n - 1);
    const pdf = f.type === "application/pdf";
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(f.type) || (campo === "foto" && pdf)) {
      setArquivos((a) => ({ ...a, [campo]: undefined }));
      return falhaDoc(campo, campo === "foto" ? `"${original.name}" não é uma foto. Escolha uma foto (JPG ou PNG).` : `"${original.name}" não é aceito. Envie uma foto (JPG ou PNG) ou um PDF.`);
    }
    if (f.size > MAX_MB * 1024 * 1024) {
      setArquivos((a) => ({ ...a, [campo]: undefined }));
      return falhaDoc(campo, `o PDF "${f.name}" passa de ${MAX_MB} MB. Envie uma foto do documento no lugar do PDF.`);
    }
    setArquivos((a) => ({ ...a, [campo]: f }));
  }

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    if (!arquivos.cpf) return falhaDoc("cpf", "falta anexar a foto ou o PDF do documento (ao lado do número do CPF).");
    if (!arquivos.comprovante) return falhaDoc("comprovante", "falta anexar.");
    if (!arquivos.residencia) return falhaDoc("residencia", "falta anexar.");
    const fd = new FormData(e.currentTarget);
    if (fd.getAll("dias").length === 0) {
      setErroDias(true);
      setErro("Dias em que vai usar o transporte: marque pelo menos um dia.");
      document.getElementById("campo-dias")?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const ida = String(fd.get("ida_modelo_id") ?? "");
    const volta = String(fd.get("volta_modelo_id") ?? "");
    const falhaHorario = !ida || !volta ? "Escolha a ida e a volta (ou marque que não vai usar)." : ida === "nenhuma" && volta === "nenhuma" ? "Escolha pelo menos a ida ou a volta." : null;
    if (falhaHorario) {
      setErroHorarios(falhaHorario);
      setErro(`Horários: ${falhaHorario.charAt(0).toLowerCase()}${falhaHorario.slice(1)}`);
      document.getElementById("campo-horarios")?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const dados: DadosCadastro = {
      ida_modelo_id: ida === "nenhuma" ? "" : ida,
      volta_modelo_id: volta === "nenhuma" ? "" : volta,
      nome: String(fd.get("nome") ?? ""),
      cpf,
      data_nascimento: String(fd.get("data_nascimento") ?? ""),
      telefone,
      email: String(fd.get("email") ?? ""),
      endereco: String(fd.get("endereco") ?? ""),
      bairro: String(fd.get("bairro") ?? ""),
      cidade,
      instituicao_id: instituicao && instituicao !== OUTRA ? instituicao : "",
      instituicao_outra: instituicao === OUTRA ? String(fd.get("instituicao_outra") ?? "") : "",
      curso: String(fd.get("curso") ?? ""),
      periodo: String(fd.get("periodo") ?? ""),
      turno: String(fd.get("turno") ?? ""),
      dias: fd.getAll("dias").map(Number),
      aceite: fd.get("aceite") === "on",
    };

    setEtapa("enviando");
    try {
      const lista = (Object.entries(arquivos) as [CampoArquivo, File][]).filter(([, f]) => f);
      const prep = await iniciarEnvio(lista.map(([campo, f]) => ({ campo, tipo: f.type, tamanho: f.size })));
      if (!prep.ok) {
        if (prep.campo) {
          falhaDoc(prep.campo, prep.erro);
          setEtapa("preenchendo");
          return;
        }
        throw new Error(prep.erro);
      }
      const supabase = criarClienteNavegador();
      for (const env of prep.envios) {
        const f = arquivos[env.campo]!;
        const { error } = await supabase.storage.from("documentos").uploadToSignedUrl(env.path, env.token, f, { contentType: f.type });
        if (error) {
          falhaDoc(env.campo, "não foi enviado. Verifique a internet e tente de novo (se continuar, tire outra foto do documento).");
          setEtapa("preenchendo");
          return;
        }
      }
      const fim = await concluirCadastro(prep.id, dados);
      if (!fim.ok) throw new Error(fim.erro);
      setEtapa("pronto");
    } catch (err) {
      setErro((err as Error).message || "Não foi possível enviar. Tente de novo.");
      setEtapa("preenchendo");
    }
  }

  if (etapa === "pronto") {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex size-20 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30">
          <CheckCircle2 className="size-10" />
        </span>
        <h1 className="text-2xl font-bold text-slate-900">Cadastro enviado!</h1>
        <p className="text-slate-600">
          A Secretaria de Educação vai conferir seus documentos. Quando o pedido for aprovado, entre na página do aluno com
          o seu CPF. No primeiro acesso, a senha também é o seu CPF, e você cria uma senha nova.
        </p>
        <Link href="/aluno" className="text-sm font-semibold text-azul-700 hover:underline">
          Ir para a página de login
        </Link>
      </div>
    );
  }

  const enviando = etapa === "enviando";

  return (
    <form ref={form} onSubmit={enviar} className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-lg">
          <UserRoundPlus className="size-7" />
        </span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Cadastro no transporte</h1>
          <p className="text-sm text-slate-500">Para quem ainda não tem acesso. Leva uns 3 minutos.</p>
        </div>
      </div>

      <Secao titulo="Seus dados">
        <Campo rotulo="Nome completo">
          <Entrada name="nome" required autoComplete="name" />
        </Campo>
        <Campo rotulo="CPF" ajuda="Digite os números e anexe a foto ou o PDF do documento (CPF, RG ou CNH com o número do CPF).">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <IdCard className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <Entrada
                inputMode="numeric"
                placeholder="000.000.000-00"
                value={cpf}
                onChange={(e) => setCpf(mascaraCpf(e.target.value))}
                className="pl-10"
                required
              />
            </div>
            <Anexo campo="cpf" arquivo={arquivos.cpf} aoEscolher={escolher} rotulo="Anexar CPF" aceita="image/*,application/pdf,.pdf,.jpg,.jpeg,.jfif,.png,.webp,.heic,.heif" erro={errosDoc.cpf} textoErro />
          </div>
        </Campo>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo rotulo="Data de nascimento">
            <Entrada name="data_nascimento" type="date" />
          </Campo>
          <Campo rotulo="WhatsApp (com DDD)">
            <Entrada inputMode="tel" placeholder="(22) 99999-9999" value={telefone} onChange={(e) => setTelefone(mascaraTelefone(e.target.value))} required />
          </Campo>
        </div>
        <Campo rotulo="E-mail" ajuda="Serve para recuperar a senha.">
          <Entrada name="email" type="email" autoComplete="email" required />
        </Campo>
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <Campo rotulo="Endereço">
            <Entrada name="endereco" autoComplete="street-address" />
          </Campo>
          <Campo rotulo="Bairro">
            <Entrada name="bairro" />
          </Campo>
        </div>
      </Secao>

      <Secao titulo="Sua faculdade">
        <Campo rotulo="Cidade da faculdade">
          <div className="flex gap-2">
            {(["campos", "itaperuna"] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCidade(c);
                  setInstituicao("");
                }}
                className={cx(
                  "h-11 flex-1 rounded-xl text-sm font-semibold ring-1 ring-inset transition-colors",
                  cidade === c ? "bg-azul-600 text-white ring-azul-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50",
                )}
              >
                {c === "campos" ? "Campos" : "Itaperuna"}
              </button>
            ))}
          </div>
        </Campo>
        {cidade && (
          <Campo rotulo="Instituição">
            <Selecao value={instituicao} onChange={(e) => setInstituicao(e.target.value)} required>
              <option value="" disabled>
                Escolha…
              </option>
              {daCidade.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.nome}
                </option>
              ))}
              <option value={OUTRA}>Outra (não está na lista)</option>
            </Selecao>
          </Campo>
        )}
        {instituicao === OUTRA && (
          <Campo rotulo="Nome da instituição">
            <Entrada name="instituicao_outra" required />
          </Campo>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo rotulo="Curso" className="sm:col-span-3">
            <Entrada name="curso" required />
          </Campo>
          <Campo rotulo="Período">
            <Entrada name="periodo" placeholder="Ex.: 3º" />
          </Campo>
          <Campo rotulo="Turno" className="sm:col-span-2">
            <Selecao name="turno" value={turno} onChange={(e) => setTurno(e.target.value)} required>
              <option value="" disabled>
                Escolha…
              </option>
              <option value="manha">Manhã</option>
              <option value="tarde">Tarde</option>
              <option value="noite">Noite</option>
              <option value="integral">Integral</option>
            </Selecao>
          </Campo>
        </div>
        <fieldset id="campo-dias" className="flex scroll-mt-24 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-slate-700">
            Dias em que vai usar o transporte <span className="text-red-600">*</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {DIAS_CURTOS.slice(0, 6).map((d, i) => (
              <label
                key={d}
                className="flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-slate-700 ring-1 ring-inset ring-slate-200 has-[:checked]:bg-azul-600 has-[:checked]:text-white has-[:checked]:ring-azul-600"
              >
                <input type="checkbox" name="dias" value={i + 1} className="size-4 accent-white" onChange={() => setErroDias(false)} />
                {d}
              </label>
            ))}
          </div>
          {erroDias && <p className="text-xs font-semibold text-red-700">Marque pelo menos um dia.</p>}
        </fieldset>
        {cidade && turno ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-slate-700">Horários que você vai usar</p>
            <EscolherHorarios modelos={modelos} cidade={cidade} turno={turno} erro={erroHorarios} aoMudar={() => setErroHorarios(null)} />
          </div>
        ) : (
          <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500 ring-1 ring-slate-100">
            Escolha a cidade e o turno para ver os horários da ida e da volta.
          </p>
        )}
      </Secao>

      <Secao titulo="Documentos">
        <ItemDocumento
          titulo="Comprovante da instituição"
          texto="Declaração ou comprovante de matrícula do semestre atual (PDF ou foto)."
          obrigatorio
          erro={errosDoc.comprovante}
        >
          <Anexo campo="comprovante" arquivo={arquivos.comprovante} aoEscolher={escolher} rotulo="Anexar comprovante" aceita="image/*,application/pdf,.pdf,.jpg,.jpeg,.jfif,.png,.webp,.heic,.heif" erro={errosDoc.comprovante} />
        </ItemDocumento>
        <ItemDocumento
          titulo="Comprovante de residência"
          texto="Conta de luz, água, telefone ou internet recente, no seu nome ou de alguém da família (PDF ou foto)."
          obrigatorio
          erro={errosDoc.residencia}
        >
          <Anexo campo="residencia" arquivo={arquivos.residencia} aoEscolher={escolher} rotulo="Anexar comprovante" aceita="image/*,application/pdf,.pdf,.jpg,.jpeg,.jfif,.png,.webp,.heic,.heif" erro={errosDoc.residencia} />
        </ItemDocumento>
        <ItemDocumento titulo="Foto do rosto" texto="Foto recente, de frente (ajuda o motorista a conferir o embarque)." erro={errosDoc.foto}>
          <Anexo campo="foto" arquivo={arquivos.foto} aoEscolher={escolher} rotulo="Anexar foto" aceita="image/*,.jpg,.jpeg,.jfif,.png,.webp,.heic,.heif" erro={errosDoc.foto} />
        </ItemDocumento>
        <p className="text-xs text-slate-500">Foto ou PDF. Fotos grandes são reduzidas automaticamente; PDF até {MAX_MB} MB.</p>
      </Secao>

      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" name="aceite" required className="mt-0.5 size-4 accent-azul-600" />
        Autorizo a Prefeitura de Italva a usar meus dados e documentos somente para o cadastro e a organização do
        transporte universitário.
      </label>

      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      <Botao type="submit" disabled={enviando || preparando > 0} className="h-12 text-base">
        {enviando ? <Loader2 className="animate-spin" /> : <Send />}
        {enviando ? "Enviando documentos…" : "Enviar cadastro"}
      </Botao>
      <Link href="/aluno" className="text-center text-sm font-medium text-azul-700 hover:underline">
        Já tenho acesso
      </Link>
    </form>
  );
}

export function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">{titulo}</legend>
      {children}
    </fieldset>
  );
}

/** Nome de cada documento, para as mensagens dizerem onde está o problema. */
export const NOME_DOCUMENTO: Record<CampoArquivo, string> = {
  cpf: "Documento do CPF",
  comprovante: "Comprovante de matrícula",
  residencia: "Comprovante de residência",
  foto: "Foto do rosto",
};

/** Marca o documento com problema e rola a tela até ele. */
export function mostrarDocumento(campo: CampoArquivo) {
  document.getElementById(`anexo-${campo}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
}

export function ItemDocumento({
  titulo,
  texto,
  obrigatorio,
  erro,
  children,
}: {
  titulo: string;
  texto: string;
  obrigatorio?: boolean;
  erro?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cx("rounded-xl border bg-white p-3", erro ? "border-red-300 bg-red-50/60 ring-1 ring-red-200" : "border-slate-200")}>
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-800">
          {titulo} {obrigatorio ? <span className="text-red-600">*</span> : <span className="font-normal text-slate-400">(opcional)</span>}
        </p>
        <p className="text-xs text-slate-500">{texto}</p>
      </div>
      {children}
    </div>
    {erro && <p className="mt-2 text-xs font-semibold text-red-700">{erro}</p>}
    </div>
  );
}

export function Anexo({
  campo,
  arquivo,
  aoEscolher,
  rotulo,
  aceita,
  erro,
  textoErro,
}: {
  campo: CampoArquivo;
  arquivo?: File;
  aoEscolher: (campo: CampoArquivo, f: File | undefined) => void;
  rotulo: string;
  aceita: string;
  /** Problema neste arquivo: o botão fica vermelho (o texto aparece no ItemDocumento, ou aqui com textoErro). */
  erro?: string;
  textoErro?: boolean;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  return (
    <div id={`anexo-${campo}`} className="flex shrink-0 scroll-mt-24 flex-col items-stretch gap-1 sm:items-end">
    <div className="flex items-center gap-1">
      <input
        ref={entrada}
        type="file"
        accept={aceita}
        className="hidden"
        onChange={(e) => {
          aoEscolher(campo, e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => entrada.current?.click()}
        className={cx(
          "flex h-11 max-w-56 items-center gap-2 rounded-xl px-3 text-sm font-semibold ring-1 ring-inset transition-colors",
          erro
            ? "bg-white text-red-700 ring-2 ring-red-400 hover:bg-red-50"
            : arquivo
              ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
              : "bg-white text-azul-700 ring-azul-200 hover:bg-azul-50",
        )}
        title={arquivo?.name}
      >
        {arquivo ? <FileCheck2 className="size-4 shrink-0" /> : <Paperclip className="size-4 shrink-0" />}
        <span className="truncate">{arquivo ? arquivo.name : rotulo}</span>
      </button>
      {arquivo && (
        <button
          type="button"
          onClick={() => aoEscolher(campo, undefined)}
          className="flex size-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="Remover arquivo"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
    {erro && textoErro && <p className="max-w-64 text-xs font-semibold text-red-700 sm:text-right">{erro}</p>}
    </div>
  );
}
