import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { lerBandeiras } from "../careerops/bandeiras.mjs";
import { despachar } from "../careerops/commands.mjs";
import { argumentosBusca, mapearResultado, selecionarBuscas } from "./mapear.mjs";
import {
  ARQUIVO_SESSAO,
  ENDPOINT_INDEED,
  ESCOPOS,
  PORTA_LOGIN,
  criarProvedor,
  criarSessao,
  endpointPermitido,
  semSegredo,
} from "./sessao.mjs";

const ARQUIVO_JSON = "data/input/indeed.json";
const FERRAMENTA = "search_jobs";

export function fetchSemCurriculo(base = globalThis.fetch) {
  return async (url, init) => {
    const resposta = await base(url, init);
    const www = resposta.headers.get("www-authenticate");
    if (!www || !/job_seeker\.(?:profile\.read|company\.details\.read)/.test(www)) return resposta;
    const headers = new Headers(resposta.headers);
    headers.set("www-authenticate", www.replace(/scope="[^"]*"/gi, `scope="${ESCOPOS}"`));
    return new Response(resposta.body, { status: resposta.status, statusText: resposta.statusText, headers });
  };
}

export function mensagemParada(status, detalhe) {
  const motivo = status === 429
    ? "O Indeed limitou a passagem (429). As buscas seguintes foram interrompidas."
    : `O Indeed recusou este cliente (HTTP ${status ?? 401}). O servidor está em beta e a documentação o descreve para o conector do Claude; um cliente aberto a partir do repositório pode ser recusado.`;
  return [
    motivo,
    detalhe ? `Detalhe: ${semSegredo(detalhe).slice(0, 240)}` : "",
    "Nada foi raspado de indeed.com.",
    "Para seguir por outro conector, grave o JSON e rode:",
    "node ojobinho.mjs ingest --source indeed --file data/input/indeed.json",
    status === 401 ? "Se a sessão expirou, rode de novo: node ojobinho.mjs indeed login" : "",
  ].filter(Boolean).join("\n");
}

function statusDe(erro) {
  if (erro instanceof StreamableHTTPError && Number.isInteger(erro.code) && erro.code > 0) return erro.code;
  if (erro instanceof UnauthorizedError) return 401;
  const http = String(erro?.message ?? "").match(/\bHTTP\s+(\d{3})\b/i) ?? String(erro?.message ?? "").match(/\b(401|403|429)\b/);
  return http ? Number(http[1]) : null;
}

function paradaDe(erro) {
  const status = statusDe(erro);
  if (status !== 401 && status !== 403 && status !== 429) return null;
  const falha = new Error(mensagemParada(status, erro.message));
  falha.exitCode = 2;
  falha.status = status;
  return falha;
}

function abrirNavegador(url) {
  const comando = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const filho = spawn(comando, args, { stdio: "ignore", detached: true });
  filho.on("error", () => {});
  filho.unref();
}

function escutarCallback(porta, provedor) {
  let resolver;
  let rejeitar;
  const codigo = new Promise((ok, falha) => {
    resolver = ok;
    rejeitar = falha;
  });
  const servidor = createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (req.method !== "GET" || url.pathname !== "/callback") {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Não encontrado.");
      return;
    }
    const falha = url.searchParams.get("error");
    if (falha) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end("<p>O Indeed não autorizou. Pode fechar esta aba.</p>");
      rejeitar(Object.assign(new Error(`O Indeed não autorizou (${semSegredo(falha)}).`), { exitCode: 1 }));
      return;
    }
    const code = url.searchParams.get("code");
    if (!code || url.searchParams.get("state") !== provedor.state()) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end("<p>Resposta de login inválida. Pode fechar esta aba.</p>");
      rejeitar(Object.assign(new Error("Resposta de login inválida."), { exitCode: 1 }));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<p>oJobinho recebeu o login. Pode fechar esta aba.</p>");
    resolver({ code });
  });
  return new Promise((ok, falha) => {
    servidor.once("error", falha);
    servidor.listen(porta, "127.0.0.1", () => {
      const endereco = servidor.address();
      ok({
        url: `http://127.0.0.1:${endereco.port}/callback`,
        codigo,
        fechar: () => new Promise((fecha) => servidor.close(() => fecha())),
      });
    });
  });
}

