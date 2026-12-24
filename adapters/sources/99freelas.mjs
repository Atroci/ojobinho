import { buscarTexto, pausa } from "../../lib/careerops/http.mjs";
import { decodificarEntidades, htmlParaTexto, paraIso } from "../../lib/careerops/text.mjs";

const HOSTS = ["www.99freelas.com.br"];
const TETO_PAGINAS = 3;

export function urlsPaginas(paginas) {
  const total = Math.min(Math.max(Number(paginas) || 1, 1), TETO_PAGINAS);
  return Array.from({ length: total }, (_, indice) => `https://www.99freelas.com.br/projects?page=${indice + 1}`);
}

function texto(html) {
  return decodificarEntidades(htmlParaTexto(html ?? "")).replace(/\s+/g, " ").trim();
}

function lerCliente(bloco) {
  const html = bloco.match(/class="item-text client"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "";
  const nota = Number(html.match(/data-score="([\d.]+)"/i)?.[1]);
  const avaliacoes = html.match(/\(\s*(\d+)\s+avalia/i)?.[1];
  return {
    client: texto(html.split(/<span class="avaliacoes/i)[0]).replace(/^Cliente:\s*/i, ""),
    // Sem avaliação o site manda nota 0.0, que não é nota ruim.
    client_rating: avaliacoes && nota > 0 ? nota : null,
    client_reviews: avaliacoes ? Number(avaliacoes) : null,
  };
}

export function analisarListagem(html) {
  const blocos = String(html).split("result-item").slice(1);
  const saida = [];
  for (const bloco of blocos) {
    const link = bloco.match(/href="(\/project\/[^"?#]+)/);
    if (!link) continue;
    const slug = link[1].replace(/^\/project\//, "");
    const id = slug.match(/-(\d+)$/)?.[1] ?? slug;
    const titulo = bloco.match(/<h1 class="title">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? "";
    const descricao = bloco.match(/data-content="([^"]*)"/)?.[1] ?? "";
    const informacoes = bloco.match(/class="item-text information"[^>]*>([\s\S]*?)<(?:\/p|\/hgroup|div)\b/i)?.[1] ?? "";
    const propostas = texto(informacoes).match(/Propostas:\s*(\d+)/i)?.[1];
    // "Categoria | Nível | Publicado: ...". Sem os rótulos seguintes, não dá para saber o que é cada parte.
    const partes = informacoes.split("|").map(texto);
    const temRotulos = partes.length > 2 && /^Publicado/i.test(partes[2]);
    const prazo = bloco.match(/<b class="datetime-restante"[^>]*cp-datetime="(\d+)"/i)?.[1];
    const publicado = bloco.match(/<b class="datetime"[^>]*cp-datetime="(\d+)"/i)?.[1];
    saida.push({
      id,
      slug,
      title: decodificarEntidades(htmlParaTexto(titulo)),
      url: `https://www.99freelas.com.br/project/${slug}`,
      description: decodificarEntidades(descricao),
      proposals: propostas ? Number(propostas) : null,
      ...lerCliente(bloco),
      category: temRotulos ? partes[0] : null,
      level: temRotulos ? partes[1] : null,
      skills: [...bloco.matchAll(/<a class="habilidade"[^>]*>([\s\S]*?)<\/a>/gi)].map((achado) => texto(achado[1])).filter(Boolean),
      posted_at: publicado ? paraIso(Number(publicado)) : null,
      closes_at: prazo ? paraIso(Number(prazo)) : null,
    });
  }
  return saida;
}

export function normalizar99Freelas(item) {
  if (!item?.title || !item?.url || !item?.id) return null;
  // Entra no texto para o filtro, a nota e quem avalia lerem o que o cliente marcou no anúncio.
  const marcado = [
    item.category && `Categoria: ${item.category}.`,
    item.level && `Nível: ${item.level}.`,
    item.skills?.length && `Habilidades: ${item.skills.join(", ")}.`,
  ].filter(Boolean).join(" ");
  return {
    native_id: String(item.id),
    url: item.url,
    title: item.title,
    company: item.client || "",
    location: "",
    remote: true,
    description: [item.description, marcado].filter(Boolean).join("\n\n"),
    proposals: item.proposals,
    posted_at: item.posted_at ?? null,
    closes_at: item.closes_at ?? null,
    employment_type: "freelance",
    raw: {
      id: item.id,
      client: item.client || "",
      client_rating: item.client_rating ?? null,
      client_reviews: item.client_reviews ?? null,
    },
  };
}

export default {
  id: "99freelas",
  profile: ["freelance"],
  hosts: HOSTS,
  async fetch(params, ctx) {
    const urls = urlsPaginas(params.pages ?? params.max_pages ?? 1);
    const listings = [];
    const errors = [];
    for (let indice = 0; indice < urls.length; indice += 1) {
      if (indice > 0) await pausa(ctx, 500);
      try {
        const html = await buscarTexto(urls[indice], HOSTS, ctx);
        listings.push(...analisarListagem(html));
      } catch (erro) {
        errors.push(erro.message);
        break;
      }
    }
    // Sem cartão, não há marcador conhecido que separe resultado vazio de bloqueio ou página trocada.
    return { listings, errors, unconfirmed: !listings.length && !errors.length };
  },
  normalize: normalizar99Freelas,
};
