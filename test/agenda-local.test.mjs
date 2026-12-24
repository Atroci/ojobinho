import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { despachar, varrer } from "../lib/careerops/commands.mjs";
import { carregarAgenda, carregarFontes } from "../lib/careerops/config.mjs";
import { intervaloDaFonte, recomendarIntervalo } from "../lib/careerops/schedule.mjs";
import { abrirBanco } from "../lib/db/index.mjs";

const agora = new Date("2026-12-01T12:00:00.000Z");
const AGENDA = {
  timezone: "Europe/Lisbon",
  default_min_interval_minutes: 240,
  floor_minutes: 180,
  ceiling_minutes: 1440,
  sources: {
    "99freelas": { min_interval_minutes: 720, max_runs_per_day: 2, max_pages: 3 },
    "oracle-hcm": { min_interval_minutes: 720, max_runs_per_day: 2 },
    himalayas: { min_interval_minutes: 360, max_pages: 2 },
    gupy: { min_interval_minutes: 360 },
  },
};
const FONTES = {
  sources: [
    { id: "gupy", adapter: "gupy", enabled: true, profile: ["emprego"], params: { keywords: ["seo"], limit: 20 } },
    { id: "oracle-hcm-eu", adapter: "oracle-hcm", enabled: false, profile: ["freelance"], params: { limit: 5, tenants: [{ host: "a" }] } },
  ],
};
const APROVADA = { access_policy: "approved", discovery: "yes" };
const NEGADA = { access_policy: "denied", discovery: "no" };

async function gravar(base, caminho, valor) {
  await writeFile(join(base, caminho), typeof valor === "string" ? valor : JSON.stringify(valor));
}

async function baseCom(arquivos = {}) {
  const base = await mkdtemp(join(tmpdir(), "ojobinho-agenda-"));
  await mkdir(join(base, "config"));
  await mkdir(join(base, "data"));
  const todos = { "config/agenda.json": AGENDA, "config/careerops.sources.json": FONTES, "config/regras.example.json": {}, ...arquivos };
  for (const [caminho, valor] of Object.entries(todos)) await gravar(base, caminho, valor);
  return base;
}

function rendeu(base, linhas) {
  const db = abrirBanco(base);
  try {
    for (const [id, novas, adapter = id] of linhas) {
      db.prepare("INSERT OR REPLACE INTO sources (id, adapter, profile, enabled, params_json, capabilities_json) VALUES (?, ?, '[]', 1, '{}', '{}')").run(id, adapter);
      db.prepare("INSERT OR REPLACE INTO source_yield (source_id, runs, runs_ok, runs_failed, new_listings) VALUES (?, 4, 4, 0, ?)").run(id, novas);
    }
  } finally {
    db.close();
  }
}

const aplicar = (base) => despachar("tune", ["--apply", "--json"], { log() {} }, base);
const lerLocal = async (base) => JSON.parse(await readFile(join(base, "data/agenda.local.json"), "utf8"));

function espiao(id) {
  const pedidos = [];
  return { pedidos, mapa: new Map([[id, { id, async fetch(params) { pedidos.push(params); return { listings: [], errors: [] }; } }]]) };
}

function rodar(base, fonte, adaptadores, capacidades, extra = {}) {
  return varrer({
    base, flags: { source: fonte.id }, fontes: [{ enabled: true, profile: ["emprego"], params: {}, ...fonte }],
    adaptadores, capacidades: { sources: capacidades }, agenda: AGENDA, regras: {}, now: agora, ...extra,
  });
}

test("agenda local danificada mantém teto, páginas e piso publicados", async () => {
  const base = await baseCom({ "data/agenda.local.json": { sources: { "99freelas": { min_interval_minutes: 200 }, himalayas: { min_interval_minutes: 540 } } } });
  const agenda = await carregarAgenda(base);
  assert.deepEqual(agenda.sources["99freelas"], { min_interval_minutes: 200, max_runs_per_day: 2, max_pages: 3 });
  assert.deepEqual(agenda.sources.gupy, { min_interval_minutes: 360 });
  const freelas = intervaloDaFonte(agenda, "99freelas");
  assert.equal(freelas.min_interval_minutes, 720);
  assert.equal(freelas.floor_minutes, 720);
  const himalayas = intervaloDaFonte(agenda, "himalayas");
  assert.equal(himalayas.min_interval_minutes, 540);
  assert.equal(himalayas.max_pages, 2);
});

