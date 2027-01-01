# Coletores portados

O mapeamento de cada feed público (URL, campos e trava de host) foi reescrito no transporte fail-closed do oJobinho a partir do career-ops, commit `9d61e5a`, licença MIT. Não é cópia do runtime de lá: sem undici, sem js-yaml, sem o guard de IP.

Fontes com coleta nesta versão: remoteok, remotive, himalayas, jobicy, workingnomads, weworkremotely, nodesk, jobspresso, getonbrd, landingjobs, arbeitnow, manfred, gupy (busca pública), greenhouse, lever, ashby, hackernews, startup-jobs, remote-com, net-empregos, 99freelas, oracle-hcm e itjobs.

Wellfound e Computrabajo ficam desligados. Wellfound passou na auditoria de 2026-11-23, mas o site depende de Cloudflare. Computrabajo MX/AR responderam com teto de rastreio; o host BR falhou. Upwork, Workana, Freelanceradar, Fiverr, Contra e PeoplePerHour não são raspados. Indeed também não: `indeed login` e `indeed fetch` falam só com o MCP oficial, e o JSON continua podendo entrar por `ingest`.

O ITJobs entra pelo RSS público `https://feeds.itjobs.pt/feed/emprego?limit=5000`, sem chave. O mapa de campos segue o career-ops (MIT, commit `1ded83f`); o coletor foi reescrito aqui.

Workable lê o widget público de cada conta em `params.accounts` (`apply.workable.com`). O XML global `https://www.workable.com/boards/workable.xml` não é pedido. Sitemap lê só o URL https nomeado na configuração, no mesmo host, sem baixar a página da vaga. As duas ideias vêm do career-ops (MIT, `02e76070` e `7af08dc`) e do ats-scrapers v0.4.0 (MIT). O código é deste repositório.

Feeds extras e fontes novas desta leva não vêm do career-ops: RSS de marketing do We Work Remotely, busca do Himalayas, categoria `digital-marketing` do Get on Board, API do Freelancer.com, snapshot Parquet do ats-scrapers, API do Jobgether, RSS de jobs.wordpress.net, API do 4dayweek.io e o JSON público do Oracle Recruiting Cloud (`oracle-hcm`). A Oracle trata esses endpoints como uso interno; o adaptador fica allowlisted, lento e só em JSON. Alertas do LinkedIn entram só por arquivo local.

A leva seguinte também não vem do career-ops: RSS de cargadetrabalhos.pt, RSS de realworkfromanywhere.com (feed geral e categoria sales and marketing), JSON público de speedrun-talent-network.com e a API documentada da Joonow. O Hacker News passa a ler, na mesma API do Algolia, a thread mensal "Ask HN: Freelancer? Seeking freelancer?" e fica só com o comentário de topo que começa com SEEKING FREELANCER.

`hww-ats` lê o mapa versionado `config/hiring-without-whiteboards.ats.json` (boards Greenhouse/Lever/Ashby/Workable verificados via JSON público a partir da lista [hiring-without-whiteboards](https://github.com/poteto/hiring-without-whiteboards)). É um source em lote com rotação (`batch_size`), pausa entre empresas e `exhaustive: false`. Regenerar o mapa: `npm run discover-hww-ats`.
