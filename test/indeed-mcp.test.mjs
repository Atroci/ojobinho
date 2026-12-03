import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { carregarFontes } from "../lib/careerops/config.mjs";
import { despachar } from "../lib/careerops/commands.mjs";
import { coletar, comandoIndeed, entrar } from "../lib/indeed/comandos.mjs";
import { ARQUIVO_SESSAO, criarSessao } from "../lib/indeed/sessao.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { servidorMcp, servidorOauth } from "../scripts/test-support/mcp-indeed.mjs";

const raiz = fileURLToPath(new URL("..", import.meta.url));
const agora = new Date("2026-11-23T10:00:00.000Z");
const buscas = [
  { country: "Portugal", location: "Lisboa, Portugal", query: "SEO", profile: "emprego" },
  { country: "Portugal", location: "Porto, Portugal", query: "wordpress", profile: "freelance" },
  { country: "Brasil", location: "Brasil", query: "SEO", profile: "emprego" },
];

function ioDe() {
  const linhas = [];
  const erros = [];
  return {
    linhas,
    erros,
    log: (valor) => linhas.push(String(valor)),
    error: (valor) => erros.push(String(valor)),
  };
}

async function baseComBuscas() {
  const base = await mkdtemp(join(tmpdir(), "indeed-mcp-"));
  await mkdir(join(base, "config"), { recursive: true });
  await writeFile(join(base, "config/indeed-mcp.searches.json"), JSON.stringify(buscas));
  return base;
}

function fetchLocal(extra) {
  return async (url, init) => {
    const alvo = new URL(url);
    if (alvo.hostname !== "127.0.0.1" && alvo.hostname !== "localhost") {
      throw new Error(`rede externa bloqueada: ${alvo.hostname}`);
    }
    if (extra) {
      const resposta = await extra(url, init);
      if (resposta) return resposta;
    }
    return fetch(url, init);
  };
}

test("login grava o token fora do Git e não pede o currículo", { timeout: 20000 }, async () => {
  const oauth = await servidorOauth();
  const base = await baseComBuscas();
  const io = ioDe();
  try {
    const codigo = await entrar({
      base,
      io,
      endpoint: oauth.url,
      porta: 0,
      fetchImpl: fetchLocal(),
      abrir: async (url) => {
        const autorizacao = new URL(url);
        assert.equal(autorizacao.searchParams.get("code_challenge_method"), "S256");
        assert.ok(autorizacao.searchParams.get("code_challenge"));
        assert.equal(autorizacao.searchParams.get("scope"), "job_seeker.jobs.search offline_access");
        const resposta = await fetch(url, { redirect: "manual" });
        assert.equal(resposta.status, 302);
        const pagina = await fetch(resposta.headers.get("location"));
        assert.equal(pagina.status, 200);
        assert.doesNotMatch(await pagina.text(), /codigo-teste|acesso-teste|refresh-teste/);
      },
    });
    assert.equal(codigo.exit, 0);
    assert.ok(oauth.escopos.length);
    for (const escopo of oauth.escopos) {
      assert.equal(escopo, "job_seeker.jobs.search offline_access");
      assert.doesNotMatch(escopo, /profile|company/);
    }
    const arquivo = join(base, ARQUIVO_SESSAO);
    const modo = (await stat(arquivo)).mode & 0o777;
    assert.equal(modo, 0o600);
    const sessao = JSON.parse(await readFile(arquivo, "utf8"));
    assert.equal(sessao.tokens.access_token, "acesso-teste-nao-logue");
    assert.equal(sessao.tokens.refresh_token, "refresh-teste-nao-logue");
    assert.equal(sessao.verifier, undefined);
    const escoposSalvos = sessao.discovery?.resourceMetadata?.scopes_supported ?? [];
    assert.deepEqual(escoposSalvos, ["job_seeker.jobs.search", "offline_access"]);
    const dito = [...io.linhas, ...io.erros].join("\n");
    assert.match(dito, /Sessão gravada/);
    assert.doesNotMatch(dito, /acesso-teste-nao-logue|refresh-teste-nao-logue/);
    const ignorado = execFileSync("git", ["check-ignore", "-v", ARQUIVO_SESSAO], { cwd: raiz, encoding: "utf8" });
    assert.match(ignorado, /indeed-mcp-auth\.json/);
  } finally {
    await oauth.fechar();
  }
});

