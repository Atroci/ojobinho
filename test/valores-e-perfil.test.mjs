import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { despachar } from "../lib/careerops/commands.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { verbaDeMidia } from "../lib/freelance/preco.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";

test("verba de outro período não é lida como mensal", () => {
  for (const texto of [
    "Verba de R$ 50 por dia",
    "Verba de R$ 50/dia",
    "Verba de R$ 50 (diária)",
    "R$ 50 em ads por dia",
    "R$ 50 de verba diária",
    "R$ 500 de mídia semanais",
    "Orçamento semanal: R$ 500 em ads",
    "Verba de R$ 24.000 por ano",
    "Verba de R$ 24 mil anuais",
    "100 reais de mídia por semana",
    "Verba de R$ 3.000 pelo projeto",
    "Verba de R$ 3.000 para o projeto todo",
    "Verba de R$ 3.000 no total",
    "Verba de R$ 3.000 para a campanha inteira",
    "Verba de R$ 9.000 para 3 meses",
    "Verba de R$ 700 por 7 dias",
    "Verba mensal de R$ 50 por dia",
    "Verba de R$ 50 diários, uns R$ 1.500 mensais",
  ]) assert.equal(verbaDeMidia(texto), null, texto);
});

test("período mensal explícito vale mesmo com outro prazo na frase", () => {
  assert.equal(verbaDeMidia("Verba de R$ 2.000 por mês, com relatório semanal"), 2000);
  assert.equal(verbaDeMidia("Verba mensal de R$ 2.000 e relatório semanal"), 2000);
  assert.equal(verbaDeMidia("R$ 2.000 de investimento em Google Ads por mês"), 2000);
  assert.equal(verbaDeMidia("Relatório semanal. Verba de R$ 2.000. Reunião diária."), 2000);
});

test("milhar separado por espaço não vira outro número", () => {
  for (const espaco of [" ", "\u00a0", "\u202f", "\u2009"]) {
    for (const texto of [`Verba de R$ 2${espaco}000`, `Verba de R$ 12${espaco}500,50 por mês`, `R$ 2${espaco}000 em ads`, `2${espaco}500 reais de mídia`, `Verba de R$ 2 mil${espaco}500`]) {
      assert.equal(verbaDeMidia(texto), null, JSON.stringify(texto));
    }
  }
  assert.equal(verbaDeMidia("Verba de R$ 2.000 e 3 campanhas"), 2000);
  assert.equal(verbaDeMidia("Verba de R$\u00a02.000"), 2000);
});

test("rascunho mostra a verba lida para quem revisa", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "ojobinho-verba-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const db = abrirBanco(base);
  const inserir = (native_id, description) => ingerirVaga(db, "99freelas", { native_id, title: "Google Ads", url: `https://exemplo.test/${native_id}`, description }, "2026-12-23T12:00:00.000Z").id;
  const mensal = inserir("1", "Google Ads com verba de R$ 2.000 por mês");
  const diaria = inserir("2", "Google Ads com verba de R$ 50 por dia");
  db.close();
  await mkdir(join(base, "config"));
  await writeFile(join(base, "config/freelance.json"), JSON.stringify({
    currency: "BRL",
    skills: { tier_1: ["google ads"] },
    categories: { ads: { keywords: ["google ads"], priority: true, model: "monthly", default_price: 111, media_budget_tiers: [{ up_to: 1000, price: 222 }, { up_to: null, price: 333 }] } },
  }));
  const executar = async (...valores) => {
    const linhas = [];
    await despachar("rascunho", valores, { log: (linha) => linhas.push(linha) }, base, { now: new Date("2026-12-23T12:00:00.000Z") });
    return linhas.join("\n");
  };
  const lida = JSON.parse(await executar("--id", mensal, "--json"));
  assert.deepEqual([lida.media_budget_brl, lida.suggested_price.amount], [2000, 333]);
  assert.match(await executar("--id", mensal), /\nVerba de mídia lida no anúncio: R\$ 2\.000 por mês\. Confira\.\n/);
  const naoLida = JSON.parse(await executar("--id", diaria, "--json"));
  assert.deepEqual([naoLida.media_budget_brl, naoLida.suggested_price.amount], [null, 111]);
  assert.doesNotMatch(await executar("--id", diaria), /Verba de mídia/);
});

test("valor em texto só entra no banco quando não há dúvida", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "ojobinho-valores-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const db = abrirBanco(base);
  t.after(() => db.close());
  let n = 0;
  const ler = (pay_max, pay_currency) => {
    n += 1;
    const { id } = ingerirVaga(db, "manual", { native_id: String(n), title: `Vaga ${n}`, url: `https://exemplo.test/${n}`, pay_max, pay_currency });
    return db.prepare("SELECT pay_max FROM listings WHERE id = ?").get(id).pay_max;
  };
  for (const [texto, moeda, esperado] of [
    ["1500", null, 1500], ["1500.50", null, 1500.5], ["1500,50", null, 1500.5], ["35,5", "EUR", 35.5], ["35.5", "EUR", 35.5],
    ["1500.000", "BRL", 1500], ["0.500", "BRL", 0.5],
    ["1.500", "BRL", 1500], ["80.000", "eur", 80000], ["1.500", "USD", null], ["1.500", null, null],
    ["1,500", "USD", 1500], ["1,500", "GBP", 1500], ["1,500", "BRL", null], ["1,500", null, null],
    ["1.500,00", null, 1500], ["1,500.00", null, 1500], ["1.234.567", null, 1234567], ["1,234,567.8", null, 1234567.8],
    ["2 000", null, 2000], ["2\u00a0000,50", null, 2000.5], [" 1500 ", null, 1500],
    ["1.500,000", "BRL", null], ["1.50.000", "BRL", null], ["1.500.00", "BRL", null], ["15 00", "BRL", null],
    ["a combinar", "BRL", null], ["1500-2000", "BRL", null], ["", "BRL", null], ["  ", "BRL", null],
    [1.5, "BRL", 1.5], [1500, null, 1500], [0, "BRL", 0], [null, "BRL", null], [Number.NaN, "BRL", null],
  ]) assert.equal(ler(texto, moeda), esperado, `${JSON.stringify(texto)} ${moeda}`);
});
