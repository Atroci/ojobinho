// Detetor de repost / anúncio fantasma.
// Ideia: career-ops detect-reposts.mjs (MIT, career-ops-hq/career-ops, por volta de 1.40).
// Aqui o histórico é o SQLite, não o TSV de lá. --retain-days só limita o que entra
// no agrupamento; não apaga listings. A janela (90 dias) é outra conta.

import { ehAgregador } from "./origem.mjs";

export const JANELA_PADRAO = 90;
export const INTERVALO_MINIMO_PADRAO = 1;

export function chaveTitulo(titulo) {
  const bruto = String(titulo ?? "").trim();
  const palavras = bruto
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!palavras.length) return bruto.toLowerCase();
  return [...new Set(palavras)].sort().join(" ");
}

export function diaUtc(valor) {
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return "";
    return valor.toISOString().slice(0, 10);
  }
  const texto = String(valor ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    const data = new Date(`${texto}T00:00:00Z`);
    return data.toISOString().slice(0, 10) === texto ? texto : "";
  }
  const ms = Date.parse(texto);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toISOString().slice(0, 10);
}

export function diasEntre(inicio, fim) {
  const a = Date.parse(`${inicio}T00:00:00Z`);
  const b = Date.parse(`${fim}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function fecharCluster(cluster, janela, intervaloMinimo) {
  const porUrl = new Map();
  for (const linha of cluster) {
    const atual = porUrl.get(linha.url);
    if (!atual || linha.dia < atual.dia) porUrl.set(linha.url, linha);
  }
  const unicos = [...porUrl.values()].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
  if (unicos.length < 2) return null;
  const dias = new Set(unicos.map((linha) => linha.dia));
  if (dias.size < 2) return null;
  const span = diasEntre(unicos[0].dia, unicos[unicos.length - 1].dia);
  if (span > janela || span < intervaloMinimo) return null;
  return {
    source: unicos[0].source,
    company_key: unicos[0].companyKey,
    title: unicos[unicos.length - 1].title,
    title_key: chaveTitulo(unicos[0].title),
    repost_count: unicos.length,
    days_span: span,
    first_seen: unicos[0].dia,
    last_seen: unicos[unicos.length - 1].dia,
    ids: unicos.map((linha) => linha.id),
    urls: unicos.map((linha) => linha.url),
  };
}

function clustersDoGrupo(linhas, janela, intervaloMinimo) {
  const porTitulo = new Map();
  for (const linha of linhas) {
    const chave = chaveTitulo(linha.title);
    if (!porTitulo.has(chave)) porTitulo.set(chave, []);
    porTitulo.get(chave).push(linha);
  }
  const saida = [];
  for (const grupo of porTitulo.values()) {
    if (grupo.length < 2) continue;
    const ordenado = [...grupo].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
    let cluster = [];
    for (const linha of ordenado) {
      if (!cluster.length) {
        cluster = [linha];
        continue;
      }
      if (diasEntre(cluster[0].dia, linha.dia) <= janela) {
        cluster.push(linha);
        continue;
      }
      const fechado = fecharCluster(cluster, janela, intervaloMinimo);
      if (fechado) saida.push(fechado);
      cluster = cluster.filter((item) => diasEntre(item.dia, linha.dia) <= janela);
      cluster.push(linha);
    }
    const fechado = fecharCluster(cluster, janela, intervaloMinimo);
    if (fechado) saida.push(fechado);
  }
  return saida;
}

export function detectarReposts(linhas, { janela = JANELA_PADRAO, intervaloMinimo = INTERVALO_MINIMO_PADRAO, pularFonte = ehAgregador } = {}) {
  const grupos = new Map();
  for (const linha of linhas ?? []) {
    if (!linha || pularFonte(linha.source)) continue;
    const empresa = String(linha.companyKey ?? linha.company_key ?? "").trim();
    const titulo = String(linha.title ?? "").trim();
    const url = String(linha.url ?? "").trim();
    const dia = diaUtc(linha.date ?? linha.first_seen_at);
    if (!empresa || !titulo || !url || !dia) continue;
    const fonte = String(linha.source ?? "");
    const chave = `${fonte}\u0000${empresa}`;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push({
      id: linha.id ?? url,
      source: fonte,
      companyKey: empresa,
      title: titulo,
      url,
      dia,
    });
  }
  const clusters = [];
  for (const grupo of grupos.values()) clusters.push(...clustersDoGrupo(grupo, janela, intervaloMinimo));
  return clusters;
}

export function aplicarReposts(db, { agora = new Date(), janela = JANELA_PADRAO, intervaloMinimo = INTERVALO_MINIMO_PADRAO, retainDays = null } = {}) {
  const corte = retainDays == null ? null : new Date(agora.getTime() - retainDays * 86400000).toISOString();
  const lidas = db.prepare(`
    SELECT id, source, company_key, title, canonical_url, first_seen_at
    FROM listings
    WHERE status = 'active'
  `).all().filter((linha) => corte == null || String(linha.first_seen_at) >= corte);
  const clusters = detectarReposts(lidas.map((linha) => ({
    id: linha.id,
    source: linha.source,
    companyKey: linha.company_key,
    title: linha.title,
    url: linha.canonical_url,
    date: linha.first_seen_at,
  })), { janela, intervaloMinimo });
  const contagem = new Map();
  for (const cluster of clusters) {
    for (const id of cluster.ids) contagem.set(id, cluster.repost_count);
  }
  const marcar = db.prepare("UPDATE listings SET ghost_suspect = 1, repost_count = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    db.exec("UPDATE listings SET ghost_suspect = 0, repost_count = 0 WHERE status = 'active'");
    for (const [id, total] of contagem) marcar.run(total, id);
    db.exec("COMMIT");
  } catch (erro) {
    try { db.exec("ROLLBACK"); } catch { /* já desfeita */ }
    throw erro;
  }
  return {
    clusters: clusters.length,
    listings: contagem.size,
    groups: clusters.map((cluster) => ({
      source: cluster.source,
      company_key: cluster.company_key,
      title: cluster.title,
      repost_count: cluster.repost_count,
      days_span: cluster.days_span,
      first_seen: cluster.first_seen,
      last_seen: cluster.last_seen,
      urls: cluster.urls,
    })),
  };
}
