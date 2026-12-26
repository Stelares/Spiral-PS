# Spiral Trust Engine — Fase 1 (V2 em paralelo, NÃO ativa)

Documento de referência: `~/workspace/user/files/SpiralID_Roadmap_Melhorias.md`
Status: **V2 validado em paralelo em dados reais em 2026-12-18 (18/18 checks) — NÃO ativado. Produção publicada em 2026-12-18 (`dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`) continua 100% V1: V2 não é importado por nenhuma rota, API, bot ou passe.**
Versão do motor: **`trust-engine-v2.1`** (`TRUST_ENGINE_VERSION`, `lib/trust-engine.ts`) — v2.1 desde 2026-12-21 (sinal de saldo nativo no Sybil; ver seção final). Pesos 40/30/30 intactos.

## O que já existe (inventário V1)

| Peça | Onde | Estado |
|---|---|---|
| Score carteira 0–100, selo Verified Human aos 50 | `lib/score.ts` | Ao vivo; RPCs públicos, teto por rede, retorno decrescente, bônus multi-rede, cache 60s, parcial nunca baixa score armazenado |
| Score social 0–40, selo Community Verified aos 28 | `lib/social.ts` | Ao vivo; opt-in por servidor, 30 dias, pisos 180d conta / 60d servidor, ≥3 grupos |
| Credencial Ed25519, divulgação seletiva, JWKS | `lib/credential.ts` | Ao vivo; banda de score, pseudônimo por audiência, TTL 30d |
| Prova ZK Groth16, nullifier por contexto | `lib/zk.ts`, `circuits/` | Ao vivo; verificação single-thread; cerimônia multi-party pendente |
| Spiral Pass, handle, short code, visibilidade opt-in | `lib/pass.ts` | Ao vivo; privado = 404 |
| API pública `/api/verify/...` | `app/api/verify/[id]/route.ts` | Ao vivo; 60/min sem chave, 600/min com chave |
| Bot Discord `/verify`, `/setup`, `/stats` | `lib/discord.ts` | Ao vivo; Free 100/mês, score fixo 50 no Free |
| Página `/giveaway` | `app/giveaway/page.tsx` | **Publicada em produção 2026-12-18 ~06:44 -03** (`dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`, 200 ao vivo); segue FORA do sitemap — inclusão no sitemap aguarda decisão do Dev |

## O que foi criado nesta fase (separado, para revisão)

- `lib/trust-engine.ts` — **puro, sem rede, sem DB, sem UI.** Recebe um `HumanityResult` e/ou `SocialScore` já calculados e devolve 3 dimensões + compósito, sempre ao lado do legado. V2 adiciona o sinal opcional de idade da carteira (ver abaixo).
- `scripts/test-trust-engine.ts` — 67 checagens unitárias puras (20 originais + 47 novas, incluindo idade, determinismo e casos adversariais).
- Este documento.

Nenhum arquivo V1 foi alterado. Nenhuma rota, selo, API, plano ou texto público muda.

## As 3 dimensões (v2)

Pesos do compósito (só para comparação): Reputation 40%, Trust 30%, Sybil Resistance 30%.
Os pesos da tabela do roadmap (blockchain 25%, comportamento 20%, idade 15%, Sybil 15%, credenciais 15%, comportamental 10%) são **hipótese inicial, não fórmula validada** — ainda não há dados de credenciais externas opcionais nem de comportamento de baixo impacto no sistema atual, por isso a v2 usa só os sinais que já existem, com pesos explícitos no código.

- **Reputation (0–100):** histórico sustentado. Carteira: pontos Ethereum + breadth + saldo + redes ativas + idade da carteira (até +15). Social: pontos/40 escalados, com teto visível — e o **compósito social é limitado a 40**, para nunca ultrapassar um passe de carteira verificado.
- **Trust (0–100):** completude e consistência da evidência. Leitura completa de nada = 0 (um erro corrigido nos testes: a primeira versão dava 21 ao wallet vazio só por ler todas as redes). Leitura parcial limita o valor. A idade da carteira **não** alimenta Trust: idade é história, não qualidade da evidência.
- **Sybil Resistance (0–100):** custo de falsificar. Breadth multi-rede / multi-grupo é o principal custo; concentração numa rede barata derruba o valor; idade da carteira soma até +15. **Não é garantia de unicidade.**

### Sinal de idade da carteira (v2, opcional)

**Por que opcional:** as leituras RPC atuais (`lib/score.ts`) devolvem só `txCount`/`hasBalance` — a idade da primeira atividade **não** está disponível nelas. A idade entra como entrada opcional `walletAgeDays?: number | null` (dias desde a primeira transação vista), via `trustEngineFromWallet(h, { walletAgeDays })` ou `trustEngineFromWalletWithAge(h, walletAgeDays)`. A fonte da idade (lookup da primeira tx) **não** existe neste módulo — o motor continua puro, sem nenhuma chamada de rede. Sem fonte, a idade fica desconhecida, e isso é tratado assim:

| Idade | Tier | +Reputation | +Sybil |
|---|---:|---:|---:|
| desconhecida (`null`/`undefined`/inválida) | unknown | 0, **rep e sybil limitados a 85** | 0, **limitados a 85** |
| < 30 dias | new | 0 | 0 |
| 30–180 dias | established | +5 | +5 |
| 180–365 dias | mature | +10 | +10 |
| 365+ dias | veteran | +15 | +15 |

**Idade desconhecida = teto, nunca fraude.** Sem evidência de idade não dá para afirmar histórico sustentado, por isso rep/sybil param em 85 — mas o resultado carrega o caveat explícito ("unknown age is not fraud, just unproven age") e o label `wallet-age-unknown`. Um usuário real cuja idade simplesmente não foi lida ainda pontua até o teto; um fraudador não é "detectado" por idade desconhecida. Tiers, não curva suave: auditável, e uma carteira de 29 dias pontua o mesmo 0 que uma de 1 dia. O teto de +15 no tier veteran é deliberado: idade é custo de tempo (ou de compra no mercado de carteiras velhas), não identidade — uma carteira velha comprada continua passando.

## Comparação V1 × V2 (casos sintéticos, testes)

| Caso | Legado | Trust Engine v2 (compósito) | Leitura |
|---|---|---|---|
| Wallet vazio | 0, sem selo | 0 (rep 0, trust 0, sybil 0) | Igual — nada a provar |
| 1 L2 farmada (500 tx Base) | 0.24, sem selo | sybil 6 | V2 expõe o que o V1 esconde: barato de falsificar |
| Wallet novo (2 dias, 20 tx Base) | 0.141, sem selo | rep 6.5, sybil 6 | V2 marca a novidade; V1 só vê pouca atividade |
| L2 farmada jovem (5 dias, 500 tx Base) | 0.24, sem selo | sybil 6 | Idade jovem não salva nem condena — o custo Sybil já é baixo |
| Histórico Ethereum 60 tx | 0.56, selo | rep alta, sybil moderada | V2 concorda com o selo |
| **Selo V1 barato: ~5 ETH + 20 Polygon + 20 Base txs** | **0.548, SELO** | **sybil 58.6, label `low-sybil-cost`** | **V1 sela um perfil de poucos dólares de gas; V2 mostra o custo baixo** |
| Multi-rede, idade desconhecida (ETH+Polygon+Base+Arbitrum) | 1.0, selo | compósito 78.3, sybil 72.6, rep 85 (teto) | V2 concorda, com teto por idade desconhecida |
| Multi-rede, 2 anos (mesma atividade) | 1.0, selo | compósito 88.8, sybil 87.6, rep 100 | Mesma atividade, idade conhecida: V2 sobe, V1 **não muda** |
| Carteira velha comprada (idade desconhecida vs 2 anos) | idêntico nos dois casos | rep 85 → 100, sybil 72.6 → 87.6 | A idade muda o V2 e nunca o V1 — e idade conhecida não prova que não foi comprada |
| Testnet-only (50 tx Amoy) | 0.043, sem selo | sybil 0, rep 0 | Sem evidência mainnet, V2 perto de 0 |
| Leitura parcial + idade 400 dias | parcial, sem baixar score | trust 33.3 (limitado), rep 70.1 (com bônus de idade) | Parcial limita trust; idade continua contando |
| Gamer social típico (conta 1 ano, 100d servidor, 2 cargos) | 0.28, Community Verified | selo social mantido, compósito ≤ 40 | V2 **nunca** mapeia social para Verified Human |
| Social conta nova | sem selo | sybil 0 | Igual — sem evidência |

