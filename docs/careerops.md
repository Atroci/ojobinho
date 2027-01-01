# CareerOps

Fila local de vagas. O SQLite `data/ojobinho.db` é a fonte de verdade da coleta. O scan não chama modelo, não faz login e não envia nada.

## Comando da rotina

No computador do operador não há cron. Uma rotina do Grok Bot dispara a varredura de 3 a 6 vezes por dia, com pelo menos 5 minutos entre uma e outra. O tick só executa o processo e lê o JSON.

```bash
node ojobinho.mjs scan --due --json
```

`scan --all --json` ignora o relógio e ainda respeita o teto diário de cada fonte. `scan --source <id> --json` roda uma fonte, mesmo desligada na lista, se a política de acesso permitir rede. Não combina com `--due`.

O processo termina sozinho. A saída é um único objeto:

- `new` e `changed`: totais da corrida
- `errors`: quantas fontes devolveram erro
- `sources[]`: `id`, `ok`, `rows`, `new`, `changed`, `error`, `skipped`
- `warnings`: só aparece quando há valor inválido em `data/agenda.local.json`

`skipped` pode ser `not-due`, `rate-limit` ou `policy`. Isso não é falha. Já uma fonte sem entrada em `config/source-capabilities.json`, ou com um `adapter` que não existe, é erro de configuração: vem com `ok: false`, a mensagem em `error`, e nenhum pedido sai. Cada fonte também traz `status`: `ok`, `fail`, `partial` ou `skipped`. `partial` quer dizer que o quadro devolveu páginas a menos. Código 0 se alguma fonte correu ou se nenhuma estava no prazo. Código 2 se todas as tentativas falharam. Erro de configuração não conta para o código em `--due` e `--all`, mas continua em `errors` e em `sources[]`; com `--source`, conta. Código 3 se outra execução segura a trava `data/careerops.lock`.

Um timeout, um HTTP 5xx ou um 429 é tentado outra vez, uma só, com pausa. No 429 a pausa usa `Retry-After` até 30 segundos, senão 2 segundos. A ideia segue o career-ops (MIT, `bf5d0fc` e `7b0d9b1`).

Sem `--json`, a última linha é `CAREEROPS_SUMMARY` mais o mesmo objeto.

## Agenda

`config/agenda.json` guarda o intervalo mínimo, em minutos, e o teto de corridas por dia no fuso `Europe/Lisbon`. O padrão é 240 minutos, ou seja, no máximo cerca de 6 vezes por dia. Remotive fica em 360 minutos e no máximo 4 corridas por dia. 99Freelas fica em 720 minutos, no máximo 2 corridas, e no máximo 3 páginas da listagem pública. Oracle HCM (`oracle-hcm`) também fica em 720 minutos e no máximo 2 corridas: a Oracle documenta o JSON de carreiras como uso interno, então a allowlist só aceita `*.oraclecloud.com`, a pausa entre páginas é de 1,2 s e não há login nem formulário.

Uma fonte sem entrada própria na agenda herda a que `config/agenda.json` publica para o adaptador, campo a campo. O ajuste local de uma fonte não passa para as outras do mesmo adaptador. Um tenant privado de `oracle-hcm` continua, então, com 720 minutos e 2 corridas por dia. Com teto diário, o intervalo nunca fica abaixo de 24 horas divididas pelo teto.

`workable` pede o widget público de cada slug em `params.accounts`. Não existe coleta do XML global `https://www.workable.com/boards/workable.xml`. `sitemap-exemplo` nasce desligado: para usar, copie a fonte, ponha `enabled` em true e troque `company`, `sitemap_url` e `job_path` (o grupo `(?<slug>...)` vira o título). O coletor não abre a página da vaga. Ideia do career-ops (MIT) e do ats-scrapers v0.4.0 (MIT).

