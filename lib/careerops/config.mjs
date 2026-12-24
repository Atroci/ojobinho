import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { validarConfig } from "../freelance/nota.mjs";

async function lerJson(caminho, fallback = null) {
  try {
    return JSON.parse(await readFile(caminho, "utf8"));
  } catch (erro) {
    if (erro.code === "ENOENT" && fallback !== null) return fallback;
    if (erro instanceof SyntaxError) throw new Error(`${caminho} contém JSON inválido.`);
    throw erro;
  }
}

export async function carregarFontes(base) {
  const publicado = await lerJson(resolve(base, "config/careerops.sources.json"), { sources: [] });
  const local = await lerJson(resolve(base, "config/careerops.local.json"), { sources: [] });
  let privadas = [];
  try {
    const fontes = await lerJson(resolve(base, "config/fontes.json"), {});
    if (Array.isArray(fontes.careerops)) privadas = fontes.careerops;
  } catch (erro) {
    if (erro.code !== "ENOENT") throw erro;
  }
  const porId = new Map();
  for (const fonte of [...(publicado.sources ?? []), ...privadas, ...(local.sources ?? [])]) {
    if (!fonte || typeof fonte.id !== "string") throw new TypeError("Fonte CareerOps sem id ou adapter.");
    let anterior = porId.get(fonte.id);
    // Params de um adaptador não servem a outro: trocar o adapter recomeça a fonte.
    if (fonte.adapter !== undefined && anterior?.adapter !== fonte.adapter) anterior = undefined;
    const adapter = fonte.adapter ?? anterior?.adapter;
    if (typeof adapter !== "string") throw new TypeError(`Fonte CareerOps sem id ou adapter: "${fonte.id}" precisa de adapter.`);
    porId.set(fonte.id, {
      id: fonte.id,
      adapter,
      enabled: (fonte.enabled ?? anterior?.enabled) !== false,
      profile: fonte.profile ?? anterior?.profile ?? ["emprego"],
      params: { ...anterior?.params, ...fonte.params },
    });
  }
  return [...porId.values()];
}

export async function carregarAgenda(base) {
  const baseAgenda = await lerJson(resolve(base, "config/agenda.json"));
  const local = await lerJson(resolve(base, "data/agenda.local.json"), { sources: {} });
  const sources = { ...(baseAgenda.sources ?? {}) };
  // Junta por fonte: o ajuste local muda o intervalo sem apagar teto nem limite de páginas.
  for (const [id, ajuste] of Object.entries(local.sources ?? {})) sources[id] = { ...sources[id], ...ajuste };
  return { ...baseAgenda, sources };
}

export async function carregarRegras(base) {
  try {
    return JSON.parse(await readFile(resolve(base, "config/regras.json"), "utf8"));
  } catch (erro) {
    if (erro.code !== "ENOENT") {
      if (erro instanceof SyntaxError) throw new Error("config/regras.json contém JSON inválido.");
      throw erro;
    }
  }
  return lerJson(resolve(base, "config/regras.example.json"), { emprego: {}, freelance: {} });
}

// Sem cópia local, vale o exemplo do repositório: serve para testar, não para decidir.
export async function carregarFreelance(base) {
  const ausente = {};
  const local = await lerJson(resolve(base, "config/freelance.json"), ausente);
  if (local !== ausente) return { configured: true, config: validarConfig(local) };
  const exemplo = JSON.parse(await readFile(new URL("../../config/freelance.example.json", import.meta.url), "utf8"));
  return { configured: false, config: validarConfig(exemplo) };
}

export async function carregarCapacidades(base) {
  return lerJson(resolve(base, "config/source-capabilities.json"));
}

// Vale a regra mais restritiva: negar o id fecha a fonte mesmo com o adaptador aprovado.
export function capacidadeDaFonte(mapa, fonte) {
  const porId = mapa[fonte.id];
  if (porId && !coletaPermitida(porId)) return porId;
  return mapa[fonte.adapter] ?? porId ?? null;
}

export function coletaPermitida(capacidade) {
  return capacidade?.access_policy === "approved" && capacidade?.discovery === "yes";
}
