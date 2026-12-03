# Indeed pelo MCP oficial

O Indeed não entra no `scan`. Não há raspagem de `indeed.com` nem de subdomínio de país (`br.indeed.com`, `pt.indeed.com` e os outros). Há dois jeitos de trazer anúncio, e os dois usam o mesmo JSON e o mesmo `ingest`:

1. O cliente deste repositório. Qualquer pessoa que clona o projeto instala a dependência, entra com a própria conta Indeed e roda o fetch. Não depende de Grok nem de um conector hospedado.
2. Um bot que já tenha o conector oficial. Ele grava o JSON e o `ingest` lê o arquivo. Serve quando o Indeed recusa o cliente do repositório.

O `scan --due` não chama modelo e não fala com servidor MCP.

## Endpoint e acesso

Servidor: `https://mcp.indeed.com/claude/mcp`

Transporte: HTTP streamable, pelo SDK oficial `@modelcontextprotocol/sdk`.

A autenticação é OAuth 2.1: código de autorização, PKCE `S256`, registro dinâmico de cliente e refresh token. O servidor de autorização publicado em `https://secure.indeed.com` anuncia esses três pontos. O oJobinho pede só `job_seeker.jobs.search` e `offline_access`. Não pede leitura de currículo nem de dados de empresa.

O token fica em `data/indeed-mcp-auth.json`, modo `0600`, coberto pelo `.gitignore`. Não entra em arquivo versionado, em log, nem no JSON das vagas. Não há chave para colar no repositório.

O Indeed documenta o servidor como beta e voltado ao conector do Claude. Um cliente aberto a partir daqui pode ser recusado mesmo com a URL certa. Se a chamada voltar 401 ou 403, o comando para e explica o caminho do JSON. Não troque por HTML, não abra o site e não contorne o login.

O mesmo servidor, na documentação do Indeed, também cita ferramentas de currículo e de dados de empresa. O oJobinho não as chama. Não grave currículo, e-mail da conta, telefone nem resposta de triagem.

## Caminho do repositório

Depois de `npm install`:

```bash
node ojobinho.mjs indeed login
node ojobinho.mjs indeed fetch --country Portugal --limit 4
node ojobinho.mjs indeed fetch --dry-run --json
```

`login` sobe um callback em `127.0.0.1`, imprime a URL de autorização e tenta abri-la no navegador. A pessoa entra na conta Indeed. O código volta para o callback e vira token local.

`fetch` lê `config/indeed-mcp.searches.json` e chama `search_jobs` uma busca por vez. `--country` filtra o rótulo (`Portugal`, `Brasil`, `Europe`, `Estonia`). `--limit` é o máximo de buscas dessa passagem. Sem esses filtros, a lista inteira roda, ainda em série. Em 401, 403 ou 429 a passagem para. O que já foi mapeado entra no banco, salvo no `--dry-run`, que só grava `data/input/indeed.json`.

O país da busca vai no texto de `location`. O comando não envia um código de país separado. `emprego` pede tempo integral (`fulltime`) e `freelance` pede contrato (`contract`), ou o valor equivalente se a ferramenta publicar um enum.

## Caminho do conector externo

Um bot com o MCP já autorizado grava o mesmo JSON e roda:

```bash
node ojobinho.mjs ingest --source indeed --file data/input/indeed.json --json
```

Use este caminho quando o `fetch` disser que o cliente foi recusado. O formato é o da tabela abaixo. O arquivo continua fora do Git.

## O que cada ferramenta faz

`search_jobs` pesquisa anúncio. Os critérios que o Indeed descreve são título, palavras-chave, local e tipo de contrato. Não há parâmetro de país documentado. O país vai no texto de `location`, por exemplo `Lisboa, Portugal`, `Brasil` ou `Remote`.

`get_job_details` lê um anúncio e o link para a pessoa abrir. Não envia candidatura. O oJobinho também não abre esse link sozinho.

## Buscas

A lista versionada é `config/indeed-mcp.searches.json`. Cada item tem só `country`, `location`, `query` e `profile`. Não há dado pessoal. `country` é rótulo (`Portugal`, `Brasil`, `Europe`, `Estonia`). A chamada usa `location`, não `country`. O `indeed fetch` já aplica as regras abaixo. Um conector externo deve fazer o mesmo.

Para cada item:

1. `keywords` recebe `query`. Se a ferramenta também pedir `title`, use o mesmo texto.
2. `location` recebe `location` do item, com o país já escrito.
3. `profile` escolhe o tipo de contrato pedido ao Indeed: `emprego` pede tempo integral; `freelance` pede contrato. O enumerador exato não está publicado. Se a ferramenta recusar o valor, registre o erro e siga para o próximo item. Não invente outro transporte.
4. Não mande um código de país separado.

Os alvos desta lista: Portugal em Lisboa, Porto e remoto; Brasil; Europa remota; Estônia. As consultas: SEO, paid media / google ads, web development, wordpress, AI engineer, e marketing de hotel, restaurante e hospitalidade. Cada par de local e consulta aparece nos dois perfis. São 72 chamadas por passagem. Faça uma de cada vez. Não há cota publicada; ausência de cota não é licença para disparar em paralelo. Em 429, recusa ou beta instável, pare a passagem.

## Do resultado para o JSON

O servidor não publica o esquema dos campos (uma chamada anônima responde 401). O `fetch` traduz o que `search_jobs` devolve. Um conector externo pode completar a descrição com `get_job_details` e gravar o mesmo formato. Não grave o objeto cru se os nomes forem outros. Não grave o currículo que por acaso venha na sessão.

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

## Ingest

O `fetch` sem `--dry-run` grava `data/input/indeed.json` e chama este comando. Dá para rodá-lo sozinho, com um JSON escrito por outro conector:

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
