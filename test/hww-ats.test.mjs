import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { executarFonte } from "../adapters/registry.mjs";
import hwwAts, { normalizarHwwAts } from "../adapters/sources/hww-ats.mjs";
import {
  atsDaUrl,
  candidatosSlug,
  chavesDiretas,
  endpointDescoberta,
  filtrarMapeadas,
  loteRotativo,
  parsearListaHww,
  planosProbe,
  respostaConfirmaBoard,
} from "../lib/careerops/hww-ats.mjs";
import { descobrirHwwAts } from "../scripts/discover-hww-ats.mjs";

const fixtureReadme = await readFile(new URL("./fixtures/hww/readme-sample.md", import.meta.url), "utf8");
const raiz = resolve(fileURLToPath(new URL("..", import.meta.url)));

function jsonResposta(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("parse da lista HWW ignora discussão e exige pipe de localização", () => {
  const empresas = parsearListaHww(fixtureReadme);
  assert.equal(empresas.length, 6);
  assert.equal(empresas[0].name, "Acme Greenhouse");
  assert.equal(empresas[0].url, "https://boards.greenhouse.io/acmegh");
});

test("atsDaUrl e candidatosSlug cobrem hosts públicos e domínio", () => {
  assert.deepEqual(atsDaUrl("https://jobs.lever.co/betalever/abc"), {
    ats: "lever", slug: "betalever", instance: "global",
  });
  assert.deepEqual(atsDaUrl("https://jobs.eu.lever.co/olx"), {
    ats: "lever", slug: "olx", instance: "eu",
  });
  assert.deepEqual(atsDaUrl("https://boards.greenhouse.io/embed/job_board?for=cabify"), {
    ats: "greenhouse", slug: "cabify",
  });
  assert.deepEqual(atsDaUrl("https://jobs.ashbyhq.com/pleo"), { ats: "ashby", slug: "pleo" });
  assert.deepEqual(atsDaUrl("https://apply.workable.com/epsilonwork/"), { ats: "workable", slug: "epsilonwork" });
  assert.equal(atsDaUrl("https://www.linkedin.com/company/x"), null);

  const slugs = candidatosSlug("Airtable Inc", "https://airtable.com/careers");
  assert.equal(slugs[0], "airtable");
  assert.ok(slugs.includes("airtable"));
});

test("planosProbe prioriza URL ATS e limita slugs", () => {
  const planos = planosProbe({
    name: "Beta Lever",
    url: "https://jobs.lever.co/betalever",
  }, { maxSlugs: 2 });
  assert.equal(planos[0].ats, "lever");
  assert.equal(planos[0].slug, "betalever");
  assert.ok(planos.length <= 1 + 2 * 5);
});

test("chavesDiretas e filtrarMapeadas pulam fontes já configuradas", () => {
  const diretas = chavesDiretas([
    { id: "greenhouse-cabify", adapter: "greenhouse", enabled: true, params: { board: "cabify", company: "Cabify" } },
    { id: "lever-olx", adapter: "lever", enabled: true, params: { site: "olx", instance: "eu" } },
    { id: "ashby-pleo", adapter: "ashby", enabled: true, params: { board: "pleo" } },
    { id: "workable", adapter: "workable", enabled: true, params: { accounts: [{ slug: "critical-manufacturing", company: "CM" }] } },
    { id: "greenhouse-off", adapter: "greenhouse", enabled: false, params: { board: "off" } },
  ]);
  assert.ok(diretas.has("greenhouse:cabify"));
  assert.ok(diretas.has("lever:eu:olx"));
  assert.ok(diretas.has("ashby:pleo"));
  assert.ok(diretas.has("workable:critical-manufacturing"));
  assert.equal(diretas.has("greenhouse:off"), false);

  const filtradas = filtrarMapeadas([
    { name: "Cabify", ats: "greenhouse", slug: "cabify" },
    { name: "Nova", ats: "greenhouse", slug: "nova" },
    { name: "OLX", ats: "lever", slug: "olx", instance: "eu" },
  ], diretas);
  assert.deepEqual(filtradas.map((item) => item.slug), ["nova"]);
});

test("loteRotativo é estável na mesma janela e muda depois", () => {
  const empresas = Array.from({ length: 100 }, (_, i) => ({ name: `C${i}`, ats: "greenhouse", slug: `c${i}` }));
  const t0 = new Date(0);
  const mesma = new Date(3 * 60 * 60 * 1000);
  const depois = new Date(6 * 60 * 60 * 1000);
  const a = loteRotativo(empresas, { now: t0, batchSize: 40 });
  const b = loteRotativo(empresas, { now: mesma, batchSize: 40 });
  const c = loteRotativo(empresas, { now: depois, batchSize: 40 });
  assert.equal(a.index, 0);
  assert.equal(a.items.length, 40);
  assert.equal(a.index, b.index);
  assert.equal(c.index, 1);
  assert.equal(a.batches, 3);
});

test("respostaConfirmaBoard e endpointDescoberta", () => {
  assert.equal(respostaConfirmaBoard("greenhouse", { jobs: [] }), true);
  assert.equal(respostaConfirmaBoard("lever", []), true);
  assert.equal(respostaConfirmaBoard("ashby", { jobs: [] }), true);
  assert.equal(respostaConfirmaBoard("workable", { jobs: [] }), true);
  assert.equal(respostaConfirmaBoard("lever", { ok: false }), false);
  assert.equal(endpointDescoberta("lever", "olx", "eu").url, "https://api.eu.lever.co/v0/postings/olx?mode=json&limit=1");
  assert.equal(endpointDescoberta("greenhouse", "cabify").hosts[0], "boards-api.greenhouse.io");
});

test("descoberta com fetch injetado grava só boards verificados", async () => {
  const pedidos = [];
  const mapa = await descobrirHwwAts({
    markdown: fixtureReadme,
    pauseMs: 0,
    concurrency: 1,
  }, {
    now: new Date("2027-01-01T12:00:00.000Z"),
    sleep: async () => {},
    fetchImpl: async (url) => {
      const href = String(url);
      pedidos.push(href);
      if (href.includes("/boards/acmegh/jobs")) return jsonResposta({ jobs: [] });
      if (href.includes("/postings/betalever?")) return jsonResposta([]);
      if (href.includes("/job-board/deltaashby")) return jsonResposta({ jobs: [] });
      if (href.includes("/accounts/epsilonwork")) return jsonResposta({ jobs: [], name: "Epsilon" });
      return new Response(JSON.stringify({ error: "missing" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(mapa.stats.listed, 6);
  assert.equal(mapa.stats.mapped, 4);
  assert.equal(mapa.stats.none, 2);
  assert.equal(mapa.none, undefined);
  assert.deepEqual(mapa.stats.by_ats, { greenhouse: 1, lever: 1, ashby: 1, workable: 1 });
  assert.ok(pedidos.every((url) => !/linkedin|indeed|upwork|workana|freelanceradar/i.test(url)));
  assert.ok(pedidos.every((url) => /^https:\/\//.test(url)));
});

test("mapa versionado só tem name/ats/slug e bate com as estatísticas", async () => {
  const mapa = JSON.parse(await readFile(new URL("../config/hiring-without-whiteboards.ats.json", import.meta.url), "utf8"));
  assert.equal(mapa.companies.length, mapa.stats.mapped);
  assert.equal(mapa.stats.listed, mapa.stats.mapped + mapa.stats.none);
  const porAts = { greenhouse: 0, lever: 0, ashby: 0, workable: 0 };
  for (const empresa of mapa.companies) {
    assert.equal(Object.keys(empresa).every((chave) => ["name", "ats", "slug", "instance"].includes(chave)), true);
    assert.ok(["greenhouse", "lever", "ashby", "workable"].includes(empresa.ats));
    assert.ok(empresa.slug);
    porAts[empresa.ats] += 1;
    if (empresa.ats === "lever") assert.ok(empresa.instance === "global" || empresa.instance === "eu");
    else assert.equal(empresa.instance, undefined);
  }
  assert.deepEqual(porAts, mapa.stats.by_ats);
});

test("adaptador hww-ats coleta o lote, isola erro e não marca exhaustive", async () => {
  const urls = [];
  const resultado = await executarFonte(
    {
      id: "hww-ats",
      adapter: "hww-ats",
      params: {
        batch_size: 10,
        pause_ms: 0,
        companies: [
          { name: "Acme", ats: "greenhouse", slug: "acme" },
          { name: "Broken", ats: "lever", slug: "broken", instance: "global" },
          { name: "Ash", ats: "ashby", slug: "ash" },
        ],
      },
    },
    hwwAts,
    { access_policy: "approved", discovery: "yes" },
    {
      base: raiz,
      now: new Date("2027-01-01T12:00:00.000Z"),
      sleep: async () => {},
      fontes: [
        { id: "greenhouse-cabify", adapter: "greenhouse", enabled: true, params: { board: "cabify" } },
      ],
      fetchImpl: async (url) => {
        const href = String(url);
        urls.push(href);
        if (href.includes("/boards/acme/jobs")) {
          return jsonResposta({
            jobs: [{
              id: 99,
              title: "Engineer",
              location: { name: "Remote" },
              absolute_url: "https://job-boards.greenhouse.io/acme/jobs/99",
            }],
          });
        }
        if (href.includes("/postings/broken?")) {
          return new Response("nope", { status: 500, headers: { "content-type": "application/json" } });
        }
        if (href.includes("/job-board/ash")) {
          return jsonResposta({
            jobs: [{
              id: "j1",
              title: "Designer",
              jobUrl: "https://jobs.ashbyhq.com/ash/j1",
              location: "Lisbon",
              isRemote: false,
            }],
          });
        }
        throw new Error(`URL inesperada: ${href}`);
      },
    },
  );

  assert.equal(resultado.ok, true);
  assert.equal(resultado.exhaustive, false);
  assert.equal(resultado.partial, true);
  assert.equal(resultado.listings.length, 2);
  assert.match(resultado.errors.join("\n"), /Broken/);
  assert.deepEqual(resultado.listings.map((vaga) => vaga.company).sort(), ["Acme", "Ash"]);
  assert.ok(urls.some((url) => url.includes("limit=")));
  assert.equal(urls.some((url) => url.includes("content=true")), false);

  const normal = normalizarHwwAts({
    _hww_ats: "greenhouse",
    title: "Engineer",
    url: "https://job-boards.greenhouse.io/acme/jobs/99",
    providerId: "99",
    company: "Acme",
    location: "Remote",
    description: "",
  });
  assert.equal(normal.title, "Engineer");
  assert.equal(normal.company, "Acme");
});

test("fonte hww-ats está ligada no emprego com agenda e capacidade", async () => {
  const fontes = JSON.parse(await readFile(new URL("../config/careerops.sources.json", import.meta.url), "utf8"));
  const agenda = JSON.parse(await readFile(new URL("../config/agenda.json", import.meta.url), "utf8"));
  const caps = JSON.parse(await readFile(new URL("../config/source-capabilities.json", import.meta.url), "utf8"));
  const fonte = fontes.sources.find((item) => item.id === "hww-ats");
  assert.equal(fonte.adapter, "hww-ats");
  assert.equal(fonte.enabled, true);
  assert.deepEqual(fonte.profile, ["emprego"]);
  assert.equal(fonte.params.batch_size, 40);
  assert.equal(agenda.sources["hww-ats"].min_interval_minutes, 360);
  assert.equal(agenda.sources["hww-ats"].max_runs_per_day, 4);
  assert.equal(caps.sources["hww-ats"].access_policy, "approved");
  assert.equal(caps.sources["hww-ats"].discovery, "yes");
  assert.ok(caps.sources["hww-ats"].hosts.includes("api.eu.lever.co"));
});
