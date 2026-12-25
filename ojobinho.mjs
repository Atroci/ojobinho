#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { appendFile, copyFile, lstat, mkdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { criarBuscas, identificarPortal, validarUrlWeb } from "./adapters/portais.mjs";
import { saveApplicationBundle } from "./lib/application-bundle.mjs";
import { descobrir } from "./lib/discovery.mjs";
import { calcularProximoFollowUp, registrarEvento } from "./lib/followup.mjs";
import { agruparConteudoDuplicado, saveVacancySnapshot } from "./lib/vacancy-snapshot.mjs";
import { buscarVagasGreenhouse } from "./providers/greenhouse.mjs";
import { buscarVagasLever } from "./providers/lever.mjs";
import { COMANDOS } from "./lib/careerops/verbs.mjs";

export const LISTA_VAGAS = "https://docs.google.com/spreadsheets/d/1lMBYP_qev6Q1bKcxW_cngyjuoKEqPz4PGyp0V2Vfu4M/edit?gid=2034983413#gid=2034983413";

const ARQUIVOS_INICIAIS = [
  ["config/perfil.example.md", "config/perfil.md"],
  ["config/fontes.example.json", "config/fontes.json"],
  ["curriculo.example.md", "curriculo.md"],
  ["tracker.example.csv", "tracker.csv"],
  ["data/pipeline.example.md", "data/pipeline.md"],
];

async function existe(caminho) {
  try {
    await stat(caminho);
    return true;
  } catch (erro) {
    if (erro.code === "ENOENT") return false;
    throw erro;
  }
}

export async function iniciar(base = process.cwd()) {
  const criados = [];

  for (const [origem, destino] of ARQUIVOS_INICIAIS) {
    const caminhoDestino = resolve(base, destino);
    if (await existe(caminhoDestino)) continue;
    await mkdir(dirname(caminhoDestino), { recursive: true });
    await copyFile(resolve(base, origem), caminhoDestino);
    criados.push(destino);
  }

  return criados;
}

export async function diagnosticar(base = process.cwd()) {
  const faltando = [];
  for (const [, destino] of ARQUIVOS_INICIAIS) {
    if (!(await existe(resolve(base, destino)))) faltando.push(destino);
  }
  return faltando;
}

export async function registrarVaga(valor, base = process.cwd(), agora = new Date()) {
  const url = validarUrlWeb(valor, "Informe uma URL válida da vaga.");

  const pipeline = resolve(base, "data/pipeline.md");
  await mkdir(dirname(pipeline), { recursive: true });
  if (!(await existe(pipeline))) {
    await copyFile(resolve(base, "data/pipeline.example.md"), pipeline);
  }
  await appendFile(pipeline, `\n- [ ] ${agora.toISOString().slice(0, 10)} | ${url.href}\n`, "utf8");
  return url.href;
}

async function lerEntradaJson(caminho, base) {
  if (!/^data\/input\/[A-Za-z0-9][A-Za-z0-9_.-]*\.json$/.test(caminho ?? "")) {
    throw new Error("Use um arquivo JSON em data/input/.");
  }
  const arquivo = resolve(base, caminho);
  try {
    const [dados, entrada, item] = await Promise.all([
      lstat(resolve(base, "data")),
      lstat(resolve(base, "data/input")),
      lstat(arquivo),
    ]);
    if (dados.isSymbolicLink() || entrada.isSymbolicLink() || item.isSymbolicLink() || !item.isFile()) {
      throw new Error("Entrada deve ser arquivo regular dentro de data/input/.");
    }
    return JSON.parse(await readFile(arquivo, "utf8"));
  } catch (erro) {
    if (erro instanceof SyntaxError) throw new Error("Arquivo de entrada contém JSON inválido.");
    throw erro;
  }
}

function comandoEsperaStdin(comando, valores) {
  return (comando === "evaluate" || comando === "avaliar") && valores.includes("--record");
}

