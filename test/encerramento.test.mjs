import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { carregarAdaptadores, executarFonte } from "../adapters/registry.mjs";
import { despachar } from "../lib/careerops/commands.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { descobrir } from "../lib/discovery.mjs";

const agenda = { timezone: "Europe/Lisbon", default_min_interval_minutes: 240, floor_minutes: 180, ceiling_minutes: 1440, sources: {} };
const aprovada = { access_policy: "approved", discovery: "yes" };
const regras = { emprego: {}, freelance: {} };
const BLOQUEIO = "<!DOCTYPE html><html><title>Just a moment...</title><body>Verify you are human</body></html>";
const reais = await carregarAdaptadores();

const json = (corpo) => new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
const texto = (corpo, tipo = "text/html") => new Response(corpo, { headers: { "content-type": tipo } });
const dia = (n) => new Date(Date.UTC(2026, 0, 1 + n, 12));
const serie = (n, fn, inicio = 0) => Array.from({ length: n }, (_, i) => fn(inicio + i));

async function cenario(adapter, params = {}, adaptadores = reais) {
  const base = await mkdtemp(join(tmpdir(), "encerramento-"));
  const consultar = (sql, ...args) => {
    const db = abrirBanco(base);
    try {
      return db.prepare(sql).all(...args).map((linha) => ({ ...linha }));
    } finally {
      db.close();
    }
  };
  return {
    base,
    consultar,
    async varrer(n, fetchImpl) {
      const linhas = [];
      await despachar("scan", ["--source", adapter, "--json"], { log: (valor) => linhas.push(String(valor)) }, base, {
        fontes: [{ id: adapter, adapter, enabled: true, profile: ["emprego"], params }],
        adaptadores, capacidades: { sources: { [adapter]: aprovada } }, agenda, regras,
        now: dia(n), sleep: async () => {}, fetchImpl,
      });
      return JSON.parse(linhas.at(-1)).sources[0];
    },
    contar: () => Object.fromEntries(consultar("SELECT status, COUNT(*) AS n FROM listings GROUP BY status").map((linha) => [linha.status, linha.n])),
    fonte: () => consultar("SELECT * FROM sources WHERE id = ?", adapter)[0],
  };
}