`hww-ats` é um source em lote: lê `config/hiring-without-whiteboards.ats.json` (boards Greenhouse, Lever, Ashby e Workable verificados só via JSON público a partir de [hiring-without-whiteboards](https://github.com/poteto/hiring-without-whiteboards)), roda `batch_size` empresas por corrida (padrão 40, rotação a cada 6h) e grava erro por empresa sem falhar o lote. Slugs já presentes como fonte direta (ex.: `greenhouse-cabify`) são pulados. `exhaustive` fica falso por causa da rotação. Regenerar o mapa: `npm run discover-hww-ats`.

Os quadros Greenhouse, Lever e Ashby de empresas em Portugal e na Europa estão em `config/careerops.sources.json`, cada um com o seu `id` e `enabled`. Para ligar ou desligar um, use `config/careerops.local.json` (veja abaixo). `oracle-hcm-eu` lista cinco tenants a mais (ArcelorMittal Poland, BTicino, Garrett Motion, illycaffe, INWIT) e nasce desligado, porque a Oracle trata o JSON como uso interno. A lista é curta de propósito. A ideia de quadros locais segue o career-ops (MIT, `680874e` e `267408a`); aqui só entram adaptadores que o oJobinho já tem.

`node ojobinho.mjs tune --json` lê o rendimento gravado em cada corrida (tentativas, vagas novas, hora da última vaga nova, taxa de erro) e recomenda `faster`, `slower` ou `keep`. A sugestão nunca fica abaixo do piso da fonte nem acima de um dia. `tune --apply` só grava `data/agenda.local.json`, que o Git ignora, e só deve rodar depois de um sim. Ele muda apenas `min_interval_minutes` das fontes com `faster` ou `slower`; o resto do arquivo fica como estava. O arquivo local soma-se a `config/agenda.json` fonte a fonte, então teto diário e limite de páginas publicados continuam valendo, a menos que você escreva outro valor ali.

Intervalo, teto e páginas precisam ser números maiores que zero. Um valor inválido no arquivo local é ignorado, vale o publicado, e o motivo sai em `warnings` no `scan`, no `status` e no `tune`. Em `config/agenda.json` o valor inválido é recusado com o nome da fonte e do campo, e nada corre.

`node ojobinho.mjs status --yield --json` mostra a mesma conta junto da saúde das fontes.

## Ligar, desligar e ajustar fontes

Não edite `config/careerops.sources.json`, que o Git acompanha. Crie `config/careerops.local.json`, que o Git ignora:

```json
{
  "sources": [
    { "id": "oracle-hcm-eu", "enabled": true },
    { "id": "greenhouse-n26", "enabled": false },
    { "id": "gupy", "params": { "keywords": ["seo"] } },
    { "id": "greenhouse-acme", "adapter": "greenhouse", "params": { "board": "acme", "company": "Acme" } }
  ]
}
```

- Item sem `adapter` ajusta a fonte de mesmo `id`. O que você não escreve (`enabled`, `profile`, `params`) continua como estava. Para usar uma fonte que nasce desligada, escreva `"enabled": true`.
- Nesse caso, `params` junta-se chave a chave, só no primeiro nível, e o valor escrito vence. Uma lista, como `keywords` ou `tenants`, substitui a lista inteira.
- Item com `adapter` é uma fonte completa: substitui a publicada de mesmo `id` sem herdar nada, e nasce ligado se você não escrever `enabled`. Um `id` novo precisa de `adapter`.
- A chave `careerops` de `config/fontes.json` aceita a mesma lista. Se os dois arquivos citam o mesmo `id`, `config/careerops.local.json` vence.

A política de `config/source-capabilities.json` é a do adaptador. Se houver também uma entrada com o `id` da fonte, vale a mais restritiva: `denied` no `id` fecha a fonte mesmo com o adaptador aprovado.

## Perfis e filtro

Emprego usa `modes/avaliar.md`. Freelance usa `modes/avaliar-freelance.md`. Os valores reais de preço e portfólio ficam em `config/perfis/*.md` e `config/regras.json`, ambos fora do Git. O repositório só traz `config/regras.example.json`.

Cada termo do filtro é uma palavra ou expressão inteira, com acento e com ponto (`next.js`, `google ads`). `ads` não entra em `leads`, e `web` não entra em `website`. A sigla solta `gtm` continua batendo no texto que diz só "GTM"; não use essa sigla se o que você quer é Google Tag Manager.

Chaves de `config/regras.json`, por perfil (`emprego` e `freelance`):

| Chave | Efeito |
|---|---|
| `include_any` | Se existir, pelo menos um termo precisa aparecer no texto todo (título, empresa, local, descrição e etiquetas). Configuração antiga continua valendo. Se `include_title_any` também existir, esta chave passa a exigir o termo só na descrição. |
| `include_title_any` | Se existir, é obrigatória: pelo menos um termo no título ou nas etiquetas. Menção só na descrição não passa. |
| `exclude` | Qualquer termo no texto todo elimina a vaga. |
| `exclude_title` | Qualquer termo no título elimina a vaga. |
| `sources_allow` | Se existir, só essas fontes entram no perfil. Não puxa fonte declarada só para o outro perfil. |
| `sources_deny` | Essas fontes ficam de fora. Vale mesmo com `sources_allow`. |
| `locations_allow` | Locais aceitos. Vazio no anúncio não reprova. Remoto passa. |
| `max_age_hours` | Idade máxima em marketplace (99Freelas, Upwork, Workana, Freelancer.com e os outros de `MERCADOS` em `lib/rules.mjs`). |
| `max_proposals` | Teto de propostas. |
| `pay_floor_hourly_usd` | Piso por hora em USD, quando a vaga publica os dois. |
| `pay_floor_fixed` e `pay_floor_currency` | Piso de projeto fechado. |

Fonte varrida pelo scan cujo `profile` tem um perfil só (`["freelance"]`, por exemplo) entra apenas na fila desse perfil. Com os dois, ou sem `profile` numa fonte privada, as regras decidem. Ingestão manual (Upwork, Indeed, `manual`) e importação do `descobrir` também ficam com as regras. Para mudar, ponha `{ "id": "a-fonte", "profile": ["emprego", "freelance"] }` em `config/careerops.local.json`; vale na hora.

Um `config/regras.json` antigo continua valendo como está. Se o `sources_allow` de freelance não listar fontes novas só de freelance, como `jobgether` e `freelancer`, as vagas delas não aparecem em fila nenhuma. `evaluate --new`, `digest`, `status` e `migrar-descobertas` dizem isso em `warnings`. Acrescente o `id` à lista para vê-las, ou a `sources_deny` para calar o aviso.

`evaluate --new` devolve no máximo 15 vagas. `--limit N` muda o teto. `total` é a fila inteira. `status` e `digest` contam pelo mesmo critério: aberta, dentro das regras e do perfil, sem candidatura enviada e sem avaliação do mesmo avaliador ou `baseline`. O avaliador é `grok` por padrão nos três; quem grava com outro nome passa `--bot NOME`.

Vaga com candidatura enviada sai das duas filas, também com `--reavaliar`, e leva junto as cópias dela em outras fontes. Conta como enviada só a que foi registrada com `funnel add --application <id> --event sent --approved-by NOME`. Rascunho de `prepare` continua na fila, e `tracker.csv` não é lido. Anúncio com o mesmo título e empresa na mesma fonte da enviada continua, porque pode ser outra cidade. `evaluate --id ID --profile PERFIL` ainda mostra a vaga.

Bandeira desconhecida, bandeira sem o valor que ela pede e argumento solto param o comando com código 1, antes de rede e de gravação. `--limit 5` e `--limit=5` valem igual.

O primeiro scan deixa um acervo antigo na fila. Para marcá-lo como visto, sem modelo:

```bash
node ojobinho.mjs evaluate --baseline --profile emprego --before 2026-11-24T00:00:00.000Z --json
node ojobinho.mjs scan --baseline --before 2026-11-24T00:00:00.000Z --json
```

Cada vaga com `first_seen_at` até essa data ganha avaliação `evaluator: baseline`, `verdict: skip`, motivo `baseline`. `evaluate --new` não a devolve, para nenhum bot. Vaga vista depois, ou cujo texto mude, volta para a fila. Sem `--before`, o corte é o acervo ativo inteiro. `--dry-run` só mostra quantas vagas seriam marcadas. O baseline não aceita outro filtro, como `--source` ou `--limit`.

`pay_floor_hourly_usd` continua a ser um piso em USD por hora. Antes da comparação, `pay_max` (ou `pay_min`, se não houver teto) é convertido com `pay_period` e `pay_currency` usando `config/cambio.json`. Hora em USD fica na mesma conta de antes. Mês, ano, dia e semana, e moedas da tabela, passam pela mesma régua. Moeda desconhecida ou período `fixed` não entra nesse piso; o piso de projeto fechado continua em `pay_floor_fixed`. As taxas são estáticas. Não há API de câmbio. A conversão de período segue a ideia do JobSpy v1.5.0, sem o runtime de lá.

Uma vaga é avaliada uma vez por perfil, avaliador e hash de conteúdo. Mudou o texto que entra na decisão, o hash muda e a vaga volta para `evaluate --new`.

## Nota freelance

```bash
node ojobinho.mjs pontuar --json
node ojobinho.mjs pontuar --id ID --json
```

Pontua a fila freelance sem modelo e sem rede, da melhor para a pior. Não grava avaliação, não cria rascunho e não envia nada. `--limit N` muda o teto de 15.

Copie `config/freelance.example.json` para `config/freelance.json` (fora do Git) e preencha habilidades, categorias e preços. Sem a cópia, `configured` vem `false` e a nota usa o exemplo.

- `recommendation`: `propose`, `maybe` ou `skip`. Projeto sem nenhuma habilidade em comum é sempre `skip`, mesmo com nota alta.
- `fit_score`: 0 a 100. Dividido por 20, cabe no `fit_score` de `evaluate --record`.
- `category`: o título decide. A descrição só conta quando o título não nomeia categoria, ou para desempatar.
- `suggested_price`: sai de `default_price` da categoria, ou de `media_budget_tiers` quando o anúncio cita a verba de mídia em reais. Sem preço preenchido, vem `null`.
- `media_budget_brl`: a verba mensal lida no anúncio. Verba por dia, semana, ano ou projeto, e número ambíguo como `R$ 2 000`, vêm `null` e não escolhem faixa. Verba descartada pelo período aparece em `flags`. Sem período escrito junto da verba, ela é tida como mensal.
- `flags`: por que a nota caiu ou o projeto saiu.

Chaves de cada categoria em `config/freelance.json`:

| Chave | Efeito |
|---|---|
| `keywords` | Obrigatória. Termos que ligam o projeto à categoria. |
| `require_title_any` | Se existir, pelo menos um termo precisa estar no título. |
| `exclude_title` | Qualquer termo no título tira o projeto desta categoria. |
| `priority` | `true` soma 10 pontos. |
| `propose_from` | Nota mínima para `propose`. O padrão é 50; `maybe` começa em 30. |
| `floor`, `default_price`, `days`, `model` | Piso, preço padrão, prazo em dias e tipo de cobrança (`monthly`, `hourly` ou `project`). |
| `media_budget_tiers` | Preço por verba de mídia, em ordem: `[{"up_to": 1000, "price": 1}, {"up_to": null, "price": 2}]`. |

Fora das categorias, `out_of_scope` elimina o projeto por um termo e `exclude_together` por um grupo inteiro de termos no mesmo anúncio. Chave desconhecida é erro.

Os termos casam como palavra ou expressão inteira, sem diferenciar acento. Plural e variação entram como termos separados. O piso (`floor`) só é comparado com orçamento fechado na mesma moeda. A listagem pública do 99Freelas não traz orçamento, então ali o piso não age. Ela traz prazo, número de propostas, categoria, nível, habilidades e avaliação do cliente; categoria, nível e habilidades entram no fim da descrição, e a avaliação fica em `raw_json`.

### Rascunho de proposta

```bash
node ojobinho.mjs rascunho --id ID
```

Monta um texto curto para você revisar. Não grava nem envia nada. Só usa o que está em `config/freelance.json`; o que falta sai como `[PREENCHER: ...]` e aparece em `missing`. Sem prova configurada, a linha é omitida e não entra em `missing`. `flags` repete os alertas da nota, como concorrência alta, e `media_budget_brl` mostra a verba de mídia que escolheu o preço, para você conferir. Projeto `skip`, encerrado ou vaga de emprego não gera rascunho. O passo a passo para o agente está em [`modes/propor.md`](../modes/propor.md).

| Chave | Efeito |
|---|---|
| `presentation` | Quem é você, em uma frase. |
| `proofs` | Resultados reais: `[{"text": "...", "categories": ["seo"]}]`. Usa a primeira da categoria do projeto, ou a primeira sem `categories`. Prova de outra categoria nunca entra. |
| `deliverables` | Por categoria. O que você entrega, um item por linha. |
| `question` | Por categoria. Pergunta que fecha o texto. |

## Sete dias de sombra

Antes de desligar qualquer rotina antiga, rode a varredura por sete dias sem enviar nada. Uma vez por dia:

```bash
node ojobinho.mjs shadow
```

Isso grava `data/shadow/report-YYYY-MM-DD.md` com vagas por fonte, clusters duplicados, falhas seguidas e avaliações já gravadas. O relatório deixa em branco, de propósito, a comparação com os diários dos bots: esses arquivos não estão neste repositório.

Meça, por fonte:

1. Cobertura: o que a rotina antiga viu e o banco não viu, e o inverso entre as que passaram no filtro.
2. Duplicatas: linhas no mesmo `cluster_id`.
3. Qualidade do filtro: parte das vagas que o bot shortlistou e que também passam nas regras (alvo 95% ou mais) e quantas passam por dia (alvo 30 ou menos).
4. Frescor: minutos entre `posted_at` e `first_seen_at` quando a fonte manda data.
5. Saúde: taxa de sucesso, falhas seguidas e duração.
6. Custo: avaliações pedidas ao modelo, que são as que passaram no filtro, contra o volume varrido.

Troque uma rotina antiga só se as faltas ficarem em 5% ou menos do que ela shortlistou, se nenhuma fonte ficar caída por mais de dois dias, e se houver um sim explícito.

## Repost

```bash
node ojobinho.mjs reposts --json
```

Agrupa, dentro da mesma fonte, `company_key` e o conjunto de palavras do título. Entra no grupo quando há URLs diferentes, vistas em pelo menos dois dias, com intervalo mínimo de 1 dia e janela de 90. `--window`, `--min-span` e `--retain-days` mudam essas contas. `--retain-days` não apaga linha nenhuma: só ignora `first_seen_at` mais antigo que isso. Fontes agregadoras (Remote OK, ITJobs, Gupy de busca, e as outras em `lib/careerops/origem.mjs`) não entram. O scan também recalcula as marcas. `status` e `digest` mostram a conta. `evaluate --new` devolve a vaga marcada por último, sem a tirar da fila.

Se o mesmo `cluster_id` tiver a cópia do quadro do empregador (Greenhouse, Lever, Ashby, Oracle HCM, Workable ou sitemap) e a cópia de um agregador, `evaluate --new`, `status` e o `digest` ficam só com a do empregador, desde que ela própria esteja visível: ativa, no prazo e aprovada nas regras daquele perfil. Senão, a do agregador aparece. A do agregador continua no banco. `employer_url` guarda a URL do quadro quando ela já veio na vaga ou quando a cópia do empregador está no mesmo cluster. A ideia segue o career-ops (MIT, `02c293d` e `703b2df`), sem sonda de rede.

A regra segue o detetor do career-ops (MIT, `detect-reposts.mjs`). O código é deste repositório.

## Fecho

`closes_at` guarda o dia ou o instante em que o anúncio deixa de aceitar candidatura, quando a fonte manda esse campo (`validThrough`, `PostingEndDate` e os nomes vizinhos). `evaluate --new` e `digest` não devolvem vaga cujo fecho já passou. No dia civil, sem hora, a vaga continua na fila até o dia seguinte em UTC. A ideia vem do career-ops (MIT, `6360bbb` e `8f59e4a`).

### Vaga que some da fonte

Sumir só encerra a vaga (`gone`) quando a fonte foi lida inteira, sem erro e sem linha ilegível. Contam como leitura inteira Greenhouse, Lever, Ashby, Workable, Oracle HCM, sitemap e `ats-dataset`, e só quando a corrida não sai `partial`. Sitemap e `ats-dataset` com zero vagas saem com `suspect: true` e não encerram nada, por mais que se repita. Conta Workable com `enabled: false` e sitemap filho saltado (outro host ou `.gz`) fazem da leitura uma janela. Já tirar uma conta, um tenant ou um local da configuração encerra as vagas dele na leitura completa seguinte.

Todas as outras fontes são janelas: RSS, busca, últimas N ou página com teto. Sair da janela não quer dizer que o anúncio fechou, por isso a corrida fica `ok` e a vaga continua na fila. Ela passa a `gone` 30 dias depois da primeira leitura boa que não a trouxe (`DIAS_SEM_VER`, em `lib/ingest.mjs`), e só numa corrida em que a própria fonte foi lida sem erro e sem suspeita. Pausa, falha e leitura suspeita não gastam prazo. Vaga que entrou por `ingest` não vence. Leitura `partial` só porque parou no teto de páginas ou linhas conta como janela; `partial` por erro não conta, então uma fonte com um feed ou uma conta sempre em falha não encerra nada até o erro ser corrigido ou o item sair da configuração.

Se a própria fonte manda a vaga como fechada (Manfred e Freelancer.com), ela passa a `gone` na hora, em qualquer leitura. Se a vaga reaparece, volta a ficar ativa.

`suspect: true` numa fonte quer dizer que a leitura não foi aceita: caiu para menos de metade, veio vazia pela primeira vez, ou não trouxe nenhuma vaga em 99Freelas, Net-Empregos, sitemap e `ats-dataset`, o que pode ser página de bloqueio ou endereço mudado. Nada é encerrado nessa corrida. RSS sem envelope inteiro, ou Atom com entradas, é erro, não feed vazio. Se chegam linhas e nenhuma é reconhecida, a fonte sai `partial` com o motivo em `error`.

Para quem escreve adaptador: `fetch` devolve `exhaustive: true` só se leu o inventário inteiro (sem isso, a ausência não encerra), e `unconfirmed: true` se não dá para confiar no vazio. `capped: true` diz que o único problema foi parar no teto. `filtered(linha)` diz quais linhas `normalize` recusa de propósito, e `closed(linha)` devolve o id nativo da linha que a fonte declara fechada.

## Importar o `descobrir`

`descobrir` é o fluxo antigo, mantido porque só ele lê a Gupy por empresa. `node ojobinho.mjs migrar-descobertas` passa `data/descobertas.json` para o banco. Vaga `indisponivel` fecha também quando já estava importada. Um quadro que já é fonte do scan (mesmo adaptador e mesmo `board` ou `site`) entra com o `id` dessa fonte, então `greenhouse:feedzai` vira `greenhouse-feedzai`. Se o scan viu a vaga depois do `descobrir`, vale o scan. Linha importada antes com o `id` antigo é fechada, com as avaliações copiadas e as candidaturas levadas para a nova (`merged` conta quantas). `warnings` avisa quando `config/regras.json` ainda cita o `id` antigo. A cópia só evita nova avaliação se o conteúdo for o mesmo, incluindo o nome da empresa. Quadro sem fonte no scan só fecha rodando o comando de novo.

## O que não é varrido

Upwork chega por `ingest --source upwork --file ...`, a partir do conector oficial. Indeed chega por `node ojobinho.mjs indeed fetch`, que fala com o MCP oficial (`https://mcp.indeed.com/claude/mcp`) usando o login local `indeed login`. O scan não chama esse servidor e ninguém raspa `indeed.com`. Se o Indeed recusar o cliente, o mesmo JSON pode ser gravado por outro conector e lido com `ingest --source indeed`. O passo a passo está em [Indeed MCP](indeed-mcp.md). Workana e Freelanceradar chegam pelo mesmo comando de ingestão, a partir de alerta de e-mail. Fiverr, Contra e PeoplePerHour são stubs. Wellfound e Computrabajo ficam desligados. A ponte opcional para um checkout do career-ops também fica desligada.

No `ingest`, `pay_min` e `pay_max` em texto são lidos só quando não há dúvida: `1500.50`, `1.500,00`, `1,500.00`, `2 000`. Um separador seguido de três dígitos pode ser milhar ou decimal: `1.500` só vale 1500 com moeda BRL ou EUR, `1,500` só com USD ou GBP. O resto vira `null`. Prefira mandar número.