## Custo Sybil do selo V1 (o que o V2 precisa expor)

Verificado em teste sintético (`scripts/test-trust-engine.ts`, caso "cheap V1 seal"): **~5 transações em Ethereum + 20 em Polygon + 20 em Base, com saldo nas três, somam 0.548 e selam Verified Human no V1** — 15.6 pts ETH + 12.1 Polygon + 12.1 Base + 9 breadth + 6 saldo. O gas disso é da ordem de poucos dólares (L2s a centavos por tx; as 5 txs de Ethereum são a parte cara, e mesmo assim poucos dólares — varia com o preço do gas). Ou seja: **atividade on-chain não é humanidade nem unicidade**. O V2 não impede esse selo — ele só o rotula honestamente: sybil 58.6 e `low-sybil-cost`, contra 87.6 de um perfil multi-rede com 2 anos. Qualquer uso do selo para valor acima de poucos dólares por conta precisa de mais do que atividade — e o V2, sozinho, também não entrega isso.

## Testes executados (local, 2026-12-18)

- `bun scripts/test-trust-engine.ts` — **67/67 passou, 0 falhou** (20 originais + 47 novos: tiers de idade, determinismo, versão, wallet novo, L2 farmada jovem, carteira velha comprada idade desconhecida vs 2 anos, multi-rede com 2 anos, selo V1 barato, testnet-only, parcial + idade, social em v2). Linha final agora é `X/Y passed, Z failed` e o exit code reflete falhas — verificado com uma cópia temporária com 1 falha forçada: `66/67 passed, 1 failed`, exit 1 (cópia removida após o teste).
- `bun scripts/test-score.ts` — **10/10** (inclui 2 checagens ao vivo com RPC público). Regressão V1: nenhum teste V1 mudou.
- `bun scripts/test-social.ts` — **76 passed, 0 failed** (DB integration pulada, como antes).
- `tsc --noEmit` — **FALHA, 16 erros, todos pré-existentes e fora dos arquivos desta tarefa**: 14 em `lib/credential.ts` (import duplicado + `credentialJtiHash`/`isCredentialRevoked`/`revokeCredential` definidos 2× — o arquivo contém duas versões da seção de revogação), 1 em `scripts/test-pass-qr.ts`, 1 em `sdk/credentials.ts`. **Zero erros em `lib/trust-engine.ts` e `scripts/test-trust-engine.ts`.** Não corrigido aqui: escopo desta tarefa proíbe mudança em V1; a duplicação em `credential.ts` precisa de decisão própria (e a afirmação anterior neste documento de que o `tsc` estava "limpo" estava errada — fica registrada a correção).
- `eslint lib/trust-engine.ts scripts/test-trust-engine.ts` — **limpo, exit 0, sem warnings**.
- Build completo (`next build`) **não** executado nesta etapa — o próximo passo, antes de qualquer deploy, é rodar build + testes Discord/ZK/Stripe.

## Limites honestos (não negociar)

- Nenhuma dimensão prova pessoa única. Carteira velha comprada e conta Discord velha comprada continuam passando; o motor só encarece a falsificação. A idade da carteira ajuda a precificar, não a provar: uma carteira de 2 anos comprada pontua como veterana.
- Atividade on-chain ≠ humanidade; posse de fundos ≠ identidade; prova ZK prova banda de score para uma audiência, não unicidade. O selo V1 é alcançável com ~5 ETH + 20 Polygon + 20 Base txs e poucos dólares de gas (ver "Custo Sybil do selo V1" acima).
- A idade da carteira depende de uma fonte de primeira transação que **ainda não existe** no sistema (os RPCs atuais não a devolvem). Até ela existir, todo resultado real roda com idade desconhecida — ou seja, com rep/sybil limitados a 85. Isso é o comportamento seguro por padrão, não um bug.
- Ausência de evidência (RPC fora, Discord fora) ≠ fraude — é parcial, e o código marca `partial: true`. Idade desconhecida ≠ fraude — é teto, e o código diz isso no caveat.
- Social continua teto 40, nunca Verified Human, só para baixo valor (<~US$ 10/conta).
- Sem biometria, sem documento, sem ampliar coleta de dados pessoais nesta fase.

## Riscos de regressão

- **Baixo nesta etapa:** código novo não é importado por nenhuma rota, componente ou teste V1. O risco real aparece na ativação (Fase 1, passo 4 do roadmap): mudar selo/API/Discord exige decisão explícita do Dev + período de observação com comparação V1/V2 em dados reais (não só sintéticos).
- **Médio depois:** pesos v2 são arbitrários e precisam de calibração com falsos positivos/negativos reais e viés contra usuários novos antes de qualquer uso em decisão. A fonte de idade da carteira ainda não existe — sem ela, produção rodaria sempre com idade desconhecida (teto 85).

## Próximos passos (precisam de aval do Dev, um por vez)

1. Revisar este documento + `lib/trust-engine.ts` + testes (esta entrega).
2. Rodar build completo + suítes Discord/ZK/Stripe e registrar resultados.
3. Decidir se entra período de observação: logar V2 ao lado de V1 (sem decidir nada) e comparar em tráfego real.
4. Só depois: discutir ativação, migração ou descarte — nunca automática.
5. Fase 2 (Spiral Pass) só após a Fase 1 estar decidida.

## Validação V2 em dados reais — paralelo, NÃO ativado (2026-12-18)

Script: `scripts/validate-trust-v2.ts` — **18 passed, 0 failed** (rodado 2×, mesmo resultado).
Fonte dos dados: só endereços públicos já usados em `test-score.ts` (endereço longo e público, carteira descartável recém-gerada, `0x000…1`) + casos sintéticos dos testes unitários. Nenhum dado privado de usuário, nenhuma coleta nova, nenhum selo ou decisão alterado — o script só imprime a comparação.

### Critérios de aceite (todos precisam passar para a ativação sequer ser considerada)

| # | Critério | Resultado |
|---|---|---|
| A1 | Determinismo: V2 idêntico em 2 execuções | ok |
| A2 | Legado intocado: V1 score/selo idênticos com e sem V2 | ok (V2 é puro; re-leitura do endereço longo deu legacy 1.0 de novo) |
| A3 | Selo barato V1 (0.548) sinalizado `low-sybil-cost` (sybil < 60) | ok — sybil 58.6 |
| A4 | Carteira real longa: V1 sela E V2 sybil ≥ 60 (sem falso negativo) | ok — legacy 1.0, sybil 72.6, compósito 78.3 |
| A5 | Carteira nova/vazia: V1 sem selo E V2 compósito < 30 (sem falso positivo) | ok — nova 0, `0x000…1` 10.8 (não é verdadeiramente vazia on-chain: legacy 0.067) |
| A6 | Idade desconhecida limita rep/sybil a 85, nunca fraude | ok — rep 85, sybil 72.6, label `wallet-age-unknown`; mesma atividade com 730 dias: compósito 78.3 → 88.8, legado idêntico |
| A7 | Social selado nunca vira Verified Human; compósito ≤ 40 | ok — compósito 40 |
| A8 | V2 não é importado por nenhum caminho de decisão ao vivo | ok — `grep` em `app/ lib/ components/`: só `lib/reputation.ts` importa `trust-engine`, e nada importa `lib/reputation.ts` (sem endpoint que emita exports ainda) |

### Números reais (RPCs públicos, 2026-12-18)

| Caso | V1 legacy | Selo V1 | V2 rep / trust / sybil / compósito |
|---|---|---|---|
| Endereço longo público (`0xd8dA…6045`) | 1.000 | sim | 85 / 75 / 72.6 / 78.3 |
| Mesmo, com idade 730 dias | 1.000 | sim | 100 / 75 / 87.6 / 88.8 |
| Carteira descartável nova | 0.000 | não | 0 / 0 / 0 / 0 |
| `0x000…1` | 0.067 | não | 12 / 20 / 0 / 10.8 |
| Selo barato sintético (5 ETH + 20 Polygon + 20 Base) | 0.548 | sim | 51.5 / 60 / 58.6 / 56.2 |
| Multi-rede sintético | 1.000 | sim | 85 / 75 / 72.6 / 78.3 |
| Gamer social selado | 0.28 | Community Verified | compósito 40 (teto) |

