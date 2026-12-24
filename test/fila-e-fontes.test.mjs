import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { IDS_ADAPTADORES } from "../adapters/registry.mjs";
import { despachar, varrer } from "../lib/careerops/commands.mjs";
import { carregarFontes } from "../lib/careerops/config.mjs";
import * as origem from "../lib/careerops/origem.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";
import { aplicarRegras } from "../lib/rules.mjs";

const raiz = dirname(dirname(fileURLToPath(import.meta.url)));
const agora = new Date("2026-12-24T12:00:00.000Z");
const quando = "2026-12-24T08:00:00.000Z";
const agenda = { default: { min_interval_minutes: 240, max_runs_per_day: 6 }, sources: {} };
const lerJson = async (caminho) => JSON.parse(await readFile(join(raiz, caminho), "utf8"));

function vaga(id, extra = {}) {
  return { native_id: id, url: `https://exemplo.test/${id}`, title: `Dev WordPress ${id}`, company: "Acme", description: "wordpress", ...extra };
}

async function baseCom(preencher = () => {}) {
  const base = await mkdtemp(join(tmpdir(), "fila-fontes-"));
  const db = abrirBanco(base);
  preencher(db);
  db.close();
  return base;
}

async function rodar(base, comando, args, regras) {
  const linhas = [];
  await despachar(comando, args, { log: (valor) => linhas.push(String(valor)) }, base, { regras, agenda, now: agora });
  return linhas;
}

async function json(base, comando, args, regras) {
  return JSON.parse((await rodar(base, comando, [...args, "--json"], regras)).at(-1));
}

const fila = async (base, perfil, regras, ...args) => (await json(base, "evaluate", ["--new", "--profile", perfil, ...args], regras)).items.map((item) => item.id).sort();

async function coletar(base, fontes, listagens) {
  return varrer({
    base,
    fontes: fontes.map((fonte) => ({ enabled: true, params: {}, adapter: fonte.id, ...fonte })),
    flags: { all: true },
    now: agora,
    agenda,
    regras: {},
    capacidades: { sources: Object.fromEntries(fontes.map((fonte) => [fonte.id, { access_policy: "approved", discovery: "yes" }])) },
    adaptadores: new Map(fontes.map((fonte) => [fonte.id, { id: fonte.id, fetch: async () => ({ listings: listagens[fonte.id] ?? [], errors: [] }) }])),
  });
}

test("toda fonte do registro e da configuração tem uma classe só", async () => {
  const { sources } = await lerJson("config/careerops.sources.json");
  const erradas = [...new Set([...IDS_ADAPTADORES, ...sources.map((fonte) => fonte.id)])].filter((id) => {
    const classes = [origem.ehAgregador(id), origem.ehEmpregador(id), Boolean(origem.FONTES_SEM_CLASSE?.has(id))];
    return classes.filter(Boolean).length !== 1;
  });
  assert.deepEqual(erradas, [], "classifique a fonte nova em lib/careerops/origem.mjs");
});

test("freelancer.com respeita a idade máxima de marketplace", () => {
  const antiga = { ...vaga("1"), posted_at: "2026-12-01T00:00:00.000Z" };
  assert.equal(aplicarRegras({ ...antiga, source: "freelancer" }, { max_age_hours: 72 }, agora).passed, false);
  assert.equal(aplicarRegras({ ...antiga, source: "jobgether" }, { max_age_hours: 72 }, agora).passed, true);
});

test("fonte coletada de um perfil só entra só na fila desse perfil", async () => {
  const base = await baseCom((db) => {
    ingerirVaga(db, "manual", vaga("m"), quando);
    ingerirVaga(db, "sem-linha", vaga("s"), quando);
  });
  await coletar(base, [
    { id: "jobgether", profile: ["freelance"] },
    { id: "itjobs", profile: "emprego" },
    { id: "remoteok", profile: ["emprego", "freelance"] },
  ], { jobgether: [vaga("j")], itjobs: [vaga("i")], remoteok: [vaga("r")] });
  const regras = { emprego: { include_any: ["wordpress"] }, freelance: { include_any: ["wordpress"] } };
  assert.deepEqual(await fila(base, "emprego", regras), ["itjobs:i", "manual:m", "remoteok:r", "sem-linha:s"]);
  assert.deepEqual(await fila(base, "freelance", regras), ["jobgether:j", "manual:m", "remoteok:r", "sem-linha:s"]);
  assert.deepEqual((await json(base, "status", [], regras)).queue, { emprego: 4, freelance: 4 });
  const uma = await json(base, "evaluate", ["--id", "jobgether:j", "--profile", "emprego"], regras);
  assert.equal(uma.rules.passed, false);
  assert.match(uma.rules.reasons[0], /só de freelance/);
});