export async function lerStdin(stdin = process.stdin) {
  if (stdin.isTTY) {
    throw new TypeError("Nada no stdin: evaluate --record lê o JSON da avaliação por um pipe, não do terminal.");
  }
  const pedacos = [];
  for await (const pedaco of stdin) pedacos.push(Buffer.isBuffer(pedaco) ? pedaco : Buffer.from(pedaco));
  const texto = Buffer.concat(pedacos).toString("utf8");
  if (!texto.trim()) throw new TypeError("stdin vazio. evaluate --record precisa do JSON da avaliação.");
  return texto;
}

// Quantos argumentos cada comando usa e quais bandeiras aceita. CareerOps, indeed e motor têm leitor próprio.
const ARGUMENTOS = {
  iniciar: { max: 0 }, doctor: { max: 0 }, vagas: { max: 0 }, descobrir: { max: 0, bandeiras: ["--dry-run"] },
  vaga: { max: 1 }, portal: { max: 1 }, capturar: { max: 1 }, duplicatas: { max: 1 }, pacote: { max: 1 }, greenhouse: { max: 1 },
  historico: { max: 2 }, lever: { max: 2 }, proximo: { max: 3 },
  buscar: { max: Infinity }, // texto livre: "-junior" é parte da busca
};

function conferirArgumentos(comando, valores) {
  if (!Object.hasOwn(ARGUMENTOS, comando)) return;
  const { max, bandeiras = [] } = ARGUMENTOS[comando];
  const prefixo = comando === "buscar" ? "--" : "-";
  let soltos = 0;
  for (const valor of valores) {
    if (bandeiras.includes(valor)) continue;
    if (valor.startsWith(prefixo)) throw new TypeError(`Bandeira desconhecida: ${valor}. ${comando} ${bandeiras.length ? `só aceita ${bandeiras.join(", ")}` : "não aceita bandeiras"}.`);
    soltos += 1;
    if (soltos > max) throw new TypeError(`Argumento a mais: ${valor}. ${comando} aceita no máximo ${max}.`);
  }
}

