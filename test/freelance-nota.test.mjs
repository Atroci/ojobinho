import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { despachar } from "../lib/careerops/commands.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { classificar, pontuarFreelance, validarConfig } from "../lib/freelance/nota.mjs";
import { formatarValor, sugerirPreco, verbaDeMidia } from "../lib/freelance/preco.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";

const CONFIG = validarConfig({
  currency: "BRL",
  skills: { tier_1: ["google ads", "gestor de tráfego"], tier_2: ["seo"], tier_3: ["automação"] },
  industries: ["clínica"],
  out_of_scope: ["tcc"],
  exclude_together: [["wordpress", "seo"]],
  categories: {
    google_ads: {
      keywords: ["google ads", "tráfego pago", "gestor de tráfego"],
      exclude_title: ["facebook"],
      priority: true,
      model: "monthly",
      floor: 111,
      default_price: 222,
      days: 30,
      media_budget_tiers: [{ up_to: 1000, price: 333 }, { up_to: null, price: 444 }],
    },
    seo: { keywords: ["seo", "otimização"], floor: 100, default_price: 200, days: 10 },
    automacao: { keywords: ["automação", "personagens", "arte"], priority: true },
  },
});
const vaga = (campos) => ({ title: "", description: "", tags: "", proposals: null, ...campos });

test("projeto sem habilidade em comum nunca vira proposta", () => {
  const nota = pontuarFreelance(vaga({
    title: "Arte e personagens para livro infantil",
    description: `Personagens, cenários e arte final para clínica. ${"Detalhes do projeto. ".repeat(60)}`,
  }), CONFIG);
  assert.ok(nota.fit_score >= 30, "a nota sozinha passaria no corte");
  assert.deepEqual(nota.matched_skills, []);
  assert.equal(nota.recommendation, "skip");
  assert.deepEqual(nota.flags, ["sem habilidade em comum"]);
});

test("projeto do perfil é recomendado com preço, com e sem acento", () => {
  for (const title of ["Gestor de tráfego para Google Ads", "GESTOR DE TRAFEGO para google ads"]) {
    const nota = pontuarFreelance(vaga({ title }), CONFIG);
    assert.equal(nota.recommendation, "propose");
    assert.equal(nota.category, "google_ads");
    assert.deepEqual(nota.suggested_price, { amount: 222, currency: "BRL", formatted: "R$ 222", model: "monthly", days: 30 });
  }
});

test("título define a categoria e a descrição só desempata", () => {
  const { categories } = CONFIG;
  assert.equal(classificar("google ads para clinica", "google ads para clinica | seo otimizacao", categories).id, "google_ads");
  assert.equal(classificar("google ads e seo", "google ads e seo | otimizacao", categories).id, "seo");
  assert.equal(classificar("facebook e google ads", "facebook e google ads", categories), null);
  const exige = { texto: { keywords: ["redator"], require_title_any: ["blog"] } };
  assert.equal(classificar("projeto", "projeto | redator para blog", exige), null);
  assert.equal(classificar("redator de blog", "redator de blog", exige).id, "texto");
});

test("fora do escopo e combinação excluída encerram antes da nota", () => {
  assert.deepEqual(pontuarFreelance(vaga({ title: "Google Ads", description: "Ajuda com TCC" }), CONFIG).flags, ["fora do escopo: tcc"]);
  const juntos = pontuarFreelance(vaga({ title: "Google Ads", description: "SEO em WordPress" }), CONFIG);
  assert.equal(juntos.recommendation, "skip");
  assert.equal(juntos.fit_score, 0);
});

test("termo só casa como palavra inteira", () => {
  assert.equal(pontuarFreelance(vaga({ title: "Museologia e seometria" }), CONFIG).category, null);
  assert.equal(pontuarFreelance(vaga({ title: "Site seo.com" }), CONFIG).category, null);
});

test("termo no fim da frase conta", () => {
  const nota = pontuarFreelance(vaga({ title: "Tráfego pago", description: "Preciso de Google Ads." }), CONFIG);
  assert.deepEqual(nota.matched_skills, ["google ads"]);
  assert.deepEqual(pontuarFreelance(vaga({ title: "Google Ads", description: "É para o TCC." }), CONFIG).flags, ["fora do escopo: tcc"]);
  assert.equal(classificar("google ads e facebook.", "google ads e facebook.", CONFIG.categories), null);
});

