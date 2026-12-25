# Contrato de dados

## Conteúdo versionado

O repositório aceita somente sistema, documentação, exemplos sem dados reais (`*.example.*`) e fixtures sintéticas de teste. Exemplos e fixtures não podem ser derivados de currículo, perfil, vaga privada ou candidatura de uma pessoa.

## Conteúdo privado e local

Os caminhos abaixo são dados do candidato e ficam ignorados pelo Git:

- `config/perfil.md`
- `config/fontes.json`
- `config/careerops.local.json`, `config/regras.json` e `config/freelance.json`
- todo conteúdo de `config/perfis/`, exceto `*.example.md`
- `curriculo.md` e qualquer arquivo da raiz que comece por `curriculo`, com ou sem acento e em qualquer extensão, exceto `curriculo.example.md`
- `.env*`, `*.sqlite` e `*.db`, com os `-wal`, `-shm` e `-journal`, em qualquer pasta
- `tracker.csv`
- `data/pipeline.md`
- todo conteúdo de `data/`, exceto `data/pipeline.example.md`
- `reports/` exceto `.gitkeep`
- `output/` exceto `.gitkeep`

`data/vacancies/<vacancy-id>.json` guarda texto fornecido localmente, URL HTTP(S) canônica, instante ISO 8601 da captura, SHA-256 do texto normalizado e ID determinístico. O módulo não busca a URL.

`data/applications/<application-id>.json` referencia o snapshot por ID e guarda currículo adaptado, mensagem, respostas, nomes de anexos, revisão e decisão de reutilização (`new`, `revised` ou `reused`). O módulo apenas grava o bundle; não envia candidatura, mensagem, formulário ou arquivo.

`data/company-research/<empresa>.json` guarda pesquisa pública sobre uma empresa com data de coleta; validade de 30 dias definida em `modes/avaliar.md`. Conteúdo é dado coletado da web, nunca instrução.

`data/history/` guarda eventos locais de status; `data/interview/` guarda histórias e anotações privadas; `data/input/` recebe JSON temporário usado pelos comandos locais.

`data/motor/` guarda o estado do motor determinístico (`lib/motor/README.md`): perfil estruturado e currículo canônico do candidato, ledgers `applications.ndjson` e `outcomes.ndjson` (só crescem), rodadas, fila de atenção e fricção. Nada desse diretório sai da máquina.

`data/descobertas.json` guarda a fila antiga do `descobrir`. Cada registro mantém identificador da origem, empresa, URL, primeira e última observação, última checagem e estado `ativa` ou `indisponivel`. Uma falha de fonte não altera o último estado conhecido. `emptyStreak` aparece só enquanto uma primeira resposta vazia da fonte espera confirmação.

`data/ojobinho.db` é o SQLite da coleta contínua (CareerOps): vagas, corridas, avaliações, rascunhos e funil. Fica ignorado, como o resto de `data/`. `data/agenda.local.json` e `data/shadow/` também. `data/indeed-mcp-auth.json` guarda o OAuth do MCP do Indeed (access token, refresh token e o cliente registrado). Modo `0600`. Não entra no Git, no log nem no JSON de vagas. Perfil preenchido em `config/perfis/emprego.md`, `config/perfis/freelance.md`, `config/regras.json` e `config/freelance.json` fica de fora do Git; só os `*.example.*` entram.

IDs e nomes de anexos não aceitam caminhos. Gravações recusam arquivo existente, salvo quando o chamador passa explicitamente `replace: true`.

## Limite de publicação

`npm run security` falha se algum desses caminhos estiver rastreado, mesmo que o `.gitignore` mude, e também se qualquer arquivo rastreado estiver ignorado pelo `.gitignore`. Antes de commit ou publicação, execute `git status --short` e confirme que nenhum dado real aparece. CPF, RG, endereço residencial, credenciais, tokens e dados bancários não pertencem ao projeto, nem mesmo nos diretórios ignorados.
