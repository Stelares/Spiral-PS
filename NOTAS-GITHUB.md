# Spiral ID — site novo do zero (2026-12-15)

## O que é isto

Site e sistema do Spiral ID criados por completo do zero, no novo
posicionamento: **prova de humano na era da IA** — "Prove you're human.",
sem documento, sem biometria. Nome sempre **Spiral ID** (sem hífen).

Publicado em produção em https://www.spiralid.com
(deployment Vercel `dpl_DLnqas27mPvT3JwNr5NxwVmRSBSs`, READY, aliases
`spiralid.com` e `www.spiralid.com`; preview
`dpl_3XvhvP3eHcucY5QTHAtGut1QLEkW` READY antes; rollback
`dpl_FDkWu3Y1kqoLzVWnYEa9cZAaq6WS`). Fase atual: home curta, dashboard com
sidebar, um painel por vez e densidade compacta, header consciente da
sessão, score por atividade em redes reais, Spiral Pass com link curto
`spiralid.com/p/<código>` e `@handle`, chaves de API para plataformas e
página `/trust`. Site 100% em inglês. O histórico completo das fases está
nas seções abaixo.

## Fase de segurança (2026-12-15, após a auditoria)

Detalhes e runbooks em `SECURITY.md`. Publicado: CSP com nonce por
requisição sem 'unsafe-inline' em scripts (`proxy.ts`, layout dinâmico),
rate limit compartilhado entre instâncias (Redis Upstash já provisionado
→ Postgres `v2_rate_limits` → memória, chaves com hash), segredos com
rotação compatível (candidatos de KEK/pepper, re-hash de chave de API no
uso), manifest PWA, `/.well-known/security.txt`, health com checks por
serviço e latência, TLS do Postgres com verificação de certificado
ligada (`SPIRALID_DB_TLS_VERIFY=1` em preview+produção, provado em
preview antes) e IP do cliente via `x-real-ip`. Home: ~496 KB de JS em
navegador moderno (os ~604 KB da auditoria incluíam chunk legado
`noModule` de 112 KB que navegador moderno não baixa); demo abaixo da
dobra em code-split. Reteste em produção: rotas 200, health healthy
(database/rpc/rateLimit redis up), e2e dashboard 43/43, score 10/10,
passe privado 404, chave revogada 401, logout revogado. Pendente de
decisão/manual: definir `SPIRALID_ENCRYPTION_KEY` dedicada na Vercel
(runbook no SECURITY.md — valor nunca em chat/código), monitor externo
de uptime, ZK real e KMS/HSM (planos técnicos no SECURITY.md, sem
mudança de claim no site), revisão jurídica e rotação dos segredos
antigos.

## Auditoria completa + correções (2026-12-15)

Relatório em `AUDITORIA-2026-12-15.md`. Corrigido e publicado: claim de
ZK honesto nos Docs, canonical/OG/Twitter por página, sitemap e redirect
do demo para `/@demo`, título da 404, acessibilidade (h1 no loading do
dashboard, hierarquia de títulos, tabs ARIA, alias `#pass`, foco no
painel, label da chave de API, alvos de toque, contraste do placeholder),
cache de imagens de marca, health `no-store`, **logout revoga a sessão
no servidor** (denylist aditiva `v2_revoked_sessions`), CSRF exige
Origin, payload >16 KB retorna 413, API sinaliza `"demo": true` e envia
headers `RateLimit-*`/`Retry-After`. Reteste: e2e 43/43, score 10/10,
health healthy. Pendências de decisão listadas no relatório (jurídico,
ZK real, KMS/Redis, TLS do banco, CSP sem unsafe-inline, bundle da home,
rotação de segredos antigos, limpeza de banco).

Do projeto antigo foram reaproveitados **somente** a imagem do logo, o
favicon, o domínio e a paleta (preto `#000000`, gradiente oliva `#12170a`,
verde-lima `#bef264`). Nenhum arquivo, texto ou código antigo entrou neste
projeto.

## Redesign profissional/bigtech (2026-12-15)

Pedido do Dev: design profissional no formato de bigtech, estudando
Apple/Google/Stripe/Linear/Vercel/OpenAI/Airbnb/World — estudo e sistema de
design registrados em `DESIGN.md`. Sans limpa nos títulos/textos, mono só em
detalhes técnicos; header fixo com blur, footer em colunas, botões pill,
cartão do Spiral Pass premium com anel de score, Docs com sidebar, estados
polidos em verify/dashboard, OG images novas. Nenhuma funcionalidade, rota
ou API mudou. O `public/logo.png` foi otimizado (mesma imagem/dimensões,
320KB → 59KB) para performance e upload.

