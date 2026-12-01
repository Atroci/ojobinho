import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { aplicarMigracoes, abrirBanco } from "../lib/db/index.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";
import { despachar } from "../lib/careerops/commands.mjs";

const regras = { emprego: { include_any: ["wordpress"] }, freelance: {} };
const agora = "2026-12-01T12:00:00.000Z";

function ioDe() {
  const linhas = [];
  return { linhas, log: (valor) => linhas.push(String(valor)) };
}

function vaga(id, fonte, extra = {}) {
  return {
    native_id: id,
    url: `https://exemplo.test/${fonte}/${id}`,
    title: "Dev WordPress",
    company: "Acme",
    description: "wordpress",
    ...extra,
  };
}

test("a fila fica com o quadro do empregador e guarda a URL dele", async () => {
  const base = await mkdtemp(join(tmpdir(), "empregador-"));
  const db = abrirBanco(base);
  ingerirVaga(db, "remoteok", vaga("ag", "remoteok", { employer_url: "http://inseguro.test/x" }), agora, { first_seen_at: agora });
  ingerirVaga(db, "greenhouse-acme", vaga("emp", "greenhouse-acme"), agora, { first_seen_at: agora });
  const agregada = db.prepare("SELECT employer_url, cluster_id FROM listings WHERE native_id = 'ag'").get();
  const empresa = db.prepare("SELECT employer_url, canonical_url, cluster_id FROM listings WHERE native_id = 'emp'").get();
  assert.equal(agregada.cluster_id, empresa.cluster_id);
  assert.equal(agregada.employer_url, empresa.canonical_url);
  assert.equal(empresa.employer_url, empresa.canonical_url);
  db.close();

  const fila = ioDe();
  await despachar("evaluate", ["--new", "--profile", "emprego", "--json"], fila, base, { regras, now: new Date(agora) });
  const itens = JSON.parse(fila.linhas.at(-1)).items;
  assert.deepEqual(itens.map((item) => item.id), ["greenhouse-acme:emp"]);

  const sozinha = await mkdtemp(join(tmpdir(), "empregador-so-"));
  const db2 = abrirBanco(sozinha);
  ingerirVaga(db2, "remoteok", vaga("solo", "remoteok"), agora, { first_seen_at: agora });
  db2.close();
  const outra = ioDe();
  await despachar("evaluate", ["--new", "--profile", "emprego", "--json"], outra, sozinha, { regras, now: new Date(agora) });
  assert.equal(JSON.parse(outra.linhas.at(-1)).items[0].id, "remoteok:solo");
});

test("migração de employer_url não apaga a vaga antiga", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE listings (id TEXT PRIMARY KEY, title TEXT)");
  db.prepare("INSERT INTO listings (id, title) VALUES ('antiga', 'Dev')").run();
  aplicarMigracoes(db);
  const linha = db.prepare("SELECT title, employer_url FROM listings WHERE id = 'antiga'").get();
  assert.equal(linha.title, "Dev");
  assert.equal(linha.employer_url, null);
  db.close();
});