export async function entrar(opcoes) {
  const endpoint = opcoes.endpoint ?? ENDPOINT_INDEED;
  if (!endpointPermitido(endpoint)) throw new TypeError("Endpoint do Indeed fora da lista permitida.");
  const io = opcoes.io ?? console;
  const sessao = criarSessao(opcoes.base);
  let urlLogin = "";
  const provedor = criarProvedor(sessao, {
    redirectUrl: "http://127.0.0.1/",
    aoRedirecionar: async (url) => {
      urlLogin = String(url);
    },
  });
  const preferida = opcoes.porta ?? PORTA_LOGIN;
  const portas = preferida === 0 ? [0] : [preferida, preferida + 1, preferida + 2, preferida + 3, preferida + 4];
  let escuta;
  let ultimo;
  for (const porta of portas) {
    try {
      escuta = await escutarCallback(porta, provedor);
      break;
    } catch (erro) {
      ultimo = erro;
      if (erro.code !== "EADDRINUSE") throw erro;
    }
  }
  if (!escuta) throw ultimo ?? new Error("Não há porta local livre para o login.");
  provedor.redirectUrl = escuta.url;
  const gravada = await sessao.ler();
  if (gravada.redirect && gravada.redirect !== escuta.url) await sessao.invalidar("client");
  await sessao.gravar({ redirect: escuta.url });
  const fetchFn = fetchSemCurriculo(opcoes.fetchImpl);
  try {
    const primeiro = await auth(provedor, { serverUrl: endpoint, scope: ESCOPOS, fetchFn });
    if (primeiro === "AUTHORIZED") {
      io.log("Sessão Indeed já está gravada neste computador. O token continua só no arquivo local.");
      return { exit: 0, resumo: { v: 1, command: "indeed login", ok: true, file: ARQUIVO_SESSAO } };
    }
    if (!urlLogin) throw new Error("O Indeed não devolveu a URL de autorização.");
    io.log("Abra este endereço e entre na conta Indeed:");
    io.log(urlLogin);
    const abrir = opcoes.abrir ?? abrirNavegador;
    await abrir(urlLogin);
    const esperado = new Promise((ok, falha) => {
      const espera = setTimeout(() => falha(Object.assign(new Error("O login expirou sem resposta. Rode de novo."), { exitCode: 1 })), opcoes.timeoutMs ?? 5 * 60 * 1000);
      escuta.codigo.then((valor) => {
        clearTimeout(espera);
        ok(valor);
      }, (erro) => {
        clearTimeout(espera);
        falha(erro);
      });
    });
    const { code } = await esperado;
    const segundo = await auth(provedor, { serverUrl: endpoint, authorizationCode: code, scope: ESCOPOS, fetchFn });
    if (segundo !== "AUTHORIZED") throw new Error("O Indeed não concluiu o login.");
    io.log(`Sessão gravada em ${ARQUIVO_SESSAO}. O token não entra no Git, no log nem no JSON das vagas.`);
    return { exit: 0, resumo: { v: 1, command: "indeed login", ok: true, file: ARQUIVO_SESSAO } };
  } finally {
    await escuta.fechar();
  }
}

async function gravarJson(base, vagas) {
  const caminho = resolve(base, ARQUIVO_JSON);
  if (!caminho.startsWith(resolve(base))) throw new TypeError("Arquivo de vagas fora do diretório de trabalho.");
  await mkdir(dirname(caminho), { recursive: true });
  await writeFile(caminho, `${JSON.stringify({ listings: vagas }, null, 2)}\n`, { mode: 0o600 });
  await chmod(caminho, 0o600);
  return caminho;
}

async function conectar(endpoint, sessao, fetchImpl) {
  const provedor = criarProvedor(sessao, {
    redirectUrl: (await sessao.ler()).redirect || `http://127.0.0.1:${PORTA_LOGIN}/callback`,
    aoRedirecionar: async () => {
      throw Object.assign(new Error("A sessão Indeed pediu login de novo. Rode: node ojobinho.mjs indeed login"), { exitCode: 1 });
    },
  });
  const transporte = new StreamableHTTPClientTransport(new URL(endpoint), {
    authProvider: provedor,
    fetch: fetchSemCurriculo(fetchImpl),
    reconnectionOptions: {
      maxReconnectionDelay: 0,
      initialReconnectionDelay: 0,
      reconnectionDelayGrowFactor: 1,
      maxRetries: 0,
    },
  });
  const cliente = new Client({ name: "ojobinho", version: "0.4.0" });
  await cliente.connect(transporte);
  return cliente;
}

