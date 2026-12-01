import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { aplicarMigracoes } from "../lib/db/index.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { chaveTitulo, detectarReposts } from "../lib/careerops/reposts.mjs";
import { despachar } from "../lib/careerops/commands.mjs";

const regras = { emprego: { include_any: ["wordpress"] }, freelance: { include_any: ["wordpress"] } };
const agenda = { timezone: "Europe/Lisbon", default_min_interval_minutes: 240, floor_minutes: 180, ceiling_minutes: 1440, sources: {} };

function ioDe() {
  const linhas = [];
  return { linhas, log: (valor) => linhas.push(String(valor)) };
}

function linha(parcial) {
  return {
    id: parcial.id,
    source: parcial.source ?? "greenhouse-acme",
    companyKey: parcial.companyKey ?? "acme",
    title: parcial.title ?? "Backend Engineer",
    url: parcial.url,
    date: parcial.date,
  };
}

test("conjunto de palavras ignora ordem e pontuação, e cidade diferente não junta", () => {
  assert.equal(chaveTitulo("Backend Engineer"), chaveTitulo("Engineer, Backend"));
  assert.notEqual(chaveTitulo("Backend Engineer Berlin"), chaveTitulo("Backend Engineer Lisbon"));
  assert.equal(chaveTitulo("Não remunerado"), chaveTitulo("nao remunerado"));
});

test("repost exige a mesma fonte, URLs diferentes e dois dias dentro da janela", () => {
  const pares = detectarReposts([
    linha({ id: "a", url: "https://boards.greenhouse.io/acme/jobs/1", date: "2026-01-01T10:00:00.000Z" }),
    linha({ id: "b", url: "https://boards.greenhouse.io/acme/jobs/2", date: "2026-01-12T10:00:00.000Z", title: "Engineer Backend" }),
    linha({ id: "c", source: "lever-acme", url: "https://jobs.lever.co/acme/3", date: "2026-01-20T10:00:00.000Z" }),
    linha({ id: "d", url: "https://boards.greenhouse.io/acme/jobs/1", date: "2026-01-02T10:00:00.000Z" }),
    linha({ id: "e", source: "remoteok", url: "https://remoteok.com/1", date: "2026-01-01T00:00:00.000Z" }),
    linha({ id: "f", source: "remoteok", url: "https://remoteok.com/2", date: "2026-02-01T00:00:00.000Z" }),
    linha({ id: "g", companyKey: "", url: "https://boards.greenhouse.io/acme/jobs/9", date: "2026-01-03T00:00:00.000Z" }),
    linha({ id: "h", url: "https://boards.greenhouse.io/acme/jobs/8", date: "2026-01-01T00:00:00.000Z", title: "Backend Engineer Berlin" }),
  ]);
  assert.equal(pares.length, 1);
  assert.equal(pares[0].source, "greenhouse-acme");
  assert.equal(pares[0].repost_count, 2);
  assert.deepEqual(pares[0].ids.sort(), ["a", "b"]);
  assert.equal(detectarReposts([
    linha({ id: "mesmo", url: "https://boards.greenhouse.io/acme/jobs/1", date: "2026-01-01T00:00:00.000Z" }),
    linha({ id: "dia", url: "https://boards.greenhouse.io/acme/jobs/2", date: "2026-01-01T20:00:00.000Z" }),
  ]).length, 0);
  assert.equal(detectarReposts([
    linha({ id: "velha", url: "https://boards.greenhouse.io/acme/jobs/1", date: "2026-01-01T00:00:00.000Z" }),
    linha({ id: "longe", url: "https://boards.greenhouse.io/acme/jobs/2", date: "2026-05-01T00:00:00.000Z" }),
  ], { janela: 90 }).length, 0);
});

test("migração soma colunas sem apagar a linha antiga", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE listings (id TEXT PRIMARY KEY, status TEXT)");
  db.prepare("INSERT INTO listings (id, status) VALUES ('antiga', 'active')").run();
  aplicarMigracoes(db);
  const linhaAntiga = db.prepare("SELECT status, ghost_suspect, repost_count FROM listings WHERE id = 'antiga'").get();
  assert.equal(linhaAntiga.status, "active");
  assert.equal(linhaAntiga.ghost_suspect, 0);
  assert.equal(linhaAntiga.repost_count, 0);
  aplicarMigracoes(db);
  db.close();
});

test("reposts grava a marca, evaluate deixa por último e retain-days não apaga", async () => {
  const base = await mkdtemp(join(tmpdir(), "reposts-"));
  const db = abrirBanco(base);
  const gravar = (id, fonte, dia, titulo = "Dev WordPress") => ingerirVaga(db, fonte, {
    native_id: id,
    url: `https://exemplo.test/${fonte}/${id}`,
    title: titulo,
    company: "Acme",
    description: "wordpress",
  }, dia, { first_seen_at: dia });
  gravar("nova", "greenhouse-acme", "2026-03-01T00:00:00.000Z");
  gravar("velha", "greenhouse-acme", "2026-01-01T00:00:00.000Z", "WordPress Dev");
  gravar("agregada", "remoteok", "2026-01-01T00:00:00.000Z");
  gravar("agregada-2", "remoteok", "2026-02-01T00:00:00.000Z");
  db.close();

  const io = ioDe();
  await despachar("reposts", ["--json"], io, base, { now: new Date("2026-03-15T00:00:00.000Z") });
  const resumo = JSON.parse(io.linhas.at(-1));
  assert.equal(resumo.clusters, 1);
  assert.equal(resumo.listings, 2);
  assert.equal(resumo.retain_days, null);

  const fila = ioDe();
  await despachar("evaluate", ["--new", "--profile", "emprego", "--json"], fila, base, { regras, now: new Date("2026-03-15T00:00:00.000Z") });
  const itens = JSON.parse(fila.linhas.at(-1)).items;
  const fantasmas = itens.filter((item) => item.ghost_suspect);
  const limpas = itens.filter((item) => !item.ghost_suspect);
  assert.equal(fantasmas.length, 2);
  assert.ok(itens.indexOf(limpas[0]) < itens.indexOf(fantasmas[0]));

  const estado = ioDe();
  await despachar("status", ["--json"], estado, base, { regras, agenda, now: new Date("2026-03-15T00:00:00.000Z") });
  assert.equal(JSON.parse(estado.linhas.at(-1)).ghost_suspects, 2);

  const antes = abrirBanco(base);
  const totalAntes = antes.prepare("SELECT COUNT(*) AS n FROM listings").get().n;
  antes.close();
  const curto = ioDe();
  await despachar("reposts", ["--retain-days", "30", "--json"], curto, base, { now: new Date("2026-03-15T00:00:00.000Z") });
  const depois = JSON.parse(curto.linhas.at(-1));
  assert.equal(depois.clusters, 0);
  const db2 = abrirBanco(base);
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM listings").get().n, totalAntes);
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM listings WHERE ghost_suspect = 1").get().n, 0);
  db2.close();

  await assert.rejects(
    () => despachar("reposts", ["--retain-days", "ontem", "--json"], ioDe(), base),
    /inteiro/,
  );
});
