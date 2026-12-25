import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { despachar } from "../lib/careerops/commands.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { comandoIndeed } from "../lib/indeed/comandos.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";
import { main } from "../ojobinho.mjs";

const agora = new Date("2026-11-23T10:00:00.000Z");
const regras = { emprego: {}, freelance: {} };
const cli = fileURLToPath(new URL("../ojobinho.mjs", import.meta.url));

async function baseVazia() {
  return mkdtemp(join(tmpdir(), "bandeiras-"));
}

async function baseComVagas() {
  const base = await baseVazia();
  const db = abrirBanco(base);
  const ids = ["2026-11-20", "2026-11-22"].map((dia, i) => ingerirVaga(db, "sintetica", {
    native_id: String(i + 1), title: `Vaga sintética ${i + 1}`, company: `Empresa ${i + 1}`, url: `https://exemplo.test/${i + 1}`, description: "texto",
  }, `${dia}T10:00:00.000Z`).id);
  db.close();
  return { base, ids };
}

async function rodar(base, comando, valores, extras = {}) {
  const linhas = [];
  const codigo = await despachar(comando, valores, { log: (valor) => linhas.push(String(valor)) }, base, { regras, now: agora, ...extras });
  return { codigo, texto: linhas.join("\n"), json: () => JSON.parse(linhas.at(-1)) };
}

function consultar(base, sql) {
  const db = abrirBanco(base);
  try {
    return db.prepare(sql).all().map((linha) => ({ ...linha }));
  } finally {
    db.close();
  }
}

function contar(base, tabela) {
  return consultar(base, `SELECT COUNT(*) AS n FROM ${tabela}`)[0].n;
}

test("bandeira errada para antes de rede e de gravação", async () => {
  const base = await baseVazia();
  let chamadas = 0;
  const extras = {
    fontes: [{ id: "boa", adapter: "boa", enabled: true, profile: ["emprego"], params: {} }],
    adaptadores: new Map([["boa", { id: "boa", async fetch() { chamadas += 1; return { listings: [], errors: [] }; } }]]),
    capacidades: { sources: {} },
  };
  const casos = [
    ["scan", ["--source", "boa", "--dryrun"], /Bandeira desconhecida: --dryrun/],
    ["scan", ["--source", "boa", "--dry-run=true"], /--dry-run não recebe valor/],
    ["scan", ["--all", "--source"], /--source precisa de um valor/],
    ["scan", ["--all", "--source="], /--source precisa de um valor/],
    ["scan", ["--all", "dry-run"], /Argumento inesperado: dry-run/],
    ["scan", ["--all", "--constructor"], /Bandeira desconhecida: --constructor/],
    ["scan", ["--baseline", "--befor", "2026-11-21"], /Bandeira desconhecida: --befor/],
    ["scan", ["--baseline", "before", "2026-11-21"], /Argumento inesperado: before/],
    ["scan", ["--baseline", "--source", "boa"], /--source não vale com --baseline/],
    ["scan", ["--due", "--before", "2026-11-21"], /--before só vale com --baseline/],
    ["evaluate", ["--baseline", "--profile", "emprego", "--id", "x"], /--id não vale com --baseline/],
    ["evaluate", ["--record", "--dry-run"], /--dry-run só vale com --baseline/],
    ["evaluate", ["--new", "--profile", "outro"], /--profile emprego ou freelance/],
    ["evaluate", ["--new", "--profile", "emprego", "--limit", "zero"], /--limit precisa ser um inteiro/],
    ["fila", ["--profile", "emprego", "--limt", "2"], /Bandeira desconhecida: --limt/],
    ["tune", ["--aply"], /Bandeira desconhecida: --aply/],
    ["export", ["--status", "active"], /Bandeira desconhecida: --status/],
    ["funnel", ["remove"], /Argumento inesperado: remove/],
  ];
  for (const [comando, valores, mensagem] of casos) {
    await assert.rejects(() => rodar(base, comando, valores, extras), mensagem, `${comando} ${valores.join(" ")}`);
  }
  assert.equal(chamadas, 0);
  assert.equal(existsSync(join(base, "data")), false);
});

