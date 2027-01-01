import { coletaPermitida } from "../lib/careerops/config.mjs";

export const IDS_ADAPTADORES = [
  "remoteok", "remotive", "himalayas", "jobicy", "workingnomads", "weworkremotely",
  "nodesk", "jobspresso", "getonbrd", "landingjobs", "arbeitnow", "manfred",
  "gupy", "greenhouse", "lever", "ashby", "hackernews", "startup-jobs", "remote-com",
  "net-empregos", "99freelas", "upwork", "indeed", "workana", "fiverr", "contra",
  "freelanceradar", "peopleperhour", "wellfound", "computrabajo",
  "linkedin-email", "freelancer", "ats-dataset", "jobgether", "wordpress-jobs", "fourdayweek",
  "oracle-hcm", "itjobs", "workable", "sitemap",
  "carga-de-trabalhos", "realworkfromanywhere", "a16z-speedrun", "joonow",
  "hww-ats",
  "careerops-bridge", "manual",
];

function quebrado(id, erro) {
  return {
    id,
    hosts: [],
    async fetch() {
      throw new Error(`adapter ${id} não carregou: ${erro.message}`);
    },
    normalize() {
      return null;
    },
  };
}

export async function carregarAdaptadores() {
  const mapa = new Map();
  for (const id of IDS_ADAPTADORES) {
    try {
      const mod = await import(`./sources/${id}.mjs`);
      if (!mod.default?.id) throw new Error("export default sem id");
      mapa.set(mod.default.id, mod.default);
    } catch (erro) {
      mapa.set(id, quebrado(id, erro));
    }
  }
  return mapa;
}

function erroDeConfiguracao(fonte, adapter, capacidade) {
  if (coletaPermitida(capacidade) ? adapter : capacidade?.access_policy) return null;
  if (!adapter) return `erro de configuração: a fonte "${fonte.id}" pede o adaptador "${fonte.adapter}", que não está registrado`;
  return `erro de configuração: a fonte "${fonte.id}" (adaptador "${fonte.adapter}") não tem política em config/source-capabilities.json`;
}

export async function executarFonte(fonte, adapter, capacidade, ctx) {
  const inicio = Date.now();
  const configuracao = erroDeConfiguracao(fonte, adapter, capacidade);
  if (configuracao) {
    return {
      ok: false,
      config: true,
      skipped: null,
      rows: 0,
      listings: [],
      errors: [configuracao],
      complete: false,
      ms: Date.now() - inicio,
      error: configuracao,
    };
  }
  if (!coletaPermitida(capacidade)) {
    return {
      ok: true,
      skipped: "policy",
      rows: 0,
      listings: [],
      errors: [],
      complete: false,
      ms: Date.now() - inicio,
      error: null,
    };
  }
  const timeoutMs = ctx.timeoutMs ?? 90_000;
  let estouro;
  try {
    const resultado = await Promise.race([
      adapter.fetch(fonte.params ?? {}, { ...ctx, source: fonte }),
      new Promise((_, rejeitar) => {
        estouro = setTimeout(() => rejeitar(new Error(`timeout após ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
    clearTimeout(estouro);
    if (resultado?.skipped) {
      return {
        ok: true,
        skipped: String(resultado.skipped),
        rows: 0,
        listings: [],
        errors: [...(resultado.errors ?? [])],
        complete: false,
        ms: Date.now() - inicio,
        error: null,
      };
    }
    const listings = [];
    const errors = [...(resultado?.errors ?? [])];
    const doAdaptador = errors.length;
    const closed = [];
    let ilegiveis = 0;
    for (const bruto of resultado?.listings ?? []) {
      try {
        const fechada = adapter.closed?.(bruto);
        if (fechada) closed.push(fechada);
        const normal = adapter.normalize ? adapter.normalize(bruto) : bruto;
        if (normal) listings.push(normal);
        // Linha que o adaptador descarta de propósito não conta como ilegível.
        else if (!adapter.filtered?.(bruto)) ilegiveis += 1;
      } catch (erro) {
        errors.push(erro.message);
      }
    }
    let error = null;
    if (!listings.length && ilegiveis) {
      error = `${fonte.id}: ${ilegiveis} linha(s) recebida(s), nenhuma reconhecida`;
      errors.push(error);
    }
    const incompleto = Boolean(resultado?.partial) || Boolean(resultado?.truncated);
    return {
      ok: true,
      skipped: null,
      rows: listings.length,
      listings,
      errors,
      complete: errors.length === 0 && !incompleto,
      partial: incompleto || errors.length > 0,
      // Só quem declara ter lido o inventário inteiro pode encerrar vaga por ausência.
      exhaustive: resultado?.exhaustive === true && errors.length === 0 && !incompleto && ilegiveis === 0,
      // Parou só no teto dela: não é leitura completa, mas é uma janela boa.
      capped: resultado?.capped === true && listings.length > 0 && errors.length === doAdaptador,
      closed,
      unconfirmed: Boolean(resultado?.unconfirmed),
      ms: Date.now() - inicio,
      error,
    };
  } catch (erro) {
    clearTimeout(estouro);
    return {
      ok: false,
      skipped: null,
      rows: 0,
      listings: [],
      errors: [erro.message],
      complete: false,
      ms: Date.now() - inicio,
      error: String(erro.message ?? erro).slice(0, 500),
    };
  }
}
