// Quadros que publicam muitas empresas. O detetor de repost não os agrupa:
// o mesmo título ali é outro empregador, não a mesma vaga republicada.
// Ideia do career-ops (MIT, detect-reposts, aggregator: true). Não copia o runtime.

export const FONTES_AGREGADORAS = new Set([
  "remoteok", "remotive", "himalayas", "jobicy", "workingnomads", "weworkremotely",
  "nodesk", "jobspresso", "getonbrd", "landingjobs", "arbeitnow", "manfred",
  "gupy", "hackernews", "startup-jobs", "remote-com", "net-empregos", "99freelas",
  "upwork", "workana", "workana-email", "fiverr", "contra", "freelanceradar",
  "freelanceradar-email", "peopleperhour", "wellfound", "computrabajo", "freelancer",
  "ats-dataset", "jobgether", "wordpress-jobs", "fourdayweek", "itjobs",
  "carga-de-trabalhos", "realworkfromanywhere", "a16z-speedrun", "joonow",
  "linkedin-email", "careerops-bridge",
]);

const PREFIXOS_EMPREGADOR = ["greenhouse", "lever", "ashby", "oracle-hcm", "workable", "sitemap"];

export function ehAgregador(fonte) {
  return FONTES_AGREGADORAS.has(String(fonte ?? ""));
}

export function ehEmpregador(fonte) {
  const id = String(fonte ?? "");
  return PREFIXOS_EMPREGADOR.some((prefixo) => id === prefixo || id.startsWith(`${prefixo}-`));
}

export function urlHttps(valor) {
  try {
    const url = new URL(String(valor ?? "").trim());
    if (url.protocol !== "https:" || url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

export function agregadorCoberto(db, vaga) {
  if (!ehAgregador(vaga?.source) || !vaga?.cluster_id) return false;
  const irmaos = db.prepare("SELECT source FROM listings WHERE cluster_id = ? AND id != ? AND status = 'active'").all(vaga.cluster_id, vaga.id);
  return irmaos.some((linha) => ehEmpregador(linha.source));
}
