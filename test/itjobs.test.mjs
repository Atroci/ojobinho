import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { URL_FEED_ITJOBS, analisarItjobs, camposItjobs, normalizarItjobs } from "../adapters/sources/itjobs.mjs";

const feed = `<?xml version="1.0"?>
<rss><channel>
<item>
<title>Dev WordPress</title>
<link>https://www.itjobs.pt/oferta/1?utm_source=feed</link>
<pubDate>Mon, 02 Nov 2026 10:00:00 GMT</pubDate>
<description><![CDATA[Função: Dev WordPress<br />Empresa: Oficina<br />Tipo: Full-time<br />Contrato: Contrato sem termo<br />Localidade: Lisboa, Porto<br />Modelo de trabalho: Remoto<br />Salário anual: n/d]]></description>
</item>
<item>
<title><![CDATA[XML <item> Developer]]></title>
<link>https://itjobs.pt/oferta/2</link>
<description><![CDATA[Empresa: Beta<br />Tipo: Part-time<br />Localidade: Coimbra<br />Modelo de trabalho: Híbrido]]></description>
</item>
<item>
<title>Sem empresa</title>
<link>https://www.itjobs.pt/oferta/3</link>
<description><![CDATA[Função: X<br />Empresa: n/d<br />Localidade: Porto]]></description>
</item>
<item>
<title>Fora</title>
<link>https://evil.example/job/1</link>
<description><![CDATA[Empresa: Acme<br />Localidade: Lisboa]]></description>
</item>
</channel></rss>`;

test("ITJobs lê empresa, local e modelo, e larga linha sem empregador ou fora do host", () => {
  assert.equal(camposItjobs("Empresa: n/d<br />Localidade: Lisboa").has("empresa"), false);
  const lido = analisarItjobs(feed);
  assert.equal(lido.partial, false);
  assert.equal(lido.listings.length, 2);
  const primeira = normalizarItjobs(lido.listings[0]);
  assert.equal(primeira.url, "https://www.itjobs.pt/oferta/1");
  assert.equal(primeira.company, "Oficina");
  assert.equal(primeira.location, "Lisboa, Porto");
  assert.equal(primeira.remote, true);
  assert.equal(primeira.employment_type, "full_time");
  assert.equal(primeira.posted_at, "2026-11-02T10:00:00.000Z");
  const segunda = normalizarItjobs(lido.listings[1]);
  assert.equal(segunda.title, "XML <item> Developer");
  assert.equal(segunda.employment_type, "part_time");
  assert.equal(segunda.remote, false);
  assert.equal(analisarItjobs(feed, { limite: 1 }).partial, true);
  assert.throws(() => analisarItjobs("<html></html>"), /rss/);
});

test("o pedido do ITJobs é o RSS público, sem chave", async () => {
  const fontes = JSON.parse(await readFile(new URL("../config/careerops.sources.json", import.meta.url), "utf8"));
  const fonte = fontes.sources.find((item) => item.id === "itjobs");
  assert.equal(fonte.enabled, true);
  assert.equal(fonte.adapter, "itjobs");
  const agenda = JSON.parse(await readFile(new URL("../config/agenda.json", import.meta.url), "utf8"));
  assert.equal(agenda.sources.itjobs.min_interval_minutes, 720);
  const { default: itjobs } = await import("../adapters/sources/itjobs.mjs");
  let pedido = "";
  const resultado = await itjobs.fetch({}, {
    sleep: async () => {},
    fetchImpl: async (url) => {
      pedido = String(url);
      return new Response(feed, { status: 200, headers: { "content-type": "application/rss+xml" } });
    },
  });
  assert.equal(pedido, URL_FEED_ITJOBS);
  assert.equal(resultado.listings.length, 2);
  assert.equal(resultado.errors.length, 0);
});
