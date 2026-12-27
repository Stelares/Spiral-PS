# Spiral ID — Design

Estudo de referências e sistema de design do Spiral ID (2026-12-15).
Pedido do Dev: deixar no formato de bigtech, estudando como os maiores
sites/produtos fariam — sem copiar identidade de ninguém.

## O que aprendemos de cada referência

- **O produto é o herói** — uma afirmação curta e confiante, muito
  respiro, tipografia grande e precisa, e a peça de produto ocupando o
  centro da cena. Navegação enxuta e fixa com blur. *Aplicado:* hero com
  uma frase ("Prove you're human."), Spiral Pass como peça central, header
  fixo com blur, seções com ritmo e respiro generosos.
- **Google** — Clareza radical e acessibilidade: hierarquia óbvia, texto
  legível, estados bem sinalizados, nada decorativo sem função.
  *Aplicado:* hierarquia tipográfica clara, foco visível, contraste alto,
  estados de carregando/sucesso/erro explícitos, FAQ direto.
- **Stripe** — Confiança em camadas e docs exemplares: prova de confiança
  em cada profundidade de scroll, CTA primário dominante sem confusão,
  documentação limpa com código em destaque e referência escaneável.
  *Aplicado:* trust row no hero ("No documents / No biometrics / Free"),
  um CTA primário por seção, Docs com sidebar fixa, endpoints destacados,
  janelas de código e tabela de campos.
- **Linear** — Minimalismo de engenharia: base monocromática escura, um
  único acento usado com parcimônia, hairlines, grade disciplinada e
  microinterações contidas que demonstram o produto em vez de decorar.
  *Aplicado:* preto + um acento (verde-lima), bordas hairline, espaçamento
  consistente, transições curtas com easing suave, indicador de etapas no
  fluxo de verificação.
- **Vercel** — Contraste editorial preto/branco, tipografia generosa,
  mono para metadados técnicos e status, cards com indicadores claros.
  *Aplicado:* preto puro de fundo, mono só em labels/metadados/código,
  chips de status (Verified, wallet, health), grade de cards consistente.
- **OpenAI** — Sobriedade e foco na mensagem: pouquíssimos elementos,
  texto direto, produto explicado em linguagem simples. *Aplicado:* copy
  curta e direta em todas as páginas, sem jargão; cada seção diz uma coisa.
- **Airbnb** — Cartões como unidade de confiança e desejo: o cartão bem
  desenhado carrega a experiência; cantos generosos, sombra suave,
  informação essencial escaneável. *Aplicado:* Spiral Pass como cartão
  premium compartilhável (selo, anel de score, QR emoldurado, fatos em
  linhas), raios grandes e sombra suave com brilho do acento.
- **World / World ID** (nosso tema) — Prova de humano tratada como
  credencial séria e global: selo reconhecível, linguagem de confiança,
  privacidade como argumento central. *Aplicado:* selo da espiral como
  marca de confiança, "Verified Human" como estado claro, privacidade
  explícita ("só score e carteira mascarada"), passe público opt-in.
  Diferença que mantemos como posicionamento: sem documento e sem
  biometria.

Padrões comuns a todos: alto contraste, muito espaço em branco (aqui,
espaço preto), base monocromática com um acento, tipografia precisa e um
único CTA dominante por tela. É esse nível de acabamento que perseguimos,
com a identidade própria do Spiral ID.

## Sistema de design

Tokens em `app/globals.css` (`:root`):

- **Cores** — fundo `#000000`, gradiente oliva `#12170a`, acento
  verde-lima `#bef264` (e variantes com alfa), superfícies
  `#0a0e06`–`#131a0c`, texto branco, secundário `#c9cdd4`, terciário
  `#9aa1ad`, bordas lima translúcidas e hairlines brancas. Nenhuma cor
  fora da paleta.
- **Tipografia** — sans do sistema (SF Pro / Segoe UI / Inter / Roboto)
  para títulos e texto, com tracking negativo nos títulos; mono do
  sistema só para labels, metadados, handles e código. Corpo 17px/1.65,
  hero até ~5.4rem, títulos com `text-wrap: balance`.
- **Forma e profundidade** — raios 10/16/24/32px, botões pill, sombras
  suaves em camadas com brilho discreto do acento no cartão do passe.
- **Movimento** — transições de 180–400ms com
  `cubic-bezier(0.22, 1, 0.36, 1)`, hover com elevação de 1–3px, entrada
  `rise` no hero/páginas, tudo desligado com `prefers-reduced-motion`.
- **Componentes** — header fixo com blur e consciente da sessão, footer em
  colunas, botões primary/outline/ghost, cards, eyebrow com ponto
  luminoso, anel de score, indicador de etapas, switch, skeleton, janelas
  de código, tabelas, FAQ em acordeão, faixa de CTA final, sidebar do
  dashboard e cartão do Spiral Pass compacto.
- **Acessibilidade** — skip link, foco visível lima, contraste alto,
  `aria-live` nos status, `role="switch"`/`aria-current` nos controles,
  alvos de toque ≥ 44px, responsivo com navegação enxuta no mobile.

## Regras da marca

- Nome sempre **Spiral ID** (sem hífen). Frase principal:
  **"Prove you're human."**
- **Posicionamento em avaliação (2026-12-19, aguardando aval do Dev,
  NÃO decidido):** a tagline **"The Trust Layer for the Internet"**
  (proposta no roadmap de Dev) aparece como linha discreta sob o H1 da
  home, sem substituir a frase principal nem o H1. Se Dev reprovar, é
  só remover a linha — nenhum outro copy muda.
- Logo e favicon atuais são a única herança visual; a espiral é o selo
  de confiança e aparece como peça central no hero e no Spiral Pass.
- Um CTA primário dominante por tela; o verde-lima é pontuação, não
  decoração — se tudo é lima, nada é.
- Nunca prometer além do implementado (score é atividade on-chain
  calculada no servidor; os Docs dizem isso claramente).

## Próximo nível (2026-12-15)

Decisão do Dev: todas as melhorias propostas, **sem versão em português**
(foco primeiro em inglês; site 100% em inglês).

- **Hero vivo**: selo com respiração/brilho sutil (CSS) e cartão do Spiral
  Pass com tilt 3D + shine seguindo o mouse no desktop; estático no mobile
  e com `prefers-reduced-motion`.
- **Demo interativa** na home: slider de score, selo Verified Human acende
  ao passar de 50, QR real para o passe demo, animação de entrada até 92.
- **Comparação humanos vs bots**: tabela direta documento/biometria/captcha
  vs Spiral ID, sem números inventados nem concorrente nomeado.
- **Bloco dev estilo Stripe**: abas cURL/JavaScript/Python com botão copiar
  e resposta JSON real de `GET /api/verify/demo`.
- **Reveal on scroll** leve com IntersectionObserver.
- **Página /trust**: como o score funciona, privacidade, segurança e
  criptografia em repouso — textos honestos, contatos privacy@/legal@.
