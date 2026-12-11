import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

function lerCorpo(req) {
  return new Promise((ok, falha) => {
    const pedacos = [];
    req.on("data", (parte) => pedacos.push(parte));
    req.on("end", () => ok(Buffer.concat(pedacos).toString("utf8")));
    req.on("error", falha);
  });
}

function json(res, status, corpo) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(corpo));
}

export async function servidorOauth() {
  const escopos = [];
  const desafios = new Map();
  const servidor = createServer(async (req, res) => {
    const origem = `http://127.0.0.1:${servidor.address().port}`;
    const url = new URL(req.url ?? "/", origem);
    if (req.method === "GET" && url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      json(res, 200, {
        resource: `${origem}/mcp`,
        authorization_servers: [origem],
        scopes_supported: ["job_seeker.jobs.search", "offline_access", "job_seeker.profile.read", "job_seeker.company.details.read"],
        bearer_methods_supported: ["header"],
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
      json(res, 200, {
        issuer: origem,
        authorization_endpoint: `${origem}/authorize`,
        token_endpoint: `${origem}/token`,
        registration_endpoint: `${origem}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["job_seeker.jobs.search", "offline_access", "job_seeker.profile.read"],
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/register") {
      const corpo = JSON.parse(await lerCorpo(req));
      escopos.push(corpo.scope ?? "");
      json(res, 201, { ...corpo, client_id: "cliente-teste", token_endpoint_auth_method: "none" });
      return;
    }
    if (req.method === "GET" && url.pathname === "/authorize") {
      const code = "codigo-teste";
      desafios.set(code, url.searchParams.get("code_challenge"));
      const destino = new URL(url.searchParams.get("redirect_uri"));
      destino.searchParams.set("code", code);
      destino.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: destino.href });
      res.end();
      return;
    }
    if (req.method === "POST" && url.pathname === "/token") {
      const params = new URLSearchParams(await lerCorpo(req));
      const verifier = params.get("code_verifier") ?? "";
      const desafio = createHash("sha256").update(verifier).digest("base64url");
      if (!verifier || desafio !== desafios.get(params.get("code"))) {
        json(res, 400, { error: "invalid_grant" });
        return;
      }
      json(res, 200, {
        access_token: "acesso-teste-nao-logue",
        refresh_token: "refresh-teste-nao-logue",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "job_seeker.jobs.search offline_access",
      });
      return;
    }
    json(res, 404, { error: "not_found", path: url.pathname });
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  return {
    escopos,
    url: `http://127.0.0.1:${servidor.address().port}/mcp`,
    fechar: () => new Promise((ok) => servidor.close(() => ok())),
  };
}

export async function servidorMcp() {
  const chamadas = [];
  const mcp = new McpServer({ name: "indeed-falso", version: "0.0.0" });
  mcp.registerTool("search_jobs", {
    description: "Busca sintética, sem anúncio real.",
    inputSchema: {
      keywords: z.string().optional(),
      title: z.string().optional(),
      location: z.string().optional(),
      employment_type: z.string().optional(),
    },
  }, async (args) => {
    chamadas.push({ ...args });
    const contrato = args.employment_type === "contract";
    const vaga = contrato
      ? {
          title: "Desenvolvedor WordPress",
          company: "Oficina Modelo",
          url: "https://exemplo.test/indeed/exemplo-wp-remoto",
          location: args.location,
          description: "Contrato sintético de WordPress.",
          id: "exemplo-wp-remoto",
          employment_type: "contract",
          salary: { min: 35, max: 50, currency: "EUR", period: "hour" },
        }
      : {
          jobTitle: "Especialista de SEO",
          companyName: "Northwind Labs",
          link: "https://exemplo.test/indeed/exemplo-seo-lisboa?utm_source=mcp",
          formattedLocation: args.location,
          description: "Vaga sintética de SEO.",
          jobKey: "exemplo-seo-lisboa",
          datePosted: "2026-11-20T09:00:00.000Z",
          validThrough: "2026-12-31",
          salary: { min: 1800, max: 2400, currency: "EUR", period: "month" },
        };
    return { content: [{ type: "text", text: JSON.stringify({ jobs: [vaga] }) }] };
  });
  const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  await mcp.connect(transporte);
  const http = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "sse-off" }));
      return;
    }
    try {
      await transporte.handleRequest(req, res);
    } catch (erro) {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        res.end("falha do servidor falso");
      }
      void erro;
    }
  });
  await new Promise((ok) => http.listen(0, "127.0.0.1", ok));
  return {
    chamadas,
    url: `http://127.0.0.1:${http.address().port}/mcp`,
    async fechar() {
      await mcp.close().catch(() => {});
      await transporte.close().catch(() => {});
      await new Promise((ok) => http.close(() => ok()));
    },
  };
}
