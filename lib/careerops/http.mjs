import { obterJson, obterTexto } from "../../providers/transport.mjs";

export const USER_AGENT = "ojobinho/careerops (+https://github.com/Atroci/ojobinho)";

function opcoes(hosts, ctx = {}) {
  return {
    hostsPermitidos: hosts,
    fetchImpl: ctx.fetchImpl,
    timeoutMs: ctx.timeoutMs ?? 20_000,
    maxBytes: ctx.maxBytes ?? 8_000_000,
    userAgent: ctx.userAgent ?? USER_AGENT,
    headers: ctx.headers,
    method: ctx.method,
    body: ctx.body,
    accept: ctx.accept,
  };
}

export function erroTransitorio(erro) {
  const status = Number(erro?.status);
  if (status === 429 || (status >= 500 && status <= 599)) return true;
  const mensagem = String(erro?.message ?? erro ?? "");
  if (/timeout|aborted|abort/i.test(mensagem)) return true;
  return /HTTP (?:429|5\d\d)\b/.test(mensagem);
}

export function atrasoRetentativa(erro) {
  const bruto = String(erro?.retryAfter ?? "").trim();
  if (/^\d+(?:\.\d+)?$/.test(bruto)) {
    const segundos = Number(bruto);
    if (segundos >= 0 && segundos <= 30) return Math.round(segundos * 1000);
  }
  if (Number(erro?.status) === 429 || /HTTP 429\b/.test(String(erro?.message ?? ""))) return 2000;
  return 400;
}

async function umaVez(fn, ctx) {
  try {
    return await fn();
  } catch (erro) {
    if (ctx?.retry === false || !erroTransitorio(erro)) throw erro;
    await pausa(ctx, atrasoRetentativa(erro));
    return await fn();
  }
}

export function buscarJson(url, hosts, ctx) {
  return umaVez(() => obterJson(url, opcoes(hosts, ctx)), ctx);
}

export function buscarTexto(url, hosts, ctx) {
  return umaVez(() => obterTexto(url, opcoes(hosts, ctx)), ctx);
}

export async function pausa(ctx, ms) {
  if (typeof ctx?.sleep === "function") return ctx.sleep(ms);
  if (ctx?.fetchImpl && ctx.fetchImpl !== globalThis.fetch) return;
  await new Promise((resolver) => setTimeout(resolver, ms));
}