- Microinterações: logo do header gira no hover, cards elevam, anel de
  score anima ao mudar de valor.

## Dashboard, header e passe compactos (2026-12-15)

Decisões do Dev depois de ver a home, o dashboard e o Private Preview
grandes demais: **compacto** virou a régua do site inteiro, sem perder a
sensação premium.

- **Dashboard com sidebar** — navegação fixa à esquerda no desktop
  (Overview, Spiral Pass, Score, Developers, Security), com destaque da
  seção ativa e âncoras compartilháveis; carteira mascarada e Sign Out na
  base da sidebar. No mobile, a sidebar foi substituída em 2026-12-16
  por chrome de app próprio — barra superior enxuta + barra inferior
  fixa com os 5 painéis (ver "Navegação mobile do dashboard + PWA
  instalável" abaixo); a frase antiga "sidebar vira barra superior
  compacta com navegação horizontal" descrevia o desenho antes dessa
  mudança. É uma central completa (score
  detalhado por rede, passe, chaves de API, segurança), mas organizada —
  nada de tela infinita nem métrica inventada.
- **Densidade compacta** — paddings, respiros e títulos enxutos no
  dashboard e nas demais páginas (padrão Linear/Stripe): grade densa mas
  respirável, card proporcional ao conteúdo, cada seção cabendo o máximo
  possível sem rolagem longa. Docs e páginas legais podem ser longos por
  natureza, mas sem respiros exagerados. No mobile, menos rolagem com
  alvos de toque confortáveis.
- **Header logado/deslogado** — o header global conhece a sessão.
  Deslogado: navegação pública + CTA "Get Verified". Logado: Dashboard em
  destaque, chip da carteira mascarada e Sign Out acessível, sem CTA de
  visitante. Estado neutro (skeleton) ao carregar, para nunca piscar o
  estado errado; endereço completo nunca aparece. No dashboard, o header
  fica enxuto para não duplicar a sidebar.
- **Cartão do Spiral Pass compacto** — público, Private Preview e prévia
  no dashboard no mesmo formato: proporção de cartão premium de verdade,
  não página inteira. Logo e QR menores e discretos, dados em grade
  enxuta (selo/estado, score, link curto `spiralid.com/p/<código>` ou
  `@handle`, carteira mascarada, member since), largura contida e centrada
  no desktop e legível sem rolagem excessiva no mobile. Share/Copy só
  quando o passe é público; na prévia privada, aviso claro de que
  compartilhar exige tornar público, sem botões confusos.

## Dashboard em painéis (2026-12-15)
Uma seção por vez via sidebar/navegação mobile, âncora por seção
(`/dashboard#overview|spiral-pass|score|developers|security`), densidade
compacta pensada para iPhone: nada de página infinita com tudo empilhado.

## Signature layer + AI-site references (2026-12-15)

Direction from Dev: stop looking like generic AI output; study the big
AI sites (OpenAI first, Grok/xAI alongside; Anthropic/Perplexity/
Mistral as secondary references) and think from first principles —
honest mechanism, cost of Sybil, prove without revealing.

What those sites actually do, and what we took (adapted, not copied):
- **OpenAI**: one strong line / one question, product first, editorial
  typography at medium weight with tight tracking, generous air around
  a single focal point, minimal navigation, asymmetric feature layout,
  color reserved for content. Taken: bigger/tighter hero type at
  weight 650, more air above the hero, asymmetric grid, left-aligned
  section heads, one idea per section.
- **Grok/xAI**: black stage, white type, one accent, direct headline,
  the product interface itself as the hero, almost no explanation.
  Taken: black/olive/lime stays, the Spiral Pass is the hero object,
  microcopy states the mechanism and its limits instead of adjectives.
- **Not taken**: light editorial paper (OpenAI), chat-box hero
  (ChatGPT/Grok), pastel gradient meshes, stock photography, invented
  metrics or logos. Our mark is the spiral; our proof is the pass.

Applied on the home: eyebrow "Bots are cheap. Humans aren't." as a
mono label with a lime tick (no floating pill); H1 "Prove you're
human." at up to 6.4rem with a lime underline stroke on "human.";
lead stating the mechanism ("AI made fake people free. Spiral ID
makes them expensive…"); mechanism facts in mono (50 points / 5
mainnets / testnet ≈ 5 pts) instead of trust badges; the spiral logo
huge and slowly rotating behind a tilted Spiral Pass with an offset
lime shadow; steps numbered 01/02/03 in outlined mono, staggered;
community strip with the real API line in mono; FAQ as plain rows
including the honest questions ("Can a bot fake this?", "Is this
zero-knowledge?"); final CTA "Be expensive to fake." Dashboard stays
compact in panels; reduced-motion respected.

## Signature everywhere + dashboard flagship (2026-12-15, noite)

Dev aprovou a home nova e pediu a mesma linguagem em todas as páginas,
com o dashboard "alto, muito top" como peça principal.

- **Todas as páginas** — hero assimétrico à esquerda com H1 grande
  (peso 650, tracking apertado) e sublinhado lima na palavra-chave,
  eyebrow mono com tick, fatos do mecanismo em mono (só números reais:
  selo aos 50, 5 mainnets, testnet ≈5, limites reais da API), cards
  com topo lima e raio menor, passos numerados 01/02/03 em mono
  vazado, listas em linhas hairline, CTA com borda esquerda lima.
  About, Trust (espiral gigante atrás do selo), Verify (cartão
  premium com sombra deslocada), Docs (sidebar em cartão, seções
  numeradas em mono, endpoints em barra mono), Privacy/Terms (só
  apresentação; conteúdo legal intacto), Spiral Pass público/privado/
  demo e 404 no mesmo sistema. Alvos de toque ≥44px reforçados.
- **Dashboard flagship** — sidebar refinada com hint por seção
  ("Seal & score", "Share your proof"…), estado ativo com barra lima,
  selo+score reais no rodapé da sidebar junto da carteira mascarada;
  H1 grande; Overview como objeto premium (anel de score maior, barra
  de limiar com marca nos 50, espiral gigante ao fundo, sombra
  deslocada); Spiral Pass desejável (preview inclinado, QR, passos
  1/2/3); Score com sinais numerados, badge de testnet e barras
  honestas; Developers com janela de código (barra GET mono), chaves
  e credencial em nível de produto; Security clara; estados
  vazio/erro/deslogado no mesmo padrão premium; mobile compacto com
  um painel por vez. Só dados reais, nenhuma métrica inventada.

## Correção mobile do hero /trust + auditoria (2026-12-16)

Captura do Dev no iPhone (~390px) mostrou na /trust: H1 cortado pela
barra fixa, espiral pequena sobreposta a uma espiral gigante numa área
enorme e vazia, fatos em mono apertados. Correções, mantendo a
linguagem do design novo:

- **/trust** — uma única espiral: saiu a espiral gigante de fundo
  (`trust-spiral`); fica só o selo com brilho radial suave, compacto no
  mobile (104px, sem `min-height` de palco). Fatos em mono com respiro
  (gap e margem maiores).
- **Todas as páginas** — padding superior mobile dos heros aumentado
  (`.page`/legal/hero da home/404: 2.9rem) para o título nunca ficar sob
  o header sticky; `scroll-margin-top` nos heros; line-height mobile
  dos H1 em 1.04 (leading apertado cortava ascendentes no iOS).
- **Home** — espiral de fundo do hero menor e mais discreta no
  mobile/tablet (≤92%/88% da largura, opacidade 0.10), sem competir
  com o Spiral Pass.
- **Dashboard** — espiral de fundo do Overview menor no mobile
  (200px, opacidade 0.08), sem cobrir o cartão.
- **404** — logo e padding menores no mobile; **Spiral Pass** — H1
  mobile no mesmo clamp das demais páginas.

Publicado: preview `dpl_3XvhvP3eHcucY5QTHAtGut1QLEkW` READY; produção
`dpl_DLnqas27mPvT3JwNr5NxwVmRSBSs` READY; rollback
`dpl_FDkWu3Y1kqoLzVWnYEa9cZAaq6WS`. Reteste: rotas 200, `/token` e
rota inexistente 404, health healthy, e2e dashboard 49/49, score
10/10, credencial 9/9, passe privado 404, typecheck/lint/build limpos.

## Correção mobile Security + overflow (2026-12-16)

Captura do Dev no iPhone, painel Security do dashboard: a grade de
fatos em 2 colunas estourava a largura (coluna da direita e texto
explicativo cortados) e o Pass ID longo aparecia grande em verde-lima,
quebrando em duas linhas. Causa: a grade herdava as colunas `1fr/1fr`
do cartão do passe e a trilha `1fr` do shell sem `minmax(0, …)`, então
o min-content do ID definia a largura. Correções em
`app/mobile-overflow.css` (importado depois do `globals.css`):

- **Security/Score** — fatos em coluna única no mobile (rótulo à
  esquerda, valor à direita), sem overflow nem texto cortado.
- **Pass ID discreto** — mono menor, mascarado início…fim, com botão
  Copy para o valor completo; ID e API intactos.
- **Auditoria dos demais painéis/páginas** — trilhas do shell, do
  Overview, dos fatos, dos sinais e do cartão público do passe com
  `minmax(0, 1fr)` e `min-width: 0`; barra de código dos Developers e
  linhas de chave com wrap; links longos do Spiral Pass quebram dentro
  do cartão. Sem mudar funcionalidade, rotas, APIs, segurança ou
  conteúdo legal.

Publicado: preview `dpl_7wBXygRMQZGsJHr2auA2kn9QVMLk` READY; produção
`dpl_BERuhDwjZZuX8qQHBrrR2z47hXfu` READY; rollback
`dpl_DLnqas27mPvT3JwNr5NxwVmRSBSs`. Reteste: rotas 200, `/token` e
rota inexistente 404, health healthy, e2e dashboard 49/49, score
10/10, credencial 9/9, passe privado 404, logout revogado,
typecheck/lint/build limpos, CSS novo confirmado servido em produção.

## Navegação mobile do dashboard + PWA instalável (2026-12-16)

Dev: "Sidebar em móbile não tá legal" e "pra versão móbile da pra
deixa ele tipo uma app?". A sidebar espremida no topo (pills roláveis
+ rodapé status/carteira/Sign Out quebrando) foi substituída, em
≤960px, por chrome de app próprio (`app/dashboard-mobile.css`):

- **Bottom tab bar fixa** com os 5 painéis — Overview, Pass, Score,
  Devs, Security — ícone + rótulo curto, ativo em verde-lima com pill,
  alvos de 56px, `env(safe-area-inset-bottom)` para o home indicator
  do iPhone e respiro inferior no conteúdo/footer para nada ficar
  atrás da barra. Escolhida em vez de abas no topo porque os painéis
  são destinos, não filtros: o polegar vive embaixo, os 5 ficam
  sempre visíveis e tocáveis (sem rolagem horizontal nem estado ativo
  escondido) e o topo fica livre para o painel.
- **Barra superior enxuta** fixa: logo Spiral ID, selo/score
  (✓ score/100 quando verificado), carteira mascarada (some <480px
  para não apertar; segue em Overview/Security) e Sign Out ≥44px.
  O header público some em `/dashboard` nesse tamanho — dois headers
  é ruído. Estados loading/erro/deslogado usam a mesma barra.
- Desktop intacto: sidebar refinada, um painel por vez, âncoras
  `/dashboard#score` etc. e voltar do navegador funcionando (hash).
- Header público mobile conferido: alvos de toque subiram para ≥44px
  (links, CTA, Sign Out), sem redesenhar o site.

**PWA instalável** (tela inicial, não app nativo de loja): manifest
completo (Spiral ID, `display: standalone`, preto/preto, ícones
192/512 `any` + maskable 192/512 gerados do logo, shortcuts
Dashboard/Verify), `start_url: /dashboard` — quem instala já usa, e
deslogado cai na entrada "Prove you're human" com Get Verified, sem
beco. iOS: apple-touch-icon 180, `apple-mobile-web-app-capable`,
status bar `black-translucent`, `viewport-fit=cover` para a safe
area valer. Service worker mínimo (`public/sw.js`, registrado só em
produção): cacheia **apenas** assets imutáveis com hash
(`/_next/static/*`) e ícones públicos; `/api/*`, sessão e HTML vão
sempre à rede e nunca são armazenados — sem risco de cachear dado de
usuário nem HTML com nonce CSP velho. Sem offline de página, de
propósito: o dashboard é pessoal e ao vivo.

Publicado: preview `dpl_9ZFkspETqePJ119EtfK45NCUfMi9` READY; produção
`dpl_GrHByaoP7NVNY9QPaBjjWQSBrTyi` READY; rollback
`dpl_BERuhDwjZZuX8qQHBrrR2z47hXfu`. Reteste: rotas 200, `/token` e
rota inexistente 404, health healthy, manifest/ícones/maskable/
apple-touch/`sw.js` 200 em produção (SW com `no-cache`), CSS da tab
bar confirmado servido, e2e dashboard 49/49, score 10/10, credencial
9/9, passe privado/desconhecido 404, logout revogado,
typecheck/lint/build limpos.

## Sino de notificações no dashboard (2026-12-16)

Dev: "Só falta o ícone de notificação lá em cima". Sino circular
44×44px preto/oliva/lima na barra superior mobile do dashboard
(antes do pill de score) e no topo desktop (`dash-head`, à direita
do H1). Header público sem sino de propósito: mobile já apertado e
o estado real da conta vive no dashboard — sino público exigiria
chamar a sessão pesada em toda página ou mostrar contagem falsa.

Painel (dropdown desktop ancorado ao sino; mobile folha sob a barra
superior, largura total com margens): itens **reais** derivados do
estado atual — selo ativo ou pontos que faltam para 50, passe
privado/sem handle/live, redes não lidas, chaves de API ativas,
sessão expirando em <48h — cada um levando ao painel certo
(âncoras existentes). Badge lima só com item real não lido; lido
fica em `localStorage` (`spiral-notifications-read-v1`, só IDs
derivados do estado, sem dado sensível), sincronizado entre os dois
sinos montados. Esc/toque fora fecham, foco e ARIA de diálogo.
Estado vazio honesto e rodapé "Live account status — no push
notifications yet": **push de verdade é próxima fase** (permissão
do aparelho + servidor); nenhum botão fingindo push.