test("tune --apply preserva o que não mudou e grava por troca atômica", async () => {
  const base = await baseCom({
    "data/agenda.local.json": {
      nota: "minha",
      sources: { gupy: { min_interval_minutes: 300, obs: "x" }, himalayas: { min_interval_minutes: 540, max_pages: 1 }, ausente: { min_interval_minutes: 900 } },
    },
  });
  rendeu(base, [["gupy", 4], ["himalayas", 0], ["99freelas", 0]]);
  await aplicar(base);
  assert.deepEqual(await lerLocal(base), {
    nota: "minha",
    sources: {
      gupy: { min_interval_minutes: 300, obs: "x" },
      himalayas: { min_interval_minutes: 810, max_pages: 1 },
      ausente: { min_interval_minutes: 900 },
      "99freelas": { min_interval_minutes: 1080 },
    },
  });
  assert.deepEqual((await readdir(join(base, "data"))).filter((nome) => nome.endsWith(".tmp")), []);
});

test("tune --apply não sobrescreve agenda local ilegível", async () => {
  for (const conteudo of ["{ quebrado", "[]", '{"sources":[]}']) {
    const base = await baseCom();
    rendeu(base, [["gupy", 0]]);
    await gravar(base, "data/agenda.local.json", conteudo);
    await assert.rejects(() => aplicar(base), /agenda\.local\.json/);
    assert.equal(await readFile(join(base, "data/agenda.local.json"), "utf8"), conteudo);
  }
});

test("tune repetido nunca desce do piso, inclusive em tenant privado", async () => {
  const base = await baseCom();
  rendeu(base, [["99freelas", 0], ["oracle-privado", 0, "oracle-hcm"], ["gupy", 40]]);
  await aplicar(base);
  assert.equal((await lerLocal(base)).sources["oracle-privado"].min_interval_minutes, 1080);
  rendeu(base, [["99freelas", 40], ["oracle-privado", 40, "oracle-hcm"], ["gupy", 40]]);
  for (let i = 0; i < 6; i += 1) await aplicar(base);
  const { sources } = await lerLocal(base);
  assert.equal(sources["99freelas"].min_interval_minutes, 720);
  assert.equal(sources["oracle-privado"].min_interval_minutes, 720);
  assert.equal(sources.gupy.min_interval_minutes, 180);
});

test("sugestão mais lenta também respeita o piso", () => {
  const ritmo = { min_interval_minutes: 100, floor_minutes: 720, ceiling_minutes: 1440 };
  assert.equal(recomendarIntervalo({ runs: 4, runs_ok: 4, new_listings: 0 }, ritmo).suggested_minutes, 720);
  assert.equal(recomendarIntervalo({ runs: 4, runs_ok: 1, runs_failed: 3 }, ritmo).suggested_minutes, 720);
});

test("override privado só com id e enabled mantém adapter, perfil e params", async () => {
  const base = await baseCom({
    "config/fontes.json": { careerops: [{ id: "gupy", params: { limit: 50 } }] },
    "config/careerops.local.json": {
      sources: [
        { id: "oracle-hcm-eu", enabled: true },
        { id: "gupy", enabled: false, params: { keywords: ["wordpress"] } },
        { id: "novo", adapter: "greenhouse", params: { board: "acme" } },
      ],
    },
  });
  const fontes = Object.fromEntries((await carregarFontes(base)).map((fonte) => [fonte.id, fonte]));
  assert.deepEqual(fontes["oracle-hcm-eu"], { ...FONTES.sources[1], enabled: true });
  assert.deepEqual(fontes.gupy, { ...FONTES.sources[0], enabled: false, params: { keywords: ["wordpress"], limit: 50 } });
  assert.deepEqual(fontes.novo, { id: "novo", adapter: "greenhouse", enabled: true, profile: ["emprego"], params: { board: "acme" } });
});

