import assert from "node:assert/strict";
import test from "node:test";

import { analisarListagem, normalizar99Freelas } from "../adapters/sources/99freelas.mjs";
import { prazoEncerrado } from "../lib/careerops/fecho.mjs";
import { abrirBanco } from "../lib/db/index.mjs";
import { ingerirVaga } from "../lib/ingest.mjs";

// Mesma estrutura da listagem pública em 2026-12-23, com conteúdo inventado.
const cartao = ({ id = 42, info, cliente, habilidades = "" }) => `<li class="with-flag result-item" data-id="${id}">
  <hgroup><h1 class="title"><a href="/project/site-wordpress-${id}?fs=t">Site &amp; WordPress</a></h1>
  <p class="item-text information">${info}</hgroup>
  <div class="item-text description formatted-text" data-content="Loja nova.<br/>Propostas: 999">Loja nova.</div>
  ${habilidades}<p class="item-text client"><b>Cliente: </b>${cliente}</p></li>`;
const INFO = `
  Desenvolvimento Web
  | Intermedi&aacute;rio
  | Publicado: <b class="datetime" cp-datetime="1798036536000"></b>
  | Tempo restante: <b class="datetime-restante" cp-datetime="1799332536000"></b>
  | Propostas: <b>46</b> | Interessados: <b>57</b>`;
const COMPLETO = cartao({
  info: INFO,
  habilidades: '<p class="item-text habilidades"><a class="habilidade">WordPress</a> <a class="habilidade">Cria&ccedil;&atilde;o de Sites</a></p>',
  cliente: '<a href="https://www.99freelas.com.br/user/ana">Ana T.</a> <span class="avaliacoes-star" data-score="4.87"></span><span class="avaliacoes-text">\n\t(48\n\tavaliações)\n</span>',
});

test("listagem atual traz propostas, prazo, categoria, nível, habilidades e cliente", () => {
  const [projeto] = analisarListagem(COMPLETO);
  assert.equal(projeto.title, "Site & WordPress");
  assert.equal(projeto.proposals, 46);
  assert.equal(projeto.closes_at, new Date(1799332536000).toISOString());
  assert.equal(projeto.posted_at, new Date(1798036536000).toISOString());
  assert.equal(projeto.category, "Desenvolvimento Web");
  assert.equal(projeto.level, "Intermediário");
  assert.deepEqual(projeto.skills, ["WordPress", "Criação de Sites"]);
  assert.deepEqual([projeto.client, projeto.client_rating, projeto.client_reviews], ["Ana T.", 4.87, 48]);
});

test("cliente sem nome ou sem avaliação não vira nota zero", () => {
  const [projeto] = analisarListagem(cartao({
    info: INFO,
    cliente: '<span class="avaliacoes-star" data-score="0.0"></span><span class="avaliacoes-text"> (Sem feedback) </span>',
  }));
  assert.deepEqual([projeto.client, projeto.client_rating, projeto.client_reviews], ["", null, null]);
  assert.deepEqual(projeto.skills, []);
});

test("cartão com outra estrutura deixa o campo vazio em vez de chutar", () => {
  const [projeto] = analisarListagem(cartao({ info: "Propostas: 3", cliente: "Ana" }));
  assert.equal(projeto.proposals, 3);
  assert.deepEqual([projeto.category, projeto.level, projeto.closes_at], [null, null, null]);
  const vaga = normalizar99Freelas({ id: "1", title: "Site", url: "https://www.99freelas.com.br/project/site-1", description: "Loja" });
  assert.equal(vaga.description, "Loja");
});

test("cada cartão fica com os próprios dados", () => {
  const projetos = analisarListagem(COMPLETO + cartao({ id: 43, info: "", cliente: "" }));
  assert.deepEqual(projetos.map((item) => [item.id, item.proposals, item.skills.length]), [["42", 46, 2], ["43", null, 0]]);
});

test("prazo vencido, habilidades e avaliação chegam ao banco", () => {
  const db = abrirBanco(undefined, { memory: true });
  const { id } = ingerirVaga(db, "99freelas", normalizar99Freelas(analisarListagem(COMPLETO)[0]), "2026-12-23T12:00:00.000Z");
  const vaga = db.prepare("SELECT * FROM listings WHERE id = ?").get(id);
  assert.equal(vaga.proposals, 46);
  assert.match(vaga.description, /Categoria: Desenvolvimento Web\. Nível: Intermediário\. Habilidades: WordPress, Criação de Sites\.$/);
  assert.deepEqual(JSON.parse(vaga.raw_json), { id: "42", client: "Ana T.", client_rating: 4.87, client_reviews: 48 });
  assert.equal(prazoEncerrado(vaga, new Date(1799332536000 - 1)), false);
  assert.equal(prazoEncerrado(vaga, new Date(1799332536000 + 1)), true);
  db.close();
});