test("--k v e --k=v valem igual e booleana não engole o argumento seguinte", async () => {
  const { base, ids } = await baseComVagas();
  const espaco = await rodar(base, "evaluate", ["--new", "--profile", "emprego", "--limit", "1", "--json"]);
  const igual = await rodar(base, "evaluate", ["--new", "--profile=emprego", "--limit=1", "--json"]);
  assert.equal(espaco.json().count, 1);
  assert.deepEqual(igual.json(), espaco.json());
  assert.deepEqual((await rodar(base, "funnel", ["--json", "list"])).json().events, []);
  assert.equal((await rodar(base, "evaluate", [`--id=${ids[0]}`, "--perfil", "emprego"])).json().listing.id, ids[0]);
});

test("todo comando careerops da documentação passa pela tabela de bandeiras", async () => {
  const { lerBandeiras, BANDEIRAS } = await import("../lib/careerops/bandeiras.mjs");
  const raiz = fileURLToPath(new URL("..", import.meta.url));
  let vistos = 0;
  for (const arquivo of ["README.md", "AGENTS.md", "docs/careerops.md", "docs/indeed-mcp.md", "docs/descoberta-brasil.md", "docs/skills/ojobinho/SKILL.md", "hermes/SKILL.md", "modes/propor.md", "modes/avaliar-freelance.md"]) {
    const texto = await readFile(join(raiz, arquivo), "utf8");
    for (const [, linha] of texto.matchAll(/(?:node ojobinho\.mjs |`)([a-z][a-z-]*(?: [^`\n]*)?)/g)) {
      const [verbo, ...valores] = linha.split(/ <<| #/)[0].trim().split(/\s+/);
      if (!Object.hasOwn(BANDEIRAS, verbo) || !valores.some((valor) => valor.startsWith("--"))) continue;
      vistos += 1;
      assert.doesNotThrow(() => lerBandeiras(verbo, valores), `${arquivo}: ${linha}`);
    }
  }
  assert.ok(vistos > 20, `só ${vistos} exemplos lidos`);
});

test("indeed usa o mesmo leitor: bandeira errada não chega à rede", async () => {
  const base = await baseVazia();
  for (const [valores, mensagem] of [
    [["fetch", "--dryrun", "--json"], /Bandeira desconhecida: --dryrun/],
    [["fetch", "--country", "--json"], /--country precisa de um valor/],
    [["fetch", "Portugal", "--json"], /Argumento inesperado: Portugal/],
  ]) {
    const linhas = [];
    const codigo = await comandoIndeed(valores, { log: (valor) => linhas.push(valor) }, base, { fetchImpl: async () => assert.fail("rede") });
    assert.equal(codigo, 1);
    assert.match(JSON.parse(linhas.at(-1)).error, mensagem);
  }
});

test("baseline recusa --before sem valor ou com data inválida", async () => {
  const { base } = await baseComVagas();
  for (const verbo of [["scan", "--baseline"], ["evaluate", "--baseline", "--profile", "emprego"]]) {
    const [comando, ...resto] = verbo;
    await assert.rejects(() => rodar(base, comando, [...resto, "--before"]), /--before precisa de um valor/);
    await assert.rejects(() => rodar(base, comando, [...resto, "--before", "--json"]), /--before precisa de um valor/);
    for (const data of ["ontem", "corte 12", "2026-13-01", "2026-02-30", "2026-02-30T00:00:00Z", "24/11/2026"]) {
      await assert.rejects(() => rodar(base, comando, [...resto, "--before", data]), /--before precisa ser uma data ISO/, data);
    }
  }
  assert.equal(contar(base, "evaluations"), 0);
});