Regressão no mesmo dia: `test-trust-engine` 67/67, `test-score` 10/10, `test-social` 76/76, `tsc --noEmit` limpo, `eslint` limpo. (Nota: a seção "Testes executados" acima, mais antiga, registra 16 erros de `tsc` em `credential.ts` — a duplicação foi removida pelo trabalho do roadmap e o `tsc` atual está limpo; o registro antigo fica como histórico.)

### Decisão: V2 continua PARALELO — ativação NÃO feita

A validação passou (18/18), mas ativar agora seria pular a etapa gradual que o Dev autorizou:
1. **Amostra pequena demais para calibrar falsos positivos/negativos:** 3 endereços reais + sintéticos não são uma população. Não há taxa de FP/FN medida em tráfego real, nem viés contra usuários novos medido.
2. **Fonte de idade da carteira ainda não existe em produção:** todo resultado real roda com idade desconhecida (teto 85). Ativar sem a fonte muda pouco e congela pesos arbitrários como se fossem validados.
3. **Ativação exige ligar o V2 a rotas/API/bot** — hoje ele não está ligado a nada. Isso é uma mudança de produto, não um flip: precisa de deploy próprio, observação e rollback testado.

**Próximo passo (porta de ativação):** período de observação em produção — logar V1 e V2 lado a lado por verificação real, sem decidir nada, e medir FP/FN e compatibilidade em tráfego real. Só depois, com esses números + fonte de idade + rollback testado (reverter = voltar ao V1, que é o código ao vivo hoje), discutir a ativação com o Dev. Fallback permanente: V1 é o código ao vivo; desativar V2 é simplesmente não ligá-lo — nada a reverter em dados, porque V2 não escreveu nada em lugar nenhum.

## SHADOW MODE em produção (2026-12-18) — V2 observa, V1 decide

O período de observação acima agora existe em produção. V1 continua sendo a ÚNICA decisão (selos, elegibilidade, Verified Human, `verifiedHuman` da API, grants do Discord, todos os contratos V1). V2 roda ao lado, sem decidir nada.

> **Atualização P1 (2026-12-18, código local, ainda não publicado):** a frase acima está **superada só para o selo Verified Human / `verifiedHuman`**. Dev aprovou o bar A via a revisão de arquitetura (§2.4) e P1 o implementou como decisão em `lib/verification.ts` (`computeVerificationState`, `getVerificationState`): Verified Human = carteira vinculada E score ≥ 50 E human check fresco E idade da carteira ≥ 90 dias (idade desconhecida limita, nunca é fraude). V1 continua decidindo o score em si e os grants do Discord (só a revogação propaga). Ver a seção "Verificação — bar A ativado (P1)" no fim deste documento.

- **Código:** `lib/trust-shadow.ts` (`recordTrustShadow`, `trustShadowEnabled`, `experimentalTrustV2Field`, `trustShadowSummary`, `trustShadowMetrics`, `TRUST_SHADOW_VERSION = "trust-shadow-v1"`), tabela aditiva `v2_trust_shadow` em `lib/db.ts`, fonte de idade em `lib/wallet-age.ts`.
- **Onde dispara:** `POST /api/auth/verify` (toda verificação real com carteira) e `POST /api/pass/recheck` (recheck do dono). O caminho do Discord (`/verify` do bot) registra shadow quando `getFreshPassScore` faz a releitura ao vivo (score stale > 7 dias): a busca de idade começa em paralelo com a leitura do score e o registro tem orçamento de 2 s, dentro do fluxo diferido do Discord — o caminho de score fresco (sem releitura) não registra nada, porque não há nova observação para comparar. Linhas do Discord carregam `source='discord'`; as da web, `'web'`.
- **Privacidade:** a linha de shadow guarda SÓ a comparação numérica (legacy score/selo, compósito e dimensões V2, delta, tier de idade, labels genéricos, partial). Sem endereço de carteira, sem pass id, sem Discord id, sem IP, sem fingerprint — não dá para reidentificar ninguém a partir dessa tabela. Nenhuma retenção nova além dela.
- **Fonte de idade da carteira (agora EXISTE, multi-chain desde 2026-12-18):** `lib/wallet-age.ts` — busca binária do primeiro bloco com nonce ≥ 1 nos mesmos RPCs públicos que o score já usa, sem serviço novo, sem chave, sem custo. `lookupWalletAgeDays` (Ethereum, baseline validado) e `lookupWalletAgeDaysMultiChain` (Ethereum + Polygon + Base + Arbitrum + Optimism em paralelo; vence a primeira atividade mais antiga). Validado ao vivo (`scripts/validate-wallet-age.ts`, 8/8): endereço longo público → 4095 dias (~11,2 anos) nas duas variantes, carteira nova → null nas duas, determinístico (cache 24 h — apenas para buscas completadas; um `null` transitório por timeout ou falha de RPC **não** é cacheado, correção 2026-12-19, ver `lib/wallet-age.ts`), multi-chain nunca mais jovem que o Ethereum-only. Limites: só cadeias EVM cobertas e só transações enviadas contam (receber fundos não envelhece); o lookup roda em paralelo com a leitura do score e tem orçamento de 5 s depois dela (2 s no Discord) — se estourar, a idade fica desconhecida (teto 85, nunca fraude). A taxa real de `wallet_age_known` nas linhas de shadow vai dizer o quanto a fonte cobre o tráfego real.
- **Métricas (`trustShadowMetrics`):** além do resumo, conta selados-por-V1-E-baratos-por-V2 (`sealedLowSybil`, o número de FP/FN a vigiar), taxa de `wallet_age_known` (cobertura da fonte de idade) e quebras por tier de idade e por fonte (`web` vs `discord`). Só agregados SQL — nenhuma linha individual sai da tabela.
- **Opt-in experimental:** `POST /api/auth/verify` aceita `experimentalTrustV2: true` no body e devolve um campo extra `trustV2Experimental` (claramente marcado `experimental: true`, com nota de que não afeta score/selo/elegibilidade). Sem opt-in, nada muda na resposta. Nenhum outro endpoint expõe V2 — o `/api/verify/[id]` público não tem o breakdown necessário e não foi tocado.
- **Kill switch / rollback:** `SPIRALID_TRUST_SHADOW=0` desliga o shadow (sem escrever linha, sem rodar o lookup de idade) sem deploy; reverter o deploy volta ao V1 puro, que nunca lê a tabela. O shadow nunca quebra o V1: qualquer falha (DB fora, RPC fora, timeout) só impede a linha, com warning no log.
- **Testes:** `scripts/test-trust-shadow.ts` 32/32 (linha agregada sem identidade, flag off, DB fora sem throw, campo experimental sem campos de decisão, busca binária em chain stubada, multi-chain stubado — mais antiga vence, falha por chain isolada, tudo desconhecido → null — fonte `web`/`discord` no insert, métricas com DB falso + DB fora → null). Regressão no mesmo dia: trust-engine 67/67, score 10/10, social 76/76, discord 32/32, validate-trust-v2 18/18, `tsc` limpo, `eslint` limpo, `next build` ok.

### Decisão após o shadow (honesta, 2026-12-18)

V2 continua NÃO ativado como decisor. O que mudou: a fonte de idade agora existe e está validada, e o shadow coleta dados reais. O que AINDA falta para sequer considerar ativação:
1. **Amostra representativa:** 3 endereços reais + sintéticos continuam sendo a base de validação; o shadow precisa acumular verificações reais (dezenas a centenas, com FP/FN medidos) antes de qualquer calibração de pesos.
2. **Cobertura da idade no tráfego real:** a fonte existe e agora é multi-chain, mas a taxa de `wallet_age_known` nas linhas de shadow ainda é desconhecida — medir (`trustShadowMetrics`) antes de confiar no sinal.
3. **Shadow do Discord — parcialmente fechado:** o bot agora registra shadow nas releituras ao vivo do `/verify` (fonte `discord`); o caminho de score fresco não observa nada novo, por desenho, e o caminho social (sem carteira) continua sem shadow — o V2 não tem entrada social de carteira para comparar ali.
Até lá: **V1 oficial, V2 em shadow + opt-in experimental apenas.**

## Decisão de verificação V2 — bar A (P3, 2026-12-18)