Rollback, se necessário: deployment anterior ao redesign
`dpl_EUryFRFBP7H8TrPtygETzghijPY9` (mesmo sistema, visual anterior); o da
fase antiga é `dpl_DePpwFNug2XXL7Wzjd4uVLjMrvXF`.

## O sistema

- **Home** curta padrão bigtech: hero "Prove you're human." com o Spiral
  Pass como peça central, como funciona em 3 passos, demo interativa
  compacta, faixa para comunidades/desenvolvedores e FAQ curto + CTA.
- **/verify** — escolher a carteira (seletor quando há mais de uma),
  assinar uma mensagem, score de humanidade calculado no servidor por
  atividade em redes reais — Ethereum, Polygon, Base, Arbitrum e Optimism,
  com teto e retorno decrescente por rede; Polygon Amoy (testnet) vale só
  5 pontos. Selo Verified Human a partir de 50 pontos (0.5 na API).
  Detalhes e pesos em `SECURITY.md`.
- **Spiral Pass** — página pública compartilhável com link curto
  `/p/<código>` (8 caracteres base62) e `/@handle` como link principal
  quando há handle; links antigos `/pass/spiral_<hash>` redirecionam para
  o canônico. Cartão compacto com selo da espiral, score, carteira
  mascarada, QR code, copiar/compartilhar, OG image própria e badge SVG
  incorporável. Visibilidade opt-in no dashboard; passe privado retorna
  404 em todos os formatos. Demo em `/p/demo` e `/@demo`.
- **/dashboard** — sidebar (Overview, Spiral Pass, Score, Developers,
  Security), densidade compacta, score detalhado por rede com Recheck,
  visibilidade/handle/compartilhamento do passe, chaves de API e sessão.
  Header global consciente da sessão (logado mostra Dashboard, carteira
  mascarada e Sign Out; deslogado mostra "Get Verified").
- **API pública** `GET /api/verify/<código|handle|carteira>` para
  comunidades/plataformas barrarem bots, com chaves de API criadas no
  dashboard (`spiral_live_...`, exibidas uma vez, guardadas só como hash
  HMAC, revogação imediata): 600 req/min com chave, 60/min sem, chave
  inválida/revogada retorna 401. Docs em `/docs`.
- **/trust** — como o score funciona, privacidade e segurança, com
  honestidade sobre limites (sinal anti-bot, não garantia absoluta).
- **/about, /privacy, /terms** — textos novos, linguagem simples;
  contatos `privacy@spiralid.com` e `legal@spiralid.com`.
- **/api/health** — banco + RPC.

## Banco de dados

Schema novo em tabelas aditivas com prefixo claro: `v2_users` e `v2_passes`
(mais o armazenamento das chaves de API, só hashes), criadas com
`CREATE TABLE IF NOT EXISTS` no primeiro uso. Migrações sempre aditivas
(ex.: backfill do código curto dos passes existentes). Nenhum dado
existente foi apagado; as tabelas antigas continuam intactas
(rollback preservado).

## O que ficou de fora (e por quê)

- Token SPID, faucet e burn da fase anterior: fora do novo conceito de prova
  de humano; manter só complicaria o sistema limpo. Rotas antigas
  (`/token`, `/spiral-id`, `/id`, `/access`) não existem mais (404).
- SDK publicado (`@spiral-id/sdk`): a integração agora é a API HTTP pública
  documentada em `/docs`; um SDK pode vir depois sobre essa API.
- Score: é baseado em atividade on-chain e calculado no servidor; não é, por
  si só, uma prova ZK. Os Docs apresentam a integração ZK como disponível
  sem prometer prova ZK real além do implementado.

## Como sincronizar o GitHub (`Spiral-ID/code-ID`)

1. Extraia `spiral-id-v2.tar.gz`.
2. Substitua **todo** o conteúdo do repositório pelo conteúdo extraído
   (apague arquivos antigos que não existirem no pacote, inclusive qualquer
   `.env`).
3. Commit e push na `main`. A Vercel dispara um novo deployment; ele deve
   ficar READY sem alteração de configuração (Next.js, raiz do repositório,
   Node 22.x). Observação: os deployments manuais atuais usam os arquivos
   sob `src/` com rootDirectory `src`; ao sincronizar pelo GitHub com os
   arquivos na raiz, confira se o rootDirectory do projeto está vazio/raiz.
4. Nunca commite `.env` de verdade — só o `.env.example`.

## Variáveis de ambiente (só nomes)

Ver `.env.example`: `DATABASE_URL` (ou `POSTGRES_*`), `SESSION_SECRET`,
`POLYGON_AMOY_RPC_URL` (opcional; há fallbacks públicos),
`SPIRALID_API_KEY` (opcional), `NEXT_PUBLIC_APP_URL`,
`SPIRALID_ENCRYPTION_KEY` (opcional; sem ela a KEK deriva de
`SESSION_SECRET`) e `SPIRALID_API_KEY_PEPPER` (opcional; idem para o hash
das chaves de API). Valores só na Vercel, nunca no repositório/pacote.

