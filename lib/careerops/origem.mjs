// Quadros que publicam muitas empresas. O detetor de repost não os agrupa:
// o mesmo título ali é outro empregador, não a mesma vaga republicada.
// Ideia do career-ops (MIT, detect-reposts, aggregator: true). Não copia o runtime.

export const FONTES_AGREGADORAS = new Set([
  "remoteok", "remotive", "himalayas", "jobicy", "workingnomads", "weworkremotely",
  "nodesk", "jobspresso", "getonbrd", "landingjobs", "arbeitnow", "manfred",
  "gupy", "hackernews", "startup-jobs", "remote-com", "net-empregos", "99freelas",
  "upwork", "indeed", "workana", "workana-email", "fiverr", "contra", "freelanceradar",
  "freelanceradar-email", "peopleperhour", "wellfound", "computrabajo", "freelancer",
  "ats-dataset", "jobgether", "wordpress-jobs", "fourdayweek", "itjobs",
  "linkedin-email", "careerops-bridge",
  "carga-de-trabalhos", "realworkfromanywhere", "a16z-speedrun", "joonow",
]);

// Nem quadro de várias empresas nem quadro de um empregador: a origem varia por vaga.
export const FONTES_SEM_CLASSE = new Set(["manual"]);

const PREFIXOS_EMPREGADOR = ["greenhouse", "lever", "ashby", "oracle-hcm", "workable", "sitemap", "hww-ats"];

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

export function clustersDoEmpregador(vagas) {
  return new Set(vagas.filter((vaga) => vaga.cluster_id && ehEmpregador(vaga.source)).map((vaga) => vaga.cluster_id));
}

export function agregadorCoberto(vaga, clusters) {
  return ehAgregador(vaga.source) && clusters.has(vaga.cluster_id);
}