test("baseline com --dry-run só conta; sem --before continua valendo para tudo", async () => {
  const { base } = await baseComVagas();
  const seco = (await rodar(base, "scan", ["--baseline", "--before", "2026-11-21", "--dry-run", "--json"])).json();
  assert.deepEqual(seco.baseline, { emprego: 1, freelance: 1 });
  assert.equal(seco.dry_run, true);
  const secoAvaliar = (await rodar(base, "evaluate", ["--baseline", "--profile", "emprego", "--dry-run"])).json();
  assert.equal(secoAvaliar.baseline, 2);
  assert.equal(secoAvaliar.dry_run, true);
  assert.equal(contar(base, "evaluations"), 0);
  assert.equal(contar(base, "profiles"), 0);
  const tudo = (await rodar(base, "scan", ["--baseline", "--json"])).json();
  assert.deepEqual(tudo.baseline, { emprego: 2, freelance: 2 });
  assert.equal(contar(base, "evaluations"), 4);

  const vazia = await baseVazia();
  assert.equal((await rodar(vazia, "evaluate", ["--baseline", "--profile", "emprego", "--dry-run"])).json().baseline, 0);
  assert.equal(existsSync(join(vazia, "data")), false);
});

test("--limit inválido é erro, não 15", async () => {
  const { base } = await baseComVagas();
  for (const limite of ["0", "-1", "1.5", "abc", "1e1"]) {
    await assert.rejects(() => rodar(base, "evaluate", ["--new", "--profile", "emprego", "--limit", limite]), /--limit precisa ser um inteiro maior que zero/, limite);
    await assert.rejects(() => rodar(base, "pontuar", ["--limit", limite]), /--limit precisa ser um inteiro maior que zero/, limite);
  }
  await assert.rejects(() => rodar(base, "pontuar", ["--limit"]), /--limit precisa de um valor/);
});

test("funnel sent exige nome, candidatura existente e valor numérico, numa transação só", async () => {
  const { base, ids } = await baseComVagas();
  const candidatura = (await rodar(base, "prepare", ["--id", ids[0], "--json"])).json().application_id;
  const add = (...valores) => rodar(base, "funnel", ["add", "--application", String(candidatura), ...valores, "--json"]);

  await assert.rejects(() => add("--event", "sent"), /--approved-by/);
  await assert.rejects(() => add("--event", "sent", "--approved-by"), /--approved-by precisa de um valor/);
  await assert.rejects(() => add("--event", "sent", "--approved-by", "  "), /--approved-by precisa de um valor/);
  await assert.rejects(() => rodar(base, "funnel", ["add", "--application", "999", "--event", "sent", "--approved-by", "Pessoa Teste"]), /Candidatura não encontrada/);
  await assert.rejects(() => add("--event", "revenue", "--amount", "1.500,00"), /--amount precisa ser um número/);
  await assert.rejects(() => add("--event", "revenue", "--amount", "Infinity"), /--amount precisa ser um número/);
  assert.equal(contar(base, "funnel_events"), 0);

  const db = abrirBanco(base);
  db.exec("CREATE TRIGGER falha BEFORE UPDATE ON applications BEGIN SELECT RAISE(ABORT, 'falha sintética'); END");
  db.close();
  await assert.rejects(() => add("--event", "sent", "--approved-by", "Pessoa Teste"), /falha sintética/);
  assert.equal(contar(base, "funnel_events"), 0, "evento não fica sem a atualização da candidatura");
  const outra = abrirBanco(base);
  outra.exec("DROP TRIGGER falha");
  outra.close();

  await add("--event", "sent", "--approved-by", "Pessoa Teste");
  await add("--event", "revenue", "--amount=1500.5", "--currency", "BRL");
  assert.deepEqual(consultar(base, "SELECT status, approved_by FROM applications"), [{ status: "sent", approved_by: "Pessoa Teste" }]);
  assert.deepEqual(consultar(base, "SELECT event, amount FROM funnel_events ORDER BY id"), [{ event: "sent", amount: null }, { event: "revenue", amount: 1500.5 }]);
});