## Pendências de decisão

1. Revisão jurídica dos novos Privacy/Terms.
2. Critério do selo (score ≥ 0.5 por atividade) e evolução do motor de
   verificação (sinais sociais, ZK real).
3. Rotacionar segredos que estavam nos `.env` de deployments antigos.
4. Recuperar o GitHub para sincronizar o repositório com este pacote.
5. Limpeza futura das tabelas/dados antigos no banco (só com decisão
   explícita; hoje estão preservados para rollback).

## Correções de 2026-12-15 (botão, verify, share, e-mails)

- Botões primários verde-lima com texto preto `#000` (normal/hover/foco),
  incluindo o CTA do header, cuja cor era sobrescrita pela regra de links
  da navegação.
- /verify: descoberta de carteira EIP-6963 + `window.ethereum`, timeouts
  (nunca loading infinito), erros de carteira traduzidos (rejeição 4001,
  pedido pendente -32002), assinatura `personal_sign` em hex, botão
  Try Again e, sem carteira, link para instalar MetaMask (desktop) ou
  abrir no app MetaMask (mobile).
- Compartilhamento: OG estática versionada `https://www.spiralid.com/og.png?v=2`
  (1200x630, logo em destaque), twitter card `summary_large_image`,
  apple-touch-icon 180x180 e ícones 192/512; OG do passe versionada `?v=2`.
- Contatos: `privacy@spiralid.com` em /privacy e `legal@spiralid.com`
  em /terms (sem e-mail genérico no footer/About).
- Deployment de produção `dpl_EDkmeeX8HwzF1Ts8UbUG8nynH4za` READY;
  rollback `dpl_CtjN5Kk8t66bkUj39qvF9giK87mY`.

## Próximo nível de design + /verify + segurança (2026-12-15)

- Design: hero vivo (respiração + tilt 3D), demo interativa do Spiral Pass
  na home, comparação humanos vs bots, bloco dev com abas
  cURL/JavaScript/Python + copiar + resposta real, reveal on scroll,
  página /trust. Sem versão em português (decisão do Dev: foco em inglês).
- /verify corrigido: o Dev testou MetaMask e Phantom e ambas falhavam com
  a mesma mensagem genérica. Causa comum provável: com várias carteiras
  instaladas, a descoberta EIP-6963 escolhia silenciosamente um provedor
  (nem sempre o que ele estava olhando) e um único formato de assinatura
  era tentado. Agora: seletor de carteira quando há mais de uma, conta
  permitida via `eth_accounts`, fallbacks de assinatura
  (personal_sign hex/texto, endereço primeiro, EIP-712 typed data),
  nenhuma troca de rede exigida, erros por etapa com código da carteira.
  Servidor aceita personal/typed, com/sem 0x, v 0/1 ou 27/28.
- Segurança (detalhes em `SECURITY.md`): auditoria completa; CSRF por
  Origin nos POSTs, payload cap 16KB, rate limit por IP e por carteira,
  handles reservados novos, nonce criptografado em repouso com
  AES-256-GCM envelope encryption (`lib/crypto.ts`, chave de
  `SPIRALID_ENCRYPTION_KEY` ou derivada de `SESSION_SECRET`; linhas antigas
  em texto puro continuam legíveis). Estudo big tech (TLS 1.3, AES-256,
  envelope/KMS/HSM, E2EE Signal, Argon2id/passkeys, zero trust) e plano da
  próxima fase (KMS/HSM, ZK real) registrados em `SECURITY.md` — decisão do
  Dev: criptografia avançada na próxima fase, sem travar esta.
- Testes: `scripts/test-wallet-sign.ts` (8 mocks: MetaMask, Phantom,
  rejeita hex, endereço primeiro, só typed-data, outra rede, rejeição do
  usuário, conta permitida) e `scripts/e2e-prod-check.ts` (11 checagens em
  produção com carteira descartável: nonce→assinatura→sessão→passe, replay
  rejeitado, assinante errado 401, typed-data aceito, passe privado 404,
  CSRF 403, score do cliente ignorado).
- Preview `dpl_9xravtnQSNkYJx781HhvhaPokGGB` READY; produção
  `dpl_9j7oSG1rW4JZKGdZNXPpTPMERbnJ` READY (aliases spiralid.com e
  www.spiralid.com), health healthy. Rollback:
  `dpl_EDkmeeX8HwzF1Ts8UbUG8nynH4za`.

## Home encurtada (2026-12-15)