**Update 2026-12-19:** o bar A como DECISÃO foi implementado pelo P1
(`lib/verification.ts`) e publicado em produção 2026-12-18 ~18:12 -03
(`dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1`). O que segue NÃO ativado é a camada
de decisão V2 (`decideVerificationV2`, flag `SPIRALID_TRUST_V2_DECISIONS`
OFF por padrão, concessão de selo em shadow) — ver "V2 calibration" no
fim deste documento. A tabela de propagação abaixo foi atualizada: o
que era "⏳ P1" agora é "✅ ao vivo".

Revisão de arquitetura: `~/workspace/spiral-id-verify-architecture-review-2026-12-18.md` (§2.4, §5.1). Código: `lib/trust-engine.ts` (`evaluateVerificationV2`, `humanCheckStatus`, `applyRevocation`, `decideVerificationV2`, `trustV2DecisionsEnabled`); shadow: `lib/trust-shadow.ts` + colunas aditivas em `lib/db.ts`. Nenhum arquivo P1 (`app/verify`, `DashboardClient`, `lib/session.ts`, `lib/verification.ts`, `credential.ts`) ou P2 (rota human-check) foi tocado — e `lib/verification.ts` **agora existe** (P1, 2026-12-18; ver a seção "Verificação — bar A ativado como decisão (P1)" no fim deste documento): o leitor de P1 mapeia suas linhas para `HumanCheckEvidence` / `WalletAgeEvidence` e o bar A é a decisão para o selo Verified Human / `verifiedHuman` (ver "Ponto de integração" abaixo).

### Entradas de evidência (terceira entrada: human check)

| Entrada | Tipo | Papel |
|---|---|---|
| Wallet vinculada | `walletLinked: boolean` | Prova controle da chave por assinatura; nunca humanidade sozinha |
| Score on-chain | `legacyScore: number` (0–1) | Atividade, não identidade; piso do bar A = 0.5 (mesmo do selo V1) |
| Idade da carteira | `walletAgeDays` (+ `walletAgeEvidence` com `source`/`chains`, ex. `first-tx-lookup-multi-chain`) | Entrada explícita rotulada; desconhecida = teto, nunca fraude |
| Human check | `HumanCheckEvidence { provider, passedAt, expiresAt } \| null` | Registro do desafio antibot verificado no servidor (P2); **entrada rotulada, sem peso numérico inventado** — não move nenhuma dimensão; aparece em sinais/labels e **condiciona** a decisão |
| Selo social | `socialSealed: boolean` | Community Verified (baixo valor); nunca Verified Human sozinho |

**Nenhum peso mudou:** `TRUST_ENGINE_VERSION` continua `trust-engine-v2`, pesos 40/30/30 intactos. O human check não tem peso porque nenhum foi validado — ele condiciona a decisão, não infla o score. Testado: dimensões idênticas com/sem human check (`test-trust-v2-evidence.ts`).

### Bar A — o ÚNICO caminho para "Verified Human" no V2

**Wallet vinculada E score ≥ 50 E human check fresco E idade da carteira ≥ 90 dias.** Qualquer outra combinação cai no estado honesto inferior (precedência do headline): `verified-human` → `wallet-linked` (carteira + score ≥ 50) → `community-verified` (selo social, sem carteira no nível do selo) → `wallet-linked` (carteira abaixo de 50) → `human-check-passed` → `account-verified`. O array `evidence` nomeia **todas** as entradas em cada decisão (`contributed` / `missing` / `expired` / `revoked` / `below-bar` / `unknown` / `not-yet-valid`), com detalhe em palavras simples. Exemplos testados: sem human check → `wallet-linked`; human check expirado/revogado → `wallet-linked`; carteira desvinculada → `human-check-passed` (o check sobrevive sozinho); score < 50 → `wallet-linked`; idade 89 dias → `wallet-linked`, 90 dias → `verified-human`; idade desconhecida → `wallet-linked`, status `unknown`, detalhe "unknown age caps, never fraud".

### Confiança transparente (nunca absoluta)

`confidence` mede a **conjunção de evidências**, nunca a humanidade: `none` (só conta) → `low` (human check, social ou carteira abaixo de 50) → `medium` (carteira + score ≥ 50) → `high` (bar A). Toda decisão carrega `limits` fixos — inclusive a `verified-human`: "Does not prove a unique human: a bought aged wallet plus a passed challenge can still meet bar A", "A passed human check proves a browser session passed a vendor's checks at one moment — not humanity, not uniqueness", "On-chain score is activity, not identity". Testado: nenhuma saída contém afirmação absoluta de humanidade/unicidade (79 checagens, incluindo varredura do JSON da decisão).

### Revogação — como se propaga

No nível puro, revogação é **re-avaliar com a evidência atualizada**: `applyRevocation(evidence, event)` devolve o snapshot após o evento (`human-check-revoked` marca o registro como revogado; `wallet-unlinked` derruba carteira + score + idade; `social-revoked` derruba o selo social) e `evaluateVerificationV2` recalcula o estado — o estado cai sem precisar de re-login. O caminho completo de propagação (quem executa cada passo):

| Passo | Dono | Estado |
|---|---|---|
| Recomputar o estado a partir da evidência atual | **V2** (`evaluateVerificationV2` + `applyRevocation`) — pronto e testado | ✅ puro |
| Escrever a revogação no store (`v2_verifications`, status `revoked`, sem apagar a linha) | **P1 — feito e publicado 2026-12-18** (`lib/verification.ts`) | ✅ ao vivo |
| Dashboard mostrar o estado novo (nunca o snapshot da sessão) | **P1 — feito e publicado 2026-12-18** (helper de estado de verificação + `DashboardClient`) | ✅ ao vivo |
| Passe (`is_verified`) recomputado | **P1 — feito e publicado 2026-12-18** (escritor do passe) | ✅ ao vivo |
| Mint de credencial recusado p/ identidade revogada | **P1 — feito e publicado 2026-12-18** (checar estado antes de `lib/credential.ts`) | ✅ ao vivo |
| Cargo do Discord removido no próximo `/check` / re-verify | **P1 — feito e publicado 2026-12-18** (bot lê o estado novo) | ✅ ao vivo |
| API pública refletir o estado revogado | **P1 — feito e publicado 2026-12-18** (lê a linha do passe, já recomputada) | ✅ ao vivo |
| Sessão JWT não ressuscitar selo revogado | **P1 — feito e publicado 2026-12-18** (snapshot `isHumanVerified` removido do JWT) | ✅ ao vivo |

Regra de transição honesta (revisão §3.2): selos existentes **não** são revogados da noite para o dia pela chegada do bar A — a re-verificação (90 dias, já existente) é o momento de exigir o human check, com aviso no produto. Isso é decisão de produto do Dev, não deste código.

### Flag + rollback

- **Decisões V2: `SPIRALID_TRUST_V2_DECISIONS=1` para ligar; padrão DESLIGADO.** `trustV2DecisionsEnabled()` lê a variável; `decideVerificationV2()` devolve `null` com a flag desligada (o chamador mantém o estado V1) — e, com ela ligada, devolve a decisão **só quando ela não concede selo** (bar A cumprido → `null`, status `grant-not-enabled`; ver "V2 calibration" no fim deste documento). O avaliador puro `evaluateVerificationV2` continua chamável direto para testes, shadow e campo experimental.
- **Shadow: flag separada, `SPIRALID_TRUST_SHADOW` (padrão LIGADO, como hoje).** Não misturar as duas: shadow observa, decisão decide.
- **Rollback:** desligar a flag (sem deploy) ou reverter o deploy. V1 nunca lê saída do V2 e o V2 não escreve selo em lugar nenhum — não há dado para desfazer. A tabela de shadow é só observação.

### Shadow: cobertura da nova evidência (P3)

Linhas de shadow ganharam dois booleanos agregados (`human_check_known`, `human_check_fresh` — DDL aditiva em `lib/db.ts`, `ADD COLUMN IF NOT EXISTS`; sem provider, token ou timestamp). `recordTrustShadow` aceita `humanCheck?` opcional; sem ele a linha registra `known=false` (a taxa mede a cobertura real, não bloqueia a linha). `trustShadowSummary` e `trustShadowMetrics` ganharam `humanCheckKnownRate`, `humanCheckKnown`, `humanCheckFresh`, `walletAgeKnownRate` (o `walletAgeKnownRate` existia só em metrics; agora está no summary também) e `sealedLowSybil` no summary (já existia em metrics).

### Ponto de integração (para o coordenador / P1 / P2)