test("prepare recusa perfil desconhecido, repete com snapshot igual e nunca sobrescreve um diferente", async () => {
  const { base, ids } = await baseComVagas();
  await assert.rejects(() => rodar(base, "prepare", ["--id", ids[0], "--profile", "frelance"]), /--profile emprego ou freelance/);
  assert.equal(existsSync(join(base, "data/vacancies")), false);

  await rodar(base, "prepare", ["--id", ids[0], "--profile", "emprego"]);
  const [nome] = await readdir(join(base, "data/vacancies"));
  const caminho = join(base, "data/vacancies", nome);
  const antes = await readFile(caminho, "utf8");
  await rodar(base, "prepare", ["--id", ids[0], "--profile", "freelance"], { now: new Date("2026-11-24T10:00:00.000Z") });
  assert.equal(await readFile(caminho, "utf8"), antes);
  assert.equal(contar(base, "applications"), 2);

  for (const conteudo of [JSON.stringify({ ...JSON.parse(antes), content: "outro" }), "{quebrado"]) {
    await writeFile(caminho, conteudo);
    await assert.rejects(() => rodar(base, "prepare", ["--id", ids[0]]), /Arquivo já existe/);
    assert.equal(await readFile(caminho, "utf8"), conteudo);
  }
  assert.equal(contar(base, "applications"), 2);
});

test("CLI: comando desconhecido sai com 1 e uso no stderr; ajuda sai com 0", async () => {
  const base = await baseVazia();
  await mkdir(join(base, "data"));
  const executar = (...args) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], { cwd: base, encoding: "utf8" });
  const errado = executar("scann", "--due");
  assert.equal(errado.status, 1);
  assert.equal(errado.stdout, "");
  assert.match(errado.stderr, /Comando desconhecido: scann\nComandos: iniciar/);
  for (const args of [[], ["ajuda"], ["--help"]]) {
    const ajuda = executar(...args);
    assert.equal(ajuda.status, 0);
    assert.match(ajuda.stdout, /^Comandos: iniciar/);
    assert.equal(ajuda.stderr, "");
  }
  const bandeira = executar("scan", "--al");
  assert.equal(bandeira.status, 1);
  assert.match(bandeira.stderr, /Bandeira desconhecida: --al/);
  assert.deepEqual(await readdir(join(base, "data")), []);
});

test("prepare repetido devolve a candidatura que já existe, mesmo enviada; vaga mudada cria outra", async () => {
  const { base, ids } = await baseComVagas();
  const preparar = async (dia, ...valores) => (await rodar(base, "prepare", ["--id", ids[0], ...valores, "--json"], { now: new Date(`2026-11-${dia}T10:00:00.000Z`) })).json();
  const mudar = (description, dia) => {
    const db = abrirBanco(base);
    ingerirVaga(db, "sintetica", { native_id: "1", title: "Vaga sintética 1", company: "Empresa 1", url: "https://exemplo.test/1", description }, `2026-11-${dia}T10:00:00.000Z`);
    db.close();
  };
  const primeira = await preparar(23);
  assert.equal(primeira.already_existed, false);
  const repetida = await preparar(24);
  assert.deepEqual([repetida.application_id, repetida.status, repetida.already_existed], [primeira.application_id, "draft", true]);
  assert.match(repetida.notice, /já existia/);
  await rodar(base, "funnel", ["add", "--application", String(primeira.application_id), "--event", "sent", "--approved-by", "Pessoa Teste"]);
  const enviada = await preparar(25);
  assert.deepEqual([enviada.application_id, enviada.status, enviada.already_existed], [primeira.application_id, "sent", true]);
  assert.equal(contar(base, "applications"), 1);

  mudar("texto novo", 26);
  // O outro perfil já grava o snapshot novo; ainda assim a vaga mudou para o perfil emprego.
  const freelance = await preparar(26, "--profile", "freelance");
  const mudada = await preparar(27);
  assert.equal(new Set([primeira.application_id, freelance.application_id, mudada.application_id]).size, 3);
  assert.deepEqual([mudada.status, mudada.already_existed], ["draft", false]);
  assert.equal(mudada.already_sent, primeira.application_id);
  assert.match(mudada.notice, /já tem candidatura enviada/);
  assert.equal(freelance.already_sent, null);
  assert.equal((await preparar(28)).application_id, mudada.application_id);

  // O texto volta ao original: a candidatura do perfil freelance é do texto novo e não serve.
  mudar("texto", 29);
  const volta = await preparar(29, "--profile", "freelance");
  assert.equal(volta.already_existed, false);
  assert.equal((await preparar(30, "--profile", "freelance")).application_id, volta.application_id);
  assert.equal((await preparar(30)).application_id, primeira.application_id);
});

