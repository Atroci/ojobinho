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
// Períodos como aparecem colados à verba, já sem acento.
const SEPARADOR = "[ ,(:-]";
const QUANDO = String.raw`(?:(?:por|ao|a cada|cada|tod[oa]|n[oa]|nest[ea]|durante [oa]|ao longo d[oa]|(?:para|pra) (?:tod[oa] )?[oa]) |p?/ ?)?`;
const CANAL = "(?:google|meta|facebook|instagram|tiktok|linkedin|youtube|bing|ads|midia|trafego)";
const MENSAL = String.raw`(?:${QUANDO}mes|todos os meses|mensa(?:l|is|lmente))\b`;
// Depois de vírgula e sem preposição, "10 dias" e "total" já falam de outra coisa: "verba de R$ 3.000, 10 dias para entregar".
const OUTRO_PERIODO = `(?:${[
  String.raw`${QUANDO}(?:(?:fim|final) de semana|dia|semana|quinzena|ano|hora|bimestre|trimestre|semestre)\b(?! a dia| \d)`,
  String.raw`tod[oa]s [oa]s (?:dias|semanas|anos|horas)\b`,
  String.raw`(?:(?:a )?diari[ao]s?|diariamente|seman(?:al|ais|almente)|quinzena(?:l|is|lmente)|(?:bi|tri|se)mestra(?:l|is)|anua(?:l|is|lmente))\b`,
  String.raw`(?:por|cada|pel[ao]|n[ao]|(?:para|pra) (?:tod[ao] )?[ao]) (?:projeto|campanha|lancamento|evento)\b(?! (?:de|do|no|na|em) ${CANAL}\b)`,
  String.raw`(?:projeto|campanha) (?:inteir[ao]|tod[ao]|complet[ao])\b`,
  String.raw`(?:(?:(?:por|em|para|pra|durante|ao longo|a cada|cada|de|d?[oa]s|n[oa]s|pel[oa]s|ate|proxim[oa]s|primeir[oa]s) ){1,4}|(?<!, ?))(?:\d{1,3}|uma?|dois|duas|tres|quatro|cinco|seis|doze|alguns|varios) (?:dias?|semanas?|mes|meses|anos?)\b(?! de (?:contrato|experiencia|garantia))`,
  String.raw`(?:(?:no|em) tota(?:l|is)|ao todo|(?<!, ?)(?:tota(?:l|is)|unic[ao]))\b`,
].join("|")})`;
// Palavras que podem ficar entre a verba e o seu período. Qualquer outra ("relatório", "contrato") corta a ligação.
const LIGACAO = String.raw`(?:reais|em|de|d[oa]|n[oa]|para|pra|com|e|verba|investimento|pago|campanhas?|anuncios?|disponive(?:l|is)|a ser(?:em)?|gast\w*|inv[ei]st\w*|aplica\w*|usar|usad[oa]s?|distribuid\w*|dividid\w*|no maximo|${CANAL})\b`;
const PERIODO = `(?:${SEPARADOR}*(?:${OUTRO_PERIODO}|${MENSAL}))?`;
// O segundo valor de uma faixa ("R$ 50 a R$ 80 por dia") não separa a verba do período.
const DEPOIS = new RegExp(`^(?: ?(?:a|ate|-) ?(?:r\\$ ?)?\\d[\\d.,]*(?: ?mil| ?k)?\\b)?(?:${SEPARADOR}+${LIGACAO})*?${SEPARADOR}*(?:(?<outro>${OUTRO_PERIODO})|${MENSAL})`);
const ANTES = new RegExp(`(?:^|[.!?;] |\\b(?:verba|investimento|orcamento|budget|valor|limite|aporte|gast\\w*|inv[ei]st\\w*)(?:${SEPARADOR}+${LIGACAO}){0,6}?${SEPARADOR}+)(?:(?<outro>${OUTRO_PERIODO})|${MENSAL})(?:${SEPARADOR}+${LIGACAO}){0,3}${SEPARADOR}*$`);
const OUTRO_NO_MEIO = new RegExp(`[ /(]${OUTRO_PERIODO}`);
const MENSAL_NO_MEIO = new RegExp(`[ /(]${MENSAL}`);

const VERBA = [
  new RegExp(String.raw`\b(?:investimento|verba)${PERIODO}(?: de midia| em ads)?(?: de)? r\$ ?${NUMERO}`, "g"),
  new RegExp(String.raw`r\$ ?${NUMERO}(?: reais)?${PERIODO}(?: de| em| para)? (?:midia|ads|verba|investimento)\b`, "g"),
  new RegExp(String.raw`${NUMERO} reais${PERIODO}(?: de| em| para)? (?:midia|ads|verba|investimento)\b`, "g"),
];

function periodoDaVerba(texto, achado) {
  const fim = achado.index + achado[0].length;
  const depois = texto.slice(fim, fim + 120).match(DEPOIS);
  // "R$ 50 por dia" dentro de "verba mensal de R$ 50 por dia": o período depois do valor é o que vale.
  if (depois?.groups.outro || OUTRO_NO_MEIO.test(achado[0])) return "outro";
  if (depois || MENSAL_NO_MEIO.test(achado[0])) return "mensal";
  const antes = texto.slice(Math.max(0, achado.index - 120), achado.index).match(ANTES);
  // Com "verba" já no trecho lido, o período de outra coisa citada antes não interessa.
  if (!antes || /^(?:verba|investimento)/.test(achado[0])) return null;
  return antes.groups.outro ? "outro" : "mensal";
}

// Verba mensal de mídia citada no anúncio, em reais. Não é o valor pago pelo projeto.
// Sem período escrito, é tida como mensal. Com outro período não é convertida: volta em `descartada`, para a revisão.
export function lerVerbaDeMidia(descricao) {
  const texto = semAcento(descricao);
  let descartada = null;
  for (const padrao of VERBA) {
    for (const achado of texto.matchAll(padrao)) {
      const valor = Number(`${achado[1].replaceAll(".", "")}.${achado[2] ?? 0}`) * (achado[3] ? 1000 : 1);
      if (!(valor > 0)) continue;
      const periodo = periodoDaVerba(texto, achado);
      if (periodo === "mensal" || (periodo === null && descartada === null)) return { valor, descartada: null };
      if (periodo === "outro") descartada ??= valor;
    }
  }
  return { valor: null, descartada };
}

export function verbaDeMidia(descricao) {
  return lerVerbaDeMidia(descricao).valor;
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
