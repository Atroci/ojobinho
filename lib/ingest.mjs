import { createHash } from "node:crypto";

import { lerFecho } from "./careerops/fecho.mjs";
import { ehAgregador, ehEmpregador, urlHttps } from "./careerops/origem.mjs";
import { juntarEtiquetas, etiquetar } from "./careerops/tags.mjs";
import { htmlParaTexto, normalizarChave, urlCanonica } from "./careerops/text.mjs";

const CAMPOS_HASH = ["title", "company", "location", "pay_min", "pay_max", "pay_currency", "pay_period", "description", "closes_at"];

export function hashConteudo(vaga) {
  const partes = CAMPOS_HASH.map((campo) => {
    if (campo.startsWith("pay_min") || campo.startsWith("pay_max")) return vaga[campo] ?? "";
    if (campo === "pay_currency") return String(vaga.pay_currency ?? "").toUpperCase();
    if (campo === "closes_at") return vaga.closes_at ?? "";
    if (campo === "description") return normalizarChave(htmlParaTexto(vaga.description));
    return normalizarChave(vaga[campo]);
  });
  return createHash("sha256").update(partes.join("|")).digest("hex");
}

export function idNativo(vaga) {
  if (vaga.native_id != null && String(vaga.native_id).trim()) return String(vaga.native_id).trim();
  const canonica = urlCanonica(vaga.url);
  if (!canonica) throw new TypeError("Vaga sem id nativo e sem URL canônica.");
  return createHash("sha1").update(canonica).digest("hex").slice(0, 16);
}

export function idVaga(fonte, nativo) {
  return `${fonte}:${nativo}`;
}

function resumoDiff(antes, depois) {
  const campos = [];
  for (const campo of ["title", "company", "location", "description", "pay_min", "pay_max", "pay_currency", "pay_period", "closes_at"]) {
    const a = antes[campo] ?? "";
    const b = depois[campo] ?? "";
    if (String(a) !== String(b)) campos.push(campo);
  }
  return campos.join(",");
}

function preparar(fonte, bruto, agora) {
  const canonica = urlCanonica(bruto.url);
  if (!canonica) throw new TypeError("URL da vaga inválida.");
  const nativo = idNativo({ ...bruto, url: canonica });
  const description = htmlParaTexto(bruto.description ?? "").slice(0, 20000);
  const title = String(bruto.title ?? "").trim();
  if (!title) throw new TypeError("Vaga sem título.");
  const company = String(bruto.company ?? "").trim();
  const location = String(bruto.location ?? "").trim();
  const registro = {
    id: idVaga(fonte, nativo),
    source: fonte,
    native_id: nativo,
    url: String(bruto.url).trim(),
    canonical_url: canonica,
    title,
    company,
    location,
    title_key: normalizarChave(title),
    company_key: normalizarChave(company),
    remote: bruto.remote == null ? null : (bruto.remote ? 1 : 0),
    employment_type: bruto.employment_type ?? null,
    pay_min: numeroOuNulo(bruto.pay_min, bruto.pay_currency),
    pay_max: numeroOuNulo(bruto.pay_max, bruto.pay_currency),
    pay_currency: bruto.pay_currency ? String(bruto.pay_currency).toUpperCase() : null,
    pay_period: bruto.pay_period ?? null,
    posted_at: bruto.posted_at ?? null,
    closes_at: lerFecho(bruto),
    employer_url: urlHttps(bruto.employer_url || bruto.employerUrl) || (ehEmpregador(fonte) ? canonica : null),
    description,
    proposals: Number.isInteger(bruto.proposals) ? bruto.proposals : null,
    tags: juntarEtiquetas(etiquetar(`${title}\n${company}`), bruto.tags ?? []).join(","),
    raw_json: JSON.stringify(bruto.raw ?? bruto),
  };
  registro.content_hash = hashConteudo(registro);
  registro.visto = agora;
  return registro;
}

const GRUPOS = (separador) => new RegExp(String.raw`^([1-9]\d{0,2}(?:${separador}\d{3})+)(?:([.,])(\d{1,2}))?$`);
const MILHAR = { ".": GRUPOS("\\."), ",": GRUPOS(","), " ": GRUPOS(" ") };
// Um só separador seguido de três dígitos ("1.500", "1,500") é milhar ou decimal conforme o país: só a moeda desempata.
const MOEDAS_DO_MILHAR = { ".": ["BRL", "EUR"], ",": ["USD", "GBP"] };

// Texto com duas leituras possíveis vira null, nunca palpite. O original continua em raw_json.
function textoParaNumero(valor, moeda) {
  const texto = valor.replace(/\s+/g, " ").trim();
  for (const [separador, padrao] of Object.entries(MILHAR)) {
    const achado = texto.match(padrao);
    if (!achado) continue;
    const [, inteiro, decimal, centavos] = achado;
    if (decimal === separador) return null;
    const grupos = inteiro.split(separador);
    const duvidoso = grupos.length === 2 && !decimal && MOEDAS_DO_MILHAR[separador];
    if (duvidoso && !duvidoso.includes(String(moeda ?? "").trim().toUpperCase())) return null;
    return Number(`${grupos.join("")}.${centavos ?? 0}`);
  }
  if (/^\d+(?:\.\d+)?$/.test(texto)) return Number(texto);
  return /^\d+,\d{1,2}$/.test(texto) ? Number(texto.replace(",", ".")) : null;
}