Arquivos: `components/NotificationsBell.tsx`,
`app/notifications.css`, itens montados em `DashboardClient`.
Publicado: preview `dpl_Bxc34RrAkimANe1ELLtCnKrm5UmG` READY;
produção `dpl_GHnCdQnEXkP7EDuLestUNfHNoy3w` READY; rollback
`dpl_GrHByaoP7NVNY9QPaBjjWQSBrTyi`. Screenshots mobile 390px e
desktop (fechado/aberto) conferidos via harness com o CSS real —
sem overflow, painel dentro da tela nos dois tamanhos.

## Bot de Discord (2026-12-16)

Dev: "Faz o bot de Discord primeiro" — produto para comunidades
barrarem bot. Arquitetura simples e auditável: **interactions HTTP**
no próprio app (`POST /api/discord/interactions`, assinatura
Ed25519 do Discord verificada sobre timestamp+corpo) + REST do
Discord para o cargo; nenhum processo gateway. Comandos se
registram sozinhos quando o Discord pinga o endpoint (PUT
idempotente no PING), então salvar a URL no Developer Portal basta.

Fluxo: admin instala e roda `/setup` (cargo Verified Human +
score mínimo, padrão 50); membro roda `/verify`, recebe link
privado de uso único (12 chars, 15 min, guardado só como hash
SHA-256), assina a carteira em `/discord/link` (deslogado passa
por `/verify?next=` com allowlist, sem open redirect) e o cargo é
concedido automaticamente se o score atinge o limiar. `/check`
status, `/unlink` desvincula e remove o cargo, `/stats` (admin)
conta verificados do servidor. Respostas efêmeras: score nunca vai
para o canal. Permissão única: **Manage Roles**, nunca
Administrator; bot não lê mensagens.

