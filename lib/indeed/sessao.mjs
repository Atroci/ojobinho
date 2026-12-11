import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export const ENDPOINT_INDEED = "https://mcp.indeed.com/claude/mcp";
export const ARQUIVO_SESSAO = "data/indeed-mcp-auth.json";
export const ESCOPOS = "job_seeker.jobs.search offline_access";
export const ESCOPOS_LISTA = ["job_seeker.jobs.search", "offline_access"];
export const PORTA_LOGIN = 38471;

const CHAVES = new Set(["client", "tokens", "verifier", "discovery", "redirect"]);

export function endpointPermitido(valor) {
  let url;
  try {
    url = new URL(String(valor));
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  const host = url.hostname.toLowerCase();
  if (host === "mcp.indeed.com") return url.protocol === "https:" && url.pathname === "/claude/mcp";
  if (host === "127.0.0.1" || host === "localhost") return url.protocol === "http:" || url.protocol === "https:";
  return false;
}

export function semSegredo(texto) {
  return String(texto ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redigido]")
    .replace(/(access_token|refresh_token|code_verifier|client_secret)(["']?\s*[:=]\s*["']?)[^"'\s&]+/gi, "$1$2[redigido]")
    .replace(/([?&](?:code|access_token|refresh_token|code_verifier)=)[^&\s]+/gi, "$1[redigido]");
}

export function filtrarEscopos(estado) {
  if (!estado || typeof estado !== "object") return estado;
  const copia = structuredClone(estado);
  for (const bloco of [copia.resourceMetadata, copia.authorizationServerMetadata]) {
    if (!Array.isArray(bloco?.scopes_supported)) continue;
    bloco.scopes_supported = bloco.scopes_supported.filter((item) => ESCOPOS_LISTA.includes(item));
  }
  return copia;
}

function caminhoSessao(base) {
  const caminho = resolve(base, ARQUIVO_SESSAO);
  if (!caminho.startsWith(resolve(base))) throw new TypeError("Caminho da sessão fora do diretório de trabalho.");
  return caminho;
}

async function escrever(caminho, dados) {
  await mkdir(dirname(caminho), { recursive: true });
  const tmp = `${caminho}.tmp`;
  await writeFile(tmp, JSON.stringify(dados), { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, caminho);
  await chmod(caminho, 0o600);
}

export function criarSessao(base) {
  const caminho = caminhoSessao(base);
  let fila = Promise.resolve();
  const encadear = (tarefa) => {
    const execucao = fila.then(tarefa, tarefa);
    fila = execucao.then(() => {}, () => {});
    return execucao;
  };
  return {
    caminho,
    async ler() {
      return encadear(async () => {
        try {
          const dados = JSON.parse(await readFile(caminho, "utf8"));
          if (!dados || typeof dados !== "object" || Array.isArray(dados)) return {};
          return dados;
        } catch (erro) {
          if (erro.code === "ENOENT") return {};
          throw new Error("Não foi possível ler a sessão do Indeed.");
        }
      });
    },
    gravar(parcial) {
      return encadear(async () => {
        let atual = {};
        try {
          atual = JSON.parse(await readFile(caminho, "utf8"));
          if (!atual || typeof atual !== "object" || Array.isArray(atual)) atual = {};
        } catch (erro) {
          if (erro.code !== "ENOENT") throw new Error("Não foi possível ler a sessão do Indeed.");
        }
        const proximo = { ...atual };
        for (const [chave, valor] of Object.entries(parcial)) {
          if (!CHAVES.has(chave)) continue;
          if (valor == null) delete proximo[chave];
          else proximo[chave] = valor;
        }
        await escrever(caminho, proximo);
        return proximo;
      });
    },
    async invalidar(escopo) {
      if (escopo === "all") {
        await rm(caminho, { force: true });
        await rm(`${caminho}.tmp`, { force: true });
        return;
      }
      const parcial = {};
      if (escopo === "client" || escopo === "all") parcial.client = null;
      if (escopo === "tokens" || escopo === "all") parcial.tokens = null;
      if (escopo === "verifier" || escopo === "all") parcial.verifier = null;
      if (escopo === "discovery" || escopo === "all") parcial.discovery = null;
      if (Object.keys(parcial).length) await this.gravar(parcial);
    },
  };
}

export function criarProvedor(sessao, { redirectUrl, aoRedirecionar }) {
  let destino = redirectUrl;
  let estado = "";
  return {
    get redirectUrl() {
      return destino;
    },
    set redirectUrl(valor) {
      destino = valor;
    },
    get clientMetadata() {
      return {
        client_name: "oJobinho",
        redirect_uris: [String(destino)],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: ESCOPOS,
      };
    },
    state() {
      if (!estado) estado = randomBytes(24).toString("base64url");
      return estado;
    },
    async clientInformation() {
      return (await sessao.ler()).client ?? undefined;
    },
    saveClientInformation(info) {
      return sessao.gravar({ client: info });
    },
    async tokens() {
      return (await sessao.ler()).tokens ?? undefined;
    },
    async saveTokens(tokens) {
      await sessao.gravar({ tokens, verifier: null });
    },
    async redirectToAuthorization(url) {
      await aoRedirecionar(url);
    },
    saveCodeVerifier(verifier) {
      return sessao.gravar({ verifier });
    },
    async codeVerifier() {
      const verifier = (await sessao.ler()).verifier;
      if (!verifier) throw new Error("Verificador PKCE ausente. Rode o login de novo.");
      return verifier;
    },
    saveDiscoveryState(descoberta) {
      return sessao.gravar({ discovery: filtrarEscopos(descoberta) });
    },
    async discoveryState() {
      return (await sessao.ler()).discovery ?? undefined;
    },
    invalidateCredentials(escopo) {
      return sessao.invalidar(escopo);
    },
  };
}
