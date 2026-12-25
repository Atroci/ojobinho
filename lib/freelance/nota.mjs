// Nota determinística de projeto freelance, de 0 a 100. Não chama modelo, não abre rede e não envia nada.
import { formatarValor, lerVerbaDeMidia, sugerirPreco } from "./preco.mjs";
import { semAcento, termosNoTexto } from "./texto.mjs";

const CORTE_PROPOR = 50;
const CORTE_TALVEZ = 30;
const NIVEIS = ["tier_1", "tier_2", "tier_3"];

function exigir(condicao, mensagem) {
  if (!condicao) throw new TypeError(`config/freelance.json: ${mensagem}`);
}

const objeto = (valor) => valor !== null && typeof valor === "object" && !Array.isArray(valor);
const listaDeTextos = (valor) => valor === undefined || (Array.isArray(valor) && valor.every((item) => typeof item === "string" && semAcento(item)));
const textoOuNulo = (valor) => valor == null || typeof valor === "string";
const numeroOuNulo = (valor) => valor == null || (typeof valor === "number" && Number.isFinite(valor) && valor >= 0);

const CHAVES = ["currency", "skills", "industries", "out_of_scope", "exclude_together", "presentation", "proofs", "categories"];
const CHAVES_CATEGORIA = [
  "keywords", "require_title_any", "exclude_title", "priority", "propose_from", "model", "floor", "default_price", "days", "media_budget_tiers",
  "deliverables", "question",
];

const MODELOS = ["monthly", "hourly", "project"];

// Chave desconhecida é quase sempre erro de digitação, e em silêncio ela zera a nota.
function semChaveEstranha(valor, conhecidas, onde) {
  const estranha = Object.keys(valor).find((chave) => !conhecidas.includes(chave));
  exigir(!estranha, `${onde}${estranha} não é uma chave conhecida.`);
}

export function validarConfig(config) {
  exigir(objeto(config), "deve ser um objeto.");
  semChaveEstranha(config, CHAVES, "");
  exigir(typeof config.currency === "string" && /^[A-Z]{3}$/.test(config.currency), "currency deve ter três letras, como BRL.");
  exigir(objeto(config.categories), "categories deve ser um objeto.");
  exigir(objeto(config.skills), "skills deve ser um objeto.");
  semChaveEstranha(config.skills, NIVEIS, "skills.");
  for (const nivel of NIVEIS) exigir(listaDeTextos(config.skills[nivel]), `skills.${nivel} deve ser uma lista de textos.`);
  for (const campo of ["industries", "out_of_scope"]) exigir(listaDeTextos(config[campo]), `${campo} deve ser uma lista de textos.`);
  exigir(config.exclude_together === undefined || (Array.isArray(config.exclude_together)
    && config.exclude_together.every((grupo) => Array.isArray(grupo) && listaDeTextos(grupo) && new Set(grupo.map(semAcento)).size > 1)), "exclude_together deve listar grupos de dois ou mais termos diferentes.");
  exigir(textoOuNulo(config.presentation), "presentation deve ser texto ou null.");
  exigir(config.proofs === undefined || (Array.isArray(config.proofs) && config.proofs.every((prova) => objeto(prova)
    && typeof prova.text === "string" && prova.text.trim() && listaDeTextos(prova.categories))), "proofs deve listar objetos com text e, se quiser, categories.");
  for (const prova of config.proofs ?? []) {
    semChaveEstranha(prova, ["text", "categories"], "proofs.");
    const perdida = prova.categories?.find((id) => !Object.hasOwn(config.categories, id));
    exigir(!perdida, `proofs cita a categoria ${perdida}, que não existe.`);
  }
  for (const [id, categoria] of Object.entries(config.categories)) {
    exigir(objeto(categoria) && Array.isArray(categoria.keywords), `categories.${id}.keywords deve ser uma lista.`);
    for (const campo of ["keywords", "require_title_any", "exclude_title", "deliverables"]) {
      exigir(listaDeTextos(categoria[campo]), `categories.${id}.${campo} deve ser uma lista de textos.`);
    }
    for (const campo of ["floor", "default_price", "propose_from"]) {
      exigir(numeroOuNulo(categoria[campo]), `categories.${id}.${campo} deve ser número ou null.`);
    }
    semChaveEstranha(categoria, CHAVES_CATEGORIA, `categories.${id}.`);
    exigir(categoria.propose_from == null || categoria.propose_from <= 100, `categories.${id}.propose_from vai de 0 a 100.`);
    exigir(categoria.priority === undefined || typeof categoria.priority === "boolean", `categories.${id}.priority deve ser true ou false.`);
    exigir(categoria.default_price !== 0, `categories.${id}.default_price deve ser maior que zero, ou null se ainda não há preço.`);
    exigir(categoria.days == null || (Number.isInteger(categoria.days) && categoria.days > 0), `categories.${id}.days deve ser um número inteiro de dias ou null.`);
    exigir(categoria.model == null || MODELOS.includes(categoria.model), `categories.${id}.model deve ser ${MODELOS.join(", ")} ou null.`);
    exigir(textoOuNulo(categoria.question), `categories.${id}.question deve ser texto ou null.`);
    const faixas = categoria.media_budget_tiers;
    exigir(faixas === undefined || (Array.isArray(faixas) && faixas.every((faixa, indice) => objeto(faixa)
      && numeroOuNulo(faixa.up_to) && typeof faixa.price === "number" && numeroOuNulo(faixa.price) && faixa.price > 0
      && (faixa.up_to != null || indice === faixas.length - 1)
      && (indice === 0 || faixa.up_to == null || faixa.up_to > faixas[indice - 1].up_to))),
    `categories.${id}.media_budget_tiers deve ter price e up_to crescente; só a última faixa aceita up_to null.`);
  }
  return config;
}

