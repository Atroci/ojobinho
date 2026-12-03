# Indeed pelo MCP oficial

O Indeed não entra no `scan`. Não há raspagem de `indeed.com` nem de subdomínio de país (`br.indeed.com`, `pt.indeed.com` e os outros). A vaga só chega por um JSON local, escrito por um bot que já tem o conector oficial ligado, e lido por `ingest`.

O `scan --due` não chama modelo e não fala com servidor MCP. Quem busca é outro processo, com a conta Indeed do operador.

## Endpoint e acesso

Servidor: `https://mcp.indeed.com/claude/mcp`

A autenticação é OAuth, no login da conta Indeed, feita pelo bot que hospeda o conector. O escopo publicado é só leitura. Token, refresh token, segredo de cliente e senha não entram neste repositório, nem no JSON de ingestão, nem no log.

O Indeed documenta o servidor como beta e voltado ao conector do Claude. Um cliente MCP genérico pode ser recusado mesmo com a URL certa. Se a chamada voltar recusa, 401 ou 403, pare. Não troque por HTML, não abra o site e não contorne o login.

O mesmo servidor, na documentação do Indeed, também cita ferramentas de currículo e de dados de empresa. O oJobinho não as chama. Não grave currículo, e-mail da conta, telefone nem resposta de triagem no arquivo de ingestão. Use só `search_jobs` e, quando o resumo vier curto, `get_job_details`.

## O que cada ferramenta faz

`search_jobs` pesquisa anúncio. Os critérios que o Indeed descreve são título, palavras-chave, local e tipo de contrato. Não há parâmetro de país documentado. O país vai no texto de `location`, por exemplo `Lisboa, Portugal`, `Brasil` ou `Remote`.

`get_job_details` lê um anúncio e o link para a pessoa abrir. Não envia candidatura. O oJobinho também não abre esse link sozinho.

## Buscas

A lista versionada é `config/indeed-mcp.searches.json`. Cada item tem só `country`, `location`, `query` e `profile`. Não há dado pessoal. `country` é rótulo para a pessoa (`Portugal`, `Brasil`, `Europe`, `Estonia`). A chamada usa `location`, não `country`.

Para cada item:

1. `keywords` recebe `query`. Se a ferramenta também pedir `title`, use o mesmo texto.
2. `location` recebe `location` do item, com o país já escrito.
3. `profile` escolhe o tipo de contrato pedido ao Indeed: `emprego` pede tempo integral; `freelance` pede contrato. O enumerador exato não está publicado. Se a ferramenta recusar o valor, registre o erro e siga para o próximo item. Não invente outro transporte.
4. Não mande um código de país separado.

Os alvos desta lista: Portugal em Lisboa, Porto e remoto; Brasil; Europa remota; Estônia. As consultas: SEO, paid media / google ads, web development, wordpress, AI engineer, e marketing de hotel, restaurante e hospitalidade. Cada par de local e consulta aparece nos dois perfis. São 72 chamadas por passagem. Faça uma de cada vez. Não há cota publicada; ausência de cota não é licença para disparar em paralelo. Em 429, recusa ou beta instável, pare a passagem.

## Do resultado para o JSON

O servidor não publica o esquema dos campos (uma chamada anônima responde 401). O bot traduz o que `search_jobs` e `get_job_details` devolverem para o formato abaixo. Não grave o objeto cru se os nomes forem outros. Não grave o currículo que por acaso venha na sessão.

O arquivo é `{ "listings": [ ... ] }` ou um array. Caminho local, fora do Git: `data/input/indeed.json`.

