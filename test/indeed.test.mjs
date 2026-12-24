import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { carregarAdaptadores } from "../adapters/registry.mjs";
import { coletaPermitida, carregarCapacidades, carregarFontes } from "../lib/careerops/config.mjs";
import { despachar } from "../lib/careerops/commands.mjs";
import { ehAgregador } from "../lib/careerops/origem.mjs";
import { abrirBanco } from "../lib/db/index.mjs";

const raiz = fileURLToPath(new URL("..", import.meta.url));
const agora = new Date("2026-11-23T10:00:00.000Z");
const agenda = { timezone: "Europe/Lisbon", default_min_interval_minutes: 240, floor_minutes: 180, ceiling_minutes: 1440, sources: {} };
const regras = { emprego: { include_any: ["seo", "wordpress"] }, freelance: { include_any: ["wordpress"] } };

function ioDe() {
  const linhas = [];
  return { linhas, log: (valor) => linhas.push(String(valor)), error: (valor) => linhas.push(String(valor)) };
}

test("Indeed só entra por ingest e o scan --due não o tenta", async () => {
  const fontes = await carregarFontes(raiz);
  const publicada = fontes.find((fonte) => fonte.id === "indeed");
  assert.ok(publicada);
  assert.equal(publicada.enabled, false);
  assert.equal(publicada.adapter, "indeed");
  assert.deepEqual(publicada.profile, ["emprego", "freelance"]);
  assert.equal(fontes.some((fonte) => fonte.enabled && (fonte.id === "indeed" || fonte.adapter === "indeed")), false);

  const caps = await carregarCapacidades(raiz);
  assert.equal(caps.sources.indeed.discovery, "manual");
  assert.equal(caps.sources.indeed.method, "official-mcp-import");
  assert.equal(caps.sources.indeed.import, "yes");
  assert.deepEqual(caps.sources.indeed.profile, ["emprego", "freelance"]);
  assert.deepEqual(caps.sources.indeed.hosts, []);
  assert.equal(coletaPermitida(caps.sources.indeed), false);
  assert.equal(ehAgregador("indeed"), true);

  const codigo = await readFile(new URL("../adapters/sources/indeed.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(codigo, /indeed\.com/);
  assert.doesNotMatch(codigo, /fetch\s*\(/);

  const mapa = await carregarAdaptadores();
  const indeed = mapa.get("indeed");
  assert.deepEqual(indeed.profile, ["emprego", "freelance"]);
  assert.equal(indeed.normalize({ title: "Sem link", company: "Acme" }), null);
  let tentativas = 0;
  const vigiado = {
    ...indeed,
    async fetch(...args) {
      tentativas += 1;
      return indeed.fetch(...args);
    },
  };

  const base = await mkdtemp(join(tmpdir(), "indeed-"));
  const fixture = await readFile(new URL("./fixtures/indeed/ingest.json", import.meta.url), "utf8");
  await writeFile(join(base, "indeed.json"), fixture);
  const saida = ioDe();
  const codigoIngest = await despachar("ingest", ["--source", "indeed", "--file", "indeed.json", "--json"], saida, base, {
    adaptadores: new Map([["indeed", indeed]]),
    now: agora,
  });
  assert.equal(codigoIngest, 0);
  const resumo = JSON.parse(saida.linhas.at(-1));
  assert.equal(resumo.source, "indeed");
  assert.equal(resumo.new, 2);
  assert.equal(resumo.changed, 0);

  const db = abrirBanco(base);
  const linhas = db.prepare("SELECT * FROM listings WHERE source = 'indeed' ORDER BY native_id").all();
  assert.equal(linhas.length, 2);
  const seo = linhas.find((linha) => linha.native_id === "exemplo-seo-lisboa");
  assert.equal(seo.id, "indeed:exemplo-seo-lisboa");
  assert.equal(seo.title, "Especialista de SEO");
  assert.equal(seo.company, "Northwind Labs");
  assert.equal(seo.location, "Lisboa, Portugal");
  assert.equal(seo.remote, 0);
  assert.equal(seo.employment_type, "full_time");
  assert.equal(seo.pay_min, 1800);
  assert.equal(seo.pay_max, 2400);
  assert.equal(seo.pay_currency, "EUR");
  assert.equal(seo.pay_period, "month");
  assert.equal(seo.posted_at, "2026-11-20T09:00:00.000Z");
  assert.equal(seo.closes_at, "2026-12-31");
  assert.match(seo.description, /sintética de SEO/);
  const wp = linhas.find((linha) => linha.native_id === "exemplo-wp-remoto");
  assert.equal(wp.remote, 1);
  assert.equal(wp.employment_type, "contract");
  assert.equal(wp.pay_period, "hour");
  const fonte = db.prepare("SELECT fail_streak, profile FROM sources WHERE id = 'indeed'").get();
  assert.equal(fonte.fail_streak, 0);
  assert.deepEqual(JSON.parse(fonte.profile), ["emprego", "freelance"]);
  db.close();

  const deNovo = ioDe();
  await despachar("ingest", ["--source", "indeed", "--file", "indeed.json", "--json"], deNovo, base, {
    adaptadores: new Map([["indeed", indeed]]),
    now: agora,
  });
  assert.equal(JSON.parse(deNovo.linhas.at(-1)).new, 0);

  const devido = ioDe();
  const codigoDue = await despachar("scan", ["--due", "--json"], devido, base, {
    fontes: [publicada, { id: "boa", adapter: "boa", enabled: true, profile: ["emprego"], params: {} }],
    adaptadores: new Map([
      ["indeed", vigiado],
      ["boa", { id: "boa", async fetch() { tentativas += 1; return { listings: [], errors: [] }; }, normalize: (vaga) => vaga }],
    ]),
    capacidades: { sources: { ...caps.sources, boa: { access_policy: "denied", discovery: "no" } } },
    agenda,
    regras,
    now: agora,
  });
  assert.equal(codigoDue, 0);
  const resumoDue = JSON.parse(devido.linhas.at(-1));
  assert.equal(resumoDue.sources.some((fonte) => fonte.id === "indeed"), false);
  assert.equal(tentativas, 0);

  const forcado = ioDe();
  const codigoFonte = await despachar("scan", ["--due", "--json"], forcado, base, {
    fontes: [{ ...publicada, enabled: true }],
    adaptadores: new Map([["indeed", vigiado]]),
    capacidades: caps,
    agenda,
    regras,
    now: new Date("2026-11-23T18:00:00.000Z"),
  });
  assert.equal(codigoFonte, 0);
  const pulo = JSON.parse(forcado.linhas.at(-1)).sources[0];
  assert.equal(pulo.id, "indeed");
  assert.equal(pulo.skipped, "policy");
  assert.equal(pulo.ok, true);
  assert.equal(pulo.error, null);
  assert.equal(tentativas, 0);
  const depois = abrirBanco(base);
  assert.equal(depois.prepare("SELECT fail_streak FROM sources WHERE id = 'indeed'").get().fail_streak, 0);
  assert.equal(depois.prepare("SELECT status FROM listings WHERE id = 'indeed:exemplo-seo-lisboa'").get().status, "active");
  depois.close();
});

test("a lista de buscas do Indeed MCP cobre os alvos e não leva dado pessoal", async () => {
  const lista = JSON.parse(await readFile(new URL("../config/indeed-mcp.searches.json", import.meta.url), "utf8"));
  assert.equal(lista.length, 72);
  const chaves = ["country", "location", "query", "profile"];
  const paises = new Set();
  const locais = new Set();
  const consultas = new Set();
  const perfis = new Set();
  for (const item of lista) {
    assert.deepEqual(Object.keys(item), chaves);
    for (const valor of Object.values(item)) {
      assert.equal(typeof valor, "string");
      assert.doesNotMatch(valor, /@|cpf|token|senha|rua |avenida /i);
    }
    paises.add(item.country);
    locais.add(item.location);
    consultas.add(item.query);
    perfis.add(item.profile);
  }
  assert.deepEqual([...paises], ["Portugal", "Brasil", "Europe", "Estonia"]);
  assert.ok(locais.has("Lisboa, Portugal"));
  assert.ok(locais.has("Porto, Portugal"));
  assert.ok(locais.has("Remote, Portugal"));
  assert.ok(locais.has("Brasil"));
  assert.ok(locais.has("Remote, Europe"));
  assert.ok(locais.has("Estonia"));
  assert.deepEqual([...consultas], [
    "SEO",
    "paid media google ads",
    "web development",
    "wordpress",
    "AI engineer",
    "hospitality hotel restaurant marketing",
  ]);
  assert.deepEqual([...perfis], ["emprego", "freelance"]);
});
