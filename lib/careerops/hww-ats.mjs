import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export const HWW_README_URL = "https://raw.githubusercontent.com/poteto/hiring-without-whiteboards/master/README.md";
export const HWW_MAP_REL = "config/hiring-without-whiteboards.ats.json";
export const ATS_HWW = ["greenhouse", "lever", "ashby", "workable"];

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}[A-Za-z0-9]$|^[A-Za-z0-9]$/;
const HOSTS_BLOQUEADOS = [
  "linkedin.com", "indeed.com", "upwork.com", "workana.com", "freelanceradar.com",
  "github.com", "theoutline.com", "news.ycombinator.com",
];
const SUFIXOS = new Set([
  "inc", "llc", "ltd", "gmbh", "ag", "sa", "sas", "bv", "oy", "ab", "plc", "corp",
  "co", "com", "io", "ai", "app", "hq", "labs", "lab", "studio", "studios", "technologies",
  "technology", "software", "systems", "group", "company", "the",
]);

export function slugValido(valor) {
  return typeof valor === "string" && SLUG.test(valor);
}

function hostBloqueado(hostname) {
  const host = String(hostname || "").toLowerCase();
  return HOSTS_BLOQUEADOS.some((item) => host === item || host.endsWith(`.${item}`));
}

export function limparNomeEmpresa(valor) {
  return String(valor ?? "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function candidatosSlug(nome, urlEmpresa = "") {
  const saida = [];
  const visto = new Set();
  const push = (valor) => {
    const slug = String(valor ?? "").trim().toLowerCase();
    if (!slugValido(slug) || visto.has(slug)) return;
    visto.add(slug);
    saida.push(slug);
  };

  let host = "";
  let caminho = "";
  try {
    const url = new URL(String(urlEmpresa || ""));
    if (url.protocol === "http:" || url.protocol === "https:") {
      host = url.hostname.toLowerCase().replace(/^www\./, "");
      caminho = url.pathname || "";
      if (!hostBloqueado(host)) {
        const partes = host.split(".").filter(Boolean);
        if (partes.length >= 2) {
          const base = partes[0];
          if (!SUFIXOS.has(base)) push(base);
          if (partes.length >= 3 && !SUFIXOS.has(partes[partes.length - 3])) {
            push(partes.slice(0, -2).join(""));
            push(partes.slice(0, -2).join("-"));
          }
        }
        const forParam = url.searchParams.get("for");
        if (forParam) push(forParam);
      }
    }
  } catch {
    // URL da lista é dado não confiável; sem host, seguimos só pelo nome.
  }

  const limpo = limparNomeEmpresa(nome)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  const tokens = limpo
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !SUFIXOS.has(token));
  if (tokens.length) {
    push(tokens.join(""));
    push(tokens.join("-"));
    push(tokens.join("_"));
    if (tokens.length > 1) {
      push(tokens[0]);
      push(tokens.slice(0, 2).join(""));
      push(tokens.slice(0, 2).join("-"));
    }
  }

  for (const trecho of caminho.split("/")) {
    const pedaco = trecho.trim().toLowerCase();
    if (!pedaco || ["careers", "jobs", "job", "career", "join", "join-us", "about", "company", "en", "pt"].includes(pedaco)) continue;
    push(pedaco.replace(/[^a-z0-9_-]+/g, ""));
  }

  return saida.slice(0, 12);
}

