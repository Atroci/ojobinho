// Bandeiras aceitas por comando. O que não está aqui é erro, antes de rede e de gravação:
// uma bandeira digitada errada não pode virar "sem filtro" nem "sem --dry-run".
export const BANDEIRAS = {
  scan: { booleanas: ["all", "due", "baseline", "dry-run", "json"], comValor: ["source", "before"] },
  evaluate: { booleanas: ["new", "baseline", "record", "reavaliar", "dry-run", "json"], comValor: ["id", "profile", "perfil", "bot", "limit", "before"] },
  queue: { booleanas: ["new", "reavaliar", "json"], comValor: ["id", "profile", "perfil", "bot", "limit"] },
  digest: { booleanas: ["today", "whatsapp", "json"], comValor: ["bot"] },
  status: { booleanas: ["yield", "json"], comValor: ["bot"] },
  tune: { booleanas: ["apply", "yield", "json"], comValor: [] },
  ingest: { booleanas: ["json"], comValor: ["source", "fonte", "file"] },
  pontuar: { booleanas: ["json"], comValor: ["id", "limit", "bot"] },
  rascunho: { booleanas: ["json"], comValor: ["id"] },
  prepare: { booleanas: ["json"], comValor: ["id", "profile", "perfil"] },
  funnel: { booleanas: ["list", "json"], comValor: ["application", "event", "approved-by", "amount", "currency", "ref"], acoes: ["add", "list"] },
  export: { booleanas: ["csv", "json"], comValor: [] },
  shadow: { booleanas: ["json"], comValor: [] },
  "migrar-descobertas": { booleanas: ["json"], comValor: [] },
  reposts: { booleanas: ["json"], comValor: ["window", "min-span", "retain-days"] },
  indeed: { booleanas: ["dry-run", "json"], comValor: ["country", "limit"], acoes: ["login", "entrar", "fetch", "buscar"], porAcao: { login: ["json"], entrar: ["json"] } },
};

function uso(comando, { booleanas, comValor, acoes }) {
  return [`Uso: ${comando}`, acoes?.join("|"), ...comValor.map((nome) => `[--${nome} <valor>]`), ...booleanas.map((nome) => `[--${nome}]`)].filter(Boolean).join(" ");
}

export function lerBandeiras(comando, valores) {
  const tabela = BANDEIRAS[comando];
  if (!tabela) throw new TypeError(`Comando desconhecido: ${comando}`);
  const recusar = (motivo) => { throw new TypeError(`${motivo} ${uso(comando, tabela)}`); };
  const flags = { _: [] };
  for (let i = 0; i < valores.length; i += 1) {
    const token = valores[i];
    if (!token.startsWith("--")) {
      if (flags._.length || !tabela.acoes?.includes(token)) recusar(`Argumento inesperado: ${token}.`);
      flags._.push(token);
      continue;
    }
    const igual = token.indexOf("=");
    const chave = token.slice(2, igual === -1 ? undefined : igual);
    if (tabela.booleanas.includes(chave)) {
      if (igual !== -1) recusar(`--${chave} não recebe valor.`);
      flags[chave] = true;
    } else if (tabela.comValor.includes(chave)) {
      let valor = igual === -1 ? valores[i + 1] : token.slice(igual + 1);
      if (igual === -1) {
        if (valor?.startsWith("--")) valor = undefined;
        i += 1;
      }
      if (!valor?.trim()) recusar(`--${chave} precisa de um valor.`);
      flags[chave] = valor;
    } else recusar(`Bandeira desconhecida: --${chave}.`);
  }
  const daAcao = tabela.porAcao?.[flags._[0]];
  const sobra = daAcao && Object.keys(flags).find((nome) => nome !== "_" && !daAcao.includes(nome));
  if (sobra) recusar(`--${sobra} não vale em ${comando} ${flags._[0]}.`);
  return flags;
}

function dataIso(valor) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(valor);
  if (!partes || !Number.isFinite(Date.parse(valor))) return false;
  // Date.parse aceita 2026-02-30 com hora e devolve 2 de março.
  return new Date(Date.UTC(partes[1], partes[2] - 1, partes[3])).getUTCDate() === Number(partes[3]);
}

export function validarBandeiras(comando, flags) {
  if (flags.limit !== undefined && !/^[1-9]\d*$/.test(flags.limit)) throw new TypeError("--limit precisa ser um inteiro maior que zero.");
  if (flags.before !== undefined && !dataIso(flags.before)) throw new TypeError("--before precisa ser uma data ISO.");
  if (comando !== "scan" && comando !== "evaluate") return;
  if (flags.baseline) {
    // O baseline marca o acervo ativo inteiro até a data. Filtro que ele não aplica é erro.
    for (const nome of ["source", "due", "id", "bot", "limit", "record"]) {
      if (flags[nome] !== undefined) throw new TypeError(`--${nome} não vale com --baseline.`);
    }
    return;
  }
  if (flags.source !== undefined && flags.due) throw new TypeError("--source não vale com --due. --source corre a fonte sem olhar o prazo.");
  if (flags.before !== undefined) throw new TypeError("--before só vale com --baseline.");
  if (comando === "evaluate" && flags["dry-run"]) throw new TypeError("--dry-run só vale com --baseline em evaluate.");
}
