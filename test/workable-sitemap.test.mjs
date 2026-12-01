import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { XML_GLOBAL_WORKABLE, normalizarWorkable, urlWorkableProibida } from "../adapters/sources/workable.mjs";
import { analisarSitemap, normalizarSitemap, resolverSitemap } from "../adapters/sources/sitemap.mjs";

const widget = {
  name: "Oficina",
  jobs: [{
    title: "Dev WordPress",
    shortcode: "ABC123",
    url: "https://apply.workable.com/j/ABC123",
    city: "Porto",
    country: "Portugal",
    telecommuting: true,
    employment_type: "Full-time",
    published_on: "2026-11-02",
    department: "Produto",
  }],
};

const indice = `<?xml version="1.0"?><sitemapindex>
<sitemap><loc>https://carreiras.exemplo.test/jobs.xml</loc></sitemap>
<sitemap><loc>https://outro.exemplo.test/jobs.xml</loc></sitemap>
</sitemapindex>`;
const filho = `<?xml version="1.0"?><urlset>
<url><loc>https://carreiras.exemplo.test/jobs/dev-wordpress/</loc></url>
<url><loc>https://carreiras.exemplo.test/about</loc></url>
<url><loc>https://evil.exemplo.test/jobs/seo-manager/</loc></url>
</urlset>`;

function xml(corpo, tipo = "application/xml") {
  return new Response(corpo, { status: 200, headers: { "content-type": tipo } });
}

test("Workable lê a conta pedida e recusa o XML global", async () => {
  assert.equal(urlWorkableProibida(XML_GLOBAL_WORKABLE), true);
  assert.equal(urlWorkableProibida("https://apply.workable.com/api/v1/widget/accounts/acme"), false);
  const vaga = normalizarWorkable({ ...widget.jobs[0], company: "Oficina" });
  assert.equal(vaga.company, "Oficina");
  assert.equal(vaga.remote, true);
  assert.equal(vaga.location, "Porto, Portugal");
  assert.equal(vaga.employment_type, "full_time");
  assert.equal(vaga.employer_url, "https://apply.workable.com/j/ABC123");

  const { default: workable } = await import("../adapters/sources/workable.mjs");
  let pedidos = [];
  await assert.rejects(() => workable.fetch({
    feed: XML_GLOBAL_WORKABLE,
    accounts: [{ slug: "acme", company: "Acme" }],
  }, { fetchImpl: async () => { throw new Error("não buscar"); } }), /XML global/);

  const lido = await workable.fetch({
    accounts: [
      { slug: "critical-manufacturing", company: "Critical Manufacturing" },
      { slug: "oficina", company: "Oficina" },
    ],
  }, {
    sleep: async () => {},
    fetchImpl: async (url) => {
      pedidos.push(String(url));
      if (String(url).includes("oficina")) return new Response("no", { status: 404, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify(widget), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.deepEqual(pedidos, [
    "https://apply.workable.com/api/v1/widget/accounts/critical-manufacturing",
    "https://apply.workable.com/api/v1/widget/accounts/oficina",
  ]);
  assert.equal(lido.partial, true);
  assert.equal(normalizarWorkable(lido.listings[0]).title, "Dev WordPress");
  assert.equal(pedidos.some((url) => url.includes("workable.xml")), false);
});

test("sitemap fica no host configurado e ignora o resto", async () => {
  assert.equal(resolverSitemap("http://carreiras.exemplo.test/sitemap.xml"), "");
  assert.equal(resolverSitemap("https://127.0.0.1/sitemap.xml"), "");
  assert.equal(resolverSitemap(XML_GLOBAL_WORKABLE), "");
  const direto = analisarSitemap(filho, {
    jobPath: /^\/jobs\/(?<slug>[a-z0-9-]+)\/?$/,
    company: "Oficina",
    origem: "https://carreiras.exemplo.test/sitemap.xml",
  });
  assert.equal(direto.listings.length, 1);
  assert.equal(normalizarSitemap(direto.listings[0]).title, "dev wordpress");

  const { default: sitemap } = await import("../adapters/sources/sitemap.mjs");
  const pedidos = [];
  const lido = await sitemap.fetch({
    company: "Oficina",
    sitemap_url: "https://carreiras.exemplo.test/sitemap.xml",
    job_path: "^/jobs/(?<slug>[a-z0-9-]+)/?$",
    max_sitemaps: 4,
  }, {
    sleep: async () => {},
    fetchImpl: async (url) => {
      pedidos.push(String(url));
      return xml(String(url).endsWith("/sitemap.xml") ? indice : filho);
    },
  });
  assert.deepEqual(pedidos, [
    "https://carreiras.exemplo.test/sitemap.xml",
    "https://carreiras.exemplo.test/jobs.xml",
  ]);
  assert.equal(lido.listings.length, 1);
  assert.equal(lido.listings[0].company, "Oficina");
});

test("a configuração liga uma conta Workable e deixa o sitemap de exemplo desligado", async () => {
  const fontes = JSON.parse(await readFile(new URL("../config/careerops.sources.json", import.meta.url), "utf8"));
  const agenda = JSON.parse(await readFile(new URL("../config/agenda.json", import.meta.url), "utf8"));
  const workable = fontes.sources.find((item) => item.id === "workable");
  assert.equal(workable.enabled, true);
  assert.deepEqual(workable.params.accounts, [
    { slug: "critical-manufacturing", company: "Critical Manufacturing", enabled: true },
  ]);
  assert.equal(agenda.sources.workable.min_interval_minutes, 720);
  const exemplo = fontes.sources.find((item) => item.id === "sitemap-exemplo");
  assert.equal(exemplo.enabled, false);
  assert.equal(exemplo.adapter, "sitemap");
  assert.match(exemplo.params.job_path, /\(\?<slug>/);
});