test("propose_from muda o corte e habilidade vizinha sozinha não chega a propose", () => {
  const com = (campos) => validarConfig({ ...CONFIG, categories: { automacao: { keywords: ["automação", "planilha"], priority: true, ...campos } } });
  const vizinha = vaga({ title: "Automação de planilha", description: "x".repeat(1000) });
  const nota = pontuarFreelance(vizinha, com({ propose_from: 30 }));
  assert.ok(nota.fit_score >= 30);
  assert.equal(nota.recommendation, "maybe");
  const seo = vaga({ title: "SEO e automação", description: "x".repeat(1000) });
  assert.equal(pontuarFreelance(seo, com({})).recommendation, "maybe");
  assert.equal(pontuarFreelance(seo, com({ propose_from: 40 })).recommendation, "propose");
});

test("concorrência e piso reduzem a nota; moeda diferente não é comparada", () => {
  const base = { title: "Google Ads", pay_period: "fixed", pay_currency: "BRL" };
  const livre = pontuarFreelance(vaga(base), CONFIG).fit_score;
  assert.equal(pontuarFreelance(vaga({ ...base, proposals: 15 }), CONFIG).fit_score, livre);
  assert.equal(pontuarFreelance(vaga({ ...base, proposals: 16 }), CONFIG).fit_score, livre - 8);
  assert.equal(pontuarFreelance(vaga({ ...base, proposals: 26 }), CONFIG).fit_score, livre - 15);
  const baixo = pontuarFreelance(vaga({ ...base, pay_max: 110 }), CONFIG);
  assert.equal(baixo.fit_score, livre - 20);
  assert.match(baixo.flags[0], /R\$ 110 < R\$ 111/);
  assert.equal(pontuarFreelance(vaga({ ...base, pay_max: 111 }), CONFIG).fit_score, livre);
  assert.equal(pontuarFreelance(vaga({ ...base, pay_max: 110, pay_currency: "USD" }), CONFIG).fit_score, livre);
});

test("verba de mídia lê milhar, mil e k, e não confunde com o valor do projeto", () => {
  assert.equal(verbaDeMidia("Verba de R$ 2.000,50 por mês"), 2000.5);
  assert.equal(verbaDeMidia("investimento mensal de R$ 3 mil"), 3000);
  assert.equal(verbaDeMidia("Temos R$ 5k em ads."), 5000);
  assert.equal(verbaDeMidia("1.500 reais de mídia"), 1500);
  assert.equal(verbaDeMidia("R$ 2.000 de investimento em Google Ads"), 2000);
  assert.equal(verbaDeMidia("verba de R$ 1,5 mil."), 1500);
  for (const ambigua of ["R$ 30 milhões", "R$ 3 bilhões", "R$ 1.5k", "R$ 2.5 mil", "R$ 2000.50", "R$ 2,000 por mês"]) {
    assert.equal(verbaDeMidia(`Verba de ${ambigua}`), null, ambigua);
  }
  assert.equal(verbaDeMidia("Pago R$ 500. Ads fica por minha conta"), null);
  assert.equal(verbaDeMidia("Orçamento de R$ 800 pelo projeto"), null);
  assert.equal(verbaDeMidia(null), null);
});

test("faixa de verba escolhe o preço, e só em reais", () => {
  const ads = CONFIG.categories.google_ads;
  assert.equal(sugerirPreco(ads, { verba: 1000 }).amount, 333);
  assert.equal(sugerirPreco(ads, { verba: 1001 }).amount, 444);
  assert.equal(sugerirPreco(ads).amount, 222);
  assert.equal(sugerirPreco(ads, { moeda: "EUR", verba: 1000 }).amount, 222);
  assert.equal(sugerirPreco({ default_price: null }), null);
  assert.equal(sugerirPreco(null), null);
});

test("valor em reais é formatado uma vez e recusa texto", () => {
  assert.equal(formatarValor(12000), "R$ 12.000");
  assert.equal(formatarValor(1234.56), "R$ 1.234,56");
  assert.equal(formatarValor(1500), "R$ 1.500");
  assert.equal(formatarValor(-0.5), "R$ -0,50");
  assert.equal(formatarValor(null), "");
  assert.throws(() => formatarValor("1.234,56"), /número/);
  assert.throws(() => formatarValor(NaN), /número/);
  assert.throws(() => formatarValor(1e21), /grande demais/);
});