test("vaga ingerida à mão continua decidida pelas regras", async () => {
  const base = await baseCom();
  await mkdir(join(base, "data/input"), { recursive: true });
  await writeFile(join(base, "data/input/v.json"), JSON.stringify([vaga("m")]));
  await json(base, "ingest", ["--source", "manual", "--file", "data/input/v.json"], {});
  assert.deepEqual(await fila(base, "emprego", {}), ["manual:m"]);
  assert.deepEqual(await fila(base, "freelance", {}), ["manual:m"]);
});

test("fonte privada sem perfil declarado continua nas duas filas", async () => {
  const base = await baseCom();
  await mkdir(join(base, "config"), { recursive: true });
  await writeFile(join(base, "config/careerops.local.json"), JSON.stringify({ sources: [{ id: "minha", adapter: "remoteok" }] }));
  assert.deepEqual((await carregarFontes(base))[0].profile, ["emprego", "freelance"]);
});

test("regras de exemplo deixam passar toda fonte publicada só para freelance", async () => {
  const regras = await lerJson("config/regras.example.json");
  const { sources } = await lerJson("config/careerops.sources.json");
  const barradas = sources
    .filter((fonte) => fonte.profile.length === 1 && fonte.profile[0] === "freelance")
    .filter((fonte) => !aplicarRegras({ ...vaga("1"), source: fonte.id }, regras.freelance, agora).passed)
    .map((fonte) => fonte.id);
  assert.deepEqual(barradas, []);
});

test("status avisa quando sources_allow privado esconde fonte de um perfil só", async () => {
  const base = await baseCom();
  await coletar(base, [{ id: "jobgether", profile: ["freelance"] }], { jobgether: [vaga("1"), vaga("2")] });
  const regras = { emprego: {}, freelance: { sources_allow: ["99freelas"] } };
  const status = await json(base, "status", [], regras);
  assert.deepEqual(status.queue, { emprego: 0, freelance: 0 });
  assert.equal(status.warnings.length, 1);
  assert.match(status.warnings[0], /jobgether.*2 vagas.*regras\.freelance\.sources_allow/);
  assert.deepEqual((await json(base, "status", [], { emprego: {}, freelance: {} })).warnings, []);
});

const regrasPortugal = { emprego: { include_any: ["wordpress"], locations_allow: ["portugal"] }, freelance: { include_any: ["nada"] } };
const mesma = (extra) => ({ title: "Dev WordPress", ...extra });
const casos = {
  "reprovada nas regras": { location: "New York, USA" },
  "com prazo vencido": { location: "Portugal", closes_at: "2026-12-01" },
};
for (const [nome, extra] of Object.entries(casos)) {
  test(`cópia do agregador aparece quando a do empregador está ${nome}`, async () => {
    const base = await baseCom((db) => {
      ingerirVaga(db, "greenhouse-acme", vaga("emp", mesma(extra)), quando);
      ingerirVaga(db, "remotive", vaga("ag", mesma({ location: "Portugal" })), quando);
    });
    assert.deepEqual(await fila(base, "emprego", regrasPortugal), ["remotive:ag"]);
    assert.equal((await json(base, "status", [], regrasPortugal)).queue.emprego, 1);
    const digest = await json(base, "digest", ["--today"], regrasPortugal);
    assert.deepEqual(digest.queue.map((item) => item.id), ["remotive:ag"]);
    assert.ok(digest.new.some((item) => item.id === "remotive:ag"));
  });
}

test("cópia do agregador aparece no perfil em que a fonte do empregador não entra", async () => {
  const base = await baseCom();
  await coletar(base, [
    { id: "greenhouse-acme", profile: ["emprego"] },
    { id: "remotive", profile: ["emprego", "freelance"] },
  ], { "greenhouse-acme": [vaga("emp", mesma())], remotive: [vaga("ag", mesma())] });
  const regras = { emprego: {}, freelance: {} };
  assert.deepEqual(await fila(base, "emprego", regras), ["greenhouse-acme:emp"]);
  assert.deepEqual(await fila(base, "freelance", regras), ["remotive:ag"]);
});

