import { termoPresente } from "../rules.mjs";

export function semAcento(valor) {
  return String(valor ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

// Palavra ou expressão inteira, como no filtro, mas sem diferenciar acento.
export function termosNoTexto(texto, termos) {
  const vistos = new Set();
  return (termos ?? []).filter((termo) => {
    const chave = semAcento(termo);
    if (!chave || vistos.has(chave) || !termoPresente(texto, chave)) return false;
    vistos.add(chave);
    return true;
  });
}
