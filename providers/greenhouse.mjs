import { obterJson, validarSlug, validarUrlHttps } from "./transport.mjs";

const API_HOST = "boards-api.greenhouse.io";
const JOB_HOSTS = [
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "boards.eu.greenhouse.io",
  "job-boards.eu.greenhouse.io",
];
const CANONICAL_HOST = "job-boards.greenhouse.io";
const CANONICAL_EU_HOST = "job-boards.eu.greenhouse.io";

function erroPayload() {
  return new TypeError("Payload Greenhouse malformado.");
}

function erroUrl(mensagem = "fora da lista HTTPS permitida") {
  return new TypeError(`URL da vaga Greenhouse ${mensagem}.`);
}

function lerUrl(valor) {
  try {
    return new URL(valor);
  } catch {
    throw erroUrl("inválida");
  }
}

function httpsLimpo(url) {
  return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443");
}

function hostEuGreenhouse(hostname) {
  return hostname.endsWith(".eu.greenhouse.io");
}

function resolverUrlVaga(absoluteUrl, board, providerId) {
  const url = lerUrl(absoluteUrl);
  if (!httpsLimpo(url)) throw erroUrl();

  if (JOB_HOSTS.includes(url.hostname)) {
    const validada = validarUrlHttps(absoluteUrl, JOB_HOSTS, "URL da vaga Greenhouse");
    if ((validada.pathname.split("/")[1] ?? "") !== board) throw erroPayload();
    return validada.href;
  }

  const host = hostEuGreenhouse(url.hostname) ? CANONICAL_EU_HOST : CANONICAL_HOST;
  const canonica = validarUrlHttps(`https://${host}/${board}/jobs/${providerId}`, JOB_HOSTS, "URL da vaga Greenhouse");
  return canonica.href;
}

function normalizarVaga(vaga, board, sourceUrl, capturedAt) {
  if (
    !vaga ||
    typeof vaga !== "object" ||
    !Number.isSafeInteger(vaga.id) ||
    vaga.id <= 0 ||
    typeof vaga.title !== "string" ||
    !vaga.title.trim() ||
    typeof vaga.content !== "string" ||
    !vaga.location ||
    typeof vaga.location !== "object" ||
    typeof vaga.location.name !== "string" ||
    !vaga.location.name.trim()
  ) {
    throw erroPayload();
  }

  const providerId = String(vaga.id);
  const url = resolverUrlVaga(vaga.absolute_url, board, providerId);
  return {
    id: `greenhouse:${providerId}`,
    providerId,
    source: "greenhouse",
    sourceUrl,
    capturedAt,
    title: vaga.title.trim(),
    location: vaga.location.name.trim(),
    description: vaga.content,
    url,
  };
}

export async function buscarVagasGreenhouse(boardInformado, options = {}) {
  const board = validarSlug(boardInformado, "Board Greenhouse");
  const endpoint = new URL(`/v1/boards/${board}/jobs`, `https://${API_HOST}`);
  endpoint.searchParams.set("content", "true");
  const payload = await obterJson(endpoint, {
    hostsPermitidos: [API_HOST],
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
  });

  if (!payload || typeof payload !== "object" || !Array.isArray(payload.jobs)) throw erroPayload();
  const agora = options.now ? options.now() : new Date();
  if (!(agora instanceof Date) || Number.isNaN(agora.getTime())) throw new TypeError("Data de captura inválida.");
  const capturedAt = agora.toISOString();
  return payload.jobs.map((vaga) => normalizarVaga(vaga, board, endpoint.href, capturedAt));
}