// O título manda. A descrição só escolhe categoria quando o título não nomeia nenhuma, ou para desempatar.
export function classificar(titulo, texto, categorias) {
  const candidatas = [];
  for (const [id, categoria] of Object.entries(categorias)) {
    if (termosNoTexto(titulo, categoria.exclude_title).length) continue;
    const obrigatorios = termosNoTexto(titulo, categoria.require_title_any);
    if (categoria.require_title_any?.length && !obrigatorios.length) continue;
    const noTexto = termosNoTexto(texto, categoria.keywords).length;
    if (!noTexto) continue;
    const noTitulo = new Set([...obrigatorios, ...termosNoTexto(titulo, categoria.keywords)].map(semAcento)).size;
    candidatas.push({ id, noTitulo, noTexto, sinal: noTexto + 2 * noTitulo });
  }
  candidatas.sort((a, b) => b.noTitulo - a.noTitulo || b.noTexto - a.noTexto);
  return candidatas[0] ?? null;
}

export function pontuarFreelance(vaga, config) {
  const titulo = semAcento(vaga.title);
  const descricao = semAcento(vaga.description);
  // `tags` fica de fora: a coleta monta esse campo também com o nome do cliente.
  const texto = `${titulo} | ${descricao}`;
  const base = {
    fit_score: 0,
    recommendation: "skip",
    category: null,
    matched_skills: [],
    matched_industries: [],
    suggested_price: null,
    media_budget_brl: null,
    flags: [],
  };

  const fora = termosNoTexto(texto, config.out_of_scope);
  if (fora.length) return { ...base, flags: fora.map((termo) => `fora do escopo: ${termo}`) };
  const juntos = (config.exclude_together ?? []).find((grupo) => termosNoTexto(texto, grupo).length === new Set(grupo.map(semAcento)).size);
  if (juntos) return { ...base, flags: [`combinação excluída: ${juntos.join(" + ")}`] };

  const achada = classificar(titulo, texto, config.categories);
  const categoria = achada ? config.categories[achada.id] : null;
  const habilidades = NIVEIS.map((nivel) => termosNoTexto(texto, config.skills[nivel]));
  const [principais, secundarias, vizinhas] = habilidades;
  const setores = termosNoTexto(texto, config.industries);
  const { valor: verba, descartada } = categoria?.media_budget_tiers?.length ? lerVerbaDeMidia(vaga.description) : { valor: null, descartada: null };
  const flags = [];

  let nota = 0;
  if (achada) nota += achada.sinal >= 2 ? 20 : 10;
  if (categoria?.priority) nota += 10;
  nota += Math.min(30, principais.length * 12) + Math.min(15, secundarias.length * 6) + Math.min(6, vizinhas.length * 2);
  nota += Math.min(10, setores.length * 5);
  nota += Math.min(10, Math.floor(descricao.length / 100));

  if (vaga.proposals > 25) {
    nota -= 15;
    flags.push(`concorrência alta: ${vaga.proposals} propostas`);
  } else if (vaga.proposals > 15) nota -= 8;

  const teto = vaga.pay_period === "fixed" && vaga.pay_currency === config.currency ? vaga.pay_max : null;
  if (teto != null && categoria?.floor != null && teto < categoria.floor) {
    nota -= 20;
    flags.push(`orçamento abaixo do piso: ${formatarValor(teto, config.currency)} < ${formatarValor(categoria.floor, config.currency)}`);
  }
  nota = Math.max(0, Math.min(100, nota));

  // Sem habilidade em comum não há proposta, por melhor que seja o resto da nota.
  let recommendation = "skip";
  if (!achada) flags.push("sem categoria");
  else if (!habilidades.some((nivel) => nivel.length)) flags.push("sem habilidade em comum");
  else if (nota >= (categoria.propose_from ?? CORTE_PROPOR) && (principais.length || secundarias.length)) recommendation = "propose";
  else if (nota >= CORTE_TALVEZ) recommendation = "maybe";
  else flags.push("nota baixa");
  if (descartada != null) flags.push(`verba de mídia citada (${formatarValor(descartada)}) não é claramente mensal e não entrou no preço`);

  return {
    fit_score: nota,
    recommendation,
    category: achada?.id ?? null,
    matched_skills: habilidades.flat(),
    matched_industries: setores,
    suggested_price: sugerirPreco(categoria, { moeda: config.currency, verba }),
    media_budget_brl: verba,
    flags,
  };
}
