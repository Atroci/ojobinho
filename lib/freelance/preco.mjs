// Preço sugerido para projeto freelance. Só calcula; quem decide e envia é a pessoa.
import { semAcento } from "./texto.mjs";

const MOEDA = { BRL: "R$", EUR: "€", USD: "US$" };

// Recusa string de propósito: "1.234,56" já passou por formatação, e formatar de novo troca o valor.
export function formatarValor(valor, moeda = "BRL") {
  if (valor == null) return "";
  if (typeof valor !== "number" || !Number.isFinite(valor)) throw new TypeError("Valor deve ser número, não texto.");
  const centavos = Math.round(Math.abs(valor) * 100);
  if (!Number.isSafeInteger(centavos)) throw new TypeError("Valor grande demais.");
  const inteiro = String(Math.floor(centavos / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const resto = centavos % 100;
  const sinal = valor < 0 && centavos > 0 ? "-" : "";
  return `${MOEDA[moeda] ?? moeda} ${sinal}${inteiro}${resto ? `,${String(resto).padStart(2, "0")}` : ""}`;
}

// Só número no formato brasileiro: "2.000", "2.000,50", "3 mil", "1,5k". "1.5k", "2,000", "2 000" e milhão ficam de fora em vez de virar outro valor.
const NUMERO = String.raw`(?<![\d.,]|\d )(\d{1,3}(?:\.\d{3})+|\d{1,9})(?:,(\d{1,2}))?(?:\s*(mil|k)\b)?(?!\d|[.,]\d| \d{3}(?!\d)|\s*(?:(?:mi|bi|tri)(?:lh|\b)|(?:mil|k)\b))`;
const VERBA = [
  new RegExp(String.raw`\b(?:investimento|verba)(?: mensal)?(?: de midia| em ads)?(?: de)? r\$ ?${NUMERO}`),
  new RegExp(String.raw`r\$ ?${NUMERO}(?: reais)?(?: por mes| mensais)?(?: de| em| para)? (?:midia|ads|verba|investimento)\b`),
  new RegExp(String.raw`${NUMERO} reais(?: por mes| mensais)?(?: de| em| para)? (?:midia|ads|verba|investimento)\b`),
];

const MENSAL = String.raw`(?:(?:por|ao|cada) mes|/ ?mes|p/ ?mes|\bmensa(?:l|is|lmente))\b`;
const OUTRO_PERIODO = [
  String.raw`(?:\b(?:por|ao|cada) |/ ?)(?:dia|semana|quinzena|ano|hora|bimestre|trimestre|semestre|projeto|campanha)\b`,
  String.raw`\b(?:diari[ao]s?|diariamente|seman(?:al|ais|almente)|quinzena(?:l|is|lmente)|(?:bi|tri|se)mestra(?:l|is)|anua(?:l|is|lmente))\b`,
  String.raw`\b(?:pel[ao]|(?:para|pra) (?:tod[ao] )?[ao]|n[ao]) (?:projeto|campanha)\b`,
  String.raw`\b(?:por|em|para|pra|durante) (?:os )?(?:primeiros )?(?:\d+|um|uma|dois|duas|tres|quatro|cinco|seis|doze) (?:dias?|semanas?|mes|meses|anos?)\b`,
  String.raw`\b(?:no total|ao todo|tota(?:l|is))\b`,
].join("|");
const PERIODO = new RegExp(`(?<mensal>${MENSAL})|${OUTRO_PERIODO}`, "g");
const OUTRO_COLADO = new RegExp(`^[ ,(]*(?:${OUTRO_PERIODO})`);

// A tabela de faixas é mensal. Sem período escrito, a verba é tida como mensal; com outro período na mesma frase, não é convertida nem usada.
function verbaMensal(texto, achado) {
  const fim = achado.index + achado[0].length;
  const antes = texto.slice(0, achado.index).split(/[.!?;](?= |$)/).at(-1);
  const depois = texto.slice(fim).split(/[.!?;](?= |$)/)[0];
  if (OUTRO_COLADO.test(depois)) return false;
  const seguinte = [...`${achado[0]}${depois}`.matchAll(PERIODO)][0] ?? [...antes.matchAll(PERIODO)].at(-1);
  return !seguinte || seguinte.groups.mensal !== undefined;
}

// Verba mensal de mídia citada no anúncio, em reais. Não é o valor pago pelo projeto.
export function verbaDeMidia(descricao) {
  const texto = semAcento(descricao);
  for (const padrao of VERBA) {
    const achado = texto.match(padrao);
    if (!achado) continue;
    if (!verbaMensal(texto, achado)) return null;
    const valor = Number(`${achado[1].replaceAll(".", "")}.${achado[2] ?? 0}`) * (achado[3] ? 1000 : 1);
    if (valor > 0) return valor;
  }
  return null;
}

export function sugerirPreco(categoria, { moeda = "BRL", verba = null } = {}) {
  const faixas = categoria?.media_budget_tiers ?? [];
  // A verba é lida em reais, então só escolhe faixa de uma tabela também em reais.
  const faixa = moeda === "BRL" && verba != null ? faixas.find((item) => item.up_to == null || verba <= item.up_to) : null;
  const valor = faixa?.price ?? categoria?.default_price ?? null;
  if (valor == null) return null;
  return {
    amount: valor,
    currency: moeda,
    formatted: formatarValor(valor, moeda),
    model: categoria.model ?? null,
    days: categoria.days ?? null,
  };
}
