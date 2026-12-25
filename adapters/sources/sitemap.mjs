// Sitemap de vagas de uma empresa, só se a configuração nomear o URL.
// Ideia: career-ops providers/sitemap.mjs (MIT, 7af08dc) e ats-scrapers v0.4.0 (MIT).
// Não segue sitemap alheio, não baixa HTML de detalhe e não abre o XML global da Workable.

import { buscarTexto, pausa } from "../../lib/careerops/http.mjs";
import { decodificarEntidades } from "../../lib/careerops/text.mjs";
import { urlWorkableProibida } from "./workable.mjs";

const MAX_SITEMAPS = 20;
const MAX_URLS = 5000;

export function resolverSitemap(valor) {
  let url;
  try {
    url = new URL(String(valor ?? "").trim());
  } catch {
    return "";
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return "";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return "";
  if (host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return "";
  if (url.pathname.toLowerCase().endsWith(".gz")) return "";
  url.hash = "";
  url.hostname = host;
  if (url.port === "443") url.port = "";
  if (urlWorkableProibida(url.href)) return "";
  return url.href;
}

function locs(xml) {
  const saida = [];
  const expressao = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let achado = expressao.exec(String(xml ?? ""));
  while (achado) {
    saida.push(decodificarEntidades(achado[1].trim()));
    achado = expressao.exec(String(xml ?? ""));
  }
  return saida;
}

export function analisarSitemap(xml, { jobPath, company, origem }) {
  const corpo = String(xml ?? "");
  if (!/<(urlset|sitemapindex)\b(?:[^>]*\/>|[\s\S]*<\/\1\s*>)/i.test(corpo)) throw new Error("sitemap: resposta sem urlset ou sitemapindex inteiro");
  if (/<sitemapindex\b/i.test(corpo)) return { index: locs(corpo), listings: [] };
  const origemUrl = origem ? new URL(origem) : null;
  const listings = [];
  for (const loc of locs(corpo)) {
    let url;
    try {
      url = new URL(loc);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    if (origemUrl && url.hostname !== origemUrl.hostname) continue;
    jobPath.lastIndex = 0;
    const match = jobPath.exec(url.pathname);
    const slug = match?.groups?.slug;
    if (!slug) continue;
    const title = slug.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
    if (!title) continue;
    listings.push({
      native_id: match.groups.posting_id || match.groups.req_id || null,
      url: url.href,
      title,
      company,
      location: "",
      description: title,
      employer_url: url.href,
      raw: { slug },
    });
  }
  return { index: null, listings };
}

function inteiro(valor, padrao, maximo) {
  const numero = Number(valor ?? padrao);
  if (!Number.isFinite(numero)) return padrao;
  return Math.min(Math.max(Math.trunc(numero), 1), maximo);
}

export function normalizarSitemap(vaga) {
  if (!vaga?.title || !vaga?.url || !vaga?.company) return null;
  const url = resolverSitemap(vaga.url);
  if (!url) return null;
  return { ...vaga, url, title: String(vaga.title).trim(), company: String(vaga.company).trim() };
}

export default {
  id: "sitemap",
  profile: ["emprego"],
  hosts: [],
  async fetch(params, ctx) {
    const company = typeof params?.company === "string" ? params.company.trim() : "";
    const sitemapUrl = resolverSitemap(params?.sitemap_url);
    if (!company || !sitemapUrl) throw new Error("sitemap: informe company e sitemap_url https público");
    let jobPath;
    try {
      jobPath = new RegExp(String(params?.job_path ?? ""));
    } catch {
      throw new Error("sitemap: job_path inválido");
    }
    if (!/\(\?<slug>/.test(jobPath.source)) throw new Error("sitemap: job_path precisa do grupo slug");
    const host = new URL(sitemapUrl).hostname;
    const maxSitemaps = inteiro(params?.max_sitemaps, 4, MAX_SITEMAPS);
    const maxUrls = inteiro(params?.max_urls, 2000, MAX_URLS);
    const filtro = params?.index_filter ? new RegExp(String(params.index_filter)) : null;
    const xml = await buscarTexto(sitemapUrl, [host], ctx);
    const lido = analisarSitemap(xml, { jobPath, company, origem: sitemapUrl });
    const listings = [...lido.listings];
    const errors = [];
    let partial = false;
    let saltado = false;
    let tetos = 0;
    if (lido.index) {
      const filhos = [];
      for (const loc of lido.index) {
        const filho = resolverSitemap(loc);
        if (!filho || new URL(filho).hostname !== host) {
          saltado = true;
          continue;
        }
        if (filtro && !filtro.test(filho)) continue;
        filhos.push(filho);
      }
      if (filhos.length > maxSitemaps) {
        partial = true;
        tetos += 1;
        errors.push("sitemap: teto de sitemaps filhos");
      }
      for (const filho of filhos.slice(0, maxSitemaps)) {
        await pausa(ctx, 300);
        try {
          const pagina = analisarSitemap(await buscarTexto(filho, [host], ctx), { jobPath, company, origem: sitemapUrl });
          if (pagina.index) {
            partial = true;
            errors.push("sitemap: índice aninhado ignorado");
            continue;
          }
          listings.push(...pagina.listings);
        } catch (erro) {
          partial = true;
          errors.push(`sitemap: ${erro.message}`);
        }
      }
    }
    if (listings.length > maxUrls) {
      listings.length = maxUrls;
      partial = true;
      tetos += 1;
      errors.push("sitemap: teto de URLs");
    }
    // Zero vagas pode ser só mudança de endereço: job_path deixou de casar.
    return { listings, errors, partial, capped: tetos > 0 && errors.length === tetos, exhaustive: !partial && !saltado, unconfirmed: !listings.length && !errors.length };
  },
  normalize: normalizarSitemap,
};
