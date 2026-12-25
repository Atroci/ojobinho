import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { migrateProfile, profileStatus, scoreJob } from '../../lib/motor/job-application.mjs';

const perfil = {
  name: 'Pessoa Teste', email: 'pessoa@example.com', phone: '+55 00 0000-0000', location: 'Brasil', workAuthorization: 'Brasil',
  roleFamilies: ['paid-media'], seniority: ['senior'], targetLocations: ['Brasil'], workModes: ['remote'],
  submissionMode: 'review-each', yearsExperience: 6, autoSubmitMinScore: 80, manualReviewMinScore: 70, minMustHaveCoverage: 70,
  compensationFloor: { amount: 90000, currency: 'BRL', period: 'year' },
};
const vaga = {
  title: 'Analista de Mídia Sênior', company: 'Exemplo', description: 'Mídia paga.', source: 'gupy', eligibility: 'eligible', postingStatus: 'active',
  roleFamily: 'paid-media', seniority: 'senior', workMode: 'remote', remote: true, locations: ['Brasil'],
  mustHaves: [{ requirement: 'Google Ads', status: 'met' }], salaryMaximum: 12000, salaryCurrency: 'BRL',
};
const compensacao = (resultado) => resultado.gates.find((gate) => gate.name === 'compensation');

test('só compara salário anual com o piso anual', () => {
  const semSalario = scoreJob({ ...vaga, salaryMaximum: undefined }, perfil);
  assert.equal(semSalario.decision, 'review');
  for (const salaryPeriod of ['hour', 'day', 'week', 'month', 'fixed', 'unspecified', 'Month', undefined]) {
    // Abaixo ou acima do piso em número absoluto: nada reprova e nada ganha o ponto de piso atendido.
    for (const salaryMaximum of [12000, 95000, 35.5]) {
      const resultado = scoreJob({ ...vaga, salaryMaximum, salaryPeriod }, perfil);
      assert.equal(resultado.decision, 'review', `${salaryPeriod} ${salaryMaximum}`);
      assert.equal(resultado.score, semSalario.score);
      assert.equal(compensacao(resultado).status, 'warn');
      assert.equal(resultado.gaps.filter((gap) => /not comparable with the yearly floor/.test(gap)).length, 1);
    }
  }
  assert.match(compensacao(scoreJob(vaga, perfil)).reason, /salaryPeriod is missing.*salaryPeriod: "year"/);
  assert.doesNotMatch(compensacao(scoreJob({ ...vaga, salaryPeriod: 'month' }, perfil)).reason, /missing/);
  const abaixo = scoreJob({ ...vaga, salaryPeriod: 'year' }, perfil);
  assert.deepEqual([abaixo.decision, compensacao(abaixo).status], ['skip', 'fail']);
  const acima = scoreJob({ ...vaga, salaryPeriod: 'year', salaryMaximum: 95000 }, perfil);
  assert.deepEqual([acima.decision, acima.score], ['review', semSalario.score + 5]);
  assert.throws(() => scoreJob({ ...vaga, salaryPeriod: 'mensal' }, perfil), /salaryPeriod/);
  assert.equal(compensacao(scoreJob({ ...vaga, salaryPeriod: 'month' }, { ...perfil, compensationFloor: undefined })), undefined);
});

test('migração só completa configuração e lista os fatos que faltam', async (t) => {
  const antigo = { name: 'Pessoa Teste', email: 'pessoa@example.com', phone: '1', location: 'Brasil', workAuthorization: 'Brasil', roleFamilies: [] };
  const migrado = migrateProfile(antigo, {});
  assert.deepEqual(Object.keys(migrado).filter((campo) => !(campo in antigo)).sort(), ['autoSubmitMinScore', 'manualReviewMinScore', 'minMustHaveCoverage', 'submissionMode']);
  const fatos = ['roleFamilies', 'seniority', 'targetLocations', 'workModes', 'yearsExperience'];
  const estado = profileStatus(migrado);
  assert.equal(estado.configured, false);
  assert.deepEqual(estado.missing, fatos);
  assert.deepEqual(estado.missingOptional, ['skills', 'industries']);
  assert.throws(() => migrateProfile(antigo, { yearsExperience: -1 }), /yearsExperience/);
  assert.throws(() => migrateProfile(antigo, { submissionMode: 'routine-auto' }), /review-each/);

  if (process.platform !== 'linux') return;
  const pasta = await mkdtemp(join(tmpdir(), 'ojobinho-migrar-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  await writeFile(join(pasta, 'profile.json'), JSON.stringify(antigo), { mode: 0o600 });
  const script = new URL('../../lib/motor/job-application.mjs', import.meta.url).pathname;
  const env = { ...process.env, JOB_APPLICATION_AGENT_STATE_DIR: pasta };
  const rodar = (args, entrada) => JSON.parse(execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8', input: JSON.stringify(entrada ?? {}), stdio: ['pipe', 'pipe', 'pipe'] }));
  assert.deepEqual(rodar(['profile', 'migrate', '--stdin']).missing, fatos);
  assert.equal(rodar(['profile', 'check']).configured, false);
  assert.throws(() => rodar(['score', '--stdin'], vaga), /missing: roleFamilies/);
  const completo = rodar(['profile', 'migrate', '--stdin'], { roleFamilies: ['paid-media'], seniority: ['senior'], targetLocations: ['Brasil'], workModes: ['remote'], yearsExperience: 6 });
  assert.deepEqual(completo.missing, []);
  assert.equal(rodar(['profile', 'check']).configured, true);
});
