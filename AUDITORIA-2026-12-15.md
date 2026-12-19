# Auditoria completa — Spiral ID (2026-12-15)

Pedido do Dev: "Faça uma auditoria completa no site" + "Corrigir".
Método: testes reais em produção (curl/fetch, carteiras descartáveis sem
fundos) + leitura de código. Produção auditada:
`dpl_3ehQWFopUE8SHobQ5kX7qWbrXKdi`. Correções publicadas em preview →
produção (IDs no fim), com reteste em produção.

## Resultado geral

- **Crítico: 0. Alto: 1** (claim de ZK nos Docs — corrigido).
- Nenhum link quebrado, nenhum resíduo da fase antiga (token/SPID/faucet/
  burn/SDK/Web3 identity) nas páginas, nome "Spiral ID" consistente,
  site 100% em inglês, `legal@`/`privacy@spiralid.com` nos lugares certos,
  rodapé "© 2026 Spiral ID" em todas as páginas.
- Segurança: login por assinatura, replay, assinante errado, passe privado
  404, score forjado ignorado, chaves de API (criar/usar/revogar/401/
  isolamento/teto de 10), rate limit 60/min confirmado com 429 na 61ª
  requisição — tudo passou nos testes reais.

## Corrigido e publicado

### Conteúdo e consistência
1. **Docs prometiam ZK além do implementado** — "Zero-knowledge proof
   integration is available as part of the verification stack" virou texto
   honesto: o score é sinal de atividade no servidor, não prova ZK por si;
   ZK faz parte do design e será documentado onde se aplicar (igual ao
   /trust).
2. **Score por carteira documentado** — Docs agora explicam que
   `/api/verify/<carteira>` lê dado público on-chain (funciona mesmo com
   passe privado) e que lookup por id/handle/código só retorna passe
   público.
3. **H1 do /verify** ganhou o ponto final: "Prove you're human."
4. **Link dos Docs** para chaves de API agora aponta `/dashboard#developers`.

### SEO/social
5. **Canonical + Open Graph/Twitter próprios** em home, /verify, /docs,
   /trust, /about, /privacy e /terms (antes todas herdavam o card da home).
   Imagem OG absoluta e versionada (`og.png?v=2`) mantida em todas.
6. **Sitemap** trocou `/pass/demo` pelo canônico `/@demo`; **redirect 308**
   de `/pass/demo` → `/@demo` e todos os links internos do demo apontam
   para `/@demo`.
7. **404 com título próprio** "Page not found — Spiral ID" (antes herdava o
   título da home).

### Acessibilidade e mobile
8. **Dashboard com `<h1>` no estado de loading** (antes 0 h1 no SSR).
9. **Hierarquia de títulos**: títulos de coluna do footer e da sidebar dos
   Docs deixaram de ser `<h4>` (viraram texto estilizado).
10. **Tabs dos Docs (DevTabs)** com padrão ARIA completo: `tabpanel`,
    `aria-controls`/`id`, roving tabindex e navegação por setas/Home/End.
11. **Âncora `#pass`** aceita no dashboard (alias de `#spiral-pass`).
12. **Foco move para o painel** ao trocar de seção no dashboard; painéis
    com `aria-labelledby` para o título da seção.
13. **Label visível** "Key name" no formulário de chave de API.
14. **Alvos de toque maiores**: links de nav/footer com padding vertical,
    tabs e botão Copy dos Docs com altura mínima de 44px.
15. **Contraste do placeholder** subiu de 4,18:1 para ~7,8:1 (AA).

### Performance/headers
16. **Cache de imagens de marca**: `/og.png` (versionada) com
    `max-age=31536000, immutable`; logo/favicon/ícones com 7 dias +
    stale-while-revalidate (antes `max-age=0`).
17. **`/api/health` com `Cache-Control: no-store`** (antes `public`).

### Segurança/API
18. **Logout agora revoga a sessão no servidor** — token ganha `jti` e o
    logout grava o hash numa denylist aditiva (`v2_revoked_sessions`);
    reusar o cookie antigo após logout retorna sessão nula. Tokens antigos
    sem `jti` seguem válidos até expirar (máx. 7 dias).
19. **CSRF exige Origin** — POST sensível sem header `Origin` agora é 403
    (antes era aceito; navegador sempre envia Origin em POST).
20. **Payload > 16 KB retorna 413** `PAYLOAD_TOO_LARGE` (antes 400).
21. **Passe demo sinalizado na API** — `GET /api/verify/demo` inclui
    `"demo": true`; exemplo de resposta nos Docs/DevTabs atualizado.
22. **Headers `RateLimit-Limit/Remaining/Reset`** nas respostas da API
    pública e `Retry-After` no 429, para integradores se autorregularem.