test("empregador já avaliado continua cobrindo a cópia do agregador", async () => {
  const base = await baseCom((db) => {
    ingerirVaga(db, "greenhouse-acme", vaga("emp", mesma()), quando);
    ingerirVaga(db, "remotive", vaga("ag", mesma()), quando);
    avaliar(db, "greenhouse-acme:emp", "grok");
  });
  assert.deepEqual(await fila(base, "emprego", {}), []);
  const digest = await json(base, "digest", ["--today"], { emprego: {}, freelance: { include_any: ["nada"] } });
  assert.deepEqual(digest.new.map((item) => item.id), ["greenhouse-acme:emp"]);
});

function avaliar(db, id, avaliador) {
  const { version, content_hash: hash } = db.prepare("SELECT version, content_hash FROM listings WHERE id = ?").get(id);
  db.prepare("INSERT INTO evaluations (listing_id, version, content_hash, profile_id, evaluator, evaluated_at, verdict, json) VALUES (?, ?, ?, 'emprego', ?, ?, 'skip', '{}')").run(id, version, hash, avaliador, quando);
}

test("status, digest e evaluate usam a mesma noção de avaliada", async () => {
  const base = await baseCom((db) => {
    for (const id of ["a", "b", "c"]) ingerirVaga(db, "remotive", vaga(id), quando);
    avaliar(db, "remotive:a", "claude");
    avaliar(db, "remotive:b", "baseline");
  });
  const regras = { emprego: {}, freelance: { include_any: ["nada"] } };
  assert.deepEqual(await fila(base, "emprego", regras), ["remotive:a", "remotive:c"]);
  assert.equal((await json(base, "status", [], regras)).queue.emprego, 2);
  assert.equal((await json(base, "digest", ["--today"], regras)).count, 2);
  assert.deepEqual(await fila(base, "emprego", regras, "--bot", "claude"), ["remotive:c"]);
  assert.equal((await json(base, "status", ["--bot", "claude"], regras)).queue.emprego, 1);
});

test("digest conta a fila inteira e diz quantas mostrou", async () => {
  const base = await baseCom((db) => {
    for (let i = 0; i < 35; i += 1) ingerirVaga(db, "remotive", vaga(String(i)), quando);
  });
  const regras = { emprego: {}, freelance: { include_any: ["nada"] } };
  const resumo = await json(base, "digest", ["--today"], regras);
  assert.equal(resumo.count, 35);
  assert.equal(resumo.queue.length, 30);
  assert.equal((await json(base, "status", [], regras)).queue.emprego, 35);
  assert.equal((await json(base, "evaluate", ["--new", "--profile", "emprego"], regras)).total, 35);
  const texto = (await rodar(base, "digest", ["--today"], regras)).join("\n");
  assert.match(texto, /Fila sem avaliação: 35 \(30 mostradas\)/);
  assert.match(texto, /"count":35/);
});

function descoberta(extra = {}) {
  return {
    id: "greenhouse:1", providerId: "1", source: "greenhouse", sourceKey: "greenhouse:acme", company: "Nome Antigo",
    title: "Dev WordPress", url: "https://boards.greenhouse.io/acme/jobs/1", location: "Remoto", description: "wordpress",
    capturedAt: "2026-12-20T00:00:00.000Z", firstSeen: "2026-12-20T00:00:00.000Z", lastSeen: "2026-12-20T00:00:00.000Z",
    lastCheckedAt: "2026-12-20T00:00:00.000Z", status: "ativa", ...extra,
  };
}

async function migrar(base, lista) {
  await writeFile(join(base, "data/descobertas.json"), JSON.stringify(lista));
  return json(base, "migrar-descobertas", [], {});
}

async function comQuadro(base, company = "Acme") {
  await mkdir(join(base, "config"), { recursive: true });
  await writeFile(join(base, "config/source-capabilities.json"), JSON.stringify({ sources: { greenhouse: { access_policy: "approved", discovery: "yes" } } }));
  await writeFile(join(base, "config/careerops.local.json"), JSON.stringify({ sources: [
    { id: "greenhouse-acme", adapter: "greenhouse", profile: ["emprego"], params: { board: "acme", company } },
    { id: "lever-acme-eu", adapter: "lever", profile: ["emprego"], params: { site: "acme", instance: "eu" } },
  ] }));
}