- Pedido do Dev: a página inicial tinha ficado muito grande. Home reduzida
  de 7 seções além do hero para 4 blocos: hero compacto (cartão com tilt
  3D mantido), "How it works" em 3 passos, demo interativa compacta,
  faixa curta para comunidades/desenvolvedores (Docs/Trust) e FAQ de 3
  perguntas + CTA final no mesmo bloco.
- Saíram da home: comparação longa humanos vs bots (resumida em uma linha
  na faixa; detalhe segue em /trust), seção de diferenciais repetida,
  cards "for people/platforms" e o bloco grande de código — este último
  foi movido para o Quick Start dos Docs (abas cURL/JavaScript/Python +
  copiar + resposta), onde já havia exemplos.
- Preview `dpl_ArA7rCht3UZJpHk7fJEnZAGCQJ5B` READY; produção
  `dpl_HVC4cTbZGAqfu2w4R7NmhB89FpCc` READY (aliases spiralid.com e
  www.spiralid.com), health healthy, páginas 200.
  Rollback: `dpl_9j7oSG1rW4JZKGdZNXPpTPMERbnJ`.

## Dashboard rico e organizado (2026-12-15)

- Pedido do Dev: dashboard à altura da estrutura (padrão Stripe/Linear),
  sem tela infinita e só com dados reais. Auditoria do anterior: dois cards
  altos para pouco conteúdo, score 0 sem explicação, "Copy Pass Link" antes
  de handle/passe público, "Welcome back, human." contradizendo
  "Not Verified Yet" e Sign Out cortado no fim da tela.
- Novo layout: título conforme o estado ("Almost there." / "Welcome back,
  human."), Sign Out junto do chip da carteira, visão geral (anel de score,
  selo, carteira mascarada, rede do sinal, transações contadas, última
  checagem, Recheck Score), grade com Spiral Pass (prévia como o público vê,
  passos guiados 1 handle → 2 público → 3 compartilhar, QR quando público,
  badge incorporável copiável) e coluna com Score breakdown, Developers
  (endpoint do próprio passe com exemplo copiável) e Security (método de
  login, sessão, expiração, link /trust). Sem métricas inventadas: não há
  histórico de atividade registrado, e a tela diz isso.
- Score honesto: hoje é contagem de transações na Polygon Amoy (testnet),
  2 pontos por transação, selo aos 50 (25 transações). Breakdown mostra
  contribuição real e o que falta. Novo endpoint `POST /api/pass/recheck`
  (sessão + CSRF + rate limit; RPC fora do ar retorna 503 sem apagar o
  score salvo). `/api/auth/session` atualiza o score ao vivo e expõe
  txCount e timestamps reais (pass criado, última checagem, sessão).
- "Copy Pass Link"/badge desabilitados com passe privado; link do passe
  privado rotulado como prévia privada. Deslogado: CTA claro para /verify;
  erro de carregamento tem Try Again (antes fingia estar deslogado).
- Testes: typecheck/lint/build limpos; `scripts/e2e-dashboard-check.ts`
  com carteira descartável em produção — 18 checagens (login por assinatura,
  sessão, handle inválido/reservado/válido, privado 404, recheck, público
  200 em página/API/badge, voltar a privado, remover handle, logout).
- Preview `dpl_6kVNLxLSgBT6xo7iJJBftDmjH4uP` READY; produção
  `dpl_A3qwUiZDUzPqoFm3ip6F2P74RZzm` READY (aliases spiralid.com e
  www.spiralid.com), health healthy, páginas 200.
  Rollback: `dpl_HVC4cTbZGAqfu2w4R7NmhB89FpCc`.

## Sidebar + score multi-rede + link curto + chaves de API (2026-12-15)

- Dashboard com sidebar fixa (Overview, Spiral Pass, Score, Developers,
  Security), destaque da seção ativa, carteira mascarada e Sign Out na
  base; no mobile vira barra superior com navegação horizontal. Header
  global consciente da sessão: deslogado mostra "Get Verified", logado
  mostra Dashboard + carteira mascarada + Sign Out; no dashboard o header
  fica enxuto para não duplicar a sidebar. Densidade compacta no dashboard
  e nas páginas (paddings/espaçamentos menores, padrão Linear/Stripe) e
  cartão do Spiral Pass compacto (público e Private Preview sem botões de
  compartilhar).
- Novo motor de score (detalhes e pesos em `SECURITY.md`): Ethereum (cap
  55), Polygon/Base (22), Arbitrum/Optimism (18) e Polygon Amoy testnet
  (5), retorno decrescente por rede, bônus de multi-rede (até 14) e de
  saldo (até 6), selo aos 50. Farmar testnet/L2 sozinho não alcança o
  selo; histórico real em mainnet alcança. RPCs públicos com fallback,
  cache de 60s por carteira, leitura parcial nunca rebaixa o score salvo.
  API pública mantém o contrato (score 0–1, selo em 0.5). Breakdown real
  por rede no dashboard; Docs/Trust atualizados. Testes:
  `scripts/test-score.ts` (10 checagens).
