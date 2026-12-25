import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { despachar } from "../lib/careerops/commands.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";
import { aplicarRegras } from "../lib/rules.mjs";

const agora = new Date("2026-11-24T12:00:00.000Z");
const VAGA = { title: "Loja WordPress", description: "Site em wordpress", company: "Acme", location: "", tags: "", source: "remoteok" };
const APROVADO = ["passou no filtro sem modelo"];

// Em cada linha, só o campo do portão muda entre a vaga que passa e a que cai.
const PORTOES = [
  ["sources_deny", { sources_deny: ["99freelas"] }, { source: "remoteok" }, { source: "99freelas" }, "fonte fora do perfil: 99freelas"],
  ["sources_allow", { sources_allow: ["upwork"] }, { source: "upwork" }, { source: "remoteok" }, "fonte fora do perfil: remoteok"],
  ["exclude_title", { exclude_title: ["account director"] }, { title: "Dev WordPress" }, { title: "Account Director" }, "título excluído"],
  ["exclude_title não olha a descrição", { exclude_title: ["account director"] }, { description: "Fala com o account director" }, { title: "Account Director" }, "título excluído"],
  ["exclude na descrição", { exclude: ["unpaid"] }, { description: "Paid role" }, { description: "This is unpaid." }, "excluído por termo"],
  ["exclude na empresa", { exclude: ["golpe ltda"] }, { company: "Acme" }, { company: "Golpe Ltda" }, "excluído por termo"],
  ["include_title_any", { include_title_any: ["wordpress"] }, { title: "Dev WordPress" }, { title: "Contador" }, "título fora do perfil"],
  ["include_any junto do título", { include_title_any: ["wordpress"], include_any: ["seo"] }, { description: "Site e seo" }, { description: "Só o site" }, "descrição fora do perfil"],
  ["include_any sozinho", { include_any: ["seo"] }, { description: "Site e seo" }, { description: "Só o site" }, "fora das palavras do perfil"],
  ["locations_allow", { locations_allow: ["portugal"] }, { location: "Lisboa, Portugal" }, { location: "Tokyo, Japan" }, "localização fora do perfil"],
  ["locations_allow com remoto", { locations_allow: ["portugal"] }, { location: "Tokyo, Japan", remote: 1 }, { location: "Tokyo, Japan", remote: 0 }, "localização fora do perfil"],
  ["max_age_hours", { max_age_hours: 72 }, { source: "99freelas", posted_at: "2026-11-21T13:00:00.000Z" }, { source: "99freelas", posted_at: "2026-11-21T11:00:00.000Z" }, "anúncio antigo demais para marketplace"],
  ["max_age_hours só em marketplace", { max_age_hours: 72 }, { source: "remoteok", posted_at: "2026-11-01T12:00:00.000Z" }, { source: "99freelas", posted_at: "2026-11-01T12:00:00.000Z" }, "anúncio antigo demais para marketplace"],
  ["max_proposals", { max_proposals: 40 }, { proposals: 40 }, { proposals: 41 }, "concorrência acima do teto"],
  ["pay_floor_hourly_usd", { pay_floor_hourly_usd: 25 }, { pay_period: "hour", pay_currency: "USD", pay_max: 25 }, { pay_period: "hour", pay_currency: "USD", pay_max: 24 }, "abaixo do piso por hora"],
  ["pay_floor_fixed", { pay_floor_fixed: 500, pay_floor_currency: "BRL" }, { pay_period: "fixed", pay_currency: "BRL", pay_max: 500 }, { pay_period: "fixed", pay_currency: "BRL", pay_max: 499 }, "abaixo do piso do projeto"],
];

for (const [nome, regras, passa, cai, motivo] of PORTOES) {
  test(`portão ${nome}`, () => {
    assert.deepEqual(aplicarRegras({ ...VAGA, ...passa }, regras, agora), { passed: true, score: 1, reasons: APROVADO });
    assert.deepEqual(aplicarRegras({ ...VAGA, ...cai }, regras, agora), { passed: false, score: 0, reasons: [motivo] });
    assert.equal(aplicarRegras({ ...VAGA, ...cai }, {}, agora).passed, true);
  });
}

const REGRAS = { emprego: { include_any: ["wordpress"] }, freelance: { include_any: ["wordpress"] } };

async function executar(base, args, extras = {}) {
  const linhas = [];
  await despachar(args[0], args.slice(1), { log: (linha) => linhas.push(String(linha)) }, base, { regras: REGRAS, now: agora, ...extras });
  return JSON.parse(linhas.at(-1));
}

function vaga(native_id, extra = {}) {
  return { native_id, url: `https://exemplo.test/${native_id}`, title: `Dev WordPress ${native_id}`, company: "Acme", description: "wordpress", ...extra };
}

const novaBase = () => mkdtemp(join(tmpdir(), "ojobinho-tabela-"));