function linhas(base, sql) {
  const db = abrirBanco(base);
  try {
    return db.prepare(sql).all().map((linha) => ({ ...linha }));
  } finally {
    db.close();
  }
}
const estados = (base) => linhas(base, "SELECT id, status FROM listings ORDER BY id");

test("migrar-descobertas fecha a vaga que ficou indisponível depois", async () => {
  const base = await baseCom();
  await migrar(base, [descoberta()]);
  assert.deepEqual(estados(base), [{ id: "greenhouse:acme:1", status: "active" }]);
  const fechada = descoberta({ status: "indisponivel", lastCheckedAt: "2026-12-22T00:00:00.000Z" });
  await migrar(base, [fechada]);
  assert.deepEqual(estados(base), [{ id: "greenhouse:acme:1", status: "gone" }]);
  await migrar(base, [descoberta({ lastSeen: "2026-12-23T00:00:00.000Z" })]);
  assert.deepEqual(estados(base), [{ id: "greenhouse:acme:1", status: "active" }]);
});

test("migrar-descobertas grava na fonte do scan com o mesmo quadro", async () => {
  const base = await baseCom();
  await comQuadro(base);
  await migrar(base, [
    descoberta(),
    descoberta({ providerId: "2", source: "lever", sourceKey: "lever:acme", url: "https://jobs.lever.co/acme/2" }),
    descoberta({ providerId: "3", source: "lever", sourceKey: "lever:acme", url: "https://jobs.eu.lever.co/acme/3" }),
  ]);
  assert.deepEqual(estados(base).map((linha) => linha.id), ["greenhouse-acme:1", "lever-acme-eu:3", "lever:acme:2"]);
  const quadro = [{ providerId: "1", title: "Dev WordPress", url: "https://boards.greenhouse.io/acme/jobs/1", location: "Remoto", description: "wordpress" }];
  const { resumo } = await varrer({
    base, flags: { source: "greenhouse-acme" }, now: agora, agenda, regras: {},
    adaptadores: new Map([["greenhouse", { id: "greenhouse", fetch: async () => ({ listings: quadro.map((item) => ({ ...item, company: "Acme" })), errors: [] }), normalize: (await import("../adapters/sources/greenhouse.mjs")).normalizarGreenhouse }]]),
  });
  assert.equal(resumo.new, 0);
  assert.equal(resumo.changed, 0);
});

test("migrar de novo junta a linha antiga à do scan sem perder a avaliação", async () => {
  const base = await baseCom();
  await migrar(base, [descoberta({ company: "Acme" })]);
  const db = abrirBanco(base);
  avaliar(db, "greenhouse:acme:1", "grok");
  db.close();
  await comQuadro(base);
  for (let i = 0; i < 2; i += 1) {
    await migrar(base, [descoberta({ company: "Acme" })]);
    assert.deepEqual(estados(base), [{ id: "greenhouse-acme:1", status: "active" }, { id: "greenhouse:acme:1", status: "gone" }]);
  }
  assert.deepEqual(linhas(base, "SELECT listing_id FROM evaluations ORDER BY listing_id").map((linha) => linha.listing_id), ["greenhouse-acme:1", "greenhouse:acme:1"]);
  assert.deepEqual(await fila(base, "emprego", {}), []);
});

test("migrar não reabre nem reescreve o que o scan viu depois", async () => {
  const base = await baseCom((db) => {
    ingerirVaga(db, "greenhouse-acme", vaga("1", { title: "Título novo" }), "2026-12-23T00:00:00.000Z");
    ingerirVaga(db, "greenhouse-acme", vaga("2"), "2026-12-23T00:00:00.000Z");
    db.prepare("UPDATE listings SET status = 'gone' WHERE native_id = '2'").run();
  });
  await comQuadro(base);
  await migrar(base, [descoberta({ status: "indisponivel" }), descoberta({ providerId: "2" })]);
  assert.deepEqual(estados(base), [{ id: "greenhouse-acme:1", status: "active" }, { id: "greenhouse-acme:2", status: "gone" }]);
  assert.equal(linhas(base, "SELECT title FROM listings WHERE native_id = '1'")[0].title, "Título novo");
});