- Link curto do passe: `spiralid.com/p/<código>` com 8 caracteres base62
  aleatórios seguros, único no banco, backfill aditivo dos passes
  existentes. Handle continua sendo o link principal quando existe.
  Dashboard, passe público, QR, OG e badge usam o link curto; links
  antigos `/pass/spiral_<hash>` redirecionam para o canônico; passe
  privado retorna 404 em todos os formatos.
- Chaves de API para plataformas: criar/listar/revogar no dashboard
  (Developers), formato `spiral_live_...`, exibida uma única vez, guardada
  só como hash HMAC com pepper, revogação imediata, uso real registrado
  (contador + último uso), máximo 10 ativas por carteira. API aceita
  `Authorization: Bearer` ou `x-api-key`: 600 req/min com chave, 60/min
  sem, chave inválida/revogada retorna 401. Docs com cURL/JS/Python.
- Segurança (prioridade máxima): passada extra em auth/sessão, anti-farm,
  anti-enumeração do link curto, chaves, CSRF, headers e vazamentos;
  modelo de ameaças e próxima fase (KMS/HSM, rotação, monitoramento,
  auditoria externa/bug bounty) em `SECURITY.md`. O e2e encontrou e
  corrigimos antes da publicação final um loop de redirect em `/@handle`.
- Testes: typecheck/lint/build limpos; `scripts/e2e-dashboard-check.ts`
  com 39 checagens em produção (login, sidebar/sessão do header, score,
  link curto, redirect antigo, privado 404, chave de API completa com
  isolamento entre usuários, logout), sem deixar passe público nem chave
  ativa de teste. Ressalva: uma execução intermediária do e2e, interrompida
  pelo loop de redirect, deixou um passe de teste público com score 0 e
  sem selo (carteira descartável, sem dados pessoais).
- Preview `dpl_6t3u69miUcXyNcQLzs8mpCcGHHyt` READY; produção
  `dpl_FSfvq7L5GuGtLuisJRn6gdCbgDMh` READY (aliases spiralid.com e
  www.spiralid.com), health healthy, páginas 200.
  Rollback: `dpl_A3qwUiZDUzPqoFm3ip6F2P74RZzm`.

## Dashboard em painéis compactos (2026-12-15)
- Feedback do Dev no iPhone: "O Dashboard tem página que está muito grande".
  As cinco seções deixaram de ficar empilhadas numa rolagem só: agora é um
  painel por vez (Overview, Spiral Pass, Score, Developers, Security),
  escolhido pela sidebar/navegação mobile, com âncora compartilhável
  (`/dashboard#score` etc.) e estado ativo.
- Densidade menor em todo o dashboard: título, paddings, cards, linhas,
  sinais de score e fatos mais enxutos; Overview mobile lado a lado
  (anel menor + fatos em 2 colunas + ações em 2 botões), handle com
  input e Save na mesma linha.
- Preview `dpl_38ySFGfHHYcc2HWFpyxUwsyZmp4T` READY; produção
  `dpl_3ehQWFopUE8SHobQ5kX7qWbrXKdi` READY (spiralid.com,
  www.spiralid.com); rollback `dpl_FSfvq7L5GuGtLuisJRn6gdCbgDMh`.
- Typecheck/lint/build limpos; páginas principais 200; `/api/health`
  healthy; e2e do dashboard 39/39 com carteira descartável (passe de
  teste privado, sem handle, chave revogada).


## Autonomia total + design com assinatura (2026-12-15)

Pedido do Dev: "resolva tudo sem precisar de ninguém", depois design
que chame atenção sem cara genérica de IA (referências OpenAI e
Grok/xAI; detalhes em `DESIGN.md` e `SECURITY.md`).

Segurança resolvida autonomamente e publicada: chaves dedicadas
`SPIRALID_ENCRYPTION_KEY`, `SPIRALID_API_KEY_PEPPER` e
`SPIRALID_CREDENTIAL_SIGNING_KEY` geradas e definidas na Vercel
(produção+preview, tipo sensitive, valor nunca impresso/logado);
chave de API criada antes do pepper continuou funcionando e migrou no
uso (testado e revogado). Rotacionados `SPIRALID_API_KEY` (legada) e
`SPIRAL_ID_SECRET` (fallback). Credencial assinada Ed25519 no ar
(dashboard Developers + `POST /api/pass/credential` +
`/.well-known/jwks.json`): prova o selo para uma comunidade sem
revelar carteira nem score exato — divulgação seletiva, não ZK, dito
claramente nos Docs/FAQ. Monitor de uptime agendado a cada 30 min
(health + rotas, alerta só se cair). Privacy/Terms reescritos fiéis
ao produto real. Não resolvido, com bloqueio concreto no
`SECURITY.md`: limpeza de linhas de teste (sem acesso ao banco sem
ler segredo), rotação de private keys/banco/Redis (provedor/decisão),
revisão jurídica profissional e sincronização do GitHub (recuperação
pausada por decisão do Dev).