Anti-Sybil: um Spiral Pass ↔ um Discord, imposto por unique
constraints (`v2_discord_links`), códigos de uso único com
expiração e hash, vínculo sozinho nunca concede cargo. Tabelas
aditivas `v2_discord_guilds/links/link_codes/grants`. Segredos só
por env (nomes: `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`,
`DISCORD_CLIENT_ID`); sem configuração o endpoint responde 503
honesto, `/api/discord/status` diz `configured: false` e a página
`/discord` mostra "Bot launching soon" sem link falso — o botão
"Add Spiral ID to Discord" só aparece com client id configurado.
Página `/discord` (3 passos, comandos, permissões, limites
honestos), seção nos Docs, link no footer e CTA na faixa de
comunidades da home. Testes locais `scripts/test-discord.ts`
(assinatura Ed25519 estilo Discord, códigos, limiar, permissões):
21/21. Falta só o Dev criar a aplicação no portal e colar os 3
valores nas env vars da Vercel.
Publicado: preview `dpl_DNjmJsdwN4nyk6vAQ5YZMDj4e4g1` READY;
produção `dpl_zY9JodY8epLs3q8VJ7CpMEGoYqJ2` READY; rollback
`dpl_GHnCdQnEXkP7EDuLestUNfHNoy3w` (sino). Reteste em produção:
rotas 200 (incl. `/discord` e `/discord/link`), `/token` 404,
health healthy, `/api/discord/status` `configured:false` sem link
falso, interactions sem configuração 503 honesto, e2e dashboard
49/49, score 10/10, credencial 9/9, testes do bot 21/21,
typecheck/lint/build limpos, screenshots mobile/desktop de
`/discord` e do sino conferidos.

Atualização (2026-12-16): aplicação "Spiral ID" criada no Discord
Developer Portal, bot existe (Public Bot ligado, nenhum Privileged
Gateway Intent). Application ID público `1582722872365948940`
embutido como padrão em `lib/discord.ts` (é público por natureza,
aparece em todo link de instalação; `DISCORD_CLIENT_ID` ainda pode
sobrescrever). Token e public key seguem só por env. Botão de
instalação só ativa quando `configured` (token+public key
presentes) — instalar antes disso daria um bot que não responde.
Conta do Discord verificada trocando o e-mail para o iCloud do
Dev: o e-mail de verificação nunca chegou em dev@spiralid.com
(caixa sem filtros/bloqueios, MX correto) — investigar entrega na
Hostinger se voltar a importar.
Publicado com Application ID padrão: preview
`dpl_5UW2uyoYV3rDH96w9LXZh1v5UEhk` READY; produção
`dpl_5UAnHcdmYouH7ssY5gT21W8EKjnS` READY; rollback
`dpl_zY9JodY8epLs3q8VJ7CpMEGoYqJ2`.

Atualização (2026-12-16): `DISCORD_PUBLIC_KEY` e
`DISCORD_BOT_TOKEN` salvos nas env vars da Vercel (Production +
Preview, valores nunca registrados) e produção republicada:
`dpl_Hd1Q9XwR4XiyWQx8ep579YkZSL46` READY (aliases spiralid.com e
www.spiralid.com); rollback
`dpl_5UAnHcdmYouH7ssY5gT21W8EKjnS`. Reteste:
`/api/discord/status` `configured: true` com installUrl
(permissions=268435456), `/api/health` healthy (banco/RPC/Redis
up), `/`, `/discord`, `/discord/link`, `/docs`, `/dashboard`,
`/trust`, `/verify` 200, `/token` 404, botão "Add Spiral ID to
Discord" ativo em `/discord` (sem "Bot launching soon"). Falta
definir a Interactions Endpoint URL
`https://www.spiralid.com/api/discord/interactions` no portal do
Discord para os comandos se registrarem, e o teste real
`/setup` + `/verify` num servidor. Nota operacional: redeploy
puro do deployment anterior falhou (`bun install` sem
package.json na raiz, entrypoint `.`); publicar inline com
arquivos sob `src/` + rootDirectory `src`.

## Bot Discord — correção defer (2026-12-16)
- Sintoma: /setup e /verify "O aplicativo não respondeu" (timeout 3s do Discord; cold start + DDL + DB).
- Correção: interactions respondem defer efêmero (type 5) imediato, trabalho em after(), edição via webhook @original. Pool com connectionTimeout 2s/query_timeout 5s. Log de assinatura rejeitada.
- Preview dpl_HS6B5YztLQCHMTTpiHGMqeiKWZ82 READY; produção dpl_GqYYFfxcCtDKzhoJuyUCzpuj634G READY; rollback dpl_Hd1Q9XwR4XiyWQx8ep579YkZSL46. Teste local assinado: ping type1, setup/verify defer em ~13ms.