test("configuração inválida diz qual campo corrigir", () => {
  const com = (campos) => ({ ...CONFIG, categories: { seo: { keywords: ["seo"], ...campos } } });
  assert.throws(() => validarConfig(com({ default_price: "500,00" })), /categories\.seo\.default_price/);
  assert.throws(() => validarConfig(com({ keywords: "seo" })), /categories\.seo\.keywords/);
  assert.throws(() => validarConfig(com({ media_budget_tiers: [{ up_to: 200, price: 1 }, { up_to: 100, price: 2 }] })), /media_budget_tiers/);
  assert.throws(() => validarConfig({ ...CONFIG, currency: "real" }), /currency/);
  assert.throws(() => validarConfig(com({ priority: "true" })), /priority/);
  assert.throws(() => validarConfig(com({ propose_from: 101 })), /propose_from/);
  assert.throws(() => validarConfig(com({ keyword: ["seo"] })), /categories\.seo\.keyword não é/);
  assert.throws(() => validarConfig({ ...CONFIG, skills: { tier1: ["seo"] } }), /skills\.tier1 não é/);
  assert.throws(() => validarConfig({ ...CONFIG, exclude_together: [["SEO", "seo"]] }), /exclude_together/);
  assert.throws(() => validarConfig({ ...CONFIG, out_of_scope: [" "] }), /out_of_scope/);
  assert.throws(() => validarConfig({ ...CONFIG, out_of_scope: "tcc" }), /out_of_scope/);
});

test("config de exemplo é válida e não traz preço", async () => {
  const exemplo = validarConfig(JSON.parse(await readFile(new URL("../config/freelance.example.json", import.meta.url), "utf8")));
  for (const categoria of Object.values(exemplo.categories)) {
    assert.deepEqual([categoria.floor, categoria.default_price, categoria.days], [null, null, null]);
  }
});

test("pontuar ordena a fila freelance e não grava avaliação", async () => {
  const base = await mkdtemp(join(tmpdir(), "ojobinho-pontuar-"));
  await mkdir(join(base, "config"));
  const agora = new Date("2026-12-23T12:00:00.000Z");
  const db = abrirBanco(base);
  const inserir = (native_id, title) => ingerirVaga(db, "99freelas", {
    native_id, title, url: `https://exemplo.test/${native_id}`, company: "SEO Google Ads Ltda", description: "", employment_type: "freelance",
  }, agora.toISOString());
  inserir("1", "Logotipo");
  inserir("2", "Gestor de tráfego Google Ads");
  db.close();

  const executar = async (...valores) => {
    const linhas = [];
    await despachar("pontuar", valores, { log: (linha) => linhas.push(linha) }, base, { now: agora, regras: { emprego: {}, freelance: {} } });
    return JSON.parse(linhas.join("\n"));
  };
  assert.equal((await executar()).configured, false);
  await writeFile(join(base, "config/freelance.json"), JSON.stringify(CONFIG));
  const resumo = await executar();
  assert.equal(resumo.configured, true);
  assert.deepEqual(resumo.items.map((item) => [item.title, item.recommendation]), [["Gestor de tráfego Google Ads", "propose"], ["Logotipo", "skip"]]);
  assert.deepEqual((await executar("--limit", "1")).items.map((item) => item.title), ["Gestor de tráfego Google Ads"]);
  const uma = await executar("--id", resumo.items[1].id);
  assert.deepEqual(uma.items.map((item) => item.title), ["Logotipo"]);
  assert.deepEqual(uma.items[0].matched_skills, [], "nome do cliente não é habilidade");
  await assert.rejects(executar("--id", "nao-existe"), /Vaga não encontrada/);
  await assert.rejects(executar("--id"), /--id precisa de um valor/);
  await assert.rejects(executar("--id", ""), /--id precisa de um valor/);

  const depois = abrirBanco(base);
  assert.equal(depois.prepare("SELECT COUNT(*) AS n FROM evaluations").get().n, 0);
  assert.equal(depois.prepare("SELECT COUNT(*) AS n FROM applications").get().n, 0);
  depois.close();
});