Design publicado: hero maior e assimétrico, eyebrow mono "Bots are
cheap. Humans aren't.", espiral gigante girando devagar atrás do
Spiral Pass inclinado, fatos do mecanismo em mono, passos 01/02/03
escalonados, strip com a linha real da API, FAQ honesto ("Can a bot
fake this?", "Is this zero-knowledge?") e CTA "Be expensive to
fake.". Preto/oliva/verde-lima, botão lima com letra preta, compacto.
Reteste em produção: rotas 200, health healthy, e2e dashboard 49/49,
score 10/10, credencial 9/9. Produção
`dpl_58cPBdujisZq18nC1RNNzr5VP89o` READY; rollback
`dpl_GABtoYEoHBzQ5rT7X187KdkgcWez`.

## Design novo em todas as páginas + dashboard flagship (2026-12-15, noite)

Dev aprovou a home nova e pediu a mesma linguagem em tudo, com o
dashboard como peça principal ("alto, muito top"). Publicado sem mudar
funcionalidades, rotas, APIs, score, segurança ou conteúdo legal:
About, Trust, Verify, Docs, Privacy, Terms, Dashboard, Spiral Pass
(público/Private Preview/demo) e 404 com hero assimétrico, H1 grande
com sublinhado lima, eyebrow mono, fatos reais em mono, passos
01/02/03 e cards no padrão da home. Dashboard: sidebar refinada com
hint por seção e selo/score reais no rodapé, Overview premium (anel
maior, barra de limiar nos 50, espiral ao fundo), Spiral Pass
desejável, breakdown numerado e honesto, Developers com janela de
código GET, Security clara, estados vazio/erro/deslogado premium,
mobile compacto com um painel por vez e só dados reais. Detalhes em
`DESIGN.md`. Preview `dpl_94A57UWCV1TCazAJdFWvdgNJ5oad` READY antes;
produção `dpl_FDkWu3Y1kqoLzVWnYEa9cZAaq6WS` READY (aliases
spiralid.com e www.spiralid.com); rollback
`dpl_58cPBdujisZq18nC1RNNzr5VP89o`. Reteste em produção: rotas
principais 200, `/token` e rotas antigas 404, health healthy
(database/RPC/Redis up), e2e dashboard 49/49, score 10/10,
credencial 9/9, carteira mock 8/8, passe privado 404, logout
revogado, CSP com nonce, typecheck/lint/build limpos. Carteira de
teste privada, sem handle, chave revogada.

## Correção mobile /trust + auditoria de heros (2026-12-16)

Captura do Dev no iPhone: H1 da /trust cortado pelo header fixo,
espiral duplicada (selo pequeno sobre espiral gigante) em área vazia
enorme e fatos em mono apertados. Corrigido sem mudar funcionalidade,
rotas, APIs, segurança ou conteúdo legal: /trust com uma única espiral
(selo com brilho suave, compacto no mobile), fatos com respiro;
padding superior mobile e `scroll-margin-top` dos heros em todas as
páginas; espiral de fundo da home e do Overview do dashboard menores
no mobile; 404 e H1 do Spiral Pass compactos no mobile. Detalhes em
`DESIGN.md`. Preview `dpl_3XvhvP3eHcucY5QTHAtGut1QLEkW` READY antes;
produção `dpl_DLnqas27mPvT3JwNr5NxwVmRSBSs` READY (spiralid.com e
www.spiralid.com); rollback `dpl_FDkWu3Y1kqoLzVWnYEa9cZAaq6WS`.
Reteste em produção: rotas principais 200, `/token` e rota
inexistente 404, health healthy, e2e dashboard 49/49, score 10/10,
credencial 9/9, passe privado 404, typecheck/lint/build limpos.
Carteira de teste privada, sem handle, chave revogada.

## Correção mobile Security + overflow (2026-12-16)

Captura do Dev: painel Security do dashboard no mobile com grade de
2 colunas estourando a tela (direita cortada) e Pass ID longo grande
em verde-lima. Corrigido sem mudar funcionalidade, rotas, APIs,
segurança ou conteúdo legal: fatos de Security/Score em coluna única
no mobile, Pass ID mascarado início…fim em mono menor com botão Copy
(valor completo só ao copiar), trilhas `minmax(0, 1fr)`/`min-width: 0`
no shell e nos demais painéis (Overview, Spiral Pass, Score,
Developers) e no cartão público do passe, em
`app/mobile-overflow.css` importado após o `globals.css`. Detalhes em
`DESIGN.md`. Preview `dpl_7wBXygRMQZGsJHr2auA2kn9QVMLk` READY antes;
produção `dpl_BERuhDwjZZuX8qQHBrrR2z47hXfu` READY (spiralid.com e
www.spiralid.com); rollback `dpl_DLnqas27mPvT3JwNr5NxwVmRSBSs`.
Reteste em produção: rotas principais 200, `/token` e rota
inexistente 404, health healthy, e2e dashboard 49/49, score 10/10,
credencial 9/9, passe privado 404, logout revogado,
typecheck/lint/build limpos. Carteira de teste privada, sem handle,
chave revogada.

## Navegação mobile do dashboard + PWA (2026-12-16)

Dev achou a sidebar mobile ruim e pediu "tipo uma app". Em ≤960px o
dashboard usa chrome próprio (`app/dashboard-mobile.css`, importado
após `mobile-overflow.css`): barra superior enxuta fixa (logo,
selo/score, carteira mascarada, Sign Out; header público oculto em
`/dashboard` nesse tamanho) + bottom tab bar fixa com os 5 painéis
(Overview/Pass/Score/Devs/Security, ícone + rótulo curto, ativo lima,
56px, safe-area do iPhone, respiro inferior no conteúdo). Desktop
mantém a sidebar; âncoras e voltar funcionando. PWA instalável pela
tela inicial (não é app nativo): manifest completo com ícones
192/512 + maskable, `start_url: /dashboard`, meta iOS
(apple-touch-icon, capable, status bar black-translucent,
viewport-fit=cover) e service worker mínimo (`public/sw.js`) que só
cacheia assets imutáveis/ícones — nunca `/api/*`, sessão ou HTML.
Novos arquivos: `app/dashboard-mobile.css`,
`components/ServiceWorkerRegister.tsx`, `public/sw.js`,
`public/icon-maskable-192.png`, `public/icon-maskable-512.png`.
Preview `dpl_9ZFkspETqePJ119EtfK45NCUfMi9` READY antes; produção
`dpl_GrHByaoP7NVNY9QPaBjjWQSBrTyi` READY (spiralid.com e
www.spiralid.com); rollback `dpl_BERuhDwjZZuX8qQHBrrR2z47hXfu`.
Reteste: rotas 200, health healthy, manifest/ícones/SW 200, e2e
dashboard 49/49, score 10/10, credencial 9/9, passe privado 404,
logout revogado, typecheck/lint/build limpos. Carteira de teste
privada, sem handle, chave revogada.

## Sino de notificações + bot de Discord (2026-12-16)

Sino no topo do dashboard logado (barra superior mobile + topo
desktop), painel com itens reais do estado da conta, badge só com
não lido real, lido em localStorage sem dado sensível. Push é
próxima fase, sem botão fingindo. Produção
`dpl_GHnCdQnEXkP7EDuLestUNfHNoy3w` READY; rollback
`dpl_GrHByaoP7NVNY9QPaBjjWQSBrTyi`.

Bot de Discord via interactions HTTP (`lib/discord.ts`,
`/api/discord/interactions|link|status`, página `/discord` +
`/discord/link`): `/setup` cargo+limiar (padrão 50), `/verify`
link de uso único com hash e expiração, cargo automático via REST,
`/check`, `/unlink`, `/stats`. Anti-Sybil 1 pass ↔ 1 Discord por
unique constraints; tabelas aditivas `v2_discord_*`; permissão só
Manage Roles. Segredos só por env (`DISCORD_PUBLIC_KEY`,
`DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID` — nomes apenas); sem
configuração, 503 honesto e botão de instalação oculto. Testes
`scripts/test-discord.ts` 21/21. Pendente só o Dev criar a app no
Discord Developer Portal e colar os 3 valores na Vercel.
Bot publicado: preview `dpl_DNjmJsdwN4nyk6vAQ5YZMDj4e4g1` READY;
produção `dpl_zY9JodY8epLs3q8VJ7CpMEGoYqJ2` READY; rollback
`dpl_GHnCdQnEXkP7EDuLestUNfHNoy3w`.
Application ID público do Discord: `1582722872365948940` (padrão no
código). Faltam token + public key nas envs da Vercel e a
Interactions Endpoint URL no portal após o deploy.

Atualização (2026-12-16): token + public key do bot salvos nas
env vars da Vercel (Production + Preview, sem valores aqui) e
produção republicada `dpl_Hd1Q9XwR4XiyWQx8ep579YkZSL46` READY;
rollback `dpl_5UAnHcdmYouH7ssY5gT21W8EKjnS`.
`/api/discord/status` `configured: true`, health healthy,
`/discord` 200 com botão de instalar ativo. Falta a Interactions
Endpoint URL no portal do Discord e teste `/setup` + `/verify`.

Atualização (2026-12-16, debug bot): rota de interactions leve
(lib/discord-light.ts, handlers dinâmicos em after(), proxy fora de /api/).
Produção dpl_2ygyPHNDB6ZsfX2gSQ7Z3u5u4wab READY; rollback
dpl_GqYYFfxcCtDKzhoJuyUCzpuj634G.

- 2026-12-16: produção dpl_6McZJCW26eUSSo3FXUkrjgsqxM7m (endpoint Discord
  corrigido via API; diag removida; globals dividido em 2 arquivos).

- 2026-12-16: followup Discord corrigido (encodeURIComponent appId/token, fallback POST, corrida 2s type 4 direto). Preview dpl_CMwxABen7Xdw9EgEDoBjTDNJToas READY; produção dpl_5t2iNB7uXkHcqzZch5GZXZkakFWQ READY; rollback dpl_6McZJCW26eUSSo3FXUkrjgsqxM7m. Health healthy, discord configured:true.

- 2026-12-16: /pricing no ar (Free / Community US$9 / Campaign US$29 / Platform US$49, humano grátis, pago via dev@spiralid.com). Produção dpl_6fyYRu2edg8JE7Ad2aQTxuoSEjpQ READY, preview dpl_BxamrwK7SNomvPqTsVU1xXeY3gre, rollback dpl_5t2iNB7uXkHcqzZch5GZXZkakFWQ. Link no header/footer/sitemap.

- 2026-12-16: sistema de planos no código (lib/plans.ts, v2_guild_plans, scripts/set-guild-plan.ts). Planos manuais por Dev, sem cobrança. Preview dpl_5h7MNfEHfA6QkjC87WDaZxDfb7oh READY; produção dpl_3JShajRvV4s1j5BhPddwACQ5VLGR READY; rollback dpl_6fyYRu2edg8JE7Ad2aQTxuoSEjpQ.

- 2026-12-16: checkout Stripe integrado no código e publicado, mas SEM cobrança ao vivo ainda (conta Stripe com verificação pendente — ver DESIGN.md). Catálogo live: Community $9/mês, Campaign $29, Platform $49/mês (USD). Webhook /api/stripe/webhook + claim em /pricing/success; segredo só na Vercel. Preview dpl_B7yb4du9LZaqANuBxzxLRDo1F1k9 READY; produção dpl_98Zd9xsiFJAJLDQYvAgmfGup6nEv READY; rollback dpl_3JShajRvV4s1j5BhPddwACQ5VLGR.

- 2026-12-16: checkout Stripe AO VIVO — conta aprovada, 3 Payment Links (USD, só cartão; Pix só em BRL) em STRIPE_PAYMENT_LINK_* na Vercel, comentário em lib/stripe.ts corrigido. Preview dpl_Fs9MHJdDsMbRZG9B78Bh1XKUPvG9 READY; produção dpl_4yg3sz2yWTkqTkW7fvcRkiiUzQxx READY; rollback dpl_98Zd9xsiFJAJLDQYvAgmfGup6nEv. Produção: health healthy, /pricing com os 3 links, rotas 200, /token 404, discord configured:true. Nenhum pagamento real feito/testado.

- 2026-12-16: subdomínios app/docs/support/api/status ao vivo.
  app.spiralid.com = dashboard na raiz, docs. = /docs, support. =
  /support (página nova), status. = /status (página nova com
  /api/health ao vivo), api. = só /api/*. Escopo fechado: fora da
  rota de cada subdomínio, 308 para www.spiralid.com. Sessão com
  cookie .spiralid.com. Produção dpl_BwxMxBcCE8ZJW6dThwfKrS67xyxf
  READY; rollback dpl_DXGbSr7DY47fh1bpb5YtCfXxtHFn.

- 2026-12-16: links internos apontando para os subdomínios
  (lib/subdomains.ts) + auditoria de copy: /pricing sem "checkout
  sendo ligado", Platform CTA "Start Platform", FAQ Pix corrigida,
  /discord com Free fixo em 50, VerifyFlow com ?return=app voltando
  ao app. Preview dpl_EoJiR6E5BaUynxEjHcQux4BNxxtH READY; produção
  dpl_2iFbcaukmMmkrDffEYxMoBwbidmd READY; rollback
  dpl_BwxMxBcCE8ZJW6dThwfKrS67xyxf.
