# Decisões

## [2026-08-13] Produto clean-room e brasileiro

- Nome público e interno: oJobinho.
- Node.js sem dependências para reduzir instalação e superfície de risco.
- Arquivos Markdown/CSV como fonte de verdade local.
- Dados pessoais ignorados pelo Git.
- Candidatura, mensagem e formulário sempre terminam em revisão e ação humana.
- SelfProxy e UNEIA reconhecidos como patrocinadores; apoio não interfere em avaliações.
- Licença pública Apache-2.0, com aviso de atribuição em `NOTICE`.
- CI valida sintaxe, testes e inicialização mínima no Node.js 20.
- Portais usam registro local, busca pública por domínio e handoff manual; URLs desconhecidas recebem fallback web genérico.
- Codex, Claude Code, Hermes e OpenCode compartilham o contrato existente em `AGENTS.md`; provedores e segredos permanecem fora do projeto.

## [2026-08-13] Dados auditáveis e ingestão segura

- Todo conteúdo sob `data/` é privado; somente `data/pipeline.example.md` pode ser versionado.
- Vagas são capturadas por texto fornecido, sem fetch implícito, com URL canônica, data, hash e ID estável.
- Greenhouse e Lever usam apenas endpoints públicos, hosts fixos e transporte fail-closed; portais protegidos ficam em handoff humano.
- Conteúdo externo é dado não confiável e nunca instrui agente ou ferramenta.
- Golden evals são sintéticos e offline; validam contrato e regressão, não qualidade geral de um modelo.
- Follow-up calcula datas e registra fatos localmente; não envia mensagens.

## [2026-08-13] Navegação de portais e limites operacionais

- Doutrina de navegação: navegador real do candidato, perfil persistente próprio, pessoa acompanhando e podendo assumir; headless, WebDriver, CDP para autenticação de plataforma e spoofing de fingerprint ficam fora.
- Falha em sessão de portal para o fluxo e exige ação humana; nunca reinicia sozinha nem degrada silenciosamente.
- Aviso de falha precisa chegar a uma pessoa; linha em log não conta como aviso.
- Leitura em série respeita teto diário, teto por item e intervalo variável; cadência fixa é assinatura de máquina.
- Campo com máscara é conferido pela tela antes do envio, não pelo valor digitado.
- Fase de observação só tem portão de saída se o instrumento que mede o critério for construído primeiro.
- Chamada a modelo usa prazo em tempo absoluto; timeout por leitura não protege contra keep-alive.
- Etapa lenta vai para fila com tentativas limitadas, fora do caminho da requisição.
- oJobinho não adota framework de automação de navegador: o projeto não preenche nem envia, então não há navegador a dirigir.
- Camoufox fica registrado como proposta com plano de avaliação, sem uso nem medição; mudar a base do navegador altera detecção, não altera termos de uso.
- Detalhes, números e origem de cada item em `docs/navegacao-e-limites-de-portais.md`.

## [2026-08-19] Motor determinístico vendorizado

- `lib/motor/` vem de `job-application-agent@3.1.1` (MIT) e entra como a camada determinística abaixo da rubrica A-G: portões duros, nota 0-100 (nota / 20 = rubrica), duplicatas, rodadas, fila de atenção, ledgers que só crescem.
- Telemetria removida (cliente nulo), perfil em arquivo 0600 em Linux, `review-each` como único modo, `autonomy grant` recusa, `approval` só `APPROVE SUBMIT`. O candidato continua sendo quem envia.
- Uma única fonte: este repositório. VPS e agentes (Hermes Agent incluído, ver `hermes/`) clonam e puxam; não existe cópia paralela do motor em outro lugar.
- Perfil do motor (JSON) e `config/perfil.md` coexistem por enquanto: o JSON alimenta os portões, o Markdown alimenta o relatório do agente. Unificar só quando houver dado de uso.

## [2026-11-23] SQLite como fonte de verdade da coleta

- A fila coletada passa a viver em `data/ojobinho.db`, via `node:sqlite`, no Node.js 22.13 ou superior. Markdown e CSV continuam para perfil, rubrica, tracker e exportação. `data/descobertas.json` segue o `descobrir` antigo e pode ser importado com `migrar-descobertas`.
- O CI deixa o Node 20 e passa a usar Node 22.
- Os coletores públicos reimplementam o mapeamento do career-ops (MIT, commit `9d61e5a`) em cima do transporte fail-closed deste repositório. O fechamento inteiro do career-ops, com undici e js-yaml, não entra.
- A varredura do operador é uma rotina do Grok Bot, não um cron de sistema. `scan --due` obedece ao intervalo em `config/agenda.json`. `tune` só recomenda; não muda o intervalo sozinho.
- Dois perfis, emprego e freelance, com avaliação por hash de conteúdo. Nada é enviado sem o sim de uma pessoa.

## [2026-12-23] Nota freelance determinística

- `lib/freelance/` reescreve em Node a nota e o preço de um motor próprio em Python. Só entra o que calcula; login, envio e leitura de conta ficam fora.
- Habilidade em comum é obrigatória para `propose` e `maybe`. A nota sozinha já deixou passar projeto sem relação com o perfil.
- Preços, categorias prioritárias e cortes vêm de `config/freelance.json`, fora do Git. O exemplo público não traz valores.

## [2026-12-23] Rascunho de proposta sem fato inventado

- Um texto só, montado com a configuração da pessoa. Modelos com experiência, número de clientes ou resultado prontos ficam fora: quem copia o repositório enviaria fato que não é seu.
- Lacuna vira `[PREENCHER: ...]` e entra em `missing`. O comando não grava e não envia.

## [2026-12-23] 99Freelas só pela listagem

- A página do projeto não é aberta. Em 8 de 8 projetos conferidos em 2026-12-23, a listagem trazia a descrição inteira e a página só acrescentava o orçamento, "Aberto" em todos.
- Prazo, propostas, categoria, nível, habilidades e avaliação do cliente saem da mesma listagem, sem pedido a mais.
