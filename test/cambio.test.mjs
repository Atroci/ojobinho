import assert from "node:assert/strict";
import test from "node:test";

import { aplicarRegras } from "../lib/rules.mjs";
import { horaUsd, taxasCambio } from "../lib/careerops/cambio.mjs";

const piso = { pay_floor_hourly_usd: 25 };
const taxas = {
  usd_per_unit: { USD: 1, EUR: 1.08, BRL: 2 },
  hours_per_period: { hour: 1, day: 8, month: 100, year: 2000 },
};

function vaga(parcial) {
  return { title: "Dev", pay_currency: "USD", pay_period: "hour", ...parcial };
}

test("USD por hora continua a comparar o teto com o piso", () => {
  assert.equal(aplicarRegras(vaga({ pay_max: 20 }), piso).passed, false);
  assert.equal(aplicarRegras(vaga({ pay_max: 25 }), piso).passed, true);
  assert.equal(aplicarRegras(vaga({ pay_max: 40, pay_min: 1 }), piso).passed, true);
  assert.equal(aplicarRegras(vaga({ pay_min: 10 }), piso).passed, false);
  assert.equal(aplicarRegras(vaga({ pay_period: "fixed", pay_max: 10, pay_currency: "USD" }), piso).passed, true);
  assert.equal(aplicarRegras(vaga({ pay_currency: "JPY", pay_max: 1 }), piso).passed, true);
});

test("período e moeda viram USD por hora antes do piso", () => {
  assert.equal(horaUsd(vaga({ pay_max: 10, pay_currency: "BRL", pay_period: "hour" }), taxas), 20);
  assert.equal(horaUsd(vaga({ pay_max: 400, pay_currency: "EUR", pay_period: "daily" }), taxas), 54);
  assert.equal(horaUsd(vaga({ pay_min: 5000, pay_currency: "USD", pay_period: "yearly" }), taxas), 2.5);
  assert.equal(aplicarRegras(vaga({ pay_max: 20, pay_currency: "EUR", pay_period: "hour" }), piso).reasons[0], "abaixo do piso por hora");
  assert.equal(aplicarRegras(vaga({ pay_max: 40000, pay_currency: "USD", pay_period: "year" }), piso).passed, false);
  assert.equal(aplicarRegras(vaga({ pay_max: 80000, pay_currency: "USD", pay_period: "year" }), piso).passed, true);
  assert.equal(aplicarRegras(vaga({ pay_max: 8000, pay_currency: "BRL", pay_period: "month" }), piso).passed, false);
  const arquivo = taxasCambio();
  assert.equal(arquivo.usd_per_unit.USD, 1);
  assert.equal(arquivo.hours_per_period.hour, 1);
  assert.ok(arquivo.usd_per_unit.EUR > 0);
});