test("indeed login só aceita --json", async () => {
  const base = await baseVazia();
  for (const valores of [["login", "--dry-run"], ["login", "--country", "Portugal"], ["--limit=1", "entrar"]]) {
    const linhas = [];
    const extras = { porta: 0, timeoutMs: 50, abrir: async () => {}, fetchImpl: async () => assert.fail("rede") };
    assert.equal(await comandoIndeed([...valores, "--json"], { log: (valor) => linhas.push(valor) }, base, extras), 1);
    assert.match(JSON.parse(linhas.at(-1)).error, /não vale em indeed (login|entrar)/);
  }
});

test("scan recusa --source com --due", async () => {
  const base = await baseVazia();
  await assert.rejects(() => rodar(base, "scan", ["--source", "boa", "--due"]), /--source não vale com --due/);
  assert.equal(existsSync(join(base, "data")), false);
});

test("comando fora do CareerOps recusa bandeira desconhecida e argumento a mais antes de gravar", async () => {
  const base = await baseVazia();
  await mkdir(join(base, "config"), { recursive: true });
  await mkdir(join(base, "data/input"), { recursive: true });
  await writeFile(join(base, "config/fontes.json"), '{"fontes":[]}');
  await writeFile(join(base, "data/pipeline.example.md"), "# Pipeline\n");
  await writeFile(join(base, "data/input/x.json"), JSON.stringify({ sourceUrl: "https://exemplo.test/1", text: "texto" }));
  const antes = (await readdir(base, { recursive: true })).sort();
  const io = { log: () => {} };
  const casos = [
    ["descobrir", "--dryrun"], ["descobrir", "--dry-run=true"], ["descobrir", "-n"], ["descobrir", "dry-run"],
    ["iniciar", "--x"], ["iniciar", "x"], ["doctor", "--x"], ["vagas", "--x"],
    ["vaga", "https://exemplo.test/1", "--dry-run"], ["vaga", "https://exemplo.test/1", "https://exemplo.test/2"],
    ["portal", "https://exemplo.test/1", "--x"], ["buscar", "designer", "--dry-run"],
    ["capturar", "data/input/x.json", "--dry-run"], ["pacote", "data/input/x.json", "--dry-run"], ["duplicatas", "data/input/x.json", "outro"],
    ["historico", "id", "data/input/x.json", "--dry-run"], ["proximo", "candidatura-enviada", "2026-08-14", "0", "1"],
    ["greenhouse", "empresa", "--x"], ["lever", "empresa", "eu", "x"],
  ];
  for (const args of casos) await assert.rejects(() => main(args, io, base), /(Bandeira desconhecida|Argumento a mais): /, args.join(" "));
  assert.deepEqual((await readdir(base, { recursive: true })).sort(), antes);

  const linhas = [];
  await main(["buscar", "designer", "remoto", "-junior"], { log: (valor) => linhas.push(valor) }, base);
  assert.match(decodeURIComponent(linhas[0]).replaceAll("+", " "), /designer remoto -junior/);
});
