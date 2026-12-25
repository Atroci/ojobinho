// Um critério só para evaluate --new, status, digest e pontuar.
import { aplicarRegras, fontePermitida } from "../rules.mjs";
import { capacidadeDaFonte, carregarCapacidades, carregarFontes } from "./config.mjs";
import { prazoEncerrado } from "./fecho.mjs";
import { agregadorCoberto, clustersDoEmpregador } from "./origem.mjs";

export const PERFIS = ["emprego", "freelance"];
export const BOT_PADRAO = "grok";

// Fonte do scan declarada para um perfil só -> esse perfil. Vale a configuração atual, nunca a
// cópia em sources. Fonte fora dela ou que só entra por ingestão fica com as regras.
export async function carregarRotas(opcoes) {
  const fontes = opcoes.fontes ?? await carregarFontes(opcoes.base);
  const capacidades = opcoes.capacidades ?? await carregarCapacidades(opcoes.base).catch((erro) => {
    if (erro.code === "ENOENT") return {};
    throw erro;
  });
  const mapa = new Map();
  for (const fonte of fontes) {
    if (capacidadeDaFonte(capacidades.sources ?? capacidades, fonte)?.discovery === "manual") continue;
    const perfis = PERFIS.filter((perfil) => [fonte.profile].flat().includes(perfil));
    if (perfis.length === 1) mapa.set(fonte.id, perfis[0]);
  }
  return mapa;
}

export function julgarVaga(rotas, vaga, perfil, regras, agora) {
  const unico = rotas.get(vaga.source);
  if (unico && unico !== perfil) return { passed: false, score: 0, reasons: [`fonte só de ${unico}: ${vaga.source}`] };
  return aplicarRegras(vaga, regras, agora);
}

// Vaga com candidatura registrada como enviada, em qualquer perfil, e as cópias dela em outras fontes.
// Na mesma fonte, título e empresa iguais podem ser outro anúncio (outra cidade): esse fica.
function filtroDeEnviadas(db) {
  const ids = new Set();
  const fontesPorCluster = new Map();
  for (const { id, source, cluster_id } of db.prepare(`
    SELECT l.id, l.source, l.cluster_id FROM listings l
    WHERE l.id IN (SELECT listing_id FROM applications WHERE sent_at IS NOT NULL)
  `).all()) {
    ids.add(id);
    if (cluster_id) fontesPorCluster.set(cluster_id, (fontesPorCluster.get(cluster_id) ?? new Set()).add(source));
  }
  return (vaga) => ids.has(vaga.id) || [...(fontesPorCluster.get(vaga.cluster_id) ?? [])].some((fonte) => fonte !== vaga.source);
}

// Toda vaga ativa com o resultado das regras. `visivel` = passou, está no prazo, não tem candidatura
// enviada e não é cópia de agregador coberta por um anúncio do empregador também visível neste perfil.
export function vagasDoPerfil(db, rotas, perfil, regras, agora) {
  const itens = db.prepare("SELECT * FROM listings WHERE status = 'active' ORDER BY first_seen_at DESC").all().map((vaga) => {
    const resultado = julgarVaga(rotas, vaga, perfil, regras, agora);
    return { vaga, resultado, visivel: resultado.passed && !prazoEncerrado(vaga, agora) };
  });
  const cobertos = clustersDoEmpregador(itens.filter((item) => item.visivel).map((item) => item.vaga));
  const enviada = filtroDeEnviadas(db);
  for (const item of itens) item.visivel &&= !agregadorCoberto(item.vaga, cobertos) && !enviada(item.vaga);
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
export function filtroDeNovas(db, rotas, regras, agora) {
  const visiveis = new Set(PERFIS.flatMap((perfil) => vagasDoPerfil(db, rotas, perfil, regras[perfil] ?? {}, agora))
    .filter((item) => item.visivel).map((item) => item.vaga.id));
  const abertas = db.prepare("SELECT source, cluster_id, closes_at FROM listings WHERE status = 'active'").all().filter((vaga) => !prazoEncerrado(vaga, agora));
  const cobertos = clustersDoEmpregador(abertas);
  return (vaga) => !prazoEncerrado(vaga, agora) && (visiveis.has(vaga.id) || !agregadorCoberto(vaga, cobertos));
}

// Fonte de um perfil só que o sources_allow desse perfil deixa de fora não aparece em fila nenhuma.
// Quem quer a fonte fora a põe em sources_deny, e o aviso some.
export function avisosDeFonte(db, rotas, regras) {
  const ativas = db.prepare("SELECT source, COUNT(*) AS n FROM listings WHERE status = 'active' GROUP BY source ORDER BY source").all();
  return ativas.flatMap(({ source, n }) => {
    const perfil = rotas.get(source);
    const { sources_allow, sources_deny } = regras[perfil] ?? {};
    if (!perfil || fontePermitida(source, { sources_allow }) || !fontePermitida(source, { sources_deny })) return [];
    return [`${source}: ${n} vagas ativas fora de todas as filas. A fonte é só de ${perfil} e não está em regras.${perfil}.sources_allow. Inclua o id ali, ou em sources_deny para calar o aviso.`];
  });
}

// O id antigo do descobrir virou o da fonte do scan: regra privada que só cita o antigo deixou de valer.
export function avisosDeIdAntigo(trocas, regras) {
  return [...trocas].flatMap(([antigo, novo]) => PERFIS.flatMap((perfil) => ["sources_allow", "sources_deny"].flatMap((chave) => {
    const ids = [regras[perfil]?.[chave]].flat();
    if (!ids.includes(antigo) || ids.includes(novo)) return [];
    return [`regras.${perfil}.${chave} cita ${antigo}, que agora entra como ${novo}. Troque o id em config/regras.json.`];
  })));
}
