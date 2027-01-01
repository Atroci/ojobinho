// Coleta em lote dos boards ATS descobertos em hiring-without-whiteboards.
// Um source, muitas empresas, rotação por janela. Erro de uma empresa não derruba o lote.
// Sem HTML de carreiras; só JSON público Greenhouse / Lever / Ashby / Workable.

import { normalizarAshby } from "./ashby.mjs";
import { normalizarGreenhouse } from "./greenhouse.mjs";
import { normalizarLever } from "./lever.mjs";
import { normalizarWorkable } from "./workable.mjs";
import { buscarJson, pausa } from "../../lib/careerops/http.mjs";
import {
  HWW_MAP_REL,
  carregarMapaHww,
  chaveEmpresaAts,
  chavesDiretas,
  filtrarMapeadas,
  loteRotativo,
  slugValido,
} from "../../lib/careerops/hww-ats.mjs";
import { carregarFontes } from "../../lib/careerops/config.mjs";
import { validarSlug } from "../../providers/transport.mjs";

const PAUSA_MS = 400;
const LIMITE_LEVER = 40;
const MAX_PAGINAS_LEVER = 25;
const MAX_BYTES = 8_000_000;

function baseDir(ctx) {
  return ctx?.base || ctx?.source?.base || process.cwd();
}

async function fontesDiretas(ctx) {
  if (Array.isArray(ctx?.fontes)) return ctx.fontes;
  try {
    return await carregarFontes(baseDir(ctx));
  } catch {
    return [];
  }
}

async function mapaEmpresas(params, ctx) {
  if (Array.isArray(params?.companies) && params.companies.length) {
    return { companies: params.companies, stats: null };
  }
  const caminho = typeof params?.map === "string" && params.map.trim() ? params.map.trim() : HWW_MAP_REL;
  return carregarMapaHww(baseDir(ctx), caminho);
}

function jobHostLever(instance) {
  return instance === "eu" ? "jobs.eu.lever.co" : "jobs.lever.co";
}

function apiHostLever(instance) {
  return instance === "eu" ? "api.eu.lever.co" : "api.lever.co";
}

async function coletarGreenhouse(empresa, ctx) {
  const board = validarSlug(empresa.slug, "Board Greenhouse");
  // Sem content=true: listagem leve; descrição fica vazia no normalize do provider.
  const endpoint = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`;
  const payload = await buscarJson(endpoint, ["boards-api.greenhouse.io"], { ...ctx, maxBytes: MAX_BYTES });
  if (!payload || !Array.isArray(payload.jobs)) throw new Error("resposta sem jobs");
  const agora = ctx.now instanceof Date ? ctx.now : new Date();
  return payload.jobs.map((vaga) => {
    const id = vaga?.id;
    const title = typeof vaga?.title === "string" ? vaga.title.trim() : "";
    const location = typeof vaga?.location?.name === "string" ? vaga.location.name.trim() : "";
    if (!Number.isSafeInteger(id) || id <= 0 || !title || !location) return null;
    let url = "";
    try {
      const bruto = String(vaga.absolute_url || "");
      const host = new URL(bruto).hostname;
      if (["boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io"].includes(host)) {
        url = bruto;
      }
    } catch {
      url = "";
    }
    if (!url) url = `https://job-boards.greenhouse.io/${board}/jobs/${id}`;
    return {
      id: `greenhouse:${id}`,
      providerId: String(id),
      source: "greenhouse",
      sourceUrl: endpoint,
      capturedAt: agora.toISOString(),
      title,
      location,
      description: typeof vaga.content === "string" ? vaga.content : "",
      url,
      company: empresa.name || board,
      _hww_ats: "greenhouse",
    };
  }).filter(Boolean);
}

async function coletarLever(empresa, ctx) {
  const site = validarSlug(empresa.slug, "Site Lever");
  const instance = empresa.instance === "eu" ? "eu" : "global";
  const apiHost = apiHostLever(instance);
  const jobHost = jobHostLever(instance);
  const listings = [];
  let skip = 0;
  for (let pagina = 0; pagina < MAX_PAGINAS_LEVER; pagina += 1) {
    if (pagina > 0) await pausa(ctx, PAUSA_MS);
    const endpoint = new URL(`/v0/postings/${site}`, `https://${apiHost}`);
    endpoint.searchParams.set("mode", "json");
    endpoint.searchParams.set("limit", String(LIMITE_LEVER));
    endpoint.searchParams.set("skip", String(skip));
    const payload = await buscarJson(endpoint.href, [apiHost], { ...ctx, maxBytes: MAX_BYTES });
    if (!Array.isArray(payload)) throw new Error("resposta Lever inválida");
    const agora = ctx.now instanceof Date ? ctx.now : new Date();
    for (const vaga of payload) {
      if (
        !vaga ||
        typeof vaga.id !== "string" ||
        typeof vaga.text !== "string" ||
        !vaga.text.trim() ||
        !vaga.categories ||
        typeof vaga.categories.location !== "string" ||
        !vaga.categories.location.trim() ||
        typeof vaga.hostedUrl !== "string"
      ) {
        continue;
      }
      let url;
      try {
        url = new URL(vaga.hostedUrl);
      } catch {
        continue;
      }
      if (url.hostname !== jobHost || (url.pathname.split("/")[1] ?? "") !== site) continue;
      listings.push({
        id: `lever:${vaga.id}`,
        providerId: vaga.id,
        source: "lever",
        sourceUrl: endpoint.href,
        capturedAt: agora.toISOString(),
        title: vaga.text.trim(),
        location: vaga.categories.location.trim(),
        description: typeof vaga.descriptionPlain === "string" ? vaga.descriptionPlain : "",
        url: url.href,
        company: empresa.name || site,
        _hww_ats: "lever",
      });
    }
    if (payload.length < LIMITE_LEVER) break;
    skip += LIMITE_LEVER;
  }
  return listings;
}