1. **P1 criou `lib/verification.ts`** (feito e publicado 2026-12-18 ~18:12 -03, `dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1`) com o leitor do estado (`v2_verifications`): mapear a linha antibot vigente para `HumanCheckEvidence` (`provider`, `passedAt`, `expiresAt`, `revoked`, `revokeReason`) e a idade (via `lib/wallet-age.ts`) para `WalletAgeEvidence`; chamar `evaluateVerificationV2` no dashboard, no passe, no mint de credencial, no bot e na API pública.
2. **P2** escreve o registro do human check no store de P1 (o motor só consome o registro; nunca verifica token nem fala com o vendor).
3. Os call sites de shadow (`app/api/auth/verify/route.ts`, `app/api/pass/recheck/route.ts`, `lib/discord.ts`) podem passar `humanCheck` para `recordTrustShadow` quando P1 expuser o registro — hoje passam nada e as linhas registram `known=false`, o que é o comportamento correto até lá.
4. Ativação de decisões V2 é decisão do Dev, depois do período de observação — nunca por flip silencioso.

### Critérios validados vs NÃO validados (P3)

**VALIDADO (medido, com evidência de teste — puro, sem rede/DB):**

| Critério | Evidência |
|---|---|
| Bar A completo → Verified Human | `test-trust-v2-evidence.ts` — wallet+score+check fresco+idade ≥ 90d → `verified-human` |
| Cada entrada faltante/expirada → estado inferior correto | mesmo arquivo — sem check, check expirado, carteira desvinculada, score < 50, idade 89d |
| Idade desconhecida = teto, nunca fraude | mesmo arquivo — `unknown`, detalhe explícito, estado mantido em `wallet-linked` |
| Human check revogado → estado cai | mesmo arquivo — `applyRevocation` + re-avaliação → `wallet-linked`; re-check fresco restaura |
| Carteira desvinculada → estado cai | mesmo arquivo — → `human-check-passed`, score/idade zerados |
| Nenhuma saída afirma humanidade/unicidade absoluta | mesmo arquivo — varredura do JSON de 12 decisões + `limits` sempre presentes |
| Human check sem peso inventado; versão inalterada | mesmo arquivo — dimensões idênticas com/sem check; `trust-engine-v2`, pesos 40/30/30 |
| Decisões OFF por padrão; shadow separado | mesmo arquivo — flag ausente/`0` → `null`; `=1` → decisão |
| Shadow com cobertura da nova evidência | `test-trust-shadow.ts` 47/47 — linha com/sem check fresco/expirado, insert com os 2 booleanos, summary/metrics com `humanCheckKnownRate`/`walletAgeKnownRate`/`sealedLowSybil` |
| Regressão V1 intacta | engine 73/73, score 10/10, social 76/76, reputation 21/21, discord 44/44, validate-trust-v2 18/18, `tsc` limpo, `eslint` limpo, `next build` ok |

**NÃO VALIDADO (precisa de tráfego real e/ou decisão do Dev):**

| Critério | O que falta |
|---|---|
| Bar A como decisão de produto | Dev não escolheu entre (A) wallet+tempo+check, (B) renomear o selo, (C) selos em camadas (revisão §2.4). O código implementa (A), a recomendada — a escolha continua dele |
| Piso de 90 dias calibrado | 90 dias é o piso recomendado na revisão, não medido — sem dados de FP/FN não dá para afirmar que é o piso certo |
| FP/FN do bar A em tráfego real | Amostra continua pequena (3 endereços reais + sintéticos); o shadow precisa acumular dezenas a centenas de verificações reais com as novas colunas |
| `humanCheckKnownRate` / `walletAgeKnownRate` no tráfego real | Colunas existem; produção ainda não tem linhas com human check (P2 não está ao vivo) e a taxa de idade real segue desconhecida |
| Propagação fim a fim da revogação | O recompute puro está testado; dashboard/passe/credencial/Discord/API dependem de P1 (tabela acima) |
| Critérios 1/3/7 da revisão §5.1 no produto | (1) rótulos: o motor nomeia a evidência, mas as telas/API ao vivo ainda usam os rótulos V1 — grep por "Verified Human" fora do motor continua a mostrar usos V1; (3) sessão ≠ verificação: remoção do snapshot do JWT é P1 — **feito e publicado 2026-12-18**; (7) docs: este documento foi atualizado, e `/trust`, `/docs`, `ZK-DESIGN.md`, `SOCIAL-VERIFY.md`, `SPIRAL-CONNECT.md` já descrevem o bar A (update 2026-12-19) — `AUTH-FUNCTIONAL.md` é o registro do slice de auth, anterior ao P1, e aponta para `lib/verification.ts` como dono do estado de verificação |
| Critérios 2/4/5/6 da revisão §5.1 | Fora do escopo P3: (2) fluxo sem carteira no `/verify`/dashboard é P1; (4) link com assinatura é P1; (5) antibot server-verified/single-use é P2; (6) migração §3.2 precisa de P1 + dados reais |

### Testes executados (local, 2026-12-18, P3)

- `bun scripts/test-trust-v2-evidence.ts` — **79/79, 0 falhas** (novo: matriz de decisão bar A, expiração/revogação, idade desconhecida, sem afirmação absoluta, flag).
- `bun scripts/test-trust-engine.ts` — **73/73** (67 anteriores + 6 novos: decisão embutida no resultado, human check rotulado sem mover dimensões, fonte da idade nos sinais).
- `bun scripts/test-trust-shadow.ts` — **47/47** (32 anteriores + 15 novos: linha com check fresco/expirado, insert com os booleanos, summary com `humanCheckKnownRate`/`walletAgeKnownRate`/`sealedLowSybil`, rates nulos com 0 linhas).
- Regressão no mesmo dia: `test-score` 10/10, `test-social` 76/76, `test-reputation` 21/21, `test-discord` 44/44, `validate-trust-v2` 18/18, `tsc --noEmit` limpo, `eslint` limpo nos 6 arquivos tocados, `next build` ok.
- **Nada publicado.** Código local apenas; produção continua V1 + shadow como antes.

## P1-1 — Custo Sybil do score V1 e o sinal de idade da carteira (auditoria 2026-12-18)

**O que o V1 mede hoje (não mudou):** só contagem de transações (nonce) e presença de saldo nativo por rede (`lib/score.ts`). Não há idade da carteira, primeira transação, frequência ao longo do tempo nem comportamento. O selo Verified Human (50) continua alcançável com poucas transações baratas em L2 — o próprio teste do projeto prova: 5 txs Ethereum + 20 Polygon + 20 Base = 0,548. **Nada disso foi alterado nesta entrega** — mudar o score/selo ao vivo sem decisão do Dev seria mudar o produto por baixo de quem já verificou.

**Custo Sybil honesto (ordem de grandeza, não medido em mercado):** algumas dezenas de transações em L2 custam poucos dólares em taxas. Uma carteira comprada ou farmada passa. O site diz "encarece bot", nunca "à prova de IA" — e essa frase continua sendo a única promessa honesta até o Trust Engine existir de verdade. Qualquer integração que trate `verifiedHuman` como prova de pessoa única está sobre-interpretando o sinal.

**Sinal entregue a esta equipe (Trust Engine): idade da carteira.** A correção desenhada é: primeira transação vista / primeiro bloco com atividade como sinal com peso relevante + piso de tempo para o selo, e atividade distribuída no tempo (não só contagem). Na hipótese de pesos do roadmap isso é o "idade 15%" — mas o peso é hipótese, não fórmula validada, e só vale depois de calibrado com falsos positivos/negativos reais. Carteira velha comprada continua passando (ver "Limites honestos" acima); idade encarece o Sybil, não o elimina.

**Bloqueio:** o Trust Engine v1 continua NÃO ativável até corrigir o P1-2 da mesma auditoria (carteira vazia pontua composite 21; passe social chega a ~81). Idade da carteira entra junto com essa correção, não antes.

## Verificação — bar A ativado como decisão (P1, 2026-12-18, publicado em produção ~18:12 -03, `dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1`)

