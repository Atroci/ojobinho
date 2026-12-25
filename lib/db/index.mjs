import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCHEMA = readFileSync(fileURLToPath(new URL("./schema.sql", import.meta.url)), "utf8");

export const DB_RELATIVE = "data/ojobinho.db";

export function caminhoBanco(base = process.cwd()) {
  return resolve(base, DB_RELATIVE);
}

export function abrirBanco(base = process.cwd(), { memory = false } = {}) {
  const caminho = memory ? ":memory:" : caminhoBanco(base);
  if (!memory) mkdirSync(dirname(caminho), { recursive: true });
  const db = new DatabaseSync(caminho);
  db.exec(SCHEMA);
  aplicarMigracoes(db);
  return db;
}

const MIGRACOES = [
  { tabela: "listings", coluna: "repost_count", sql: "ALTER TABLE listings ADD COLUMN repost_count INTEGER NOT NULL DEFAULT 0" },
  { tabela: "listings", coluna: "ghost_suspect", sql: "ALTER TABLE listings ADD COLUMN ghost_suspect INTEGER NOT NULL DEFAULT 0" },
  { tabela: "listings", coluna: "closes_at", sql: "ALTER TABLE listings ADD COLUMN closes_at TEXT" },
  { tabela: "listings", coluna: "employer_url", sql: "ALTER TABLE listings ADD COLUMN employer_url TEXT" },
  { tabela: "run_sources", coluna: "status", sql: "ALTER TABLE run_sources ADD COLUMN status TEXT" },
  { tabela: "run_sources", coluna: "capped", sql: "ALTER TABLE run_sources ADD COLUMN capped INTEGER NOT NULL DEFAULT 0" },
];

function temColuna(db, tabela, coluna) {
  if (!/^[a-z_]+$/.test(tabela) || !/^[a-z_]+$/.test(coluna)) throw new Error("migração inválida");
  const existe = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabela);
  if (!existe) return false;
  return db.prepare(`PRAGMA table_info(${tabela})`).all().some((linha) => linha.name === coluna);
}

export function aplicarMigracoes(db) {
  for (const passo of MIGRACOES) {
    const existe = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(passo.tabela);
    if (!existe || temColuna(db, passo.tabela, passo.coluna)) continue;
    db.exec(passo.sql);
  }
}

export function fecharBanco(db) {
  db.close();
}
