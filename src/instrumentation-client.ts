/**
 * Roda no navegador antes de o app iniciar.
 *
 * O Next troca de página lendo a resposta em pedaços, conforme chegam. Se um pedaço cai num momento ruim,
 * a troca fica "carregando" para sempre (falha do Next 15.5/React 19 em listas grandes: a busca não voltava ao
 * apagar e a aba não abria; depois disso nada mais abria). Aqui a resposta só é entregue inteira, de uma vez.
 * Ao atualizar o Next para a versão 16, testar sem este arquivo.
 */
const buscar = window.fetch;

window.fetch = async function (...args: Parameters<typeof fetch>) {
  const resposta = await buscar.apply(window, args);
  if (!resposta.body || !resposta.headers.get("content-type")?.startsWith("text/x-component")) return resposta;

  const dados = new Uint8Array(await resposta.arrayBuffer());
  const inteira = new Response(
    new ReadableStream({
      start(controle) {
        if (dados.length) controle.enqueue(dados);
        controle.close();
      },
    }),
    { status: resposta.status, statusText: resposta.statusText, headers: resposta.headers },
  );
  // O Next usa o endereço final para saber se houve redirecionamento.
  Object.defineProperty(inteira, "url", { value: resposta.url });
  Object.defineProperty(inteira, "redirected", { value: resposta.redirected });
  return inteira;
};