export async function main(args = process.argv.slice(2), io = console, base = process.cwd(), extras = {}) {
  const [comando = "ajuda", ...valores] = args;
  const valor = valores.join(" ");

  if (COMANDOS.has(comando)) {
    const { despachar } = await import("./lib/careerops/commands.mjs");
    const opcoes = { ...extras };
    if (comandoEsperaStdin(comando, valores) && opcoes.entrada == null) opcoes.entrada = await lerStdin();
    const codigo = await despachar(comando, valores, io, base, opcoes);
    if (codigo) process.exitCode = codigo;
    return;
  }

  conferirArgumentos(comando, valores);

  if (comando === "iniciar") {
    const criados = await iniciar(base);
    io.log(criados.length ? `Criados: ${criados.join(", ")}` : "Configuração já existe. Nada sobrescrito.");
    return;
  }

  if (comando === "doctor") {
    const faltando = await diagnosticar(base);
    if (faltando.length) throw new Error(`Execute npm run init. Faltando: ${faltando.join(", ")}`);
    io.log("oJobinho pronto. Perfil, currículo, tracker e pipeline encontrados.");
    return;
  }

  if (comando === "vagas") {
    io.log(LISTA_VAGAS);
    return;
  }

  if (comando === "vaga") {
    if (!valor) throw new Error('Uso: npm run vaga -- "https://empresa.com/vaga"');
    io.log(`Vaga adicionada: ${await registrarVaga(valor, base)}`);
    return;
  }

  if (comando === "buscar") {
    for (const busca of criarBuscas(valor)) io.log(`${busca.nome}: ${busca.url}`);
    return;
  }

  if (comando === "portal") {
    const portal = identificarPortal(valor);
    io.log(`Portal: ${portal.nome}`);
    io.log(`URL: ${portal.url}`);
    io.log(`Próximo passo: ${portal.orientacao}`);
    io.log("Limite: oJobinho prepara; você revisa e envia.");
    return;
  }

  if (comando === "duplicatas") {
    const snapshots = await lerEntradaJson(valores[0], base);
    const grupos = agruparConteudoDuplicado(snapshots);
    io.log(grupos.length ? JSON.stringify(grupos, null, 2) : "Nenhuma publicação duplicada encontrada.");
    return;
  }

  if (comando === "capturar") {
    const snapshot = await saveVacancySnapshot(await lerEntradaJson(valores[0], base), { baseDir: base });
    io.log(`Snapshot local: ${snapshot.id}`);
    return;
  }

  if (comando === "pacote") {
    const bundle = await saveApplicationBundle(await lerEntradaJson(valores[0], base), { baseDir: base });
    io.log(`Pacote local: ${bundle.id}`);
    return;
  }

  if (comando === "proximo") {
    const [status, dataReferencia, quantidade = "0"] = valores;
    const data = calcularProximoFollowUp({ status, dataReferencia, followUps: Number(quantidade) });
    io.log(data ?? "Sem novo follow-up automático. Decisão humana necessária.");
    return;
  }

  if (comando === "historico") {
    const [id, caminho] = valores;
    await registrarEvento(id, await lerEntradaJson(caminho, base), base);
    io.log(`Evento local registrado: ${id}`);
    return;
  }

  if (comando === "greenhouse") {
    io.log(JSON.stringify(await buscarVagasGreenhouse(valores[0]), null, 2));
    return;
  }

  if (comando === "lever") {
    io.log(JSON.stringify(await buscarVagasLever(valores[0], { instance: valores[1] }), null, 2));
    return;
  }

  if (comando === "motor") {
    // Motor determinístico (lib/motor): nota com portões, duplicatas, rodadas, fila de atenção, ledgers.
    // Estado privado em data/motor/ (ou JOB_APPLICATION_AGENT_STATE_DIR). Nunca envia nada.
    const motor = fileURLToPath(new URL("./lib/motor/job-application.mjs", import.meta.url));
    const env = { ...process.env, JOB_APPLICATION_AGENT_STATE_DIR: process.env.JOB_APPLICATION_AGENT_STATE_DIR ?? resolve(base, "data/motor") };
    const resultado = spawnSync(process.execPath, [motor, ...valores], { env, stdio: "inherit" });
    if (resultado.status !== 0) process.exitCode = resultado.status ?? 1;
    return;
  }

  if (comando === "indeed") {
    const { comandoIndeed } = await import("./lib/indeed/comandos.mjs");
    const codigo = await comandoIndeed(valores, io, base, extras);
    if (codigo) process.exitCode = codigo;
    return;
  }

  if (comando === "descobrir") {
    const resultado = await descobrir({ baseDir: base, dryRun: valores.includes("--dry-run") });
    io.log(`Fontes: ${resultado.fontes}; novas: ${resultado.encontradas}; total local: ${resultado.vagas.length}; erros: ${resultado.erros.length}.`);
    for (const erro of resultado.erros) io.log(`Falha em ${erro.source}: ${erro.error}`);
    if (resultado.fontesOk === 0) throw new Error("Todas as fontes falharam.");
    return;
  }

  const uso = "Comandos: iniciar | doctor | vagas | vaga <url> | buscar <termo> | portal <url> | descobrir [--dry-run] | capturar <json> | duplicatas <json> | pacote <json> | proximo <status> <data> [n] | historico <id> <json> | greenhouse <board> | lever <site> [global|eu] | motor <area> <acao> [--stdin] | indeed login | indeed fetch [--country X] [--limit N] [--dry-run] [--json] | scan --all|--due|--source <id>|--baseline [--before ISO] [--dry-run] [--json] | evaluate --new --profile emprego|freelance [--limit N] [--json] | evaluate --baseline --profile emprego|freelance [--before ISO] [--dry-run] | digest --today [--json] | status [--yield] [--bot nome] | tune | reposts [--window N] [--min-span N] [--retain-days N] [--json] | ingest --source <id> --file <json> | pontuar [--id <id>] [--limit N] [--json] | rascunho --id <id> [--json] | prepare --id <id> | funnel add --application <id> --event <evento> [--approved-by <nome>] [--amount N] | funnel list | export --csv | shadow | migrar-descobertas";
  if (["ajuda", "help", "--help", "-h"].includes(comando)) {
    io.log(uso);
    return;
  }
  (io.error ?? io.log)(`Comando desconhecido: ${comando}\n${uso}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((erro) => {
    console.error(erro.message);
    process.exitCode = erro.exitCode ?? 1;
  });
}
