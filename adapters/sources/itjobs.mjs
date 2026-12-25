// ITJobs.pt: RSS público, sem chave.
// Ideia e mapa de campos: career-ops providers/itjobs.mjs, commit 1ded83f (MIT).
// O pedido é um só, em feeds.itjobs.pt. Não há API com chave e não há login.
// O bloco da descrição é um resumo "Rótulo: valor", não o anúncio completo.

import { buscarTexto } from "../../lib/careerops/http.mjs";
import { decodificarEntidades, htmlParaTexto, httpsNoHost, limitar, paraIso, tipoContrato } from "../../lib/careerops/text.mjs";

const HOST_FEED = "feeds.itjobs.pt";
const HOSTS_VAGA = ["www.itjobs.pt", "itjobs.pt"];
export const URL_FEED_ITJOBS = "https://feeds.itjobs.pt/feed/emprego?limit=5000";
export const LIMITE_FEED_ITJOBS = 5000;

const MODELOS = { remoto: "remote", híbrido: "hybrid", hibrido: "hybrid", presencial: "onsite" };

function textoTag(bloco, tag) {
  const match = String(bloco).match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  if (!match) return "";
  const cdata = match[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return decodificarEntidades((cdata ? cdata[1] : match[1]).trim());
}

function limpar(valor) {
  return htmlParaTexto(valor).replace(/\s+/g, " ").trim();
}

function limparTitulo(valor) {
  return decodificarEntidades(String(valor ?? ""))
    .replace(/<\/?(?:b|strong|em|i|br|p|div|span)\b[^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function camposItjobs(html) {
  const campos = new Map();
  for (const linha of String(html).split(/<br\s*\/?>/i)) {
    const texto = limpar(linha);
    const doisPontos = texto.indexOf(":");
    if (doisPontos <= 0) continue;
    const rotulo = texto.slice(0, doisPontos).trim().toLowerCase();
    const valor = texto.slice(doisPontos + 1).trim();
    if (valor && valor.toLowerCase() !== "n/d" && !campos.has(rotulo)) campos.set(rotulo, valor);
  }
  return campos;
}

function urlVaga(valor) {
  const url = httpsNoHost(valor, HOSTS_VAGA);
  if (!url) return "";
  const lida = new URL(url);
  lida.search = "";
  lida.hash = "";
  return lida.href;
}

export function analisarItjobs(xml, { limite = LIMITE_FEED_ITJOBS } = {}) {
  const corpo = typeof xml === "string" ? xml : "";
  if (!/<rss\b[\s\S]*<channel\b[\s\S]*<\/channel>/i.test(corpo)) {
    throw new Error("itjobs: resposta sem envelope rss/channel");
  }
  const mascarado = corpo.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, (trecho) => "#".repeat(trecho.length));
  const itens = [...mascarado.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi)].map((match) => corpo.slice(match.index, match.index + match[0].length));
  const abertos = (mascarado.match(/<item\b/gi) || []).length;
  if (abertos !== itens.length) throw new Error("itjobs: item do feed sem fecho");
  const listings = [];
  for (const item of itens) {
    const url = urlVaga(textoTag(item, "link") || textoTag(item, "guid"));
    const title = limparTitulo(textoTag(item, "title"));
    if (!url || !title) continue;
    const campos = camposItjobs(textoTag(item, "description"));
    const company = campos.get("empresa") || "";
    if (!company) continue;
    const lugares = (campos.get("localidade") || "").split(",").map((parte) => parte.trim()).filter(Boolean);
    const modelo = MODELOS[(campos.get("modelo de trabalho") || "").toLowerCase()] ?? null;
    listings.push({
      native_id: null,
      url,
      title,
      company,
      location: lugares.join(", "),
      remote: modelo === "remote",
      employment_type: tipoContrato(campos.get("tipo")),
      description: limitar([title, company, lugares.join(", "), campos.get("modelo de trabalho") || ""].filter(Boolean).join("\n")),
      posted_at: paraIso(textoTag(item, "pubDate")),
      raw: { modelo, lugares },
    });
  }
  if (itens.length && !listings.length) throw new Error("itjobs: nenhum item do feed pôde ser lido");
  return { listings, rawCount: itens.length, partial: itens.length >= limite };
}

export function normalizarItjobs(vaga) {
  if (!vaga?.title || !vaga?.company || !vaga?.url) return null;
  const url = urlVaga(vaga.url);
  if (!url) return null;
  return { ...vaga, url, title: String(vaga.title).trim(), company: String(vaga.company).trim() };
}

export default {
  id: "itjobs",
  profile: ["emprego"],
  hosts: [HOST_FEED, ...HOSTS_VAGA],
  async fetch(_params, ctx) {
    const xml = await buscarTexto(URL_FEED_ITJOBS, [HOST_FEED], ctx);
    const lido = analisarItjobs(xml);
    const errors = lido.partial ? [`itjobs: o feed chegou ao limite de ${LIMITE_FEED_ITJOBS}`] : [];
    return { listings: lido.listings, errors, partial: lido.partial, capped: lido.partial };
  },
  normalize: normalizarItjobs,
};
