import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

async function configurar(base, fontes) {
  await mkdir(join(base, "config"), { recursive: true });
  await writeFile(join(base, "config/careerops.local.json"), JSON.stringify({ sources: fontes.map((fonte) => ({ adapter: fonte.id, ...fonte })) }));
  await writeFile(join(base, "config/source-capabilities.json"), JSON.stringify({ sources: Object.fromEntries(fontes.map((fonte) => [fonte.adapter ?? fonte.id, { access_policy: "approved", discovery: "yes" }])) }));
}

async function coletar(base, fontes, listagens) {
  await configurar(base, fontes);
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

test("política negada ou ficheiro de políticas ausente não muda a rota da fonte", async () => {
  const base = await baseCom((db) => ingerirVaga(db, "jobgether", vaga("1"), quando));
  await configurar(base, [{ id: "jobgether", profile: ["freelance"] }]);
  const politicas = join(base, "config/source-capabilities.json");
  for (const access_policy of ["approved", "denied"]) {
    await writeFile(politicas, JSON.stringify({ sources: { jobgether: { access_policy, discovery: "yes" } } }));
    assert.deepEqual([await fila(base, "emprego", {}), await fila(base, "freelance", {})], [[], ["jobgether:1"]], access_policy);
  }
  await rm(politicas);
  assert.deepEqual(await fila(base, "emprego", {}), []);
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

function gravarFonte(db, id, perfil, capacidade = { access_policy: "approved", discovery: "yes" }) {
  db.prepare("INSERT INTO sources (id, adapter, profile, capabilities_json) VALUES (?, ?, ?, ?)").run(id, id, JSON.stringify(perfil), JSON.stringify(capacidade));
}

test("a rota segue a configuração atual, não a cópia no banco", async () => {
  const base = await baseCom((db) => {
    for (const id of ["privada", "removida", "corrigida"]) {
      gravarFonte(db, id, ["emprego"]);
      ingerirVaga(db, id, vaga(id), quando);
    }
  });
  await configurar(base, [{ id: "privada", adapter: "remoteok", enabled: false }, { id: "corrigida", adapter: "remoteok", profile: ["freelance"] }]);
  assert.deepEqual(await fila(base, "emprego", {}), ["privada:privada", "removida:removida"]);
  assert.deepEqual(await fila(base, "freelance", {}), ["corrigida:corrigida", "privada:privada", "removida:removida"]);
});

test("ingest numa fonte do scan não muda a rota dela", async () => {
  const base = await baseCom();
  await configurar(base, [{ id: "jobgether", profile: ["freelance"] }]);
  await mkdir(join(base, "data/input"), { recursive: true });
  await writeFile(join(base, "data/input/v.json"), JSON.stringify([{ id: "abcdef1", title: "Dev WordPress", company: "Acme", url: "https://jobgether.com/offer/1", contractType: "freelance" }]));
  await json(base, "ingest", ["--source", "jobgether", "--file", "data/input/v.json"], {});
  assert.deepEqual(await fila(base, "emprego", {}), []);
  assert.deepEqual(await fila(base, "freelance", {}), ["jobgether:abcdef1"]);
});

test("fila e digest avisam da fonte escondida por sources_allow, mesmo vazios", async () => {
  const base = await baseCom((db) => ingerirVaga(db, "jobgether", vaga("1"), quando));
  await configurar(base, [{ id: "jobgether", profile: ["freelance"] }]);
  const regras = { emprego: {}, freelance: { sources_allow: ["99freelas"] } };
  const { warnings } = await json(base, "status", [], regras);
  assert.equal(warnings.length, 1);
  for (const [comando, args] of [["evaluate", ["--new", "--profile", "freelance"]], ["queue", ["--profile", "emprego"]], ["digest", ["--today"]]]) {
    const resumo = await json(base, comando, args, regras);
    assert.equal(resumo.count, 0);
    assert.deepEqual(resumo.warnings, warnings);
  }
  assert.ok((await rodar(base, "digest", ["--today"], regras)).join("\n").includes(`Aviso: ${warnings[0]}`));
  const linhas = [];
  await despachar("status", ["--json"], { log: (valor) => linhas.push(valor) }, base, { regras, agenda: { ...agenda, avisos: ["agenda ruim"] }, now: agora });
  assert.deepEqual(JSON.parse(linhas.at(-1)).warnings, [...warnings, "agenda ruim"], "um aviso não apaga o outro");
  regras.freelance.sources_deny = ["jobgether"];
  assert.deepEqual((await json(base, "status", [], regras)).warnings, [], "negar de propósito cala o aviso");
});

test("migrar leva as candidaturas para o id novo sem apagar nenhuma", async () => {
  const base = await baseCom();
  await migrar(base, [descoberta()]);
  await json(base, "prepare", ["--id", "greenhouse:acme:1"], {});
  await json(base, "funnel", ["add", "--application", "1", "--event", "sent", "--approved-by", "Pessoa Teste"], {});
  const db = abrirBanco(base);
  db.prepare("INSERT INTO model_calls (at, command, listing_id) VALUES (?, 'evaluate --record', 'greenhouse:acme:1')").run(quando);
  ingerirVaga(db, "greenhouse-acme", vaga("1"), "2026-12-19T00:00:00.000Z");
  db.close();
  await json(base, "prepare", ["--id", "greenhouse-acme:1"], {});
  await comQuadro(base);
  await migrar(base, [descoberta()]);
  assert.deepEqual(linhas(base, "SELECT id, listing_id, status FROM applications ORDER BY id"), [
    { id: 1, listing_id: "greenhouse-acme:1", status: "sent" },
    { id: 2, listing_id: "greenhouse-acme:1", status: "draft" },
  ]);
  assert.deepEqual(linhas(base, "SELECT application_id, event FROM funnel_events"), [{ application_id: 1, event: "sent" }]);
  assert.deepEqual(linhas(base, "SELECT listing_id FROM model_calls"), [{ listing_id: "greenhouse-acme:1" }]);
});

test("migrar avisa da fonte escondida e da regra que cita o id antigo", async () => {
  const base = await baseCom();
  await comQuadro(base);
  await writeFile(join(base, "data/descobertas.json"), JSON.stringify([descoberta(), descoberta({ providerId: "2", url: "https://boards.greenhouse.io/acme/jobs/2" })]));
  const { warnings } = await json(base, "migrar-descobertas", [], { emprego: { sources_allow: ["greenhouse:acme"] }, freelance: { sources_deny: ["greenhouse:acme"] } });
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /^greenhouse-acme: 2 vagas/);
  assert.match(warnings[1], /regras\.emprego\.sources_allow cita greenhouse:acme.*greenhouse-acme/);
  assert.match(warnings[2], /regras\.freelance\.sources_deny cita greenhouse:acme/);
  const certas = { emprego: { sources_allow: ["greenhouse:acme", "greenhouse-acme"] }, freelance: {} };
  assert.deepEqual((await json(base, "migrar-descobertas", [], certas)).warnings, []);
});

test("evaluate --id prefere a avaliação do conteúdo atual e a real à baseline", async () => {
  const base = await baseCom((db) => {
    ingerirVaga(db, "remotive", vaga("1"), quando);
    avaliar(db, "remotive:1", "grok");
    const inserir = db.prepare("INSERT INTO evaluations (listing_id, version, content_hash, profile_id, evaluator, evaluated_at, verdict, json) VALUES ('remotive:1', 1, ?, 'emprego', ?, '2026-12-24T11:00:00.000Z', 'skip', '{}')");
    inserir.run(db.prepare("SELECT content_hash FROM listings").get().content_hash, "baseline");
    inserir.run("hash-velho", "claude");
  });
  const resumo = await json(base, "evaluate", ["--id", "remotive:1", "--profile", "emprego"], {});
  assert.equal(resumo.evaluation.evaluator, "grok");
  assert.equal(resumo.stale, false);
});

test("vaga com candidatura enviada sai das duas filas, com as cópias de outras fontes; rascunho não", async () => {
  // Enviar pela cópia do empregador ou pela do agregador dá no mesmo.
  for (const enviada of ["greenhouse-acme:emp", "remotive:ag"]) {
    const base = await baseCom((db) => {
      ingerirVaga(db, "greenhouse-acme", vaga("emp", mesma()), quando);
      ingerirVaga(db, "greenhouse-acme", vaga("outra-cidade", mesma({ location: "Porto" })), quando);
      ingerirVaga(db, "remotive", vaga("ag", mesma()), quando);
      ingerirVaga(db, "remotive", vaga("nada-a-ver", { company: "Outra" }), quando);
    });
    const antes = await fila(base, "emprego", {});
    assert.deepEqual(antes, ["greenhouse-acme:emp", "greenhouse-acme:outra-cidade", "remotive:nada-a-ver"]);
    await json(base, "prepare", ["--id", enviada, "--profile", "emprego"], {});
    assert.deepEqual(await fila(base, "emprego", {}), antes, "rascunho continua na fila");

    await json(base, "funnel", ["add", "--application", "1", "--event", "sent", "--approved-by", "Pessoa Teste"], {});
    // Mesmo título e empresa na mesma fonte é outro anúncio. Só some se a enviada for a cópia dele em outra fonte.
    const resta = enviada.startsWith("greenhouse") ? ["greenhouse-acme:outra-cidade", "remotive:nada-a-ver"] : ["remotive:nada-a-ver"];
    for (const perfil of ["emprego", "freelance"]) {
      assert.deepEqual(await fila(base, perfil, {}), resta, `${enviada} ${perfil}`);
      assert.deepEqual(await fila(base, perfil, {}, "--reavaliar"), resta);
    }
    assert.deepEqual((await json(base, "status", [], {})).queue, { emprego: resta.length, freelance: resta.length });
    assert.equal((await json(base, "digest", ["--today"], {})).count, resta.length * 2);
    assert.equal((await json(base, "evaluate", ["--id", enviada, "--profile", "emprego"], {})).listing.id, enviada, "consulta direta continua");
  }
});
