import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { abrirBanco } from "../lib/db/index.mjs";
import { buscarJson, buscarTexto } from "../lib/careerops/http.mjs";
import { despachar, estadoFonte } from "../lib/careerops/commands.mjs";

const agenda = { timezone: "Europe/Lisbon", default_min_interval_minutes: 240, floor_minutes: 180, ceiling_minutes: 1440, sources: {} };
const agora = new Date("2026-12-01T12:00:00.000Z");

function ioDe() {
  const linhas = [];
  return { linhas, log: (valor) => linhas.push(String(valor)) };
}

function jsonResposta(status, corpo, extra = {}) {
  return new Response(corpo, { status, headers: { "content-type": "application/json", ...extra } });
}

test("timeout, 5xx e 429 têm uma nova tentativa; 404 não", async () => {
  const esperas = [];
  let n = 0;
  const json = await buscarJson("https://remoteok.com/api", ["remoteok.com"], {
    sleep: async (ms) => esperas.push(ms),
    fetchImpl: async () => {
      n += 1;
      if (n === 1) return jsonResposta(429, "no", { "retry-after": "2" });
      return jsonResposta(200, "[1]");
    },
  });
  assert.deepEqual(json, [1]);
  assert.equal(n, 2);
  assert.deepEqual(esperas, [2000]);

  let faltas = 0;
  await assert.rejects(() => buscarJson("https://remoteok.com/api", ["remoteok.com"], {
    sleep: async () => {},
    fetchImpl: async () => {
      faltas += 1;
      return jsonResposta(404, "no");
    },
  }), /HTTP 404/);
  assert.equal(faltas, 1);

  let tempos = 0;
  await assert.rejects(() => buscarTexto("https://weworkremotely.com/remote-jobs.rss", ["weworkremotely.com"], {
    sleep: async () => {},
    fetchImpl: async () => {
      tempos += 1;
      throw new Error("Fonte excedeu timeout de 20 ms.");
    },
  }), /timeout/);
  assert.equal(tempos, 2);
});

test("página incompleta fica com status partial e a falha fica fail", async () => {
  assert.equal(estadoFonte({ ok: true, skipped: "not-due", complete: false }), "skipped");
  assert.equal(estadoFonte({ ok: false, complete: false }), "fail");
  assert.equal(estadoFonte({ ok: true, complete: false, partial: true }), "partial");
  assert.equal(estadoFonte({ ok: true, complete: true }), "ok");

  const base = await mkdtemp(join(tmpdir(), "partial-"));
  const adaptadores = new Map([[
    "parcial",
    {
      id: "parcial",
      async fetch() {
        return {
          listings: [{ native_id: "1", title: "Dev WordPress", url: "https://exemplo.test/1", company: "Acme", description: "wordpress" }],
          errors: ["página 2 em falta"],
          partial: true,
        };
      },
      normalize(vaga) { return vaga; },
    },
  ]]);
  const saida = ioDe();
  await despachar("scan", ["--source", "parcial", "--json"], saida, base, {
    now: agora,
    agenda,
    adaptadores,
    fontes: [{ id: "parcial", adapter: "parcial", enabled: true, profile: ["emprego"], params: {} }],
    capacidades: { sources: { parcial: { access_policy: "approved", discovery: "yes" } } },
  });
  const resumo = JSON.parse(saida.linhas.at(-1));
  assert.equal(resumo.sources[0].status, "partial");
  assert.equal(resumo.sources[0].ok, true);
  assert.equal(resumo.sources[0].rows, 1);
  const db = abrirBanco(base);
  assert.equal(db.prepare("SELECT status, ok FROM run_sources").get().status, "partial");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM listings").get().n, 1);
  db.close();
});
