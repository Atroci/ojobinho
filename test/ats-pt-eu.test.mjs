import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const QUADROS = [
  ["greenhouse-feedzai", "greenhouse", "board", "feedzai"],
  ["greenhouse-blip", "greenhouse", "board", "blip"],
  ["greenhouse-cabify", "greenhouse", "board", "cabify"],
  ["greenhouse-wallapop", "greenhouse", "board", "wallapop"],
  ["greenhouse-typeform", "greenhouse", "board", "typeform"],
  ["greenhouse-n26", "greenhouse", "board", "n26"],
  ["greenhouse-mirakl", "greenhouse", "board", "mirakl"],
  ["greenhouse-trustpilot", "greenhouse", "board", "trustpilot"],
  ["lever-farfetch", "lever", "site", "farfetch"],
  ["lever-jobandtalent", "lever", "site", "jobandtalent"],
  ["lever-blablacar", "lever", "site", "blablacar"],
  ["lever-olx", "lever", "site", "olx"],
  ["ashby-pleo", "ashby", "board", "pleo"],
  ["ashby-doctolib", "ashby", "board", "doctolib"],
  ["ashby-qonto", "ashby", "board", "qonto"],
  ["ashby-pennylane", "ashby", "board", "pennylane"],
];

test("quadros PT/EU são poucos, um por empresa, e o Oracle extra nasce desligado", async () => {
  const fontes = JSON.parse(await readFile(new URL("../config/careerops.sources.json", import.meta.url), "utf8"));
  const agenda = JSON.parse(await readFile(new URL("../config/agenda.json", import.meta.url), "utf8"));
  assert.ok(QUADROS.length < 25);
  for (const [id, adapter, campo, valor] of QUADROS) {
    const fonte = fontes.sources.find((item) => item.id === id);
    assert.ok(fonte, id);
    assert.equal(fonte.adapter, adapter);
    assert.equal(fonte.enabled, true);
    assert.equal(fonte.params[campo], valor);
    assert.equal(agenda.sources[id].min_interval_minutes, 720);
    assert.equal(agenda.sources[id].max_runs_per_day, 2);
  }
  assert.equal(fontes.sources.find((item) => item.id === "lever-olx").params.instance, "eu");
  const extra = fontes.sources.find((item) => item.id === "oracle-hcm-eu");
  assert.equal(extra.enabled, false);
  assert.equal(extra.adapter, "oracle-hcm");
  assert.deepEqual(extra.params.tenants.map((item) => item.company), [
    "ArcelorMittal Poland", "BTicino", "Garrett Motion", "illycaffe", "INWIT",
  ]);
  assert.equal(agenda.sources["oracle-hcm-eu"].min_interval_minutes, 720);
  const original = fontes.sources.find((item) => item.id === "oracle-hcm");
  assert.equal(original.enabled, true);
  assert.equal(original.params.tenants.length, 4);
});
