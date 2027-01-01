import { buscarVagasLever } from "../../providers/lever.mjs";

export function normalizarLever(vaga) {
  if (!vaga?.title || !vaga?.url) return null;
  return {
    native_id: vaga.providerId ?? null,
    url: vaga.url,
    title: vaga.title,
    company: vaga.company || "",
    location: vaga.location || "",
    description: vaga.description || "",
    remote: /remote|remoto/i.test(vaga.location || ""),
    raw: vaga,
  };
}

export default {
  id: "lever",
  profile: ["emprego"],
  hosts: ["api.lever.co", "api.eu.lever.co"],
  async fetch(params, ctx) {
    if (!params.site) throw new Error("lever: informe params.site");
    // Boards grandes (ex.: OLX ~1,07 MB) passam do teto padrão de 1 MB do transporte.
    const maxBytes = Math.min(Math.max(Number(params?.max_bytes ?? ctx.maxBytes ?? 8_000_000) || 8_000_000, 1_000_000), 24_000_000);
    const vagas = await buscarVagasLever(params.site, {
      instance: params.instance,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      maxBytes,
      now: () => ctx.now ?? new Date(),
    });
    return { listings: vagas.map((vaga) => ({ ...vaga, company: params.company || params.site })), errors: [], exhaustive: true };
  },
  normalize: normalizarLever,
};