## Confirmado OK (evidência)

- Rotas: `/`, `/verify`, `/dashboard`, `/docs`, `/trust`, `/about`,
  `/privacy`, `/terms`, `/p/demo`, `/@demo` → 200 com título de aba
  próprio; inexistente e antigas (`/token`, `/id`, `/access`,
  `/spiral-id`) → 404; apex → 308 para www.
- Links internos todos 200; externos (GitHub da org, X) 200; âncoras dos
  Docs e `#main` existem.
- Headers em página e API: CSP, HSTS (2 anos, preload), nosniff,
  frame-ancestors 'none' + X-Frame-Options DENY, Referrer-Policy,
  Permissions-Policy; sem X-Powered-By.
- Auth: nonce de uso único, replay rejeitado, assinante errado 401, nonce
  sobrescrito 401, cookie adulterado → sessão nula, cookie
  HttpOnly/Secure/SameSite=Lax.
- Passe privado → 404 em página (/@handle, /p/código, /pass/id), API,
  badge e OG do handle. OG de código privado/inexistente retorna imagem
  genérica idêntica nos dois casos (sem score/handle) — decisão deliberada
  para não virar oráculo de existência.
- Score forjado pelo cliente ignorado; chaves de API com hash HMAC,
  exibição única, isolamento entre carteiras, revogação imediata → 401,
  teto de 10 ativas; handles reservados rejeitados; SQL parametrizado;
  escape XML no badge; sem fallback fraco de segredo em produção.
- Acessibilidade: foco visível lima, skip-link, contraste forte do texto,
  inputs sem zoom no iOS, alt text correto, reduced-motion respeitado,
  sem rolagem lateral de página.
- Build: typecheck, lint e build limpos. Versões: next 16.5.1,
  react 19.3.1, viem 2.58.13, jose 6.3.1, pg 8.23.1, zod 4.6.7.
  `bun audit` segue bloqueado pelo registry (403) — auditoria de
  dependências não concluída por esse caminho.

## Pendente de decisão do Dev

1. **Revisão jurídica** de Privacy/Terms (datas "December 2026" sem dia).
2. **ZK real** — próxima fase; hoje o score é sinal de atividade.
3. **KMS/HSM + chave de criptografia dedicada e rotação**; hoje sessão,
   pepper de API key e criptografia de campo aceitam a mesma cadeia de
   fallback de segredo (mitigado por HKDF com info distinto).
4. **Redis/store compartilhado** para rate limit global (hoje em memória
   por instância serverless; limite efetivo multiplica por instância).
5. **TLS do banco com verificação de certificado** (`rejectUnauthorized:
   false` hoje) — precisa da CA do provedor.
6. **CSP sem `'unsafe-inline'`** — exige nonce via middleware; e restringir
   `connect-src`/`img-src` (hoje `https:` amplo). Mudança maior, com risco
   de quebrar carteira/RPC se feita às pressas.
7. **Peso de JS da home** (~604 KB sem compressão) — auditar bundle e
   lazy-load do que não é do primeiro paint.
8. **Rotação dos segredos** dos `.env` do deployment antigo.
9. **Limpeza de banco** — tabelas antigas preservadas para rollback;
   linhas privadas de carteiras de teste (sem passe público nem chave
   ativa) só saem com decisão explícita.
10. **Manifest PWA** — ícones 192/512 existem, falta o manifest (opcional).
11. **API pública devolve o id longo do passe** mesmo consultando por
    handle/código (documentado nos Docs; remover é mudança de contrato).

## Publicação das correções

- Preview: `dpl_H9oSLtvUd3fVddUtWiwJxCCAwbCB` READY (URL de preview atrás
  de SSO da Vercel; gate foi build READY + build local idêntico).
- Produção: `dpl_tzqmVz7W9nFXJMS6xYjuzU7NDyvP` READY, aliases
  `spiralid.com` e `www.spiralid.com` (rollback
  `dpl_3ehQWFopUE8SHobQ5kX7qWbrXKdi`).
- Reteste em produção: 10 rotas principais 200; `/pass/demo` 308 →
  `/@demo`; 404 com título próprio; canonical/OG próprios nos Docs e sem
  a frase antiga de ZK; `/api/health` healthy com `no-store`;
  `/api/verify/demo` com `"demo": true` e headers `RateLimit-*`;
  cache immutable na OG; sitemap com `/@demo`; e2e do dashboard
  **43/43** (inclui CSRF sem Origin 403, payload 413, token revogado após
  logout); testes de score **10/10**. Carteiras de teste deixadas
  privadas, sem handle, chaves revogadas.