export function atsDaUrl(urlEmpresa) {
  let url;
  try {
    url = new URL(String(urlEmpresa || ""));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  const partes = url.pathname.split("/").filter(Boolean);

  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const slug = partes[0];
    if (!slugValido(slug)) return null;
    return { ats: "lever", slug, instance: host === "jobs.eu.lever.co" ? "eu" : "global" };
  }
  if (host === "api.lever.co" || host === "api.eu.lever.co") {
    const idx = partes.indexOf("postings");
    const slug = idx >= 0 ? partes[idx + 1] : "";
    if (!slugValido(slug)) return null;
    return { ats: "lever", slug, instance: host.startsWith("api.eu.") ? "eu" : "global" };
  }
  if (
    host === "boards.greenhouse.io" ||
    host === "job-boards.greenhouse.io" ||
    host === "boards.eu.greenhouse.io" ||
    host === "job-boards.eu.greenhouse.io"
  ) {
    const forParam = url.searchParams.get("for");
    const slug = forParam || (partes[0] === "embed" ? "" : partes[0]);
    if (!slugValido(slug)) return null;
    return { ats: "greenhouse", slug };
  }
  if (host === "boards-api.greenhouse.io") {
    const idx = partes.indexOf("boards");
    const slug = idx >= 0 ? partes[idx + 1] : "";
    if (!slugValido(slug)) return null;
    return { ats: "greenhouse", slug };
  }
  if (host === "jobs.ashbyhq.com" || host === "api.ashbyhq.com") {
    let slug = partes[0];
    if (host === "api.ashbyhq.com") {
      const idx = partes.indexOf("job-board");
      slug = idx >= 0 ? partes[idx + 1] : "";
    }
    if (!slugValido(slug)) return null;
    return { ats: "ashby", slug };
  }
  if (host === "apply.workable.com") {
    let slug = partes[0];
    if (partes[0] === "api" && partes.includes("accounts")) {
      slug = partes[partes.indexOf("accounts") + 1];
    }
    if (!slugValido(slug)) return null;
    return { ats: "workable", slug };
  }
  return null;
}

export function parsearListaHww(markdown) {
  const linhas = String(markdown ?? "").split(/\r?\n/);
  const empresas = [];
  const visto = new Set();
  for (const linha of linhas) {
    const m = /^- \[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|\n]*)(?:\|\s*(.*))?$/.exec(linha.trim());
    if (!m) continue;
    const name = m[1].trim();
    const url = m[2].trim();
    if (!name || !url) continue;
    const chave = name.toLowerCase();
    if (visto.has(chave)) continue;
    visto.add(chave);
    empresas.push({
      name,
      url,
      location: (m[3] || "").trim(),
      process: (m[4] || "").trim(),
    });
  }
  return empresas;
}

export function chavesDiretas(fontes) {
  const chaves = new Set();
  for (const fonte of fontes ?? []) {
    if (!fonte || fonte.enabled === false) continue;
    const adapter = String(fonte.adapter || "");
    const params = fonte.params ?? {};
    if (adapter === "greenhouse" && slugValido(params.board)) {
      chaves.add(`greenhouse:${String(params.board).toLowerCase()}`);
    } else if (adapter === "lever" && slugValido(params.site)) {
      const instance = params.instance === "eu" ? "eu" : "global";
      chaves.add(`lever:${instance}:${String(params.site).toLowerCase()}`);
    } else if (adapter === "ashby" && slugValido(params.board)) {
      chaves.add(`ashby:${String(params.board).toLowerCase()}`);
    } else if (adapter === "workable" && Array.isArray(params.accounts)) {
      for (const conta of params.accounts) {
        if (conta?.enabled === false) continue;
        if (slugValido(conta?.slug)) chaves.add(`workable:${String(conta.slug).toLowerCase()}`);
      }
    }
  }
  return chaves;
}

export function chaveEmpresaAts(empresa) {
  const ats = String(empresa?.ats || "");
  const slug = String(empresa?.slug || "").toLowerCase();
  if (!ATS_HWW.includes(ats) || !slugValido(slug)) return "";
  if (ats === "lever") {
    const instance = empresa.instance === "eu" ? "eu" : "global";
    return `lever:${instance}:${slug}`;
  }
  return `${ats}:${slug}`;
}

