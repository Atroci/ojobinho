import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { normalizarOracleHcm } from "../adapters/sources/oracle-hcm.mjs";
import { aplicarMigracoes, abrirBanco } from "../lib/db/index.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";
import { lerFecho, prazoEncerrado } from "../lib/careerops/fecho.mjs";
import { despachar } from "../lib/careerops/commands.mjs";

const agora = new Date("2026-12-01T12:00:00.000Z");
const regras = { emprego: { include_any: ["wordpress"] }, freelance: {} };

function ioDe() {
  const linhas = [];
  return { linhas, log: (valor) => linhas.push(String(valor)) };
}

test("fecho lê o dia e o instante, e o dia de hoje continua aberto", () => {
  assert.equal(lerFecho({ validThrough: "2026-12-31" }), "2026-12-31");
  assert.equal(lerFecho({ raw: { PostingEndDate: "2026-11-01T00:00:00Z" } }), "2026-11-01T00:00:00.000Z");
  assert.equal(lerFecho({ closes_at: "n/d" }), null);
  assert.equal(lerFecho({ closes_at: "2026-02-31" }), null);
  assert.equal(prazoEncerrado({ closes_at: "2026-12-01" }, agora), false);
  assert.equal(prazoEncerrado({ closes_at: "2026-11-30" }, agora), true);
  assert.equal(prazoEncerrado({ closes_at: "2026-12-01T11:00:00.000Z" }, agora), true);
  assert.equal(prazoEncerrado({ closes_at: null }, agora), false);
});

test("evaluate e digest saltam anúncio cujo fecho já passou", async () => {
  const base = await mkdtemp(join(tmpdir(), "fecho-"));
  const db = abrirBanco(base);
  ingerirVaga(db, "remoteok", {
    native_id: "aberta",
    url: "https://exemplo.test/aberta",
    title: "Dev WordPress",
    company: "Acme",
    description: "wordpress",
    closes_at: "2026-12-20",
  }, agora.toISOString(), { first_seen_at: agora.toISOString() });
  ingerirVaga(db, "remoteok", {
    native_id: "fechada",
    url: "https://exemplo.test/fechada",
    title: "Loja WordPress",
    company: "Acme",
    description: "wordpress",
    closes_at: "2026-11-01",
  }, agora.toISOString(), { first_seen_at: agora.toISOString() });
  assert.equal(db.prepare("SELECT closes_at FROM listings WHERE native_id = 'aberta'").get().closes_at, "2026-12-20");
  db.close();

  const fila = ioDe();
  await despachar("evaluate", ["--new", "--profile", "emprego", "--json"], fila, base, { regras, now: agora });
  const itens = JSON.parse(fila.linhas.at(-1)).items;
  assert.deepEqual(itens.map((item) => item.id), ["remoteok:aberta"]);

  const digest = ioDe();
  await despachar("digest", ["--today", "--json"], digest, base, { regras, now: agora });
  const resumo = JSON.parse(digest.linhas.at(-1));
  assert.equal(resumo.new.some((item) => item.id === "remoteok:fechada"), false);
  assert.equal(resumo.new.some((item) => item.id === "remoteok:aberta"), true);
  assert.equal(resumo.queue.some((item) => item.id === "remoteok:fechada"), false);
});

test("Oracle grava PostingEndDate e a migração preserva a linha", () => {
  const vaga = normalizarOracleHcm({
    Id: "2001",
    Title: "Maritime Surveyor",
    PostedDate: "2026-11-18",
    PostingEndDate: "2026-12-15",
    PrimaryLocationCountry: "PT",
    PrimaryLocation: "Lisbon, Portugal",
    ShortDescriptionStr: "Vaga de exemplo.",
    host: "estm.fa.em2.oraclecloud.com",
    siteNumber: "CX_1",
    company: "DNV",
  });
  assert.equal(vaga.closes_at, "2026-12-15");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE listings (id TEXT PRIMARY KEY, title TEXT, repost_count INTEGER NOT NULL DEFAULT 0, ghost_suspect INTEGER NOT NULL DEFAULT 0)");
  db.prepare("INSERT INTO listings (id, title) VALUES ('antiga', 'Dev')").run();
  aplicarMigracoes(db);
  const linha = db.prepare("SELECT title, closes_at FROM listings WHERE id = 'antiga'").get();
  assert.equal(linha.title, "Dev");
  assert.equal(linha.closes_at, null);
  db.close();
});