Decisão de produto do Dev (revisão de arquitetura §2.4, opção A): o selo **Verified Human** e o campo `verifiedHuman` da API pública passam a exigir, juntos: **carteira vinculada E score on-chain ≥ 50 E human check fresco (Turnstile, válido 30 dias) E idade da carteira ≥ 90 dias** (primeira atividade, multi-chain via `lib/wallet-age.ts`; idade desconhecida limita o selo, nunca é fraude). Implementação: `lib/verification.ts` (`computeVerificationState` pura, `getVerificationState`/`getVerificationStateForWalletAddress`/`getVerificationStateForSession`, `recordVerification`/`recordHumanCheck`/`revokeVerification`/`recomputeIdentityVerification`); o snapshot `isHumanVerified` foi removido do JWT de sessão (`lib/session.ts`) — o estado é lido fresco do banco por um único helper, usado por dashboard, `/verify`, API pública, mint de credencial, registro de compromisso ZK e grants do Discord. A evidência antiga só de carteira mapeia para `walletLinked`, nunca para `humanCheckPassed` (sem reclassificação silenciosa).

**Transição (grandfathering) — sem revogar da noite para o dia:** carteiras cujo selo V1 já existia antes de `VERIFIED_HUMAN_BAR_SINCE = 2026-12-19T00:00:00Z` **mantêm o selo enquanto o score estiver fresco** (dentro dos 90 dias de revalidação do passe), com aviso no produto (dashboard) de que o human check será exigido na próxima revalidação. Carteiras verificadas pela primeira vez a partir de 2026-12-19 precisam do bar A desde o primeiro dia. Uma revalidação que cruze o limite de 90 dias encerra o grandfathering permanentemente (flag de evidência `revalidatedAfterStale: true` na linha de verificação da carteira — o relógio de idade do score sozinho não basta, porque qualquer recheck o zera). Revogação (ex.: carteira desvinculada) propaga imediatamente: credencial e compromisso ZK recusados, cargo do Discord bloqueado no `/verify`/`/check`, API pública refletindo o estado.

**Limites honestos (não negociar):** o bar A encarece o Sybil, não o elimina — uma carteira comprada e envelhecida que passe no desafio antibot ainda cumpre o bar. O human check prova que uma sessão de navegador passou nos checks de um fornecedor num momento, não humanidade nem unicidade. O score continua sendo atividade, não identidade. Nenhuma saída do estado de verificação afirma humanidade ou unicidade absolutas.

## V2 calibration — validated decisions behind the flag (2026-12-18)

Script: `scripts/test-v2-calibration.ts` — **74/74 passed, 0 failed, 0 skipped**. Regressão no mesmo dia: `test-trust-v2-evidence` 81/81, `test-trust-engine` 73/73, `test-trust-shadow` 50/50, `validate-trust-v2` 18/18, `test-score` 10/10, `test-social` 76/76, `test-reputation` 21/21, `test-discord` 87/87, `validate-wallet-age` 8/8, `test-verification-state` 30/30 (+9 pulados, DB-gated), `test-human-check` 22/22, `tsc --noEmit` limpo, `eslint` limpo nos arquivos tocados. **Nada publicado.** Produção continua `dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1`, V2 flag OFF por padrão.

### O que a calibração validou (matriz sintética determinística, 17 casos)

Google/passkey sem carteira, human check fresco/expirado/revogado/sem-expiry/ainda-não-válido, carteira opcional com idade conhecida/desconhecida/89-vs-90 dias, revogação, expiração no limite (expira exatamente em `now` → expirado; 1 s depois → fresco), social-only e burst/replay. Casos reais de endereço público incluídos (mesmos de `validate-trust-v2.ts`): endereço longo `0xd8dA…6045` → legacy 1.0, idade multi-chain **4096 dias** numa execução (e `null` noutra — o lookup é best-effort e os RPCs públicos falham às vezes; quando a idade vem `null` o script pula os checks dependentes de idade e verifica que o estado cai para `wallet-linked` com idade `unknown`, nunca fraude), V2 sybil 87.6 / compósito 88.8 / bar A no avaliador puro quando a idade é conhecida; carteira descartável nova → 0 / 0; `0x000…1` → 0.067 / compósito 10.8.

| Caso | V1 selo | V2 estado (puro) | Confiança | Sybil | Leitura |
|---|---|---|---|---|---|
| Old wallet + HC fresco + 730d | selado (1.000) | verified-human | high | 87.6 | Concordam; sem falso negativo |
| **Cheap-seal + HC fresco + 120d** | **selado (0.548)** | **verified-human** | **high** | **63.6** | **Bar A cumprido por perfil barato — ver achado-chave** |
| Cheap-seal + HC fresco + 89d | selado (0.548) | wallet-linked | medium | 63.6 | Piso de 90 dias barra (limite exato) |
| Cheap-seal + HC fresco + idade desconhecida | selado (0.548) | wallet-linked | medium | 58.6, low-sybil-cost | Idade desconhecida barra, nunca fraude |
| Cheap-seal + sem HC + 730d | selado (0.548) | wallet-linked | medium | 73.6 | Sem human check não há bar A |
| Fresh wallet + HC fresco + 2d | não (0.141) | wallet-linked | low | 6 | Sem falso positivo |
| Old wallet + HC fresco + idade desconhecida | selado (1.000) | wallet-linked | medium | 72.6 | Idade desconhecida barra até o perfil forte |
| Empty wallet + HC fresco | não (0.000) | wallet-linked | low | 0 | Nada a provar |
| Google-only + HC fresco | — | human-check-passed | low | — | Sem carteira, sem selo |
| Google-only + HC expirado | — | account-verified | none | — | Expiração derruba o estado |
| Google-only + HC revogado | — | account-verified | none | — | Revogação derruba o estado |
| Google-only + HC sem expiry | — | account-verified | none | — | Fail closed (sem expiry não é fresco) |
| Google-only + HC ainda-não-válido | — | account-verified | none | — | Fail closed |
| Google-only + HC fresco + social selado | — | community-verified | low | — | Social precede HC-only |
| Social-only selado, sem HC | Community Verified | community-verified | low | — | Nunca Verified Human; compósito ≤ 40 |
| Social-only conta nova | não | account-verified | none | — | Sem evidência |
| Google-only, sem HC | — | account-verified | none | — | Só conta |

**Proxies FP/FN (matriz sintética):** V1-selados sinalizados low-sybil-cost pelo V2 (sealedLowSybil): **1/6** (cheap-seal com idade desconhecida). V1-selados onde o V2 retém o bar A (sem HC / idade < 90 / idade desconhecida): **4/6**. Falso negativo: 0 (old wallet: V1 sela, V2 sybil 87.6). Falso positivo: 0 (fresh wallet: V1 abaixo do selo, V2 compósito 16.4).

### Achado-chave: o bar A não exclui o selo barato

O mesmo perfil cheap-seal (V1 0.548) pontua **sybil 58.6 (low-sybil-cost) com idade desconhecida** e **63.6 com 120 dias** — o bônus de +5 do tier established (30–180d) empurra o perfil barato para **3,6 pontos acima da linha de 60**. Ou seja: carteira barata + 90 dias + human check fresco **cumpre o bar A** no avaliador puro, com compósito 59.7 (contra 88.8 do old wallet com o mesmo selo V1). O limiar sybil 60 é frágil: um perfil de poucos dólares de gas + 90 dias o cruza. Por isso conceder Verified Human pelo V2 continua **shadow-only** — e por isso o P1 já é o dono vivo da decisão bar A em produção.

### P1 vs V2: concordância 10/17, 2 classes conhecidas de divergência

`computeVerificationState` (P1) vs `evaluateVerificationV2` (V2) na mesma matriz: **10/17 concordam** no estado headline. As 7 divergências são sistemáticas e **nenhuma é uma concessão de selo** (ambos concordam `verifiedHuman=false` em todas):

1. **Precedência do headline (5 casos):** carteira vinculada + HC fresco + bar A não cumprido → P1 diz `human-check-passed`, V2 diz `wallet-linked` (o V2 prefere wallet-linked quando carteira+score ≥ 50; o P1 prefere o human check fresco). Só rótulo, nunca selo.
2. **Fail-closed do human check (2 casos):** HC sem expiry e HC ainda-não-válido → P1 confia na linha (`human-check-passed`), V2 fail-closes (`account-verified`). O V2 é mais estrito aqui; o P1 não checa `passedAt` no futuro nem expiry nulo em `computeVerificationState` (a camada de DB, `humanCheckStateFromRows`, também não).

Fora da matriz: **grandfathering** é política só do P1 — carteira legada (primeira verificação antes de 2026-12-19, score fresco) mantém `verified-human` no P1 e cai para `wallet-linked` no V2, por desenho.

