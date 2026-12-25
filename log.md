# oJobinho - log

## [2026-08-13] change | Criado MVP público PT-BR com pipeline local, rubrica brasileira, lista comunitária e patrocinadores SelfProxy e UNEIA
## [2026-08-13] change | Adicionados CI, documentação comunitária, Código de Conduta e licença Apache-2.0
## [2026-08-13] change | Adicionados adaptadores seguros de portais e guias para Codex, Claude, Hermes, OpenRouter e OpenCode
## [2026-08-13] security | Adicionados contrato contra prompt injection, guard de dados pessoais, fixtures adversariais e CodeQL
## [2026-08-13] change | Adicionados snapshots, bundles, providers Greenhouse/Lever, golden evals, acompanhamento e preparo de entrevista
## [2026-08-13] change | Adicionado guia de navegação e limites de portais com parâmetros validados, doutrina de navegador humano e propostas ainda não validadas
## [2026-08-14] change | Adicionada descoberta contínua BR com Gupy, deduplicação, histórico local e runbook systemd de 6 horas
## [2026-08-19] change | Motor determinístico de candidaturas vendorizado de job-application-agent 3.1.1 em lib/motor (portões, nota, duplicatas, rodadas, fila de atenção, ledgers), exposto como `npm run motor`; telemetria removida, envio humano mantido; skill do Hermes Agent em hermes/
## [2026-08-24] change | Portões de elegibilidade e idioma antes da nota, cache de pesquisa de empresa (TTL 30 dias), regras de verificação e estilo em aplicar.md — inspiração: MadsLorentzen/ai-job-search
## [2026-08-24] change | Detecção de publicações em massa: agruparConteudoDuplicado + comando duplicatas com testes
## [2026-08-24] change | Plugin Claude Code na raiz (.claude-plugin/plugin.json + 4 skills autocontidos) validado com claude plugin validate
## [2026-12-23] change | Nota freelance determinística em lib/freelance e comando `pontuar`: habilidade em comum obrigatória, categoria pelo título e preço sugerido a partir de config/freelance.json
## [2026-12-23] fix | 99Freelas: número de propostas e cliente voltam a ser lidos da listagem; entram prazo, categoria, nível, habilidades e avaliação do cliente, sem pedido a mais
## [2026-12-23] change | Comando `rascunho` monta proposta freelance para revisão só com a configuração da pessoa e marca o que falta; passo a passo em modes/propor.md
## [2026-12-25] fix | Vaga só fecha por ausência depois de leitura completa; fonte em janela fecha 30 dias depois da primeira leitura boa sem a vaga
## [2026-12-25] fix | Bandeira ou argumento desconhecido para o comando antes de rede e de gravação; `prepare` repetido devolve a candidatura que já existe
## [2026-12-25] fix | Ajuste local de agenda e de fontes mantém tetos, pisos e params publicados; valor inválido avisa
## [2026-12-25] fix | Motor só compara salário anual com piso anual e não inventa fato do candidato; verba de mídia só conta quando é mensal
## [2026-12-25] fix | Fila única por perfil pela configuração atual, com aviso de fonte escondida; `migrar-descobertas` leva as candidaturas para o id novo
## [2026-12-25] security | Validador recusa arquivo privado versionado; digest e CSV limpam texto de vaga; `ingest` só lê dentro do diretório de trabalho
## [2026-12-25] change | Vaga com candidatura enviada (`funnel` com `sent`) sai das filas, com as cópias dela em outras fontes