const arbeitnow = (n, inicio = 0) => json({ data: serie(n, (i) => ({ slug: `s${i}`, title: `Vaga ${i}`, url: `https://www.arbeitnow.com/jobs/s${i}`, company_name: "Acme" }), inicio) });
const ashby = (ids) => json({ jobs: ids.map((id) => ({ id: `v${id}`, title: `Vaga ${id}`, jobUrl: `https://jobs.ashbyhq.com/acme/v${id}` })) });
const quadro = { board: "acme", company: "Acme" };
const rss = (host, n) => texto(`<?xml version="1.0"?>\n<rss version="2.0"><channel>${serie(n, (i) => `<item><title>Vaga ${i}</title><link>https://${host}/jobs/${i}</link></item>`).join("")}</channel></rss>`, "application/rss+xml");

test("janela móvel não encerra ausente e continua a contar como leitura boa", async () => {
  const c = await cenario("arbeitnow");
  await c.varrer(0, async () => arbeitnow(100));
  const lida = await c.varrer(1, async () => arbeitnow(100, 80));
  assert.equal(lida.status, "ok");
  assert.equal(lida.error, null);
  assert.deepEqual(c.contar(), { active: 180 });
  const fonte = c.fonte();
  assert.equal(fonte.last_ok_at, dia(1).toISOString());
  assert.equal(fonte.last_rows, 100);
  assert.equal(fonte.fail_streak, 0);
  assert.equal(fonte.suspect_streak, 0);
});

test("adaptador que não declara leitura completa não encerra ausente", async () => {
  let ids = [1, 2];
  const novo = { id: "novo", async fetch() { return { listings: ids.map((id) => ({ native_id: String(id), title: `Vaga ${id}`, url: `https://exemplo.test/${id}` })), errors: [] }; } };
  const c = await cenario("novo", {}, new Map([["novo", novo]]));
  await c.varrer(0);
  ids = [1];
  await c.varrer(1);
  assert.deepEqual(c.contar(), { active: 2 });
});

test("quadro inteiro encerra a ausente e reativa a que volta", async () => {
  const c = await cenario("ashby", quadro);
  await c.varrer(0, async () => ashby([1, 2, 3]));
  await c.varrer(1, async () => ashby([1, 2]));
  assert.deepEqual(c.contar(), { active: 2, gone: 1 });
  await c.varrer(2, async () => ashby([1, 2, 3]));
  assert.deepEqual(c.contar(), { active: 3 });
});

test("só declaram leitura completa os adaptadores que leem o quadro inteiro", async () => {
  const vaga = { id: 1, title: "Dev", content: "", location: { name: "Porto" }, absolute_url: "https://boards.greenhouse.io/acme/jobs/1" };
  const respostas = {
    greenhouse: [quadro, json({ jobs: [vaga] })],
    lever: [{ site: "acme" }, json([{ id: "a1", text: "Dev", descriptionPlain: "", categories: { location: "Porto" }, hostedUrl: "https://jobs.lever.co/acme/a1" }])],
    ashby: [quadro, ashby([1])],
    workable: [{ accounts: [{ slug: "acme", company: "Acme" }] }, json({ jobs: [{ title: "Dev", shortcode: "A", url: "https://apply.workable.com/j/A" }] })],
  };
  for (const [id, [params, resposta]] of Object.entries(respostas)) {
    const lido = await executarFonte({ id, params }, reais.get(id), aprovada, { fetchImpl: async () => resposta, sleep: async () => {} });
    assert.equal(lido.exhaustive, true, id);
  }
  const semConta = await executarFonte({ id: "workable", params: { accounts: [{ slug: "acme", company: "Acme", enabled: false }] } }, reais.get("workable"), aprovada, { fetchImpl: async () => json({}) });
  assert.equal(semConta.exhaustive, false);
});

test("linha ilegível no quadro inteiro impede o encerramento", async () => {
  const c = await cenario("ashby", quadro);
  await c.varrer(0, async () => ashby([1, 2, 3]));
  const lida = await c.varrer(1, async () => json({ jobs: [
    { id: "v1", title: "Vaga 1", jobUrl: "https://jobs.ashbyhq.com/acme/v1" },
    { id: "v2", title: "Vaga 2", jobUrl: "https://jobs.ashbyhq.com/acme/v2" },
    { id: "v3", title: "Vaga 3" },
  ] }));
  assert.equal(lida.status, "ok");
  assert.deepEqual(c.contar(), { active: 3 });
});

test("em janela, encerra 30 dias depois da primeira leitura boa que não trouxe a vaga", async () => {
  const c = await cenario("arbeitnow");
  await c.varrer(0, async () => arbeitnow(5));
  for (const n of [10, 39]) {
    await c.varrer(n, async () => arbeitnow(5, 3));
    assert.deepEqual(c.contar(), { active: 8 });
  }
  await c.varrer(40, async () => arbeitnow(5, 3));
  assert.deepEqual(c.contar(), { active: 5, gone: 3 });
  const [antiga] = c.consultar("SELECT last_seen_at FROM listings WHERE native_id = 's0'");
  assert.equal(antiga.last_seen_at, dia(0).toISOString());
  await c.varrer(41, async () => arbeitnow(5));
  assert.deepEqual(c.contar(), { active: 8 });
});

test("prazo de 30 dias não corre em leitura falhada, parcial, suspeita, de outra fonte ou em vaga ingerida à mão", async () => {
  const c = await cenario("arbeitnow");
  await c.varrer(0, async () => arbeitnow(12));
  await writeFile(join(c.base, "manual.json"), JSON.stringify([{ slug: "mao", title: "Da pessoa", url: "https://www.arbeitnow.com/jobs/mao" }]));
  const opcoes = { adaptadores: reais, now: new Date(dia(0).getTime() + 60_000) };
  await despachar("ingest", ["--source", "arbeitnow", "--file", "manual.json", "--json"], { log() {} }, c.base, opcoes);
  await despachar("ingest", ["--source", "upwork", "--file", "manual.json", "--json"], { log() {} }, c.base, opcoes);

  const falhou = await c.varrer(40, async () => new Response("no", { status: 404 }));
  assert.equal(falhou.status, "partial");
  assert.deepEqual(c.contar(), { active: 14 });
  const suspeita = await c.varrer(41, async () => arbeitnow(2, 50));
  assert.equal(suspeita.suspect, true);
  assert.deepEqual(c.contar(), { active: 16 });
  // Pausa, falha e leitura suspeita não contam: a primeira leitura boa sem as vagas é a do dia 42.
  for (const n of [42, 71]) {
    await c.varrer(n, async () => arbeitnow(2, 50));
    assert.deepEqual(c.contar(), { active: 16 });
  }
  await c.varrer(72, async () => arbeitnow(2, 50));
  assert.deepEqual(c.contar(), { active: 4, gone: 12 });
  assert.deepEqual(c.consultar("SELECT DISTINCT status FROM listings WHERE title = 'Da pessoa'"), [{ status: "active" }]);
});

test("página de bloqueio com HTTP 200 não passa por feed vazio", async () => {
  const hosts = {
    nodesk: "nodesk.co", weworkremotely: "weworkremotely.com", jobspresso: "jobspresso.co", "startup-jobs": "startup.jobs",
    "wordpress-jobs": "jobs.wordpress.net", "carga-de-trabalhos": "cargadetrabalhos.pt", realworkfromanywhere: "www.realworkfromanywhere.com",
  };
  for (const [id, host] of Object.entries(hosts)) {
    const c = await cenario(id);
    assert.equal((await c.varrer(0, async () => rss(host, 12))).status, "ok", id);
    for (const n of [1, 2]) {
      const lida = await c.varrer(n, async () => texto(BLOQUEIO));
      assert.match(lida.status, /^(fail|partial)$/, id);
    }
    assert.deepEqual(c.contar(), { active: 12 }, id);
    assert.equal(c.fonte().last_ok_at, dia(0).toISOString(), id);
  }
  const vazio = await cenario("nodesk");
  assert.equal((await vazio.varrer(0, async () => rss("nodesk.co", 0))).status, "ok");
  const cortado = await cenario("nodesk");
  assert.equal((await cortado.varrer(0, async () => texto("<rss><channel><item><title>A</title>", "application/xml"))).status, "fail");
});

test("sitemap exige envelope e zero vagas não encerra", async () => {
  const c = await cenario("sitemap", { company: "Acme", sitemap_url: "https://acme.test/sitemap.xml", job_path: "^/jobs/(?<slug>[a-z0-9-]+)$" });
  const mapa = (urls) => texto(`<?xml version="1.0"?><urlset>${urls.map((url) => `<url><loc>https://acme.test${url}</loc></url>`).join("")}</urlset>`, "application/xml");
  await c.varrer(0, async () => mapa(["/jobs/a", "/jobs/b", "/jobs/c"]));
  for (const n of [1, 2]) assert.equal((await c.varrer(n, async () => texto(BLOQUEIO))).status, "fail");
  for (const n of [3, 4]) await c.varrer(n, async () => mapa(["/vagas/a", "/vagas/b"]));
  assert.deepEqual(c.contar(), { active: 3 });
  await c.varrer(5, async () => mapa(["/jobs/a", "/jobs/b"]));
  assert.deepEqual(c.contar(), { active: 2, gone: 1 });
});

test("listagem HTML sem nenhum cartão é leitura não confirmada, sempre suspeita", async () => {
  const cartoes = {
    "99freelas": () => serie(12, (i) => `<li class="result-item"><h1 class="title"><a href="/project/site-${1000 + i}">Site ${i}</a></h1></li>`).join(""),
    "net-empregos": () => serie(12, (i) => `<div class="job-item media"><a href="/${1000000 + i}/vaga-x/">Vaga ${i}</a><li>x</li></div>`).join(""),
  };
  for (const [id, pagina] of Object.entries(cartoes)) {
    const c = await cenario(id, { queries: ["web"], pages: 1 });
    await c.varrer(0, async () => texto(pagina()));
    for (const n of [40, 41, 42]) {
      const lida = await c.varrer(n, async () => texto(BLOQUEIO));
      assert.equal(lida.suspect, true, id);
    }
    assert.deepEqual(c.contar(), { active: 12 }, id);
    assert.equal(c.fonte().last_ok_at, dia(0).toISOString(), id);
    assert.equal(c.fonte().last_rows, 12, id);
  }
});

test("linhas que chegam e não são reconhecidas aparecem como erro parcial", async () => {
  const c = await cenario("remoteok");
  await c.varrer(0, async () => json([{ legal: "aviso" }, ...serie(12, (i) => ({ id: i + 1, position: `Vaga ${i}`, url: `https://remoteok.com/${i}` }))]));
  for (const n of [1, 2]) {
    const lida = await c.varrer(n, async () => json([{ legal: "aviso" }, { id: 1, job_title: "campo mudou", url: "https://remoteok.com/1" }]));
    assert.equal(lida.status, "partial");
    assert.match(lida.error, /nenhuma reconhecida/);
  }
  assert.deepEqual(c.contar(), { active: 12 });
  assert.equal(c.fonte().last_ok_at, dia(0).toISOString());
});

test("fonte em que o filtro legítimo tira tudo não vira falha", async () => {
  const casos = {
    remoteok: [{}, json([{ legal: "aviso" }])],
    manfred: [{}, json([{ id: 1, slug: "dev", position: "Dev", status: "CLOSED" }])],
    gupy: [{ keywords: ["seo"] }, json({ data: [{ id: 1, name: "SEO", jobUrl: "https://acme.gupy.io/job/1", careerPageName: "Confidencial" }] })],
    freelancer: [{}, json({ result: { projects: [{ id: 1, title: "Site", seo_url: "web/site-1", status: "closed" }] } })],
    "a16z-speedrun": [{}, json({ jobs: [{ id: "1", title: "Dev", url: "https://speedrun-talent-network.com/jobs/1", location: "New York" }], has_more: false })],
  };
  for (const [id, [params, resposta]] of Object.entries(casos)) {
    const lido = await executarFonte({ id, params }, reais.get(id), aprovada, { fetchImpl: async () => resposta, sleep: async () => {} });
    assert.equal(lido.rows, 0, id);
    assert.equal(lido.partial, false, id);
    assert.equal(lido.error, null, id);
  }
});

test("Oracle distingue filtro geográfico de resposta com campos trocados", async () => {
  const params = { tenants: [{ host: "estm.fa.em2.oraclecloud.com", siteNumber: "CX_1", company: "Acme" }] };
  const ler = (vagas) => executarFonte({ id: "oracle-hcm", params }, reais.get("oracle-hcm"), aprovada, {
    sleep: async () => {},
    fetchImpl: async () => json({ items: [{ TotalJobsCount: vagas.length, requisitionList: vagas }] }),
  });
  const fora = await ler([{ Id: "1", Title: "Analyst", PrimaryLocation: "Denver", PrimaryLocationCountry: "US" }]);
  assert.equal(fora.partial, false);
  assert.equal(fora.exhaustive, true);
  const semLocal = await ler([{ Id: "1", Title: "Analyst", Place: "Porto" }]);
  assert.equal(semLocal.partial, true);
  assert.equal(semLocal.exhaustive, false);
  const semId = await ler([{ JobId: "1", Title: "Analyst", PrimaryLocation: "Porto", PrimaryLocationCountry: "PT" }]);
  assert.equal(semId.partial, true);
  assert.equal(semId.exhaustive, false);
});

test("descobrir só marca indisponível na segunda resposta vazia seguida", async () => {
  const baseDir = await mkdtemp(join(tmpdir(), "descobrir-vazio-"));
  await mkdir(join(baseDir, "config"), { recursive: true });
  await writeFile(join(baseDir, "config/fontes.json"), JSON.stringify({ fontes: [{ provider: "gupy", id: "acme", company: "Acme" }] }));
  const vagas = [{ id: 1, title: "Dev" }, { id: 2, title: "SEO" }];
  const rodar = async (n, jobs) => {
    await descobrir({
      baseDir,
      now: () => dia(n),
      fetchImpl: async () => (jobs
        ? texto(`<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { jobs } } })}</script>`)
        : new Response("erro", { status: 500 })),
    });
    return JSON.parse(await readFile(join(baseDir, "data/descobertas.json"), "utf8"));
  };
  const estados = (lista) => lista.map((vaga) => vaga.status);
  await rodar(0, vagas);
  assert.deepEqual(estados(await rodar(1, [])), ["ativa", "ativa"]);
  const voltou = await rodar(2, vagas);
  assert.equal(voltou.some((vaga) => "emptyStreak" in vaga), false);
  assert.deepEqual(estados(await rodar(3, [])), ["ativa", "ativa"]);
  assert.deepEqual(estados(await rodar(4, null)), ["ativa", "ativa"]);
  const fechadas = await rodar(5, []);
  assert.deepEqual(estados(fechadas), ["indisponivel", "indisponivel"]);
  assert.equal(fechadas.some((vaga) => "emptyStreak" in vaga), false);
  assert.deepEqual(estados(await rodar(6, [vagas[0]])).sort(), ["ativa", "indisponivel"]);
});

test("corrida gravada por versão antiga, sem status, não inicia o prazo", async () => {
  const c = await cenario("arbeitnow");
  await c.varrer(0, async () => arbeitnow(5));
  await c.varrer(1, async () => arbeitnow(5, 3));
  const db = abrirBanco(c.base);
  db.exec("UPDATE run_sources SET status = NULL");
  db.close();
  await c.varrer(40, async () => arbeitnow(5, 3));
  assert.deepEqual(c.contar(), { active: 8 });
});

test("linha que a fonte declara fechada encerra a vaga na hora, mesmo em janela", async () => {
  const manfred = (fechadas) => json(serie(12, (i) => ({ id: i + 1, slug: `d${i}`, position: `Dev ${i}`, status: i < fechadas ? "CLOSED" : "ACTIVE" })));
  const freelancer = (fechadas, minimo = 500) => json({ result: { projects: serie(12, (i) => ({
    id: i + 1, title: `Site ${i}`, seo_url: `web/site-${i}`, status: i < fechadas ? "closed" : "active", budget: { maximum: i < 6 ? minimo : 500 },
  })) } });
  for (const [id, params, corpo] of [["manfred", {}, manfred], ["freelancer", { min_budget: 100 }, freelancer]]) {
    const c = await cenario(id, params);
    await c.varrer(0, async () => corpo(0));
    await c.varrer(1, async () => corpo(4, 50));
    assert.deepEqual(c.contar(), { active: 8, gone: 4 }, id);
    await c.varrer(2, async () => corpo(0));
    assert.deepEqual(c.contar(), { active: 12 }, id);
  }
  // Orçamento abaixo do piso é filtro da pessoa, não fecho.
  const c = await cenario("freelancer", { min_budget: 100 });
  await c.varrer(0, async () => freelancer(0));
  await c.varrer(1, async () => freelancer(0, 50));
  assert.deepEqual(c.contar(), { active: 12 });
});

test("sitemap cortado é erro e filho saltado não deixa encerrar", async () => {
  const params = { company: "Acme", sitemap_url: "https://acme.test/sitemap.xml", job_path: "^/jobs/(?<slug>[a-z0-9-]+)$" };
  const urls = (de, ate) => serie(ate - de, (i) => `<url><loc>https://acme.test/jobs/v${i}</loc></url>`, de).join("");
  const c = await cenario("sitemap", params);
  await c.varrer(0, async () => texto(`<urlset>${urls(0, 12)}</urlset>`, "application/xml"));
  const cortado = await c.varrer(1, async () => texto(`<urlset>${urls(0, 7)}<url><lo`, "application/xml"));
  assert.equal(cortado.status, "fail");
  assert.deepEqual(c.contar(), { active: 12 });

  for (const filho of ["https://acme.test/b.xml.gz", "https://outro.test/b.xml"]) {
    const d = await cenario("sitemap", params);
    const servir = (segundo) => async (url) => texto(String(url).endsWith("/sitemap.xml")
      ? `<sitemapindex><sitemap><loc>https://acme.test/a.xml</loc></sitemap><sitemap><loc>${segundo}</loc></sitemap></sitemapindex>`
      : `<urlset>${String(url).endsWith("/a.xml") ? urls(0, 7) : urls(7, 12)}</urlset>`, "application/xml");
    await d.varrer(0, servir("https://acme.test/b.xml"));
    assert.equal((await d.varrer(1, servir(filho))).status, "ok");
    assert.deepEqual(d.contar(), { active: 12 }, filho);
  }
});

test("conta Workable desligada não tem as vagas encerradas de imediato", async () => {
  const contas = (ligada) => ({ accounts: [{ slug: "a", company: "A" }, { slug: "b", company: "B", enabled: ligada }] });
  const ler = (params) => executarFonte({ id: "workable", params }, reais.get("workable"), aprovada, {
    sleep: async () => {},
    fetchImpl: async () => json({ jobs: [{ title: "Dev", shortcode: "A", url: "https://apply.workable.com/j/A" }] }),
  });
  assert.equal((await ler(contas(true))).exhaustive, true);
  const desligada = await ler(contas(false));
  assert.equal(desligada.exhaustive, false);
  assert.equal(desligada.partial, false);
});

test("envelope RSS aceita variações válidas e recusa Atom com entradas", async () => {
  const itens = serie(3, (i) => `<item><title>Dev ${i}</title><link>https://nodesk.co/jobs/${i}</link></item>`).join("");
  const casos = {
    bom: [`\uFEFF<?xml version="1.0"?><rss><channel>${itens}</channel></rss>`, "ok", 3],
    doctype: [`<?xml version="1.0"?><!DOCTYPE rss PUBLIC "-//Netscape//DTD RSS 0.91//EN" "x"><rss><channel>${itens}</channel></rss>`, "ok", 3],
    rdf: [`<RDF xmlns="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${itens}</RDF>`, "ok", 3],
    aviso: [`<br />\n<b>Notice</b>: x\n<rss>${itens}</rss>`, "ok", 3],
    fechado: ['<rss version="2.0"/>', "ok", 0],
    atomVazio: ['<feed xmlns="http://www.w3.org/2005/Atom"></feed>', "ok", 0],
    atom: ['<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Dev</title></entry></feed>', "fail", 0],
    html: [`<!DOCTYPE html><html><body><rss>${itens}</rss></body></html>`, "fail", 0],
    tagParecida: ["<feed-back></feed-back>", "fail", 0],
  };
  for (const [nome, [corpo, status, linhas]] of Object.entries(casos)) {
    const c = await cenario("nodesk");
    const lida = await c.varrer(0, async () => texto(corpo, "application/xml"));
    assert.deepEqual([lida.status, lida.rows], [status, linhas], nome);
  }
});

test("leitura que só parou no teto continua parcial, mas deixa a vaga vencer; com erro, não", async () => {
  const vaga = (i) => ({ Id: String(i), Title: `Analyst ${i}`, PrimaryLocation: "Porto", PrimaryLocationCountry: "PT" });
  const tenants = [{ host: "estm.fa.em2.oraclecloud.com", siteNumber: "CX_1", company: "Acme" }];
  const pagina = (inicio) => async () => json({ items: [{ TotalJobsCount: 90, requisitionList: serie(2, vaga, inicio) }] });
  const c = await cenario("oracle-hcm", { limit: 2, max_pages: 1, tenants });
  await c.varrer(0, pagina(1));
  assert.equal((await c.varrer(1, pagina(3))).status, "partial");
  await c.varrer(30, pagina(3));
  assert.deepEqual(c.contar(), { active: 4 });
  await c.varrer(31, pagina(3));
  assert.deepEqual(c.contar(), { active: 2, gone: 2 });

  const outro = { host: "ecyq.fa.em2.oraclecloud.com", siteNumber: "CX_1", company: "Caiu" };
  const d = await cenario("oracle-hcm", { limit: 2, max_pages: 1, tenants: [...tenants, outro] });
  const comFalha = (inicio) => async (url) => (String(url).includes("ecyq") ? new Response("no", { status: 404 }) : pagina(inicio)());
  for (const [n, inicio] of [[0, 1], [1, 3], [40, 3], [80, 3]]) await d.varrer(n, comFalha(inicio));
  assert.deepEqual(d.contar(), { active: 4 });
});

test("Oracle: linha sem local descartada impede o encerramento", async () => {
  const c = await cenario("oracle-hcm", { tenants: [{ host: "estm.fa.em2.oraclecloud.com", siteNumber: "CX_1", company: "Acme" }] });
  const servir = (semLocal) => async () => json({ items: [{ TotalJobsCount: 4, requisitionList: serie(4, (i) => ({
    Id: String(i), Title: `Analyst ${i}`, ...(i <= semLocal ? {} : { PrimaryLocation: "Porto", PrimaryLocationCountry: "PT" }),
  }), 1) }] });
  await c.varrer(0, servir(0));
  assert.equal((await c.varrer(1, servir(1))).status, "ok");
  assert.deepEqual(c.contar(), { active: 4 });
});

test("leitura que parou no teto guarda a contagem: queda brusca na primeira leitura inteira é suspeita", async () => {
  const vaga = (i) => ({ Id: String(i), Title: `Analyst ${i}`, PrimaryLocation: "Porto", PrimaryLocationCountry: "PT" });
  const params = { limit: 12, max_pages: 1, tenants: [{ host: "estm.fa.em2.oraclecloud.com", siteNumber: "CX_1", company: "Acme" }] };
  const pagina = (n, total) => async () => json({ items: [{ TotalJobsCount: total, requisitionList: serie(n, vaga, 1) }] });
  const c = await cenario("oracle-hcm", params);
  assert.equal((await c.varrer(0, pagina(12, 90))).status, "partial");
  const curta = await c.varrer(1, pagina(2, 2));
  assert.equal(curta.suspect, true);
  assert.deepEqual(c.contar(), { active: 12 });
  await c.varrer(2, pagina(2, 2));
  assert.deepEqual(c.contar(), { active: 2, gone: 10 }, "confirmada na segunda leitura");
});

test("sitemap lido com zero vagas não encerra nem depois de 30 dias", async () => {
  const c = await cenario("sitemap", { company: "Acme", sitemap_url: "https://acme.test/sitemap.xml", job_path: "^/jobs/(?<slug>[a-z0-9-]+)$" });
  const mapa = (pasta) => async () => texto(`<?xml version="1.0"?><urlset>${["a", "b", "c"].map((slug) => `<url><loc>https://acme.test/${pasta}/${slug}</loc></url>`).join("")}</urlset>`, "application/xml");
  await c.varrer(0, mapa("jobs"));
  for (const n of [2, 20, 33, 70]) assert.equal((await c.varrer(n, mapa("careers"))).suspect, true);
  assert.deepEqual(c.contar(), { active: 3 });
});
