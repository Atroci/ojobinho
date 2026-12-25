// Rascunho de proposta para revisão. Só usa o que está na configuração da pessoa; lacuna fica marcada, nunca inventada.
import { limparTitulo } from "../careerops/text.mjs";
import { formatarValor } from "./preco.mjs";

const POR_PERIODO = { monthly: " por mês", hourly: " por hora" };

function linhaDePreco(preco, categoria, lacuna) {
  const recorrente = Object.hasOwn(POR_PERIODO, categoria.model ?? "");
  const valor = preco
    ? `Valor: ${formatarValor(preco.amount, preco.currency)}${POR_PERIODO[categoria.model] ?? ""}`
    : `Valor: ${lacuna("valor")}`;
  // Sem o tipo de cobrança, o mesmo número pode ser mensalidade ou projeto fechado.
  if (!categoria.model) return `${valor} ${lacuna("tipo de cobrança e prazo")}.`;
  if (recorrente) return `${valor}.`;
  const prazo = categoria.days ? `${categoria.days} ${categoria.days === 1 ? "dia" : "dias"}` : lacuna("prazo em dias");
  return `${valor}. Prazo: ${prazo}.`;
}

// Prova de outra categoria não serve: melhor nenhuma do que uma fora do assunto.
function escolherProva(provas, categoria) {
  const lista = provas ?? [];
  const prova = lista.find((item) => item.categories?.includes(categoria)) ?? lista.find((item) => !item.categories?.length);
  return prova?.text.trim() ?? null;
}

export function rascunharProposta(vaga, nota, config) {
  const categoria = config.categories[nota.category];
  const missing = [];
  const lacuna = (nome) => {
    missing.push(nome);
    return `[PREENCHER: ${nome}]`;
  };
  const entregas = (categoria.deliverables ?? []).map((item) => `- ${item.trim()}`).join("\n");
  const partes = [
    `Olá! Vi o projeto "${limparTitulo(vaga.title)}".`,
    config.presentation?.trim() || lacuna("quem é você, em uma frase"),
    escolherProva(config.proofs, nota.category),
    `O que eu entregaria:\n${entregas || lacuna("o que você entrega neste projeto")}`,
    linhaDePreco(nota.suggested_price, categoria, lacuna),
    categoria.question?.trim() || lacuna("uma pergunta sobre o projeto"),
  ];
  return { text: partes.filter(Boolean).join("\n\n"), missing };
}
