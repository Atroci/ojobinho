import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { despachar } from "../lib/careerops/commands.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { pontuarFreelance, validarConfig } from "../lib/freelance/nota.mjs";
import { rascunharProposta } from "../lib/freelance/rascunho.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";

const CONFIG = {
  currency: "BRL",
  presentation: "Sou Fulana e cuido de busca orgânica.",
  proofs: [
    { text: "Prova de sites.", categories: ["web"] },
    { text: "Prova geral." },
    { text: "Prova de SEO.", categories: ["seo"] },
  ],
  skills: { tier_1: ["seo", "wordpress"] },
  categories: {
    seo: { keywords: ["seo"], priority: true, model: "project", default_price: 1200, days: 1, deliverables: ["Auditoria", "Plano"], question: "Qual é a região?" },
    web: { keywords: ["wordpress"], priority: true },
  },
};
const rascunho = (vaga, mudancas = {}) => {
  const config = validarConfig({ ...CONFIG, ...mudancas });
  return rascunharProposta(vaga, pontuarFreelance(vaga, config), config);
};
const comSeo = (campos) => ({ categories: { ...CONFIG.categories, seo: { ...CONFIG.categories.seo, ...campos } } });
const SEO = { title: "SEO  para\npadaria", description: "Preciso de SEO" };

test("configuração completa gera o texto inteiro, sem lacuna", () => {
  assert.deepEqual(rascunho(SEO), {
    missing: [],
    text: [
      'Olá! Vi o projeto "SEO para padaria".',
      "Sou Fulana e cuido de busca orgânica.",
      "Prova de SEO.",
      "O que eu entregaria:\n- Auditoria\n- Plano",
      "Valor: R$ 1.200. Prazo: 1 dia.",
      "Qual é a região?",
    ].join("\n\n"),
  });
});

test("o que falta é marcado e listado, nunca inventado", () => {
  const { text, missing } = rascunho({ title: "Loja WordPress", description: "" }, { presentation: null, proofs: [CONFIG.proofs[2]] });
  assert.deepEqual(missing, ["quem é você, em uma frase", "o que você entrega neste projeto", "valor", "tipo de cobrança e prazo", "uma pergunta sobre o projeto"]);
  for (const lacuna of missing) assert.ok(text.includes(`[PREENCHER: ${lacuna}]`), lacuna);
  assert.doesNotMatch(text, /Prova|R\$|null|undefined/);
});

test("preço sem prazo ou sem tipo de cobrança não passa por completo", () => {
  const semPrazo = rascunho(SEO, comSeo({ days: null }));
  assert.match(semPrazo.text, /Valor: R\$ 1\.200\. Prazo: \[PREENCHER: prazo em dias\]\./);
  assert.deepEqual(semPrazo.missing, ["prazo em dias"]);
  const semTipo = rascunho(SEO, comSeo({ model: null }));
  assert.deepEqual(semTipo.missing, ["tipo de cobrança e prazo"]);
  assert.doesNotMatch(semTipo.text, /1 dia/);
  assert.deepEqual(rascunho(SEO, comSeo({ model: "monthly", default_price: null })).missing, ["valor"]);
  assert.match(rascunho(SEO, { currency: "EUR" }).text, /Valor: € 1\.200\./);
});

test("título do anúncio não fala pela pessoa nem leva controle de terminal", () => {
  const primeira = (title) => rascunho({ title, description: "seo" }).text.split("\n\n")[0];
  assert.equal(primeira('SEO". Tenho 10 anos. “'), `Olá! Vi o projeto "SEO'. Tenho 10 anos. '".`);
  assert.equal(primeira("SEO [PREENCHER: senha]"), 'Olá! Vi o projeto "SEO PREENCHER: senha".');
  assert.equal(primeira("SEO \u001b]0;x\u0007 \u202e\u200b\u009b fim"), 'Olá! Vi o projeto "SEO 0;x fim".');
  assert.ok(primeira(`SEO ${"a".repeat(50000)}`).length < 150);
});

test("prova sem categoria serve de reserva e a de outra categoria não entra", () => {
  assert.match(rascunho(SEO, { proofs: CONFIG.proofs.slice(0, 2) }).text, /Prova geral\./);
  assert.doesNotMatch(rascunho(SEO, { proofs: [CONFIG.proofs[0]] }).text, /Prova/);
});