### Abuso: o que o V2 vê e o que ele não vê

- **Burst:** 20 perfis cheap-seal idênticos → 20 decisões idênticas, cada uma cumprindo o bar A no avaliador puro a sybil 63.6. **O V2 não tem sinal de burst** — é puro por identidade, sem estado entre identidades. Detecção de burst precisa de agregação do shadow (`sealedLowSybil` ao longo do tempo).
- **Replay:** o mesmo registro de human check avaliado para duas identidades lê `fresh` nas duas — **o V2 não faz anti-replay**. O anti-replay vive no P1 (`claimHumanCheckToken`, hash de uso único, 409 em replay).

### Decisões habilitadas com a flag ON (allowlist explícita)

Código: `lib/trust-engine.ts` — `V2_ENABLED_DECISION_KINDS`, `decideVerificationV2Validated()`. `decideVerificationV2()` agora delega ao gate: com a flag ON, devolve a decisão **só** quando ela não concede selo; com bar A cumprido devolve `null` (status `grant-not-enabled`) e o chamador mantém o estado V1/P1. Com a flag OFF (padrão), devolve `null` sempre. Rollback = desligar a flag, sem deploy. O avaliador puro `evaluateVerificationV2` continua chamável direto para testes, shadow e campo experimental.

| Decisão | Estado quando flag ON | Evidência que valida |
|---|---|---|
| `deny-bar-a` — recusar o bar A, estado inferior honesto | **HABILITADA** | Matriz: todo caso com perna faltante/expirada/revogada/abaixo-do-piso/desconhecida cai para o estado correto (74 checks) |
| `confidence-label` — none/low/medium na conjunção de evidências | **HABILITADA** | Matriz: confiança medida em todos os 17 casos; nenhuma decisão gated carrega `high` (high só existe com bar A, que o V2 não concede) |
| `walletless-state` — human-check-passed / community-verified / account-verified sem carteira | **HABILITADA** | Matriz: Google-only + social-only (7 casos); nenhum vira Verified Human |
| `revocation-drop` — re-avaliação após `applyRevocation` derruba o estado | **HABILITADA** | Matriz: HC revogado → wallet-linked; unlink → human-check-passed; social revogado → account-verified; re-check fresco restaura |
| `grant-verified-human` — bar A cumprido → `verifiedHuman: true` | **SHADOW** | Achado-chave acima: cheap-seal cumpre o bar A a sybil 63.6; sem taxa FP/FN em tráfego real. P1 já decide o bar A ao vivo |
| `sybil-threshold-block` — bloquear/rebaixar por sybil < 60 | **SHADOW** | Limiar 60 não calibrado: o mesmo perfil cruza a linha só com o bônus de idade (+5). Falta: taxa de sealedLowSybil em tráfego real |
| `age-floor-calibration` — piso de 90 dias como corte calibrado | **SHADOW** | 90 dias é recomendação da revisão, não ótimo medido. Falta: FP/FN por faixa de idade em tráfego real |
| `burst-abuse-detection` — detectar rajada/abuso entre identidades | **SHADOW** | V2 é puro por identidade; sem estado entre identidades. Falta: agregação do shadow + limiar de rajada |

### Evidência que ainda falta (critérios em shadow)

| Critério em shadow | Evidência objetiva que falta |
|---|---|
| Taxa FP/FN do bar A em tráfego real | **N ≥ 100 linhas de shadow** com verificações reais (web + Discord), incluindo **≥ 30 linhas V1-seladas** para estimar a taxa de `sealedLowSybil`; hoje **M = desconhecido** — as linhas de produção não foram lidas neste ambiente (sem `DATABASE_URL` aqui; o shadow existe em produção desde 2026-12-18, mas a contagem não foi conferida) |
| Cobertura da idade no tráfego real (`walletAgeKnownRate`) | Mesma amostra N ≥ 100: medir a taxa real de idade conhecida (fonte multi-chain) antes de confiar no sinal; hoje desconhecida |
| Cobertura do human check no tráfego real (`humanCheckKnownRate`) | Mesma amostra: medir quantas linhas carregam registro de human check; hoje desconhecida (P2 só foi ao ar com o deploy das 18:12) |
| Calibração do limiar sybil 60 e do piso de 90 dias | FP/FN por faixa de sybil/idade na amostra acima; hoje só sintético (cheap-seal cruza 60 com +5 de idade) |
| Shadow de contas sem carteira (Google/passkey-only, social-only) | **Gap de modelo:** `recordTrustShadow` só aceita `HumanityResult` (carteira) e a linha grava `method: "wallet"` — observações sem carteira não têm onde ir. Precisa de extensão do modelo de shadow (nova worker/tarefa), não só de amostra |
| Concordância P1↔V2 em tráfego real | Comparar `computeVerificationState` vs `evaluateVerificationV2` nas mesmas identidades reais; hoje só sintético (10/17, classes conhecidas acima) |

Até essa evidência existir: **flag OFF por padrão; com a flag ON, só as 4 decisões não-concessivas acima; concessão de selo, bloqueio por sybil, calibração de piso e detecção de rajada ficam em shadow.**

## Melhorias de detecção de fraude (2026-12-21, LOCAL — nada publicado)

Trabalho local em `~/workspace/spiral-id-v2/`, para revisão do Dev antes de qualquer publicação. V2 continua **shadow-only**: nada aqui muda um selo, um score ou uma resposta; V1 segue sendo a única decisão. Nenhuma linha nova do shadow guarda carteira, pass id, Discord id, IP, fingerprint ou dado biométrico/comportamental.

| # | Melhoria | O quê | Por quê |
|---|---|---|---|
| 1 | Human check no shadow | `lib/verification.ts`: `humanCheckEvidenceFromRows()` (puro) + `getCurrentHumanCheckEvidence()`; `/api/auth/verify` e `/api/pass/recheck` passam o registro ao `recordTrustShadow` (best-effort, lookup de identidade reaproveitado — nenhuma leitura extra de identidade) | As colunas `human_check_known/fresh` existiam desde P3, mas nenhum call site passava o check: **toda linha de produção registrava known=false**. A cobertura de HC era imensurável |
| 2 | Sinal de saldo nativo no Sybil (v2.1) | `lib/trust-engine.ts`: carteira com transações mas sem saldo nativo em nenhuma mainnet lida perde 10 de sybil, rótulo `no-native-balance`; saldo ilegível nunca penaliza; só dispara com ≥3 tx em mainnet | Carteira farmada costuma ser drenada a ~zero depois das transações; usuário real costuma manter algum saldo. Derivado de `hasBalance`, dado que o V1 já lê — sem nova coleta, sem RPC novo |
| 3 | Rótulo `sealed-low-composite` | V1 selado E compósito V2 < 60 → rótulo; contado em `trustShadowSummary`/`trustShadowMetrics` (`sealedLowComposite`) | O achado-chave da calibração: cheap-seal cumpre bar A a sybil 63.6, então `sealedLowSybil` não o conta — mas o compósito fica 59.7 vs 88.8 do old wallet. O rótulo torna a população cheap-seal contável no shadow |
| 4 | Coluna `engine_version` no shadow | DDL `ALTER TABLE ... ADD COLUMN IF NOT EXISTS engine_version` (default `trust-engine-v2` para linhas antigas); cada linha carrega `v2.version`; `byVersion` nas métricas | Sem ela, a mudança de peso v2→v2.1 misturaria linhas de dois motores na mesma tabela sem ninguém perceber |
| 5 | Shadow social | `recordTrustShadowSocial()` + `recordSocialTrustShadow()` em `lib/discord.ts`, chamado pelo `/verify` social no Discord após o `computeSocialScore` (selado ou não) | O caminho sem carteira é o principal caminho de crescimento e seu tráfego era invisível ao shadow — a decisão `walletless-state` (habilitada) nunca poderia ser calibrada. Linha: method `social`, seal = Community Verified, tier `social`, score na escala 0–0.40 — agregados devem ser lidos por método (`byMethod`) |
| 6 | Relatório de calibração | `scripts/report-trust-shadow.ts` (lê `DATABASE_URL`, só leitura) + `formatTrustShadowReport()` / `shadowReadiness()` puros em `lib/trust-shadow.ts` | Antes só existiam as funções de biblioteca — nenhum script gerava o veredito pronto. O relatório imprime READY/NOT READY contra o bar (≥100 linhas wallet, ≥30 seladas) + cheap-seal watch + coberturas + splits por método/fonte/tier/versão |