Atualização (2026-12-16, debug bot): /setup e /verify retornavam "O aplicativo
não respondeu" mesmo com defer; logs de produção não mostravam assinatura
rejeitada nem followup — a resposta inicial não chegava a tempo no cold
start (imports pesados de DB/Redis na rota + proxy). Correção: rota de
interactions leve (lib/discord-light.ts só config+assinatura, handlers via
import dinâmico dentro de after(), maxDuration 30, proxy fora de /api/,
logs por estágio). Produção dpl_2ygyPHNDB6ZsfX2gSQ7Z3u5u4wab READY;
rollback dpl_GqYYFfxcCtDKzhoJuyUCzpuj634G. Reteste real no Discord pendente.

- 2026-12-16 debug bot: logs info nao retidos no Hobby (so stderr); estagios da rota de interactions migrados para console.error + log de chegada. Producao dpl_6LUpg3oCZPRahN4W8CegJfFGWchH READY, rollback dpl_2ygyPHNDB6ZsfX2gSQ7Z3u5u4wab. Aguardando reteste real /setup+/verify para ler logs.

- 2026-12-16 bot Discord: causa raiz do "aplicativo não respondeu" era
  `interactions_endpoint_url: null` na aplicação (salvamento no portal não
  persistiu; nenhum POST real chegava, só sondas). Corrigido via API do
  Discord server-side (PATCH /applications/@me com o token só no servidor,
  rota temporária de diagnóstico removida depois): endpoint
  https://www.spiralid.com/api/discord/interactions, ping validado nos logs
  13:20Z (sigLen 128, ping ok + sonda inválida rejeitada). Produção
  dpl_6McZJCW26eUSSo3FXUkrjgsqxM7m, rollback dpl_25ee4odErSZEvwdHYAijjeKAAbtH.
  globals.css dividido em globals.css + globals-part2.css (limite de upload).

- 2026-12-16: correção followup Discord publicada (produção dpl_5t2iNB7uXkHcqzZch5GZXZkakFWQ).

- 2026-12-16: página /pricing publicada (preços aprovados pelo Dev, mais baratos): Free (Pass+bot, até 100 verificados/mês), Community US$9/mês, Campaign US$29/campanha, Platform US$49/mês. Humano grátis, sem vender selo/score, CTA pago por e-mail dev@spiralid.com sem checkout falso. Preview dpl_BxamrwK7SNomvPqTsVU1xXeY3gre READY; produção dpl_6fyYRu2edg8JE7Ad2aQTxuoSEjpQ READY; rollback dpl_5t2iNB7uXkHcqzZch5GZXZkakFWQ.

- 2026-12-16: sistema de planos aplicado no código (sem cobrança ainda). `lib/plans.ts` + tabela aditiva `v2_guild_plans` (guild_id, plan, ends_at): Free 100 verificados/mês por servidor (mês civil UTC, re-verify não conta duas vezes), Community US$9/mês ilimitado + score customizado, Campaign US$29 com ends_at obrigatório (expirada volta a Free), Platform US$49/mês ilimitado + score customizado. Planos atribuídos só por Dev, à mão: `bun scripts/set-guild-plan.ts <guildId> <plan> [endsAt]` ou SQL equivalente — sem Stripe/checkout, sem self-service (admin de servidor não se promove). Enforçado no bot: `/verify` bloqueia acima do limite Free com mensagem clara (antes de emitir o link e antes de conceder o cargo; a rota `/api/discord/link` re-checa antes do grant), `/setup` com min_score != 50 em plano Free fixa 50 e avisa que custom precisa de Community+, `/stats` mostra plano e uso do mês. `/pricing` sem menção a bot de Telegram (não existe; FAQ honesta "Not yet") e Campaign sem "relatório automático" (contagem via /stats). Testes: test-discord 31/31, typecheck/lint/build limpos. Preview dpl_5h7MNfEHfA6QkjC87WDaZxDfb7oh READY; produção dpl_3JShajRvV4s1j5BhPddwACQ5VLGR READY; rollback dpl_6fyYRu2edg8JE7Ad2aQTxuoSEjpQ. Produção: health healthy, /api/discord/status configured:true, /pricing /discord /docs / 200, /token 404. Reteste real do limite no Discord pendente (precisa de servidor Free com 100 grants — não simulado em produção).

- 2026-12-16: checkout Stripe integrado (sem cobrar de verdade ainda). Catálogo live na conta Spiralid (acct_1CYoFmBDLJgwjfhR): Community prod_VozAo9pVrR4tOs / price_1UnLC2BDLJgwjfhR2rYE7rU3 ($9/mês), Campaign prod_VozAEdtcq8xouq / price_1UnLC2BDLJgwjfhRmV6DpbM5 ($29 único), Platform prod_VozAkyuUZqgaxU / price_1UnLC2BDLJgwjfhRG6wKw3Dr ($49/mês), tudo USD. Webhook we_1UnLDiBDLJgwjfhRB4ggfeAx -> /api/stripe/webhook (checkout.session.completed, customer.subscription.deleted); segredo só como env STRIPE_WEBHOOK_SECRET na Vercel (production+preview, sensitive; valor nunca registrado). Código: lib/stripe.ts (price IDs, links via env, verifyStripeSignature HMAC+tolerância 5min), app/api/stripe/webhook/route.ts (grava v2_stripe_orders, atribui plano se metadata trouxer guild_id; cancelamento de assinatura volta guild a Free), app/api/stripe/claim/route.ts (buyer ativa com server ID + email do checkout; Campaign = 30 dias do pagamento), /pricing/success (claim form) e /pricing/cancelled. Botões da /pricing usam STRIPE_PAYMENT_LINK_<PLAN> quando existir, senão mailto — e hoje caem no mailto, porque os links ainda não existem (ver bloqueio abaixo). FAQ honesta sobre Pix. Testes: test-stripe 13/13, test-discord 31/31, typecheck/lint/build limpos. Preview dpl_B7yb4du9LZaqANuBxzxLRDo1F1k9 READY; produção dpl_98Zd9xsiFJAJLDQYvAgmfGup6nEv READY; rollback dpl_3JShajRvV4s1j5BhPddwACQ5VLGR. Produção: health healthy, /api/discord/status configured:true, /pricing /pricing/success /pricing/cancelled 200, /token 404; webhook sem assinatura -> 401, claim sem Origin -> 403, evento assinado de teste -> 200 received:true.

