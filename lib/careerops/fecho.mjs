// Data de fecho do anúncio. Ideia: career-ops lib/posting-close.mjs (MIT, 6360bbb)
// e o portão de liveness (8f59e4a). Dia civil sem fuso fica nesse dia; instante
// com fuso compara com o relógio. Não há pedido de rede.

const CAMPOS = [
  "closes_at", "closesAt", "validThrough", "applicationDeadline", "application_deadline",
  "endDate", "end_date", "closeDate", "close_date", "PostingEndDate", "ExternalPostedEndDate",
];

export function normalizarFecho(valor) {
  if (valor == null || valor === "") return null;
  if (typeof valor === "number" && Number.isFinite(valor)) {
    const data = new Date(valor < 1e12 ? valor * 1000 : valor);
    return Number.isNaN(data.getTime()) ? null : data.toISOString();
  }
  const texto = String(valor).trim();
  if (!texto || /^n\/?d$/i.test(texto)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    const data = new Date(`${texto}T00:00:00Z`);
    return Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== texto ? null : texto;
  }
  const ms = Date.parse(texto);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function lerFecho(bruto) {
  if (!bruto || typeof bruto !== "object") return null;
  const fontes = [bruto];
  if (bruto.raw && typeof bruto.raw === "object") fontes.push(bruto.raw);
  for (const fonte of fontes) {
    for (const campo of CAMPOS) {
      if (!Object.prototype.hasOwnProperty.call(fonte, campo)) continue;
      const dia = normalizarFecho(fonte[campo]);
      if (dia) return dia;
    }
  }
  return null;
}

export function prazoEncerrado(vaga, agora = new Date()) {
  const fecho = normalizarFecho(vaga?.closes_at);
  if (!fecho) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecho)) return fecho < agora.toISOString().slice(0, 10);
  const instante = Date.parse(fecho);
  return Number.isFinite(instante) && instante < agora.getTime();
}