**O que foi deliberadamente NÃO feito, e por quê:**
- **Penalidade por concentração em L2 barata / por falta de Ethereum:** considerada e rejeitada — a maioria dos usuários reais em 2026 é L2-first (Base/Polygon com pouca atividade em Ethereum mainnet por custo de gas); penalizar isso geraria falso positivo em gente real. O sinal de saldo (#2) distingue o perfil drenado sem punir o usuário L2 legítimo.
- **Mudança na tabela de bônus de idade (+5 aos 90 dias):** é o que empurra o cheap-seal de 58.6 para 63.6, mas idade É custo (esperar 90 dias ou comprar carteira envelhecida custa dinheiro); o problema não é o bônus, é que o bar A não inclui nenhuma condição de sybil/compósito — e o bar A é decisão do P1/V1, fora do escopo shadow-only. O rótulo #3 torna o problema mensurável em vez de tentar resolvê-lo com um peso novo.
- **Nenhuma decisão nova habilitada:** a allowlist continua as mesmas 4 decisões não-concessivas; concessão de selo, bloqueio por sybil, calibração de piso e detecção de rajada continuam em shadow.
- **Nada de biometria:** nenhum sinal comportamental que identifique a pessoa (digitação, mouse, timing) — fora do princípio "sem biometria".

**Testes (local, 2026-12-21):** `test-trust-engine` 86/86, `test-trust-shadow` 85/85, `test-trust-v2-evidence` 81/81, `test-v2-calibration` 74/74, `validate-trust-v2` 18/18, `test-human-check-evidence` 9/9 (novo), `test-shield` 22, `test-shield-integration` 28, `test-score` 10/10, `test-passkey` 31/31, `test-p1p2-fixes` 55/55, `test-basic-verification` 18 (+4 pulados, DB-gated). `tsc --noEmit` limpo, `eslint` 0 erros (4 warnings pré-existentes em arquivos não tocados), `bun run build` passa. **Nada publicado, nada commitado.** O sync do repo (commit `b7d648a`, 2026-12-21 ~15:41) já estava feito antes deste trabalho; este pacote precisa do seu próprio sync depois da revisão do Dev.

**O que ainda falta medir com dados reais antes de qualquer ativação:** rodar `scripts/report-trust-shadow.ts` onde houver `DATABASE_URL` e ler o veredito — hoje, sem `DATABASE_URL` neste ambiente, a contagem real de linhas continua desconhecida. O relatório dirá: linhas wallet ≥100 e seladas ≥30? Qual a taxa de `sealedLowComposite` (cheap-seal em tráfego real)? Qual a cobertura de idade e de human check agora que as colunas são alimentadas? Quantas linhas sociais chegam por dia? Sem esses números, nenhuma conversa de ativação.

## Phase 3 — anomaly heuristics, score decay, Sybil clusters (2026-12-26, LOCAL — nothing published)

Shadow-only work, local in `~/workspace/spiral-id-v2/`, for Dev's review before any publication. V1 remains the ONLY decision: nothing here changes a seal, a stored score, an API response, or any live decision path. All code comments/docs/UI text in this phase are 100% English.

### What was added

| # | Piece | Where | What |
|---|---|---|---|
| 1 | Anomaly heuristics (pure) | `lib/anomaly.ts` | Three detectors, each returning a named flag, a 0–100 sub-score, and a reason string; deterministic, no network/DB. (a) `detectActivitySpike` — dormant ≥ 180 days then ≥ 5 txs in a 30-day window; needs first-activity (source exists: `lib/wallet-age.ts`) AND last-activity inputs — last activity has NO source today (`lib/score.ts` reads txCount/balance only), so unknown abstains, never flags. (b) `detectGasPatternChange` — mean gas price moves ≥ 3x between baseline/recent periods (≥ 5 sampled txs each); input shape defined (`GasPeriodSummary`), NO live source yet (no module reads per-tx gas prices) — pure detector + synthetic tests only. (c) `detectBridgeOnlyUsage` — ≥ 5 txs with ≥ 80% to known bridge/withdrawal contracts; input shape defined, NO live source yet (no module reads tx destinations) — pure detector + synthetic tests only. `detectAnomalies()` aggregates all three; omitted heuristics report "unknown", never flag. |
| 2 | Score decay (display only) | `lib/anomaly.ts` (`applyScoreDecay`) | Pure decayed-score computation: 30-day grace, then −0.2%/day, floor 0.5 (a stale wallet keeps ≥ half its displayed score). Returns live score, decayed score, factor, days since last activity, and a reason. **Decay NEVER changes the stored/live V1 score and NEVER auto-revokes any seal** — the decayed score is a computed/display field only. Unknown last activity → no decay (unknown is unmeasured, not stale). |
| 3 | Revalidation (1-click, existing flow) | `lib/anomaly.ts` (`revalidationStatus`) | Reuses the EXISTING 90-day flag — `PASS_REVALIDATION_DAYS` and `passNeedsRevalidation()` from `lib/pass.ts` — no new threshold. Exposes `needsRevalidation` next to the decayed score, pointing at the EXISTING endpoint `POST /api/pass/recheck` (unchanged live behaviour; the recheck refreshes `score_updated_at`, which clears the flag). No revalidation is performed here and nothing is revoked. |
| 4 | Sybil cluster detection | `lib/sybil-cluster.ts` | Pure detector over wallets with funding-source identifiers (first funder address / funding tx hash): groups by shared funding source, returns cluster size, hashed member list, and a risk label (≥ 10 high, ≥ 5 medium, else low). **Raw addresses NEVER appear in output** — cluster keys and members are SHA-256 hashes (first 12 hex). Pairs (size 2) are not flagged: two wallets funded from the same place is ordinary. Honest limit stated in code: a shared funder is NOT proof of Sybil — a CEX hot wallet funds unrelated users the same way — so clusters are flags for human review only, never a penalty. |
| 5 | Shadow integration | `lib/trust-engine.ts`, `lib/trust-shadow.ts` | Additive only: `TrustEngineResult.experimental?: TrustEngineExperimental` (`anomalies`, `decayedScore`, `revalidation`, `clusterFlag`, `anySignal`), computed by pure `computeExperimentalSignals()` when the caller passes `experimentalInput` to `trustEngineFromWallet`. No dimension, composite, V2 decision, or live field changes — verified by test (legacy score, composite, and decision identical with/without input). `recordTrustShadow()` forwards `experimentalInput` through; the signals ride on the returned V2 result and are NOT persisted to `v2_trust_shadow` (no columns for them — that would be a DDL change for a later step; the row stays aggregate-only and the cluster flag carries hashes only). Social results carry no `experimental` (no wallet, so no wallet anomalies/decay/cluster apply). |

### Tests (local, 2026-12-26)

`test-anomaly` 50/50, `test-sybil-cluster` 33/33 (both new, pure/synthetic, `bun scripts/test-*.ts`). Existing suites re-run unchanged: `test-trust-engine` 86/86, `test-trust-shadow` 85/85, `test-score` 10/10 (incl. live RPC checks). `bun run typecheck` (`tsc --noEmit`) clean. No existing test was weakened; no V1 threshold, seal rule, or API contract changed.

### Blocked / pending (what still needs a data source)

- **Transaction-history / indexer source** — the gas-pattern detector, the bridge-only detector, and the funding-cluster detector all have their input shapes and pure detectors implemented, but NO caller can fill them from production data today: `lib/score.ts` reads only nonce + balance via public RPC, never a transaction list. Until an indexer (or equivalent tx-history source) exists, these three report "unknown" in production and only their synthetic tests exercise them. Same for last-activity days (score decay input) — first activity has a source (`lib/wallet-age.ts`), last activity does not.
- **Persisting experimental signals in the shadow table** — needs a DDL change (`v2_trust_shadow` has no columns for anomalies/decayed score/cluster flag); deferred, not required for the shadow return to exist.
- **Calibration on real traffic** — all thresholds here (180-day dormancy, 3x gas move, 80% bridge share, 0.2%/day decay, cluster sizes 3/5/10) are uncalibrated heuristics, chosen to be gentle and flag-only. None may become a penalty or a gate until FP/FN rates are measured on real shadow data.
- **Real MPC** — not relevant to this phase (Phase 2 docs/circuits untouched).