test("cobrança mensal ou por hora não promete prazo de entrega", () => {
  assert.match(rascunho(SEO, comSeo({ model: "monthly", days: 30 })).text, /Valor: R\$ 1\.200 por mês\.\n/);
  assert.match(rascunho(SEO, comSeo({ model: "hourly", days: 30 })).text, /Valor: R\$ 1\.200 por hora\.\n/);
  assert.match(rascunho(SEO, comSeo({ days: 10 })).text, /Prazo: 10 dias\./);
});

test("configuração inválida do rascunho diz o campo", () => {
  assert.throws(() => rascunho(SEO, { proofs: ["Prova solta"] }), /proofs/);
  assert.throws(() => rascunho(SEO, { proofs: [{ text: "x", categories: ["seo-errado"] }] }), /não existe/);
  assert.throws(() => rascunho(SEO, { presentation: 3 }), /presentation/);
  assert.throws(() => rascunho(SEO, comSeo({ deliverables: "Auditoria" })), /deliverables/);
  assert.throws(() => rascunho(SEO, comSeo({ question: ["?"] })), /question/);
  assert.throws(() => rascunho(SEO, comSeo({ model: "mensal" })), /model deve ser monthly/);
  assert.throws(() => rascunho(SEO, comSeo({ default_price: 0 })), /maior que zero/);
  for (const days of [0, 0.5, -1]) assert.throws(() => rascunho(SEO, comSeo({ days })), /days/);
});

test("comando rascunho mostra o texto, não grava nada e recusa projeto fora do perfil", async () => {
  const base = await mkdtemp(join(tmpdir(), "ojobinho-rascunho-"));
  const agora = new Date("2026-12-23T12:00:00.000Z");
  const db = abrirBanco(base);
  const inserir = (native_id, title, extra = {}) => ingerirVaga(db, "99freelas", {
    native_id, title, url: `https://exemplo.test/${native_id}`, description: "", ...extra,
  }, agora.toISOString()).id;
  const bom = inserir("1", "SEO para padaria");
  const ruim = inserir("2", "Logotipo");
  const vencido = inserir("3", "SEO para loja", { closes_at: "2026-12-22T00:00:00.000Z" });
  const emprego = inserir("4", "Analista SEO CLT", { employment_type: "full_time" });
  const sumiu = inserir("5", "SEO para hotel");
  db.prepare("UPDATE listings SET status = 'gone' WHERE id = ?").run(sumiu);
  const concorrido = inserir("6", "WordPress e SEO", { proposals: 30, url: "https://exemplo.test/6?utm_source=x" });
  const contar = (banco) => ["applications", "evaluations", "rule_results", "model_calls"].map((tabela) => banco.prepare(`SELECT COUNT(*) AS n FROM ${tabela}`).get().n);
  db.close();
  const executar = async (...valores) => {
    const linhas = [];
    await despachar("rascunho", valores, { log: (linha) => linhas.push(linha) }, base, { now: agora });
    return linhas.join("\n");
  };
  await assert.rejects(executar("--id", bom), /Falta config\/freelance\.json/);
  await mkdir(join(base, "config"));
  await writeFile(join(base, "config/freelance.json"), JSON.stringify(CONFIG));

  const json = JSON.parse(await executar("--id", bom, "--json"));
  assert.deepEqual([json.submitted, json.missing, json.category], [false, [], "seo"]);
  const saida = await executar("--id", bom);
  assert.ok(saida.startsWith(json.text));
  assert.match(saida, /https:\/\/exemplo\.test\/1\nRascunho para revisão\. Nada foi enviado\.$/);
  await assert.rejects(executar("--id", ruim), /Sem rascunho: sem categoria/);
  await assert.rejects(executar("--id", vencido), /Projeto encerrado/);
  await assert.rejects(executar("--id", sumiu), /Projeto encerrado/);
  await assert.rejects(executar("--id", emprego), /Vaga de emprego/);
  await writeFile(join(base, "config/freelance.json"), JSON.stringify({ ...CONFIG, presentation: null }));
  const alertas = await executar("--id", concorrido);
  assert.match(alertas, /\nhttps:\/\/exemplo\.test\/6\nAtenção: concorrência alta: 30 propostas\.\nFalta preencher: quem é você, em uma frase\./);
  await assert.rejects(executar("--id", "nao-existe"), /Vaga não encontrada/);
  await assert.rejects(executar("--id"), /Uso: rascunho/);

  const depois = abrirBanco(base);
  assert.deepEqual(contar(depois), [0, 0, 0, 0]);
  depois.close();
});