- 2026-12-16: checkout Stripe AO VIVO. Conta Spiralid verificada e aprovada (charges_enabled=true, payouts_enabled=true, requirements vazios; card/pix/boleto ativos). 3 Payment Links live em USD, só cartão (Pix recusado pela Stripe em USD — só funciona em BRL): Community plink_1UnQ6MBDLJgwjfhRdO1X8JtV, Campaign plink_1UnQ6SBDLJgwjfhRh49N8wB9, Platform plink_1UnQ6VBDLJgwjfhRQEDiFCUD; URLs em STRIPE_PAYMENT_LINK_<PLAN> na Vercel (production+preview). Comentário desatualizado em lib/stripe.ts corrigido. Preview dpl_Fs9MHJdDsMbRZG9B78Bh1XKUPvG9 READY (3 links conferidos no HTML da /pricing + health healthy); produção dpl_4yg3sz2yWTkqTkW7fvcRkiiUzQxx READY; rollback dpl_98Zd9xsiFJAJLDQYvAgmfGup6nEv. Produção: health healthy, /pricing com os 3 links buy.stripe.com, rotas 200, /token 404, discord configured:true, 3 páginas de checkout 200 (nenhum pagamento real feito/testado).

- BLOQUEIO RESOLVIDO (2026-12-16): conta Stripe verificada e aprovada — charges_enabled=true, payouts_enabled=true, requirements vazios, capacidades card/pix/boleto ativas. Payment Links criados e botões da /pricing ligados (ver entrada acima). Pix: só funciona em BRL; preços são USD, então o checkout em USD mostra só cartão — decisão de Dev, valores em reais não inventados.

## Subdomínios (2026-12-16, noite)

Dev aprovou app/docs/support/api/status (não um por página — pass./
score./pricing. etc. não existem, de propósito: cada um seria outra
configuração, certificado e superfície de login sem benefício).