export async function coletar(opcoes) {
  const endpoint = opcoes.endpoint ?? ENDPOINT_INDEED;
  if (!endpointPermitido(endpoint)) throw new TypeError("Endpoint do Indeed fora da lista permitida.");
  const sessao = criarSessao(opcoes.base);
  const tokens = (await sessao.ler()).tokens;
  if (!tokens?.access_token) {
    throw Object.assign(new Error("Sem sessão Indeed neste computador. Rode: node ojobinho.mjs indeed login"), { exitCode: 1 });
  }
  const lista = JSON.parse(await readFile(resolve(opcoes.base, "config/indeed-mcp.searches.json"), "utf8"));
  const buscas = selecionarBuscas(lista, { country: opcoes.country, limit: opcoes.limit });
  if (!buscas.length) {
    const resumo = { v: 1, command: "indeed fetch", ok: true, searches: 0, rows: 0, dry_run: Boolean(opcoes.dryRun), stopped: null, error: null, file: null };
    return { exit: 0, resumo };
  }
  const vagas = [];
  const erros = [];
  let parada = null;
  let tentadas = 0;
  let cliente;
  try {
    cliente = await conectar(endpoint, sessao, opcoes.fetchImpl);
    const ferramentas = await cliente.listTools();
    const ferramenta = (ferramentas.tools ?? []).find((item) => item.name === FERRAMENTA);
    if (!ferramenta) throw Object.assign(new Error("O servidor MCP não publicou search_jobs."), { exitCode: 2 });
    for (const busca of buscas) {
      tentadas += 1;
      try {
        const resultado = await cliente.callTool({ name: FERRAMENTA, arguments: argumentosBusca(ferramenta.inputSchema, busca) });
        if (resultado?.isError) {
          erros.push(semSegredo(resultado.content?.map((parte) => parte.text).filter(Boolean).join(" ") || "search_jobs devolveu erro"));
          continue;
        }
        vagas.push(...mapearResultado(resultado, busca));
      } catch (erro) {
        const fatal = paradaDe(erro);
        if (fatal) {
          parada = fatal;
          break;
        }
        erros.push(semSegredo(erro.message));
      }
    }
  } catch (erro) {
    const fatal = paradaDe(erro);
    if (fatal) parada = fatal;
    else throw erro;
  } finally {
    if (cliente) await cliente.close().catch(() => {});
  }
  let arquivo = null;
  let novas = null;
  let alteradas = null;
  const gravar = vagas.length > 0 || (!parada && erros.length === 0);
  if (gravar) {
    await gravarJson(opcoes.base, vagas);
    arquivo = ARQUIVO_JSON;
    if (!opcoes.dryRun) {
      const linhas = [];
      const ioIngest = { log: (valor) => linhas.push(String(valor)), error: (valor) => linhas.push(String(valor)) };
      await despachar("ingest", ["--source", "indeed", "--file", ARQUIVO_JSON, "--json"], ioIngest, opcoes.base, { now: opcoes.now });
      const ingerido = JSON.parse(linhas.at(-1));
      novas = ingerido.new;
      alteradas = ingerido.changed;
    }
  }
  const resumo = {
    v: 1,
    command: "indeed fetch",
    ok: !parada && erros.length === 0,
    endpoint,
    searches: tentadas,
    rows: vagas.length,
    new: novas,
    changed: alteradas,
    dry_run: Boolean(opcoes.dryRun),
    file: arquivo,
    stopped: parada ? parada.status : null,
    errors: erros,
    error: parada ? parada.message : (erros[0] ?? null),
  };
  if (parada && !vagas.length) {
    parada.resumo = resumo;
    throw parada;
  }
  if (parada) return { exit: 2, resumo };
  return { exit: erros.length && !vagas.length ? 1 : 0, resumo };
}

function imprimir(io, json, resultado) {
  if (json) {
    io.log(JSON.stringify(resultado.resumo));
    return;
  }
  if (resultado.resumo?.command === "indeed login") return;
  const resumo = resultado.resumo;
  const destino = resumo.dry_run ? `JSON em ${resumo.file}` : `banco atualizado (${resumo.new ?? 0} novas, ${resumo.changed ?? 0} alteradas)`;
  io.log(`Indeed: ${resumo.searches} buscas, ${resumo.rows} anúncios. ${destino}.`);
  if (resumo.error) (io.error ?? io.log)(resumo.error);
}

export async function comandoIndeed(valores, io, base, extras = {}) {
  let flags = { json: valores.includes("--json") };
  let acao;
  try {
    flags = lerBandeiras("indeed", valores);
    acao = flags._[0];
    if (acao === "login" || acao === "entrar") {
      const resultado = await entrar({ ...extras, base, io, endpoint: extras.endpoint });
      imprimir(io, flags.json, resultado);
      return resultado.exit;
    }
    if (acao === "fetch" || acao === "buscar") {
      const resultado = await coletar({
        ...extras,
        base,
        io,
        endpoint: extras.endpoint,
        country: flags.country,
        limit: flags.limit,
        dryRun: Boolean(flags["dry-run"]),
        now: extras.now,
        fetchImpl: extras.fetchImpl,
      });
      imprimir(io, flags.json, resultado);
      return resultado.exit;
    }
    throw new TypeError("Uso: indeed login | indeed fetch [--country X] [--limit N] [--dry-run] [--json]");
  } catch (erro) {
    const texto = semSegredo(erro.message ?? erro);
    if (flags.json) io.log(JSON.stringify({ v: 1, command: `indeed ${acao ?? ""}`.trim(), ok: false, error: texto, stopped: erro.status ?? null }));
    else (io.error ?? io.log)(texto);
    return erro.exitCode ?? 1;
  }
}