function numeroOuNulo(valor, moeda) {
  if (valor == null || valor === "") return null;
  if (typeof valor === "string") return textoParaNumero(valor, moeda);
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

function acharCluster(db, registro) {
  const porUrl = db.prepare("SELECT id, cluster_id FROM listings WHERE canonical_url = ? AND id != ? LIMIT 1").get(registro.canonical_url, registro.id);
  if (porUrl) return porUrl.cluster_id || porUrl.id;
  if (!registro.company_key || !registro.title_key) return registro.id;
  const limite = new Date(Date.parse(registro.visto) - 30 * 864e5).toISOString();
  const porTexto = db.prepare(`
    SELECT id, cluster_id FROM listings
    WHERE company_key = ? AND title_key = ? AND first_seen_at >= ? AND id != ?
    ORDER BY first_seen_at ASC LIMIT 1
  `).get(registro.company_key, registro.title_key, limite, registro.id);
  if (porTexto) return porTexto.cluster_id || porTexto.id;
  return registro.id;
}

export function ingerirVaga(db, fonte, bruto, agora = new Date().toISOString(), extras = {}) {
  const registro = preparar(fonte, bruto, extras.first_seen_at ?? agora);
  const existente = db.prepare("SELECT * FROM listings WHERE id = ?").get(registro.id);
  const cluster = acharCluster(db, registro);
  if (!existente) {
    db.prepare(`
      INSERT INTO listings (
        id, source, native_id, url, canonical_url, title, company, location, title_key, company_key,
        remote, employment_type, pay_min, pay_max, pay_currency, pay_period, posted_at, closes_at, employer_url,
        first_seen_at, last_seen_at, status, content_hash, version, cluster_id, tags, proposals, raw_json, description
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    `).run(
      registro.id, registro.source, registro.native_id, registro.url, registro.canonical_url,
      registro.title, registro.company, registro.location, registro.title_key, registro.company_key,
      registro.remote, registro.employment_type, registro.pay_min, registro.pay_max, registro.pay_currency, registro.pay_period,
      registro.posted_at, registro.closes_at, registro.employer_url, extras.first_seen_at ?? agora, extras.last_seen_at ?? agora,
      extras.status ?? "active", registro.content_hash, cluster, registro.tags, registro.proposals, registro.raw_json, registro.description,
    );
    db.prepare("INSERT INTO listing_versions (listing_id, version, content_hash, seen_at, diff_summary) VALUES (?, 1, ?, ?, 'nova')").run(registro.id, registro.content_hash, agora);
    propagarEmpregador(db, fonte, registro, cluster);
    return { acao: "new", id: registro.id, version: 1, content_hash: registro.content_hash };
  }

  const mudou = existente.content_hash !== registro.content_hash;
  const versao = mudou ? existente.version + 1 : existente.version;
  db.prepare(`
    UPDATE listings SET
      url = ?, canonical_url = ?, title = ?, company = ?, location = ?, title_key = ?, company_key = ?,
      remote = ?, employment_type = ?, pay_min = ?, pay_max = ?, pay_currency = ?, pay_period = ?,
      posted_at = COALESCE(?, posted_at), closes_at = ?, employer_url = COALESCE(?, employer_url), last_seen_at = ?, status = 'active', content_hash = ?, version = ?,
      cluster_id = ?, tags = ?, proposals = ?, raw_json = ?, description = ?
    WHERE id = ?
  `).run(
    registro.url, registro.canonical_url, registro.title, registro.company, registro.location, registro.title_key, registro.company_key,
    registro.remote, registro.employment_type, registro.pay_min, registro.pay_max, registro.pay_currency, registro.pay_period,
    registro.posted_at, registro.closes_at, registro.employer_url, agora, registro.content_hash, versao, cluster, registro.tags, registro.proposals, registro.raw_json, registro.description,
    registro.id,
  );
  propagarEmpregador(db, fonte, registro, cluster);
  if (mudou) {
    const diff = resumoDiff(existente, registro);
    db.prepare("INSERT INTO listing_versions (listing_id, version, content_hash, seen_at, diff_summary) VALUES (?, ?, ?, ?, ?)").run(registro.id, versao, registro.content_hash, agora, diff || "conteudo");
    return { acao: "changed", id: registro.id, version: versao, content_hash: registro.content_hash };
  }
  return { acao: "same", id: registro.id, version: versao, content_hash: registro.content_hash };
}

function propagarEmpregador(db, fonte, registro, cluster) {
  if (!cluster) return;
  if (ehEmpregador(fonte) && registro.canonical_url) {
    const preencher = db.prepare("UPDATE listings SET employer_url = ? WHERE id = ? AND (employer_url IS NULL OR employer_url = '')");
    const irmaos = db.prepare("SELECT id, source FROM listings WHERE cluster_id = ? AND id != ?").all(cluster, registro.id);
    for (const irmao of irmaos) {
      if (ehAgregador(irmao.source)) preencher.run(registro.canonical_url, irmao.id);
    }
    return;
  }
  if (!ehAgregador(fonte)) return;
  const atual = db.prepare("SELECT employer_url FROM listings WHERE id = ?").get(registro.id);
  if (atual?.employer_url) return;
  const irmaos = db.prepare("SELECT source, canonical_url FROM listings WHERE cluster_id = ? AND id != ? AND status = 'active'").all(cluster, registro.id);
  const empregador = irmaos.find((linha) => ehEmpregador(linha.source) && linha.canonical_url);
  if (empregador) db.prepare("UPDATE listings SET employer_url = ? WHERE id = ?").run(empregador.canonical_url, registro.id);
}

// Prazo das fontes em que a ausência não prova nada (feed, busca, últimas N).
export const DIAS_SEM_VER = 30;

function expirarSemVer(db, fonte, agora) {
  const corte = new Date(Date.parse(agora) - DIAS_SEM_VER * 864e5).toISOString();
  // O prazo conta da primeira leitura boa que não trouxe a vaga, não da última vez que ela foi vista:
  // pausa e falha não gastam prazo. Basta uma leitura boa entre a última vez vista e o corte.
  // A última vez vista precisa ser de um scan desta fonte: vaga ingerida à mão não vence.
  return Number(db.prepare(`
    UPDATE listings SET status = 'gone'
    WHERE source = ? AND status = 'active' AND last_seen_at < (
      SELECT MAX(r.started_at) FROM runs r JOIN run_sources rs ON rs.run_id = r.id
      WHERE rs.source_id = ? AND r.started_at <= ? AND rs.ok = 1 AND rs.suspect = 0 AND (rs.status = 'ok' OR rs.capped = 1)
    ) AND last_seen_at IN (
      SELECT r.started_at FROM runs r JOIN run_sources rs ON rs.run_id = r.id
      WHERE rs.source_id = ? AND rs.ok = 1 AND rs.skipped IS NULL
    )
  `).run(fonte, fonte, corte, fonte).changes);
}

// A própria fonte mandou a linha como fechada: vale em qualquer leitura.
function encerrarDeclaradas(db, fonte, nativos, idsVistos, agora) {
  const vistos = new Set(idsVistos);
  const marcar = db.prepare("UPDATE listings SET status = 'gone', last_seen_at = ? WHERE id = ? AND status = 'active'");
  let fechadas = 0;
  for (const nativo of nativos) {
    const id = idVaga(fonte, nativo);
    if (!vistos.has(id)) fechadas += Number(marcar.run(agora, id).changes);
  }
  return fechadas;
}

// completo: leitura sem erro. exaustivo: além disso, leu o inventário inteiro da fonte.
// limitado: parcial só porque parou no teto. declaradas: ids que a fonte mandou como fechados.
export function encerrarAusentes(db, fonte, idsVistos, {
  completo, exaustivo = false, naoConfirmado = false, limitado = false, declaradas = [], linhas, agora,
}) {
  let fechadas = encerrarDeclaradas(db, fonte, declaradas, idsVistos, agora);
  const fonteRow = db.prepare("SELECT last_rows, suspect_streak FROM sources WHERE id = ?").get(fonte);
  const anteriores = Number(fonteRow?.last_rows ?? 0);
  const streak = Number(fonteRow?.suspect_streak ?? 0);
  if (!completo) {
    if (!limitado) return { fechadas, suspeito: false };
    // Sem esta contagem, a primeira leitura inteira não teria com que comparar uma queda brusca.
    db.prepare("UPDATE sources SET last_rows = MAX(COALESCE(last_rows, 0), ?) WHERE id = ?").run(linhas, fonte);
    return { fechadas: fechadas + expirarSemVer(db, fonte, agora), suspeito: false };
  }
  const queda = anteriores >= 10 && linhas < anteriores * 0.5;
  const vazio = linhas === 0 && anteriores > 0;
  if (naoConfirmado || ((queda || vazio) && streak < 1)) {
    db.prepare("UPDATE sources SET suspect_streak = suspect_streak + 1, last_attempt_at = ? WHERE id = ?").run(agora, fonte);
    return { fechadas, suspeito: true };
  }
  if (exaustivo) {
    const vistos = new Set(idsVistos);
    const ativas = db.prepare("SELECT id FROM listings WHERE source = ? AND status = 'active'").all(fonte);
    const marcar = db.prepare("UPDATE listings SET status = 'gone', last_seen_at = ? WHERE id = ?");
    for (const vaga of ativas) {
      if (vistos.has(vaga.id)) continue;
      marcar.run(agora, vaga.id);
      fechadas += 1;
    }
  } else {
    fechadas += expirarSemVer(db, fonte, agora);
  }
  db.prepare("UPDATE sources SET suspect_streak = 0, last_rows = ?, last_ok_at = ?, last_attempt_at = ?, fail_streak = 0 WHERE id = ?").run(linhas, agora, agora, fonte);
  return { fechadas, suspeito: false };
}
