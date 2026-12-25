// Workable, só para contas nomeadas em params.accounts.
// A API pública é o widget de uma conta: apply.workable.com/api/v1/widget/accounts/<slug>.
// O XML global https://www.workable.com/boards/workable.xml (career-ops 02e76070, MIT)
// não é pedido. ats-scrapers v0.4.0 (MIT) também lê Workable; o coletor daqui é local.

import { buscarJson, pausa } from "../../lib/careerops/http.mjs";
import { httpsNoHost, limitar, paraIso, tipoContrato } from "../../lib/careerops/text.mjs";

const HOST = "apply.workable.com";
export const XML_GLOBAL_WORKABLE = "https://www.workable.com/boards/workable.xml";
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const PAUSA_MS = 800;

export function urlWorkableProibida(valor) {
  try {
    const url = new URL(String(valor ?? "").trim());
    url.search = "";
    url.hash = "";
    return url.href === XML_GLOBAL_WORKABLE;
  } catch {
    return false;
  }
}

export function normalizarWorkable(vaga) {
  if (!vaga || typeof vaga.title !== "string" || !vaga.title.trim()) return null;
  const url = httpsNoHost(vaga.url ?? vaga.shortlink, [HOST]);
  if (!url) return null;
  const location = [vaga.city, vaga.state, vaga.country].filter((parte) => typeof parte === "string" && parte.trim()).join(", ");
  return {
    native_id: vaga.shortcode ? String(vaga.shortcode) : null,
    url,
    title: vaga.title.trim(),
    company: vaga.company || "",
    location,
    remote: vaga.telecommuting === true,
    employment_type: tipoContrato(vaga.employment_type),
    description: limitar(vaga.description || ""),
    posted_at: paraIso(vaga.published_on),
    employer_url: url,
    raw: { shortcode: vaga.shortcode || null, department: vaga.department || null },
  };
}

export default {
  id: "workable",
  profile: ["emprego"],
  hosts: [HOST],
  async fetch(params, ctx) {
    if (urlWorkableProibida(params?.url) || urlWorkableProibida(params?.feed) || params?.feed === "global") {
      throw new Error("workable: o XML global não é coletado");
    }
    const contas = Array.isArray(params?.accounts) ? params.accounts : [];
    if (!contas.length) throw new Error("workable: informe params.accounts");
    const listings = [];
    const errors = [];
    let pediu = false;
    let pedidas = 0;
    for (const conta of contas) {
      if (conta?.enabled === false) continue;
      pedidas += 1;
      const slug = String(conta?.slug ?? "");
      const company = typeof conta?.company === "string" ? conta.company.trim() : "";
      if (!SLUG.test(slug) || !company) {
        errors.push("workable: conta sem slug ou empresa");
        continue;
      }
      if (pediu) await pausa(ctx, PAUSA_MS);
      pediu = true;
      try {
        const json = await buscarJson(`https://${HOST}/api/v1/widget/accounts/${encodeURIComponent(slug)}`, [HOST], ctx);
        if (!json || !Array.isArray(json.jobs)) throw new Error("resposta sem jobs");
        for (const vaga of json.jobs) listings.push({ ...vaga, company });
      } catch (erro) {
        errors.push(`workable: ${company || slug}: ${erro.message}`);
      }
    }
    if (pedidas > 0 && listings.length === 0 && errors.length > 0) throw new Error(errors.join("; "));
    // Conta desligada não foi lida: as vagas dela não podem fechar por ausência.
    return { listings, errors, partial: errors.length > 0, exhaustive: pedidas > 0 && pedidas === contas.length && errors.length === 0 };
  },
  normalize: normalizarWorkable,
};