- **app.spiralid.com** — raiz É o dashboard (rewrite interno para
  /dashboard, URL limpa sem `/`); **docs.** → /docs; **support.** →
  /support; **status.** → /status (página nova, lê /api/health ao
  vivo, atualiza a cada 30s); **api.** → só a API pública em /api/*
  (a raiz redireciona para www /docs#api-reference).
- **Escopo fechado (pedido do Dev)**: cada subdomínio serve SÓ a sua
  rota. Qualquer outra página nele redireciona 308 para o mesmo
  caminho em www.spiralid.com — nenhuma página vaza para outro
  subdomínio. O caminho canônico no subdomínio redireciona para a
  raiz (ex.: app.spiralid.com/dashboard → app.spiralid.com/).
  Exceções same-origin: /manifest.webmanifest e /sw.js continuam
  servidos no próprio host (PWA/service worker exigem mesma origem).
  /api/* nunca passa pelo proxy (matcher exclui), então a API
  funciona em todos os hosts.
- **Sessão compartilhada**: o cookie `spiral-session` é scoped para
  `.spiralid.com` em hosts spiralid.com (host-only em localhost e
  previews *.vercel.app, onde um domínio .spiralid.com derrubaria o
  cookie). Um sign-in vale nos dois domínios; sessões antigas
  host-only passam a valer no próximo sign-in, e o logout limpa as
  duas variantes do cookie. CSRF continua exigindo Origin igual ao
  host da requisição.
- **Domínios**: os 5 adicionados no projeto code-id na Vercel e já
  verificados (nenhum DNS extra — o domínio já aponta para a Vercel).
  /support e /status criados (compactos, design novo), links no
  header (Support), footer (Support, Status) e sitemap.
- **Deploy**: script `scripts/deploy-vercel.py` (upload por SHA1 +
  create_deployment, rootDirectory "src" via projectSettings — sem
  isso o build falha com `bun install` sem package.json; preview
  dpl_5fdjtPctSGjtcEuCLcFCsEuhrtp9 foi esse erro). bun.lock omitido
  de propósito, brand/ fora do payload.

- **Escopo fechado por subdomínio (2026-12-16, noite)**: cada
  subdomínio serve SÓ a sua rota — qualquer outra página nele
  redireciona 308 para o mesmo caminho em www.spiralid.com
  (api.* não tem página: a raiz vai para www /docs#api-reference).
  /manifest.webmanifest e /sw.js seguem same-origin. Produção
  dpl_BwxMxBcCE8ZJW6dThwfKrS67xyxf READY (preview
  dpl_7EJZ9yqAsQev6joHDZg7j6pKnFHD READY antes); rollback
  dpl_DXGbSr7DY47fh1bpb5YtCfXxtHFn (produção anterior, sem o
  bloqueio). Verificado em produção: os 5 subdomínios com título
  certo, fora do escopo 308 para www, api /api/health e
  /api/verify/demo 200, www /, /dashboard, /pricing, /support,
  /status, /api/health, /api/discord/status 200, /token 404,
  health healthy, testes bot 31/31 e Stripe 13/13.

- **Links para os subdomínios (2026-12-16, noite)**: `lib/subdomains.ts`
  (APP/DOCS/SUPPORT/STATUS/API_URL) — todos os links internos para
  Docs/Support/Status/Dashboard/API apontam para o subdomínio certo
  (header, footer, home, about, trust, discord, docs, support,
  status, pass, DashboardClient, PassCard, PassPageView,
  DiscordLink); canonical/OG de docs/support/status e o sitemap usam
  o host do subdomínio; exemplos de código da API usam
  api.spiralid.com/api/verify. VerifyFlow: `?return=app` (allowlist,
  sem open redirect) volta para app.spiralid.com quando a verificação
  começa no app — os botões "Get Verified" do dashboard carregam o
  parâmetro quando estão no app; sem ele, o pós-verify fica no
  /dashboard do host atual. Produção dpl_2iFbcaukmMmkrDffEYxMoBwbidmd
  READY (preview dpl_EoJiR6E5BaUynxEjHcQux4BNxxtH); rollback
  dpl_BwxMxBcCE8ZJW6dThwfKrS67xyxf. Verificado ao vivo: home sem
  nenhum href relativo para /docs|/support|/status|/dashboard,
  escopo 308 intacto, health healthy.
- **Auditoria — copy corrigida (2026-12-16, noite, mesma produção)**:
  /pricing sem "checkout ainda sendo ligado" e sem "por e-mail";
  Platform CTA "Talk to Us" → "Start Platform" (checkout Stripe);
  FAQ Pix corrigida (capacidade Pix ativa na conta, só não se aplica
  a preços em USD); /discord diz que no Free o score mínimo é fixo
  em 50 e customizado só nos pagos.

- **Rotação de SESSION_SECRET + ZK real (2026-12-17)**: SESSION_SECRET antigo (pré-reconstrução) rotacionado via Vercel (Production+Preview+Development); sessões antigas caem. Produção `dpl_6dj3m9agx3sVEeovPf1C7ka15KAZ` READY. `SPIRAL_ID_SECRET` (fallback legado) não rotacionado via API (3 tentativas sem erro claro) — passo manual no painel da Vercel. ZK real: Groth16, circuito `circuits/spiral-human.circom`, `POST /api/zk/commitment`, `POST /api/zk/verify`, `/.well-known/zk-vkey.json`, prova no navegador no painel Developers; testes 11/11. Ver `ZK-DESIGN.md` e `SECURITY.md` (caveat: cerimônia local de um operador).
- **Pendências preparadas, não concluídas (2026-12-17)**: revisão jurídica interna em `LEGAL-REVIEW-2026-12-17.md` + rascunhos em `spiral-id-v2-internal-notes/legal/` (precisam de advogado); escopo de auditoria/bug bounty em `SECURITY-AUDIT-SCOPE.md` (nada contratado); limpeza de teste em `scripts/cleanup-test-rows.sql` (só expirados; sem acesso ao banco daqui).

- **ZK verify — correção serverless (2026-12-17)**: o primeiro deploy do ZK travava `POST /api/zk/verify` com prova válida até o timeout de 300s da Vercel (snarkjs multi-thread + web workers não funcionam em serverless). `lib/zk.ts` agora verifica Groth16 direto no ffjavascript single-thread (mesma matemática, testes 11/11, ~50–190ms). Produção `dpl_3Xwyqwab9r1wLLmwbVPQdyVo1uf4` READY, verify ao vivo conferido (COMMITMENT_NOT_REGISTERED / INVALID_PROOF corretos). Artefatos wasm/zkey agora vão em chunks de 64KB remontados no build (`prebuild`). Fluxo completo (registro → prova → verify → replay) ainda depende de sessão de carteira real.
- **SPIRAL_ID_SECRET neutralizado + redeploy (2026-12-17)**: `lib/session.ts` não aceita mais o fallback legado — sessões só com `SESSION_SECRET` (já rotacionado); o valor antigo segue só como candidato de descriptografia/verificação de artefatos pré-rebuild em `lib/crypto.ts`, `lib/api-keys.ts`, `lib/credential.ts`. Rotação via API é impossível (sem permissão de env vars no conector Vercel); para terminar, apagar a env var no painel da Vercel e redeployar. Produção `dpl_CK9gFe7vrizXqFnuydiwWkU8g9co` READY; ZK ao vivo re-conferido 8/8 (`test-zk-live.ts`), log Discord `signature rejected` agora `console.info`.
- **Verify sempre aterrissa no app (2026-12-17)**: Dev assinou e ficou na tela "Prove you're human" com Get Verified — o dashboard deslogado mostra exatamente isso. Diagnóstico: a assinatura tinha verificado no servidor (nonce consumido; probe com assinatura inválida devolveu NONCE_REQUIRED) e o fluxo do servidor foi reproduzido com carteira descartável (nonce 200, verify 200 + cookie `spiral-session` Domain=.spiralid.com, aceito em app. e www.), mas o VerifyFlow mandava para www/dashboard (endereço antigo) via router.push. Correção: VerifyFlow agora sempre faz `window.location.assign(APP_URL)` após verificar (navegação completa, que lê o cookie recém-criado; só o fluxo Discord mantém seu nextPath) e `proxy.ts` redireciona www.spiralid.com/dashboard → https://app.spiralid.com/ (308; localhost/previews sem app não redirecionam). Testado localmente (www/dashboard 308→app, app/ 200, localhost/dashboard 200, /verify 200) e ao vivo. Preview dpl_J4XX1wLGFsYWsEyXuMb5hVJzcN24 READY → produção dpl_FV7ZFZ5Wai5ACXesXvJ6cMbGx7sf READY (rollback dpl_CK9gFe7vrizXqFnuydiwWkU8g9co); typecheck/lint limpos; verify ao vivo com carteira descartável 200 + sessão. Ressalva: o hash /dashboard#seção não sobrevive ao redirect (o hash não vai ao servidor) — link ancorado cai no overview do app.
- **Persistência de sessão / auto-login (2026-12-17)**: Dev entrava sempre com a mesma carteira e o site pedia para verificar de novo. Causas: (1) home (`/`) e `/verify` nunca checavam a sessão — o VerifyFlow sempre exigia conectar + assinar, mesmo com cookie válido de 7 dias; as únicas superfícies que liam a sessão eram o Header e o DashboardClient. (2) A rotação do SESSION_SECRET em 2026-12-17 invalidou todas as sessões anteriores (evento único, esperado). (3) No iPhone, verificar dentro do navegador do MetaMask cria a sessão num webview com cookie jar separado do Safari/PWA — nada no servidor une esses jars; a mitigação é o auto-login quando a sessão existe naquele navegador. Correção: `/verify` agora redireciona no servidor para o dashboard (ou o `nextPath` do Discord) quando já há sessão válida, sem pedir assinatura; a home mostra "Open Dashboard" em vez de "Get Verified" para quem está logado; sessão estendida de 7 para 30 dias (`lib/session.ts` + `SESSION_DAYS` no DashboardClient + Privacy). Service worker auditado: nunca guarda HTML/API/sessão. Testado localmente (verify sem sessão 200, com sessão 307→app, com sessão+next 307→discord/link, home com sessão "Open Dashboard", sem sessão "Get Verified", /api/auth/me com sessão OK) e publicado: preview dpl_4Q7SSzPmgSyFamMXjAijfcNekCLm READY → produção dpl_2RxeTzbrUsJBT6jyACM8Qw9rrkd2 READY (rollback dpl_FV7ZFZ5Wai5ACXesXvJ6cMbGx7sf); typecheck/lint/build limpos; testes discord 31/31, stripe 13/13, zk 11/11. Ao vivo: health healthy, /verify 200, www/dashboard 308→app, app/ 200, discord configured:true, 3 links Stripe na /pricing. Ressalva: sessões criadas antes desta publicação ainda duram 7 dias (o JWT carrega a expiração); as novas duram 30 dias. O redirect com sessão real de produção só o Dev pode testar — ele precisa entrar no mesmo navegador onde verificou (Safari/PWA, não o webview do MetaMask) e abrir /verify ou a home.
- **Verificação sem carteira — caminho social (2026-12-17, NÃO PUBLICADO)**: Dev decidiu ter as duas opções (carteira + sem carteira, ex. gamers) e reforçou: segurança acima de facilidade. Desenho endurecido, ver `SOCIAL-VERIFY.md`. Sinais SÓ verificáveis via API do Discord: idade da conta (snowflake), tempo no servidor + cargos + boost (um fetch REST do membro). Selo separado **Community Verified**, teto 40, nunca 50/Verified Human; selo exige ≥28 pts E ≥3 grupos independentes E conta ≥180 dias E servidor ≥60 dias — conta velha sozinha (12) e conta velha + servidor antigo (24 pts, 2 grupos) não selam; conta nova nunca sela (máx 19); gamer típico (1 ano, 100d no servidor, 2 cargos contados) sela com 28. Uso permitido só baixo valor (<US$ 10/conta: acesso a canal, sorteio pequeno); proibido para airdrop/voto/campanha/whitelist. Sinais descartados (não verificáveis ou falsificáveis em segundos): avatar/nome, Nitro via user, e-mail/telefone, mensagens (bot não lê), contas ligadas X/Telegram (só via OAuth, fase 2, 0 pts até lá). **MAC: impossível na web** — navegador nunca expõe MAC; equivalente real implementado: rate limit/velocidade por IP (3/dia, 2/hora, só conclusões) + fingerprint de navegador (SHA-256, sinal fraco) + detecção de onda por guild (10/hora, 50/dia), com ressalvas de CGNAT/VPN documentadas; bloqueado pode sempre verificar com carteira. 1 Discord = 1 identidade (carteira ou social, checado nos dois sentidos); guild opt-in `/setup social:true` (padrão off); re-verificação a cada 30 dias com recompute ao vivo — leitura completa pode BAIXAR o score e remover cargo/grant, parcial baixa só após 7 dias sem leitura completa (last_complete_at); cargos contam só não-gerenciados exceto o cargo Verified Human (a API do Discord não distingue cargo ganho de reaction role — por isso o teto é 4); Free cap conta grants sociais. Social não tem sessão web/dashboard/API keys/ZK — o caminho com carteira não foi tocado (testes discord 31/31, score 10/10, stripe 13/13, zk 11/11, social 76/76, build limpo). Testado localmente (rotas 200, link social sem config 503 honesto); **PUBLICADO 2026-12-17**: preview dpl_AWTZNjbdCRkGp9guqcjGiCVgPfPw READY → produção dpl_cHJ1DVUvJfbfQij1kNxZimici2eW READY (rollback dpl_2RxeTzbrUsJBT6jyACM8Qw9rrkd2, todos os aliases). Ao vivo: health healthy, /api/discord/status configured:true, /verify e /discord 200 com copy social ("Verify without a Wallet", "Community Verified"), /discord/link 200, interactions sem assinatura 401, API demo intacta (wallet). Falta: confirmar no Discord que o /setup re-registrado mostra a opção `social` (o re-registro acontece no próximo PING do Discord ao endpoint — não dá para forçar daqui; se a opção não aparecer ao digitar /setup, re-salvar a URL do interactions endpoint no Developer Portal dispara o PING), teste real com conta Discord de verdade, e Dev habilitar social no servidor oficial quando quiser (segue off por padrão). Detalhe: o build estava quebrado por `scripts/test-zk-full-tmp.ts` (scratch de outro agente, 2 erros de tipo) — corrigida só a tipagem, sem mexer na lógica.

- **Instalar o bot abre o app do Discord no celular (2026-12-17)**: Dev pediu que, ao escolher o plano Free / instalar o bot pelo celular, abrisse o app do Discord instalado em vez do navegador, com verificação automática. Limite honesto: nenhum site consegue *detectar* se um app está instalado — o navegador não expõe isso — então é tentativa + fallback, não detecção. Implementado em `lib/discord-deep-link.ts` + `components/DiscordInstallButton.tsx` (usado nos dois botões de instalar da `/discord`): no Android, URL `intent://` com `package=com.discord` e `browser_fallback_url` (o Chrome abre o app se instalado e cai no https sozinho se não); no iOS, navega para `discord://oauth2/authorize?…` (mesmo path/query do OAuth https) e, se a página não for escondida/blurred (sinal de que o app abriu), um timer de 1,8s carrega o https no navegador; no desktop, o link https normal em nova aba. O href continua sendo o https, então sem JS, long-press e copiar link seguem funcionando; URLs fora de discord.com/oauth2 são rejeitadas. Testes: `scripts/test-discord-deep-link.ts` 8/8, typecheck/lint limpos, build limpo, discord 31/31, social 76/76. Smoke local com UA de iPhone e config dummy (a config real do Discord não existe localmente): `/discord` 200 com botão e nota "opens the Discord app if it's installed". Publicado: produção `dpl_3gGhTW2HWXRAobAJkVzX1bLJUahJ` READY (rollback `dpl_cHJ1DVUvJfbfQij1kNxZimici2eW`, todos os aliases). Ao vivo: `/discord` 200 com botão e nota, `/api/health` healthy, `/api/discord/status` configured:true, app/ 200. Ressalva: o clique real no iPhone (app instalado vs. não instalado) só o Dev pode testar — nenhum agente aqui tem navegador de iPhone; o comportamento de fallback depende do iOS (iOS recente ignora scheme não tratado em silêncio, sem erro).
- **CORREÇÃO URGENTE — deep link quebrou o Safari no iPhone (2026-12-17 ~10:52)**: Dev tocou "Add Spiral ID to Discord" no Safari e viu "O Safari não pode abrir a página porque o endereço é inválido". Causa: o botão navegava para `discord://oauth2/authorize?…` via `window.location.href`, e o Safari mostrou o erro em vez de ignorar o scheme em silêncio — o timer de fallback de 1,8s nunca salvou, porque o diálogo de erro aparece antes. A premissa "iOS recente ignora scheme não tratado" estava errada para esse fluxo. Correção: **no iOS, NENHUMA navegação para `discord://`** — o botão segue o link https normal (`https://discord.com/oauth2/authorize?…`), que é o Universal Link do Discord: o iOS abre o app sozinho se instalado e carrega o OAuth no Safari se não. `buildDiscordDeepLink` removido; `shouldInterceptInstallClick()` só intercepta Android (`intent://`, cujo fallback é do próprio Chrome, não de timer JS); iOS/desktop seguem o href. Testes: `test-discord-deep-link.ts` 11/11 (inclui regressão "iOS NÃO é interceptado"), discord 31/31, social 76/76, typecheck/lint/build limpos. **Publicado: produção `dpl_3kdc2SdrXtWxraEQ2gJrfSdi2cGB` READY (rollback `dpl_3gGhTW2HWXRAobAJkVzX1bLJUahJ`, todos os aliases; preview de validação `dpl_B7JCiZQAekXyrFiuNDGxvxEhADWP` READY). Ao vivo: `/discord` 200 com o botão e href https puro (0 ocorrências de `discord://` no HTML servido), `/api/health` healthy, `/api/discord/status` configured:true, app/ 200.** Dev testa de novo no iPhone: abrir `spiralid.com/discord` no Safari e tocar "Add Spiral ID to Discord" — com o app instalado deve abrir o app (Universal Link); sem o app, cai no OAuth no navegador, sem erro de "endereço inválido".
- **Página de caso de uso — giveaway (2026-12-18, PUBLICADA)**: Dev perguntou o que mais falta no site e qual é a principal — a resposta foi a página de caso de uso, para o admin de giveaway/torneio se ver ali em 10 segundos. Preparada `app/giveaway/page.tsx` (mesmo padrão visual da `/discord`: hero, 3 passos, duas formas de provar, limites honestos, FAQ, CTA final) + entrada no sitemap. Copy em inglês, sem métricas ou depoimentos inventados (nenhum depoimento real existe ainda — só entra quando um admin testar e aprovar). Typecheck/lint/build limpos; `/giveaway` 200 local com copy conferida e 0 ocorrências de `discord://`. **Publicada em produção 2026-12-18 ~06:44 -03 com o pacote do roadmap (`dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`, 200 conferido ao vivo). Segue FORA do sitemap — incluir no sitemap é decisão pendente do Dev.**
