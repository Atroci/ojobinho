#!/usr/bin/env node
// Descobre boards públicos ATS a partir da lista hiring-without-whiteboards.
// Só JSON oficial (Greenhouse, Lever, Ashby, Workable). Sem HTML de carreiras.

import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buscarJson, pausa } from "../lib/careerops/http.mjs";
import {
  HWW_MAP_REL,
  HWW_README_URL,
  endpointDescoberta,
  parsearListaHww,
  planosProbe,
  respostaConfirmaBoard,
} from "../lib/careerops/hww-ats.mjs";

const RAIZ = resolve(fileURLToPath(new URL("..", import.meta.url)));

function lerArgs(argv) {
  const out = {
    readme: null,
    out: resolve(RAIZ, HWW_MAP_REL),
    pauseMs: 80,
    limit: Infinity,
    concurrency: 6,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--readme") out.readme = argv[++i];
    else if (arg === "--out") out.out = resolve(argv[++i]);
    else if (arg === "--pause-ms") out.pauseMs = Math.max(0, Number(argv[++i]) || 0);
    else if (arg === "--limit") out.limit = Math.max(1, Number(argv[++i]) || 1);
    else if (arg === "--concurrency") out.concurrency = Math.min(Math.max(Number(argv[++i]) || 1, 1), 12);
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`Argumento desconhecido: ${arg}`);
  }
  return out;
}

async function lerReadme(opcoes, fetchImpl) {
  if (opcoes.readme) {
    const { readFile } = await import("node:fs/promises");
    return readFile(resolve(opcoes.readme), "utf8");
  }
  const resposta = await fetchImpl(HWW_README_URL, {
    headers: { accept: "text/plain", "user-agent": "ojobinho/hww-discover (+https://github.com/Atroci/ojobinho)" },
    redirect: "follow",
  });
  if (!resposta.ok) throw new Error(`README HWW HTTP ${resposta.status}`);
  return resposta.text();
}

async function probe(plano, ctx) {
  const { url, hosts } = endpointDescoberta(plano.ats, plano.slug, plano.instance);
  try {
    const json = await buscarJson(url, hosts, { ...ctx, maxBytes: 2_000_000, timeoutMs: 15_000, retry: false });
    if (!respostaConfirmaBoard(plano.ats, json)) return { ok: false, reason: "payload" };
    return { ok: true };
  } catch (erro) {
    const mensagem = String(erro?.message ?? erro);
    if (/HTTP 404\b/.test(mensagem)) return { ok: false, reason: "404" };
    return { ok: false, reason: mensagem.slice(0, 160) };
  }
}

async function mapearEmpresa(empresa, opcoes, ctx) {
  const planos = planosProbe(empresa);
  let probes = 0;
  for (const plano of planos) {
    if ((opcoes.pauseMs ?? 0) > 0) await pausa(ctx, opcoes.pauseMs);
    probes += 1;
    const resultado = await probe(plano, ctx);
    if (resultado.ok) {
      return {
        probes,
        company: {
          name: empresa.name,
          ats: plano.ats,
          slug: plano.slug,
          ...(plano.ats === "lever" ? { instance: plano.instance || "global" } : {}),
        },
      };
    }
  }
  return { probes, none: { name: empresa.name, url: empresa.url } };
}

async function mapearTodas(lista, opcoes, ctx) {
  const companies = [];
  const none = [];
  const byAts = { greenhouse: 0, lever: 0, ashby: 0, workable: 0 };
  let probes = 0;
  let cursor = 0;
  const concurrency = Math.min(Math.max(Number(opcoes.concurrency) || 1, 1), 12);

  async function worker() {
    while (cursor < lista.length) {
      const idx = cursor;
      cursor += 1;
      const resultado = await mapearEmpresa(lista[idx], opcoes, ctx);
      probes += resultado.probes;
      if (resultado.company) {
        companies.push(resultado.company);
        byAts[resultado.company.ats] += 1;
      } else {
        none.push(resultado.none);
      }
      if (!opcoes.json && (idx + 1) % 25 === 0) {
        process.stderr.write(`hww-discover: ${idx + 1}/${lista.length} (mapped=${companies.length})\n`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  companies.sort((a, b) => a.name.localeCompare(b.name) || a.ats.localeCompare(b.ats));
  none.sort((a, b) => a.name.localeCompare(b.name));
  return { companies, none, byAts, probes };
}

export async function descobrirHwwAts(opcoes = {}, ctx = {}) {
  const fetchImpl = ctx.fetchImpl ?? globalThis.fetch;
  const markdown = opcoes.markdown ?? await lerReadme(opcoes, fetchImpl);
  const lista = parsearListaHww(markdown).slice(0, opcoes.limit ?? Infinity);
  const { companies, none, byAts, probes } = await mapearTodas(lista, opcoes, { ...ctx, fetchImpl });

  return {
    source: "https://github.com/poteto/hiring-without-whiteboards",
    readme: HWW_README_URL,
    generated_at: (ctx.now ?? new Date()).toISOString(),
    stats: {
      listed: lista.length,
      mapped: companies.length,
      none: none.length,
      probes,
      by_ats: byAts,
    },
    // Só o mapeamento verificado entra no arquivo versionado; `none` fica só na contagem.
    companies,
  };
}

async function main(argv = process.argv.slice(2)) {
  const opcoes = lerArgs(argv);
  if (opcoes.help) {
    process.stdout.write("Uso: node scripts/discover-hww-ats.mjs [--readme PATH] [--out PATH] [--pause-ms N] [--limit N] [--concurrency N] [--json]\n");
    return 0;
  }
  const mapa = await descobrirHwwAts(opcoes);
  await writeFile(opcoes.out, `${JSON.stringify(mapa, null, 2)}\n`, "utf8");
  const resumo = {
    out: opcoes.out,
    listed: mapa.stats.listed,
    mapped: mapa.stats.mapped,
    none: mapa.stats.none,
    by_ats: mapa.stats.by_ats,
    probes: mapa.stats.probes,
  };
  if (opcoes.json) process.stdout.write(`${JSON.stringify(resumo)}\n`);
  else {
    process.stdout.write(`HWW ATS: ${resumo.mapped}/${resumo.listed} mapeadas (${resumo.none} sem board).\n`);
    process.stdout.write(`Por ATS: ${JSON.stringify(resumo.by_ats)} | probes=${resumo.probes}\n`);
    process.stdout.write(`Escrito: ${resumo.out}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (erro) => {
    process.stderr.write(`${erro.message || erro}\n`);
    process.exit(1);
  });
}