test("baseline tira da fila só o que veio antes do corte", async () => {
  const base = await novaBase();
  const db = abrirBanco(base);
  ingerirVaga(db, "remoteok", vaga("velha"), "2026-11-23T10:00:00.000Z");
  ingerirVaga(db, "remoteok", vaga("nova"), "2026-11-24T10:00:00.000Z");
  db.close();
  const fila = async () => (await executar(base, ["evaluate", "--new", "--profile", "emprego", "--json"])).items.map((item) => item.id);
  assert.deepEqual(await fila(), ["remoteok:nova", "remoteok:velha"]);
  const marcado = await executar(base, ["evaluate", "--baseline", "--profile", "emprego", "--before", "2026-11-24T00:00:00.000Z", "--json"]);
  assert.equal(marcado.baseline, 1);
  assert.deepEqual(await fila(), ["remoteok:nova"]);
});

test("evaluate --record recusa content_hash de versão antiga", async () => {
  const base = await novaBase();
  const db = abrirBanco(base);
  const antiga = ingerirVaga(db, "remoteok", vaga("1"), "2026-11-23T10:00:00.000Z");
  const atual = ingerirVaga(db, "remoteok", vaga("1", { description: "wordpress e seo" }), "2026-11-24T10:00:00.000Z");
  db.close();
  assert.notEqual(antiga.content_hash, atual.content_hash);
  const gravar = (content_hash) => executar(base, ["evaluate", "--record"], {
    entrada: JSON.stringify({ listing_id: atual.id, content_hash, profile_id: "emprego", evaluator: "grok", verdict: "maybe", json: {} }),
  });
  const contar = () => {
    const banco = abrirBanco(base);
    const { n } = banco.prepare("SELECT COUNT(*) AS n FROM evaluations").get();
    banco.close();
    return n;
  };
  await assert.rejects(gravar(antiga.content_hash), /content_hash desatualizado/);
  assert.equal(contar(), 0);
  assert.equal((await gravar(atual.content_hash)).content_hash, atual.content_hash);
  assert.equal(contar(), 1);
});

function fontes(buscas, agenda = {}) {
  const ids = Object.keys(buscas);
  return {
    fontes: ids.map((id) => ({ id, adapter: id, enabled: true, profile: ["emprego"], params: {} })),
    adaptadores: new Map(ids.map((id) => [id, { id, hosts: ["exemplo.test"], fetch: buscas[id] }])),
    capacidades: { sources: Object.fromEntries(ids.map((id) => [id, { access_policy: "approved", discovery: "yes" }])) },
    agenda: { default_min_interval_minutes: 1, floor_minutes: 1, sources: agenda },
  };
}

test("teto diário pula a fonte até o dia seguinte", async () => {
  const base = await novaBase();
  let chamadas = 0;
  const extras = fontes({ boa: async () => { chamadas += 1; return { listings: [vaga("1")], errors: [] }; } }, { boa: { max_runs_per_day: 2 } });
  const varrer = async (hora) => (await executar(base, ["scan", "--all", "--json"], { ...extras, now: new Date(hora) })).sources[0].skipped;
  assert.equal(await varrer("2026-11-24T08:00:00.000Z"), null);
  assert.equal(await varrer("2026-11-24T12:00:00.000Z"), null);
  assert.equal(await varrer("2026-11-24T16:00:00.000Z"), "rate-limit");
  assert.equal(chamadas, 2);
  assert.equal(await varrer("2026-11-25T08:00:00.000Z"), null);
  assert.equal(chamadas, 3);
});

test("fonte que falha no meio da gravação é desfeita sem afetar as outras", async () => {
  const base = await novaBase();
  let daRuim = [vaga("antiga")];
  const extras = fontes({
    ruim: async () => ({ listings: daRuim, errors: [] }),
    boa: async () => ({ listings: [vaga("ok")], errors: [] }),
  });
  await executar(base, ["scan", "--source", "ruim", "--json"], extras);
  daRuim = [vaga("antiga", { description: "wordpress mudou" }), vaga("nova"), vaga("quebrada", { title: "" })];
  const resumo = await executar(base, ["scan", "--all", "--json"], { ...extras, now: new Date("2026-11-24T16:00:00.000Z") });
  assert.deepEqual(resumo.sources.map((fonte) => [fonte.id, fonte.ok, fonte.status]), [["ruim", false, "fail"], ["boa", true, "ok"]]);
  assert.match(resumo.sources[0].error, /Vaga sem título/);

  const db = abrirBanco(base);
  const linhas = db.prepare("SELECT id, version, status, description FROM listings ORDER BY id").all().map((linha) => ({ ...linha }));
  const versoes = db.prepare("SELECT COUNT(*) AS n FROM listing_versions WHERE listing_id LIKE 'ruim:%'").get().n;
  db.close();
  assert.deepEqual(linhas, [
    { id: "boa:ok", version: 1, status: "active", description: "wordpress" },
    { id: "ruim:antiga", version: 1, status: "active", description: "wordpress" },
  ]);
  assert.equal(versoes, 1);
});