test("override sem enabled não liga fonte desligada, e trocar o adapter não herda params", async () => {
  const base = await baseCom({
    "config/careerops.local.json": { sources: [{ id: "oracle-hcm-eu", params: { limit: 1 } }, { id: "gupy", adapter: "lever", params: { site: "acme" } }] },
  });
  const [gupy, oracle] = await carregarFontes(base);
  assert.equal(oracle.enabled, false);
  assert.deepEqual(oracle.params, { limit: 1, tenants: [{ host: "a" }] });
  assert.deepEqual(gupy.params, { site: "acme" });
});

test("fonte nova sem adapter continua recusada, com o id na mensagem", async () => {
  const base = await baseCom({ "config/careerops.local.json": { sources: [{ id: "guppy", enabled: false }] } });
  await assert.rejects(() => carregarFontes(base), /guppy.*adapter/);
});

test("denied no id vence a aprovação do adaptador e não é falha", async () => {
  const { pedidos, mapa } = espiao("oracle-hcm");
  const fonte = { id: "oracle-privado", adapter: "oracle-hcm" };
  const saida = await rodar(await baseCom(), fonte, mapa, { "oracle-hcm": APROVADA, "oracle-privado": NEGADA });
  assert.equal(pedidos.length, 0);
  assert.equal(saida.exit, 0);
  assert.equal(saida.resumo.sources[0].skipped, "policy");
  const inverso = await rodar(await baseCom(), fonte, mapa, { "oracle-hcm": NEGADA, "oracle-privado": APROVADA });
  assert.equal(pedidos.length, 0);
  assert.equal(inverso.resumo.sources[0].skipped, "policy");
});

test("tenant privado herda do adaptador o teto diário e o intervalo", async () => {
  const base = await baseCom();
  const { pedidos, mapa } = espiao("oracle-hcm");
  const fonte = { id: "oracle-privado", adapter: "oracle-hcm" };
  const pulos = [];
  for (let i = 0; i < 3; i += 1) pulos.push((await rodar(base, fonte, mapa, { "oracle-hcm": APROVADA })).resumo.sources[0].skipped);
  assert.deepEqual(pulos, [null, null, "rate-limit"]);
  assert.equal(pedidos.length, 2);
  const devido = await rodar(base, fonte, mapa, { "oracle-hcm": APROVADA }, { flags: { due: true }, now: new Date("2026-12-02T00:00:00.000Z") });
  assert.equal(devido.resumo.sources[0].skipped, null);
  const cedo = await rodar(base, fonte, mapa, { "oracle-hcm": APROVADA }, { flags: { due: true }, now: new Date("2026-12-02T10:00:00.000Z") });
  assert.equal(cedo.resumo.sources[0].skipped, "not-due");
});

test("fonte sem capacidade ou com adaptador desconhecido é erro de configuração, sem rede", async () => {
  const { pedidos, mapa } = espiao("gupy");
  const semCapacidade = await rodar(await baseCom(), { id: "x", adapter: "gupy" }, mapa, {});
  assert.equal(semCapacidade.exit, 2);
  assert.equal(semCapacidade.resumo.sources[0].ok, false);
  assert.equal(semCapacidade.resumo.sources[0].status, "fail");
  assert.match(semCapacidade.resumo.sources[0].error, /configuração.*source-capabilities\.json/);
  // O id coincide com um adaptador real: não pode rodar por ele.
  const typo = await rodar(await baseCom(), { id: "gupy", adapter: "guppy" }, mapa, { gupy: APROVADA });
  assert.equal(typo.resumo.sources[0].ok, false);
  assert.match(typo.resumo.sources[0].error, /configuração.*"guppy"/);
  const desconhecida = await rodar(await baseCom(), { id: "x", adapter: "guppy" }, mapa, {});
  assert.match(desconhecida.resumo.sources[0].error, /configuração.*"guppy"/);
  assert.equal(pedidos.length, 0);
});