async function coletarAshby(empresa, ctx) {
  if (!slugValido(empresa.slug)) throw new Error("board inválido");
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(empresa.slug)}`;
  const json = await buscarJson(url, ["api.ashbyhq.com"], { ...ctx, maxBytes: MAX_BYTES });
  if (!json || !Array.isArray(json.jobs)) throw new Error("resposta sem jobs");
  return json.jobs.map((vaga) => ({ ...vaga, company: empresa.name || empresa.slug, _hww_ats: "ashby" }));
}

async function coletarWorkable(empresa, ctx) {
  if (!slugValido(empresa.slug)) throw new Error("slug inválido");
  const url = `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(empresa.slug)}`;
  const json = await buscarJson(url, ["apply.workable.com"], { ...ctx, maxBytes: MAX_BYTES });
  if (!json || !Array.isArray(json.jobs)) throw new Error("resposta sem jobs");
  return json.jobs.map((vaga) => ({ ...vaga, company: empresa.name || empresa.slug, _hww_ats: "workable" }));
}

async function coletarEmpresa(empresa, ctx) {
  if (empresa.ats === "greenhouse") return coletarGreenhouse(empresa, ctx);
  if (empresa.ats === "lever") return coletarLever(empresa, ctx);
  if (empresa.ats === "ashby") return coletarAshby(empresa, ctx);
  if (empresa.ats === "workable") return coletarWorkable(empresa, ctx);
  throw new Error(`ATS desconhecido: ${empresa.ats}`);
}

export function normalizarHwwAts(vaga) {
  const ats = vaga?._hww_ats;
  if (ats === "greenhouse") return normalizarGreenhouse(vaga);
  if (ats === "lever") return normalizarLever(vaga);
  if (ats === "ashby") return normalizarAshby(vaga);
  if (ats === "workable") return normalizarWorkable(vaga);
  return null;
}

export function filtradoHwwAts(vaga) {
  return !vaga || !vaga._hww_ats;
}

export default {
  id: "hww-ats",
  profile: ["emprego"],
  hosts: [
    "boards-api.greenhouse.io",
    "api.lever.co",
    "api.eu.lever.co",
    "api.ashbyhq.com",
    "apply.workable.com",
  ],
  async fetch(params, ctx) {
    const mapa = await mapaEmpresas(params, ctx);
    const diretas = chavesDiretas(await fontesDiretas(ctx));
    const elegiveis = filtrarMapeadas(mapa.companies, diretas);
    const batchSize = Math.min(Math.max(Number(params?.batch_size ?? 40) || 40, 1), 120);
    const lote = loteRotativo(elegiveis, {
      now: ctx.now instanceof Date ? ctx.now : new Date(),
      batchSize,
      seed: Number(params?.batch_seed ?? 0) || 0,
    });

    const listings = [];
    const errors = [];
    let pediu = false;
    let okEmpresas = 0;

    for (const empresa of lote.items) {
      if (pediu) await pausa(ctx, Number(params?.pause_ms ?? PAUSA_MS) || PAUSA_MS);
      pediu = true;
      try {
        const vagas = await coletarEmpresa(empresa, ctx);
        for (const vaga of vagas) listings.push(vaga);
        okEmpresas += 1;
      } catch (erro) {
        const chave = chaveEmpresaAts(empresa) || empresa.slug;
        errors.push(`hww-ats: ${empresa.name || chave}: ${String(erro.message || erro).slice(0, 200)}`);
      }
    }

    // Rotação nunca é inventário completo: não encerra vaga por ausência.
    return {
      listings,
      errors,
      partial: errors.length > 0,
      exhaustive: false,
      capped: false,
      unconfirmed: lote.items.length === 0,
      meta: {
        batch_index: lote.index,
        batches: lote.batches,
        batch_size: lote.batchSize,
        selected: lote.items.length,
        eligible: elegiveis.length,
        companies_ok: okEmpresas,
        skipped_direct: [...diretas].filter((chave) => (mapa.companies || []).some((empresa) => chaveEmpresaAts(empresa) === chave)).length,
      },
    };
  },
  filtered: filtradoHwwAts,
  normalize: normalizarHwwAts,
};