export function filtrarMapeadas(empresas, diretas) {
  const saida = [];
  const vistos = new Set();
  for (const empresa of empresas ?? []) {
    const chave = chaveEmpresaAts(empresa);
    if (!chave || diretas.has(chave) || vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push({
      name: String(empresa.name || "").trim(),
      ats: empresa.ats,
      slug: String(empresa.slug).toLowerCase(),
      ...(empresa.ats === "lever" ? { instance: empresa.instance === "eu" ? "eu" : "global" } : {}),
    });
  }
  return saida;
}

export function loteRotativo(empresas, { now = new Date(), batchSize = 40, seed = 0 } = {}) {
  const lista = Array.isArray(empresas) ? empresas : [];
  const tamanho = Math.min(Math.max(Number(batchSize) || 40, 1), 120);
  if (!lista.length) return { items: [], index: 0, batches: 0, batchSize: tamanho };
  const lotes = Math.ceil(lista.length / tamanho);
  const instante = now instanceof Date && !Number.isNaN(now.getTime()) ? now.getTime() : Date.now();
  // Um lote por janela de 6h: com batch 40 e ~200 mapeadas, o ciclo fecha em poucos dias.
  const janela = Math.floor(instante / (6 * 60 * 60 * 1000));
  const index = Math.abs((janela + Number(seed || 0)) % lotes);
  const inicio = index * tamanho;
  return {
    items: lista.slice(inicio, inicio + tamanho),
    index,
    batches: lotes,
    batchSize: tamanho,
  };
}

export async function carregarMapaHww(base, caminho = HWW_MAP_REL) {
  const arquivo = resolve(base || process.cwd(), caminho);
  const bruto = JSON.parse(await readFile(arquivo, "utf8"));
  if (!bruto || typeof bruto !== "object" || !Array.isArray(bruto.companies)) {
    throw new Error("hww-ats: mapa sem companies");
  }
  return bruto;
}

export function endpointDescoberta(ats, slug, instance = "global") {
  if (!slugValido(slug)) throw new TypeError("slug inválido");
  if (ats === "greenhouse") {
    return {
      url: `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`,
      hosts: ["boards-api.greenhouse.io"],
    };
  }
  if (ats === "lever") {
    const host = instance === "eu" ? "api.eu.lever.co" : "api.lever.co";
    return {
      url: `https://${host}/v0/postings/${encodeURIComponent(slug)}?mode=json&limit=1`,
      hosts: [host],
    };
  }
  if (ats === "ashby") {
    return {
      url: `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`,
      hosts: ["api.ashbyhq.com"],
    };
  }
  if (ats === "workable") {
    return {
      url: `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}`,
      hosts: ["apply.workable.com"],
    };
  }
  throw new TypeError(`ATS desconhecido: ${ats}`);
}

export function respostaConfirmaBoard(ats, json) {
  if (ats === "greenhouse") return Boolean(json && Array.isArray(json.jobs));
  if (ats === "lever") return Array.isArray(json);
  if (ats === "ashby" || ats === "workable") return Boolean(json && Array.isArray(json.jobs));
  return false;
}

export function planosProbe(empresa, { maxSlugs = 3 } = {}) {
  const planos = [];
  const visto = new Set();
  const add = (ats, slug, instance) => {
    if (!ATS_HWW.includes(ats) || !slugValido(slug)) return;
    const chave = ats === "lever" ? `lever:${instance || "global"}:${slug}` : `${ats}:${slug}`;
    if (visto.has(chave)) return;
    visto.add(chave);
    planos.push({ ats, slug, ...(ats === "lever" ? { instance: instance === "eu" ? "eu" : "global" } : {}) });
  };

  const direto = atsDaUrl(empresa?.url);
  if (direto) add(direto.ats, direto.slug, direto.instance);

  const limite = Math.min(Math.max(Number(maxSlugs) || 3, 1), 8);
  for (const slug of candidatosSlug(empresa?.name, empresa?.url).slice(0, limite)) {
    // Ordem: Greenhouse e Lever costumam cobrir mais; EU Lever só depois do global.
    add("greenhouse", slug);
    add("lever", slug, "global");
    add("ashby", slug);
    add("workable", slug);
    add("lever", slug, "eu");
  }
  return planos;
}
