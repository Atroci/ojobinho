// Um critério só para evaluate --new, status, digest e pontuar.
import { aplicarRegras, fontePermitida } from "../rules.mjs";
import { coletaPermitida } from "./config.mjs";
import { prazoEncerrado } from "./fecho.mjs";
import { agregadorCoberto, clustersDoEmpregador } from "./origem.mjs";

export const PERFIS = ["emprego", "freelance"];
export const BOT_PADRAO = "grok";

// Só fonte coletada pelo scan tem perfil declarado na configuração. Ingestão manual,
// importação antiga e vaga sem linha em sources continuam decididas pelas regras.
function perfilUnicoPorFonte(db) {
  const mapa = new Map();
  for (const fonte of db.prepare("SELECT id, profile, capabilities_json FROM sources").all()) {
    if (!coletaPermitida(lerJson(fonte.capabilities_json))) continue;
    const declarados = [lerJson(fonte.profile)].flat();
    const perfis = PERFIS.filter((perfil) => declarados.includes(perfil));
    if (perfis.length === 1) mapa.set(fonte.id, perfis[0]);
  }
  return mapa;
}

function lerJson(texto) {
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

function julgarCom(rotas, vaga, perfil, regras, agora) {
  const unico = rotas.get(vaga.source);
  if (unico && unico !== perfil) return { passed: false, score: 0, reasons: [`fonte só de ${unico}: ${vaga.source}`] };
  return aplicarRegras(vaga, regras, agora);
}

export function julgarVaga(db, vaga, perfil, regras, agora) {
  return julgarCom(perfilUnicoPorFonte(db), vaga, perfil, regras, agora);
}

// Toda vaga ativa com o resultado das regras. `visivel` = passou, está no prazo e não é
// cópia de agregador coberta por um anúncio do empregador também visível neste perfil.
export function vagasDoPerfil(db, perfil, regras, agora) {
  const rotas = perfilUnicoPorFonte(db);
  const itens = db.prepare("SELECT * FROM listings WHERE status = 'active' ORDER BY first_seen_at DESC").all().map((vaga) => {
    const resultado = julgarCom(rotas, vaga, perfil, regras, agora);
    return { vaga, resultado, visivel: resultado.passed && !prazoEncerrado(vaga, agora) };
  });
  const cobertos = clustersDoEmpregador(itens.filter((item) => item.visivel).map((item) => item.vaga));
  for (const item of itens) item.visivel &&= !agregadorCoberto(item.vaga, cobertos);
  return itens;
}

export function pendentes(db, itens, perfil, avaliador) {
  const avaliada = db.prepare(`
    SELECT 1 AS ok FROM evaluations
    WHERE listing_id = ? AND content_hash = ? AND profile_id = ? AND evaluator IN (?, 'baseline')
  `);
  return itens.filter(({ vaga, visivel }) => visivel && !avaliada.get(vaga.id, vaga.content_hash, perfil, avaliador));
}

// Lista de novas do digest, que não passa pelas regras: a cópia do agregador só some
// se não estiver visível em perfil nenhum e o empregador ainda estiver aberto.
export function filtroDeNovas(db, regras, agora) {
  const visiveis = new Set(PERFIS.flatMap((perfil) => vagasDoPerfil(db, perfil, regras[perfil] ?? {}, agora))
    .filter((item) => item.visivel).map((item) => item.vaga.id));
  const abertas = db.prepare("SELECT source, cluster_id, closes_at FROM listings WHERE status = 'active'").all().filter((vaga) => !prazoEncerrado(vaga, agora));
  const cobertos = clustersDoEmpregador(abertas);
  return (vaga) => !prazoEncerrado(vaga, agora) && (visiveis.has(vaga.id) || !agregadorCoberto(vaga, cobertos));
}

// Fonte de um perfil só que o sources_allow desse perfil deixa de fora não aparece em fila nenhuma.
export function avisosDeFonte(db, regras) {
  const ativas = db.prepare("SELECT source, COUNT(*) AS n FROM listings WHERE status = 'active' GROUP BY source ORDER BY source").all();
  const rotas = perfilUnicoPorFonte(db);
  return ativas.flatMap(({ source, n }) => {
    const perfil = rotas.get(source);
    if (!perfil || fontePermitida(source, { sources_allow: regras[perfil]?.sources_allow })) return [];
    return [`${source}: ${n} vagas ativas fora de todas as filas. A fonte é só de ${perfil} e não está em regras.${perfil}.sources_allow.`];
  });
}
