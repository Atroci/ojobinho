const TITULOS = ["title", "job_title", "jobTitle", "name", "position"];
const URLS = ["url", "link", "job_url", "jobUrl", "apply_url", "applyUrl"];
const EMPRESAS = ["company", "company_name", "companyName", "employer", "employer_name", "employerName"];
const LOCAIS = ["location", "formattedLocation", "formatted_location", "job_location", "jobLocation"];
const TEXTOS = ["description", "snippet", "summary", "job_description", "jobDescription"];
const IDS = ["native_id", "id", "job_key", "jobKey", "key", "jk"];
const PUBLICACAO = ["posted_at", "date_posted", "datePosted", "pubDate", "created_at", "createdAt"];
const FECHO = ["closes_at", "validThrough", "valid_through", "expiration_date", "expirationDate"];
const TIPOS = ["employment_type", "employmentType", "job_type", "jobType"];
const PERIODOS = {
  hour: "hour", hourly: "hour", hr: "hour",
  day: "day", daily: "day",
  week: "week", weekly: "week",
  month: "month", monthly: "month",
  year: "year", yearly: "year", annual: "year", annually: "year",
  fixed: "fixed",
};

function texto(origem, chaves) {
  if (!origem || typeof origem !== "object") return "";
  for (const chave of chaves) {
    const valor = origem[chave];
    if (typeof valor === "string" && valor.trim()) return valor.trim();
    if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  }
  return "";
}

function numero(...valores) {
  for (const valor of valores) {
    if (valor == null || valor === "") continue;
    const lido = Number(valor);
    if (Number.isFinite(lido)) return lido;
  }
  return undefined;
}

function periodo(valor) {
  if (typeof valor !== "string" || !valor.trim()) return undefined;
  return PERIODOS[valor.trim().toLowerCase()];
}

function listaDe(bruto) {
  if (Array.isArray(bruto)) return bruto;
  if (!bruto || typeof bruto !== "object") return [];
  for (const chave of ["jobs", "listings", "results", "items", "data"]) {
    if (Array.isArray(bruto[chave])) return bruto[chave];
  }
  return [];
}

function extrair(resultado) {
  const estruturado = resultado?.structuredContent;
  if (estruturado && typeof estruturado === "object") return listaDe(estruturado);
  const textos = (resultado?.content ?? []).filter((parte) => parte?.type === "text" && typeof parte.text === "string");
  for (const parte of textos) {
    try {
      return listaDe(JSON.parse(parte.text));
    } catch {
      // Texto livre do anúncio não vira vaga.
    }
  }
  return [];
}

function tipoDaBusca(busca) {
  return busca?.profile === "freelance" ? "contract" : "full_time";
}

function remotoDe(item, local) {
  if (item.remote === true || item.remote === 1) return true;
  if (item.remote === false || item.remote === 0) return false;
  return /\b(remote|remoto|home office|teletrabalho|work from home|anywhere|worldwide)\b/i.test(local);
}

export function mapearResultado(resultado, busca = {}) {
  const vagas = [];
  for (const item of extrair(resultado)) {
    if (!item || typeof item !== "object") continue;
    const title = texto(item, TITULOS);
    const url = texto(item, URLS);
    if (!title || !url) continue;
    const pagamento = item.salary && typeof item.salary === "object" ? item.salary : (item.pay && typeof item.pay === "object" ? item.pay : {});
    const location = texto(item, LOCAIS) || (typeof busca.location === "string" ? busca.location : "");
    const vaga = {
      native_id: texto(item, IDS) || undefined,
      title,
      company: texto(item, EMPRESAS),
      url,
      location,
      remote: remotoDe(item, location),
      employment_type: texto(item, TIPOS) || tipoDaBusca(busca),
      description: texto(item, TEXTOS),
      pay_min: numero(item.pay_min, pagamento.min, pagamento.minimum, item.salary_min),
      pay_max: numero(item.pay_max, pagamento.max, pagamento.maximum, item.salary_max),
      pay_currency: texto(item, ["pay_currency", "currency"]) || texto(pagamento, ["currency", "currencyCode"]) || undefined,
      pay_period: periodo(item.pay_period ?? pagamento.period ?? pagamento.type ?? item.salary_period),
      posted_at: texto(item, PUBLICACAO) || undefined,
      closes_at: texto(item, FECHO) || undefined,
    };
    for (const chave of Object.keys(vaga)) {
      if (vaga[chave] === undefined) delete vaga[chave];
    }
    vagas.push(vaga);
  }
  return vagas;
}

function enumerado(propriedade, preferidos) {
  const lista = propriedade?.enum;
  if (!Array.isArray(lista)) return "";
  const normal = (valor) => String(valor).toLowerCase().replace(/[\s_-]+/g, "");
  for (const preferido of preferidos) {
    const achou = lista.find((item) => normal(item) === normal(preferido));
    if (achou != null) return String(achou);
  }
  return "";
}

export function argumentosBusca(schema, busca) {
  const propriedades = schema?.properties && typeof schema.properties === "object" ? schema.properties : null;
  const nomes = propriedades ? Object.keys(propriedades) : [];
  const args = {};
  const por = (chaves, valor) => {
    if (valor == null || valor === "") return;
    const chave = nomes.length ? chaves.find((item) => nomes.includes(item)) : chaves[0];
    if (chave) args[chave] = valor;
  };
  por(["keywords", "query", "q", "keyword"], busca.query);
  por(["title", "job_title", "jobTitle"], busca.query);
  por(["location", "loc", "formattedLocation"], busca.location);
  const preferidos = busca.profile === "freelance"
    ? ["contract", "contractor", "temporary"]
    : ["fulltime", "full_time", "full-time"];
  const chaveTipo = nomes.length
    ? ["employment_type", "employmentType", "job_type", "jobType"].find((item) => nomes.includes(item))
    : "employment_type";
  if (chaveTipo) {
    const doSchema = propriedades ? enumerado(propriedades[chaveTipo], preferidos) : "";
    args[chaveTipo] = doSchema || (busca.profile === "freelance" ? "contract" : "fulltime");
  }
  return args;
}

export function selecionarBuscas(lista, { country, limit } = {}) {
  if (!Array.isArray(lista)) throw new TypeError("config/indeed-mcp.searches.json precisa ser uma lista.");
  let itens = lista.filter((item) => item && typeof item.query === "string" && item.query.trim() && typeof item.location === "string");
  if (country) {
    const alvo = String(country).trim().toLowerCase();
    itens = itens.filter((item) => String(item.country ?? "").trim().toLowerCase() === alvo);
  }
  if (limit != null && limit !== Infinity) {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1) throw new TypeError("--limit precisa ser um inteiro maior que zero.");
    itens = itens.slice(0, n);
  }
  return itens;
}
