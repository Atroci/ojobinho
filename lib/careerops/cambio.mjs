// Piso salarial numa base comum (USD por hora).
// A conversão de período e moeda segue a ideia do JobSpy v1.5.0.
// As taxas ficam em config/cambio.json. Não há API e não entra runtime de terceiros.

import { readFileSync } from "node:fs";

const PERIODOS = {
  hour: "hour", hourly: "hour", hr: "hour",
  day: "day", daily: "day",
  week: "week", weekly: "week",
  month: "month", monthly: "month",
  year: "year", yearly: "year", annual: "year", annually: "year",
};

let taxasCache;

export function taxasCambio() {
  if (!taxasCache) {
    taxasCache = JSON.parse(readFileSync(new URL("../../config/cambio.json", import.meta.url), "utf8"));
  }
  return taxasCache;
}

export function horaUsd(vaga, taxas = taxasCambio()) {
  const periodo = PERIODOS[String(vaga?.pay_period ?? "").trim().toLowerCase()];
  const horas = Number(taxas?.hours_per_period?.[periodo]);
  if (!Number.isFinite(horas) || horas <= 0) return null;
  const taxa = Number(taxas?.usd_per_unit?.[String(vaga?.pay_currency ?? "").trim().toUpperCase()]);
  if (!Number.isFinite(taxa) || taxa <= 0) return null;
  const bruto = vaga?.pay_max != null && vaga.pay_max !== "" ? Number(vaga.pay_max) : Number(vaga?.pay_min);
  if (!Number.isFinite(bruto)) return null;
  return (bruto * taxa) / horas;
}