test("fetch mapeia o MCP falso e grava pelo mesmo ingest", { timeout: 20000 }, async () => {
  const mcp = await servidorMcp();
  const base = await baseComBuscas();
  await criarSessao(base).gravar({ tokens: { access_token: "acesso-falso", token_type: "Bearer", refresh_token: "refresh-falso" } });
  const io = ioDe();
  try {
    const resultado = await coletar({
      base,
      io,
      endpoint: mcp.url,
      country: "Portugal",
      limit: 2,
      now: agora,
      fetchImpl: fetchLocal(),
    });
    assert.equal(resultado.exit, 0);
    assert.equal(resultado.resumo.rows, 2);
    assert.equal(resultado.resumo.new, 2);
    assert.equal(mcp.chamadas.length, 2);
    assert.equal(mcp.chamadas[0].location, "Lisboa, Portugal");
    assert.equal(mcp.chamadas[0].keywords, "SEO");
    assert.equal(mcp.chamadas[0].employment_type, "fulltime");
    assert.equal(mcp.chamadas[1].location, "Porto, Portugal");
    assert.equal(mcp.chamadas[1].employment_type, "contract");
    const db = abrirBanco(base);
    const linhas = db.prepare("SELECT * FROM listings WHERE source = 'indeed' ORDER BY native_id").all();
    db.close();
    assert.equal(linhas.length, 2);
    const seo = linhas.find((linha) => linha.native_id === "exemplo-seo-lisboa");
    assert.equal(seo.id, "indeed:exemplo-seo-lisboa");
    assert.equal(seo.company, "Northwind Labs");
    assert.equal(seo.canonical_url, "https://exemplo.test/indeed/exemplo-seo-lisboa");
    assert.equal(seo.pay_min, 1800);
    assert.equal(seo.pay_currency, "EUR");
    assert.equal(seo.pay_period, "month");
    assert.equal(seo.closes_at, "2026-12-31");
    assert.equal(seo.employment_type, "full_time");
    assert.equal(seo.remote, 0);
    const wp = linhas.find((linha) => linha.native_id === "exemplo-wp-remoto");
    assert.equal(wp.employment_type, "contract");
    assert.equal(wp.pay_period, "hour");
    const json = await readFile(join(base, "data/input/indeed.json"), "utf8");
    assert.doesNotMatch(json, /acesso-falso|refresh-falso/);
  } finally {
    await mcp.fechar();
  }
});