| Campo | O que gravar | Obrigatório |
|---|---|---|
| `title` | Título do anúncio | sim |
| `url` | Link https do anúncio | sim |
| `company` | Nome da empresa, se veio | não |
| `location` | Local do anúncio. Se vier vazio, use o `location` da busca | não |
| `description` | Texto de `get_job_details`. Se não houver detalhe, o resumo da busca. HTML é aceito e o ingest tira as tags | não |
| `native_id` | Id estável do anúncio, em geral o `jk` do link | recomendado |
| `remote` | Booleano. `true` só quando o anúncio é remoto. Sem o campo, o adaptador olha o texto do local | não |
| `employment_type` | `full_time`, `part_time`, `contract`, `temporary`, `internship` ou `freelance`. Tempo integral da busca `emprego` vira `full_time`. Contrato da busca `freelance` vira `contract` | recomendado |
| `pay_min`, `pay_max` | Números, sem símbolo e sem separador de milhar | se houver remuneração |
| `pay_currency` | `EUR`, `BRL`, `USD` ou outra moeda da tabela de câmbio | junto do valor |
| `pay_period` | `hour`, `day`, `week`, `month`, `year` ou `fixed` | junto do valor |
| `posted_at` | ISO 8601 | se houver data |
| `closes_at` | ISO 8601 ou `AAAA-MM-DD` | se houver fecho |

Salário que chega como frase (`€2.000 - €2.400 por mês`) precisa virar número, moeda e período antes do ingest. O ingest não interpreta essa frase. Sem número, deixe os campos de pagamento de fora.

Anúncio sem título ou sem URL https é descartado e não entra no banco.

Exemplo sintético, o mesmo de `test/fixtures/indeed/ingest.json`. Os ids e o host `exemplo.test` são fictícios. Numa passagem real, `url` é o https que o MCP devolveu.

```json
{
  "listings": [
    {
      "native_id": "exemplo-seo-lisboa",
      "title": "Especialista de SEO",
      "company": "Northwind Labs",
      "url": "https://exemplo.test/indeed/exemplo-seo-lisboa",
      "location": "Lisboa, Portugal",
      "remote": false,
      "employment_type": "full_time",
      "description": "Vaga sintética de SEO para teste. Não é um anúncio real.",
      "pay_min": 1800,
      "pay_max": 2400,
      "pay_currency": "EUR",
      "pay_period": "month",
      "posted_at": "2026-11-20T09:00:00.000Z",
      "closes_at": "2026-12-31"
    },
    {
      "native_id": "exemplo-wp-remoto",
      "title": "Desenvolvedor WordPress",
      "company": "Oficina Modelo",
      "url": "https://exemplo.test/indeed/exemplo-wp-remoto",
      "location": "Remote, Europe",
      "remote": true,
      "employment_type": "contract",
      "description": "Contrato sintético de WordPress para teste. Não é um anúncio real.",
      "pay_min": 35,
      "pay_max": 50,
      "pay_currency": "EUR",
      "pay_period": "hour",
      "posted_at": "2026-11-18T09:00:00.000Z"
    }
  ]
}
```

## Comando

```bash
node ojobinho.mjs ingest --source indeed --file data/input/indeed.json --json
```

A saída traz `rows`, `new` e `changed`. Nada é enviado. A revisão humana continua obrigatória.

## Dedupe

O id da linha é `indeed:<native_id>`. Sem `native_id`, o id é os primeiros 16 hexadecimais do SHA-1 da URL canônica.

A URL canônica força https, baixa o host e tira `utm_*`, `fbclid`, `gclid` e os outros parâmetros de rastreio. O mesmo anúncio ingerido de novo, com o mesmo texto, conta como `same` (`new: 0`). Mudou título, empresa, local, descrição, pagamento ou fecho, a versão sobe e a vaga volta para `evaluate --new`.

O mesmo `canonical_url` em outra fonte entra no mesmo `cluster_id`. Empresa e título normalizados iguais, vistos nos últimos 30 dias, também. Indeed é agregador: o detetor de repost não agrupa esta fonte, porque o mesmo título aqui é outro empregador.

Dois países com URLs diferentes e `native_id` diferente não se fundem, a menos que empresa e título coincidam nessa janela.

## Por que o scan não tenta

Em `config/careerops.sources.json` a fonte `indeed` nasce com `enabled: false` e os perfis `emprego` e `freelance`. `scan --due` e `scan --all` só percorrem fonte ligada, então esta nem entra na corrida.

A capacidade em `config/source-capabilities.json` tem `discovery: manual` e `method: official-mcp-import`, com `hosts` vazio. `scan --source indeed`, ou um `enabled: true` local, cai em `skipped: policy`. Isso não é falha: `fail_streak` não sobe, e anúncio já ingerido não é marcado como sumido. O `fetch` do adaptador recusa coleta de propósito, para o caso de a política ser ignorada.