test("fetch seco não abre o banco e 403 ou 429 interrompem a passagem", { timeout: 20000 }, async () => {
  const base = await baseComBuscas();
  await criarSessao(base).gravar({ tokens: { access_token: "acesso-falso", token_type: "Bearer" } });
  const secoSrv = await servidorMcp();
  try {
    const seco = await coletar({
      base,
      endpoint: secoSrv.url,
      country: "Brasil",
      limit: 1,
      dryRun: true,
      fetchImpl: fetchLocal(),
    });
    assert.equal(seco.exit, 0);
    assert.equal(seco.resumo.dry_run, true);
    assert.equal(seco.resumo.rows, 1);
    assert.equal(seco.resumo.new, null);
    await assert.rejects(stat(join(base, "data/ojobinho.db")));
    assert.equal(secoSrv.chamadas.length, 1);
    assert.equal(secoSrv.chamadas[0].location, "Brasil");
  } finally {
    await secoSrv.fechar();
  }

  const recusaSrv = await servidorMcp();
  try {
    let chamadas = 0;
    const ioRecusa = ioDe();
    const recusa = await comandoIndeed(["fetch", "--country", "Portugal", "--limit", "2", "--json"], ioRecusa, base, {
      endpoint: recusaSrv.url,
      now: agora,
      fetchImpl: fetchLocal(async (_url, init) => {
        const corpo = typeof init?.body === "string" ? init.body : "";
        if (!corpo.includes("tools/call")) return null;
        chamadas += 1;
        return new Response(JSON.stringify({ error: "available only for the Claude connector" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      }),
    });
    assert.equal(recusa, 2);
    assert.equal(chamadas, 1);
    const textoRecusa = ioRecusa.linhas.at(-1);
    assert.match(textoRecusa, /Claude/);
    assert.match(textoRecusa, /ingest --source indeed/);
    assert.doesNotMatch(textoRecusa, /acesso-falso/);
  } finally {
    await recusaSrv.fechar();
  }

  const limiteSrv = await servidorMcp();
  try {
    const io = ioDe();
    let vistas = 0;
    const limitado = await comandoIndeed(["fetch", "--country", "Portugal", "--dry-run", "--json"], io, base, {
      endpoint: limiteSrv.url,
      fetchImpl: fetchLocal(async (_url, init) => {
        const corpo = typeof init?.body === "string" ? init.body : "";
        if (!corpo.includes("tools/call")) return null;
        vistas += 1;
        if (vistas > 1) {
          return new Response("rate limit", { status: 429, headers: { "content-type": "text/plain" } });
        }
        return null;
      }),
    });
    assert.equal(limitado, 2);
    assert.equal(vistas, 2);
    const resumo = JSON.parse(io.linhas.at(-1));
    assert.equal(resumo.stopped, 429);
    assert.equal(resumo.rows, 1);
    assert.match(resumo.error, /429/);
    assert.match(resumo.error, /ingest --source indeed/);
    assert.doesNotMatch([...io.linhas, ...io.erros].join("\n"), /acesso-falso/);
  } finally {
    await limiteSrv.fechar();
  }
});

test("sem sessão o fetch não chama a rede, e o scan --due continua sem o Indeed", async () => {
  const base = await baseComBuscas();
  let chamadas = 0;
  const codigo = await comandoIndeed(["fetch", "--json"], ioDe(), base, {
    endpoint: "http://127.0.0.1:9/mcp",
    fetchImpl: async () => {
      chamadas += 1;
      throw new Error("não deveria chamar a rede");
    },
  });
  assert.equal(codigo, 1);
  assert.equal(chamadas, 0);

  const fontes = await carregarFontes(raiz);
  const indeed = fontes.find((fonte) => fonte.id === "indeed");
  assert.equal(indeed.enabled, false);
  let tentou = 0;
  const saida = ioDe();
  await despachar("scan", ["--due", "--json"], saida, base, {
    fontes: [indeed, { id: "boa", adapter: "boa", enabled: true, profile: ["emprego"], params: {} }],
    adaptadores: new Map([["indeed", { id: "indeed", async fetch() { tentou += 1; throw new Error("varreu"); }, normalize: (vaga) => vaga }]]),
    capacidades: { sources: { indeed: { access_policy: "approved", discovery: "manual" }, boa: { access_policy: "approved", discovery: "yes" } } },
    agenda: { timezone: "Europe/Lisbon", default_min_interval_minutes: 240, sources: {} },
    regras: { emprego: {}, freelance: {} },
    now: agora,
  });
  const resumo = JSON.parse(saida.linhas.at(-1));
  assert.equal(resumo.sources.some((fonte) => fonte.id === "indeed"), false);
  assert.equal(tentou, 0);
  const db = abrirBanco(base);
  const faixa = db.prepare("SELECT fail_streak FROM sources WHERE id = 'indeed'").get();
  db.close();
  assert.equal(faixa, undefined);
});
