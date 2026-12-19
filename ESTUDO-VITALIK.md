# Estudo Vitalik — o que ele fez, como ele pensa e o que isso muda no Spiral ID

> Pedido do Dev (2026-12-15): "estuda tudo que ele fez" e "aja igual ele no nosso projeto".
> Este documento estuda Vitalik Buterin a partir de fontes primárias (blog dele e papers) e traduz o pensamento dele em decisões concretas para o Spiral ID: prova de humanidade sem documento e sem biometria, "Prove you're human.", score por atividade on-chain multi-rede, Spiral Pass (`@handle` / link curto) e API para comunidades barrarem bots.
>
> Espírito adotado: **primeiros princípios, modelo de ameaças honesto, privacidade por padrão, custo de Sybil e incentivos, simplicidade auditável e longo prazo.**

---

## 0. Quem é ele, em uma frase por camada

- **Construtor de protocolo**: co-criou o Ethereum — uma máquina neutra onde qualquer um roda programas sem pedir permissão.
- **Designer de mecanismos**: pensa em sistemas como *algoritmo + incentivos*; a pergunta nunca é "as pessoas vão se comportar?", e sim "o que acontece quando alguém tenta trapacear, e quanto custa?".
- **Pensador de identidade**: é quem mais escreveu a sério sobre *proof of personhood* (provar que cada conta é uma pessoa única) sem entregar documento nem biometria a uma autoridade central.
- **Defensor de privacidade com ZK**: provar sem revelar é, para ele, a ferramenta que separa resistência a Sybil de vigilância.

---

## 1. Proof of personhood: o problema exato

Fonte principal: ["What do I think about biometric proof of personhood?"](https://vitalik.eth.limo/general/2023/07/24/biometric.html) (2023).

Definição dele, simples e brutal: um sistema de proof of personhood cria **uma lista de chaves públicas onde cada chave é controlada por um humano único**. Se você é humano, coloca **uma** chave na lista. Não consegue colocar duas. Se é bot, não coloca nenhuma. Idealmente, sem revelar *qual* humano você é.

Por que importa: sem isso, governança descentralizada é capturada por quem tem dinheiro, serviços só barram spam cobrando caro (excluindo quem tem pouco), e a alternativa vira identidade governamental (passaporte, cartão) — que sacrifica privacidade e pode ser atacada pelos próprios governos.

Aplicações que ele lista: airdrops, vendas com termos melhores para quem tem menos, voto em DAOs, semear sistemas de reputação, quadratic voting/funding, proteção contra bots em redes sociais e alternativa a CAPTCHA. É exatamente o nosso mercado inicial: comunidades Discord/Telegram e airdrops/promoções.

### As abordagens e os trade-offs (tabela dele, resumida)

| Abordagem | Privacidade | Acessibilidade | Descentralização | Segurança contra "pessoas falsas" |
|---|---|---|---|---|
| Grafo social (vouching) | Baixa | Baixa | Alta | Alta, se bem feito |
| Biometria em hardware comum (celular) | Baixa | Alta | Alta | Baixa (deepfake) |
| Biometria em hardware especializado (Orb/World ID) | Alta | Média | Baixa | Média |

Pontos que ele faz e que importam para nós:

1. **Não existe forma ideal.** Cada paradigma tem força e fraqueza próprias; a saída madura é **combinar técnicas complementares**, não apostar tudo numa só.
2. **Grafo social** (Proof of Humanity, BrightID, Circles): humanos verificados atestam outros humanos, com penalidade para quem atesta falso. Vantagens: sem hardware especial, sem coletar biometria, amigável a pseudônimos e — crucial — **pode dar um score numérico nuançado em vez de um sim/não binário frágil**. Fraquezas: bootstrapping (precisa conhecer alguém dentro), vazamento do grafo social, desigualdade (quem é bem conectado gera mais IDs) e risco de colapsar em KYC centralizado disfarçado.
3. **Biometria especializada** (World ID/Orb): privacidade surpreendentemente boa via ZK (prova que você está no conjunto sem dizer quem é), mas centralização no hardware — se um fabricante de Orb for malicioso ou hackeado, gera IDs falsos ilimitados; governos podem banir Orbs ou coagir escaneamentos.
4. **Ataques que valem para todos**: vender/alugar IDs (contratar gente real por pouco dinheiro é hoje mais barato que deepfake), roubo de celular/chave, coerção governamental. Mitigação elegante dele: **permitir re-registro que cancela o ID anterior** — quem vendeu o ID pode simplesmente se re-registrar e invalidar o que vendeu, o que destrói a credibilidade da venda. Isso também resolve celular roubado.
5. **Score > binário**: um sistema binário "humano/não-humano" que rejeita alguém por engano "despessoaliza" a pessoa por completo; um score gradual pode ser moderadamente injusto, mas não exclui ninguém por completo. **Isso valida diretamente o desenho atual do Spiral ID (0–100, selo aos 50).**
6. **Pseudonimidade é compatível**: dá para permitir N contas a custo quadrático (N contas por N²), em vez de fingir que cada pessoa tem uma única identidade para tudo.

Frase de fechamento dele que deveria estar na nossa parede: sem proof of personhood, o mundo tende a ser dominado por **identidade centralizada, dinheiro, comunidades pequenas e fechadas — ou uma combinação dos três**.

---

## 2. Soulbound, DeSoc e pluralidade: identidade é multidimensional

Fontes: ["Soulbound"](https://vitalik.eth.limo/general/2022/01/26/soulbound.html) (2022) e o paper ["Decentralized Society: Finding Web3's Soul"](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4105763) (Weyl, Ohlhaver e Buterin, 2022).

- **Soulbound token (SBT)**: credencial **não transferível** ligada a uma conta ("Soul") — compromissos, afiliações, conquistas. Se pudesse ser comprado, perderia o sentido; é o mesmo princípio de um diploma ou de um selo de "eu estava lá".
- **DeSoc (sociedade descentralizada)**: em vez de só ativos financeiros transferíveis, a rede codifica **relações de confiança**. Aplicações: recuperação comunitária de carteira, governança resistente a Sybil, mercados com direitos compartilhados.
- **Pluralidade**: identidade não é um número único; é um feixe de afiliações em comunidades diferentes, em escalas diferentes. Comunidades e pessoas se co-determinam de baixo para cima. Não há exigência de nome legal nem de "uma Soul por humano" no nível do protocolo — a unicidade emerge das relações.
- **Desconto por correlação**: na governança, votos de pessoas muito parecidas/conectadas deveriam pesar menos que votos de pessoas diversas — é a defesa matemática contra colusão e brigading.
- Em 2024 ele reforçou: "sociedade anônima" pura não funciona porque **colusão é irresolúvel** sem alguma noção multidimensional de identidade; sem isso, sistemas descentralizados recaem em centralização.

Leitura para o Spiral ID: o Spiral Pass é, em espírito, uma credencial soulbound — vale porque está ligado àquela pessoa/carteira e não pode ser simplesmente comprado e transferido. E o score deveria evoluir de "atividade" para **feixe de sinais** (atividade, tempo, afiliações, atestações), não um único número mágico.

---

## 3. ZK e privacidade: provar sem revelar

Fontes: o post de biometria acima; [Semaphore — Proofs](https://docs.semaphore.pse.dev/guides/proofs); [MACI](https://maci.pse.dev/docs/introduction); paper [Privacy Pools](https://privacy-pools-website.vercel.app/whitepaper.pdf) (Buterin et al., 2023).

O padrão que ele defende em tudo:

1. **Membership proof**: provar "minha chave está no conjunto de humanos verificados" **sem dizer qual chave é**. É assim que o World ID usa ZK-SNARK e que ferramentas como Sismo anonimizam Proof of Humanity. Ele faz questão de dar crédito: projetos crypto-native se importam com essa anonimização; soluções centralizadas de identidade, não.
2. **Nullifier**: um valor único por pessoa por contexto (escopo). Você prova que é membro do grupo e gera um nullifier determinístico daquele escopo — se tentar de novo no mesmo escopo, o nullifier repete e o sistema rejeita, **sem saber quem você é**. É a peça que permite "um humano, uma ação" com privacidade. O Semaphore é a implementação de referência: identidade secreta, grupo como árvore de Merkle, prova de pertencimento + nullifier por escopo.
3. **RLN (Rate-Limiting Nullifier)**: estende o nullifier para rate limit anônimo — passar do limite expõe/queima a identidade secreta. Spam vira autossabotagem criptográfica.
4. **MACI (Minimal Anti-Collusion Infrastructure)**, proposta dele: votos criptografados, coordenador que processa e publica prova ZK de que a apuração foi correta, e **troca de chave negável** — você pode invalidar seu voto anterior sem ninguém saber, então não consegue provar para um subornador como votou. Voto que não pode ser provado não pode ser vendido.
5. **Privacy Pools**: provar que seus fundos **não** vêm de fontes ilícitas sem revelar seu histórico inteiro — privacidade e conformidade coexistindo via prova de pertencimento/exclusão em conjuntos de associação.

Princípio geral: **revelar o mínimo necessário para a decisão**. A comunidade precisa saber "é humano único, score ≥ 50, ainda não entrou neste airdrop" — não precisa da carteira, do histórico nem do grafo social da pessoa.

---

## 4. Mecanismos e incentivos: o custo de trapacear é o produto

Fontes: ["On Collusion"](https://vitalik.eth.limo/general/2019/04/03/collusion.html) (2019); paper ["A Flexible Design for Funding Public Goods"](https://arxiv.org/pdf/1809.06421) (Buterin, Hitzig e Weyl — quadratic funding).

- **Mecanismo = algoritmo + incentivos.** Todo sistema que distribui algo valioso (dinheiro, voto, acesso) será atacado por quem lucra com isso. Desenhar sem modelo de ataque é desenhar para o mundo imaginário.
- **Identidade é o calcanhar de Aquiles de todo mecanismo democrático**: quadratic voting/funding só funciona se uma pessoa não puder fingir ser muitas. Dividir US$ 100 em cem identidades de US$ 1 inverte a defesa e captura o bônus de amplitude. **É por isso que proof of personhood é infraestrutura, não enfeite.**
- **Quadratic funding**: o financiamento de um projeto é proporcional ao quadrado da soma das raízes quadradas das contribuições — **o número de pessoas importa mais que o tamanho de cada cheque**. Lição de desenho: retornos decrescentes por identidade, bônus por diversidade real.
- **Colusão é o ataque padrão**, não a exceção: auto-voto, plutocracia, suborno, empréstimo de tokens para votar, identidades falsas em massa. Defesas: tornar a trapaça cara, negável ou detectável (MACI), limitar pares que sempre agem juntos (pairwise-bounded QF), descontar correlação.
- **A meta de um sistema de identidade**: fácil conseguir **uma** identidade, difícil conseguir **muitas**. Não é "impossível trapacear" — é uma curva de custo. Governo/KYC também falha sob incentivo suficiente, e ainda concentra poder.

Tradução direta: **o Spiral ID não vende certeza; vende custo de Sybil.** Cada identidade falsa precisa de carteira com histórico, tempo e taxas. Mil bots = mil carteiras financiadas e envelhecidas. Isso mata o spam em massa, que é a maior parte do problema — e é a promessa honesta que já fazemos ("encarece bot/Sybil", nunca "à prova de IA").

---

## 5. Filosofia de construção

Fontes: [credible neutrality](https://wiki.p2pfoundation.net/Credible_Neutrality) (ensaio de 2020, republicado); ["What do I think about Community Notes?"](https://vitalik.eth.limo/general/2023/08/16/communitynotes.html); ["Simplifying the L1"](https://vitalik.eth.limo/general/2025/05/03/simplel1.html); ["My techno-optimism"](https://vitalik.eth.limo/general/2023/11/27/techno_optimism.html); ["The promise and challenges of crypto + AI applications"](https://vitalik.eth.limo/general/2024/01/30/cryptoai.html).

1. **Credibilidade neutra (credible neutrality)**: um mecanismo é credivelmente neutro se, só de olhar o desenho, dá para ver que ele não favorece ninguém. Quatro regras: (i) não escrever pessoas nem resultados específicos na regra; (ii) código aberto e execução publicamente verificável; (iii) manter simples; (iv) não mudar toda hora. Não basta ser justo — precisa **parecer justo de um jeito verificável**, até para quem desconfia.
2. **Simplicidade é segurança**: menos peças móveis = menos superfície de ataque social e técnico. Algoritmo que ninguém entende esconde viés e bug. Se um resultado muda, deve haver uma história simples e legível do porquê.
3. **Descentralização como resistência à captura**, não como slogan: o objetivo é que nenhum ator — empresa, governo, baleia — consiga mudar as regras ou excluir pessoas arbitrariamente.
4. **Recuperação e erro humano fazem parte do desenho**: account abstraction e recuperação social (guardians) porque perder a chave não pode significar perder a identidade. Re-registro que cancela o anterior é a mesma ideia no proof of personhood.
5. **Longo prazo e vigilância**: sistemas de identidade levam anos para acertar a fórmula; a comunidade deve empurrar por código aberto, auditorias de terceiros e alternativas em cada categoria. Desconfiar de si mesmo inclusive.
6. **Crypto + IA**: a pergunta certa é como distinguir humano de máquina **sem empoderar uma autoridade central** para decidir quem é quem. IA como interface que protege o usuário é promissora; IA opaca como juíza de humanidade, não.

---

## 6. Críticas e limites — onde ele pode estar errado

Honestidade intelectual faz parte do método dele; então, as contestações sérias:

1. **SBTs/DeSoc podem ser solução em busca de problema.** Críticos (ex.: Polynya) argumentam que identidade e reputação são complexas e subjetivas demais para virar número em blockchain, e que credenciais verificáveis off-chain (VCs/DIDs) resolvem a maior parte com menos exposição. A visão grandiosa de DeSoc não se realizou em escala; o que pegou foi o padrão de credencial não transferível.
2. **Pluralidade pode virar sistema de castas digitais.** Críticos do campo cypherpunk (ex.: Vinay Gupta) dizem que identidade multidimensional rica cria direitos e exclusões, contra o espírito de anonimato — e que o problema real é político, não de identidade.
3. **Biometria, mesmo com ZK, concentra a coleta.** Reguladores em vários países (incluindo o Brasil, que barrou pagar por escaneamento de íris) atacaram consentimento, coleta em populações vulneráveis e o fato de uma empresa operar o cadastro biométrico global. A criptografia protege o uso; não resolve a coleta nem o hardware proprietário.
4. **Mecanismos elegantes dependem de identidade que não existe ainda.** Quadratic funding/voting funcionam na teoria e tropeçam em Sybil e colusão na prática; cada rodada real precisa de camadas anti-fraude adicionais.
5. **Descentralização prometida costuma atrasar.** Governança, fabricantes de hardware e coordenadores tendem a recentralizar ("armadilha dos protocolos federados"). A credibilidade neutra é fácil de enunciar e difícil de manter sob pressão comercial.
6. **Acessibilidade continua sendo o gargalo**: grafo social exclui quem não conhece ninguém dentro; Orb exclui quem está longe; atividade on-chain exclui quem nunca teve carteira. Todo sistema escolhe quem fica de fora — a obrigação é saber quem e por quê.

---

## 7. O que isso muda no Spiral ID

### Agora (decisões que já valem e devem ser defendidas)

1. **Score gradual, não binário.** 0–100 com selo aos 50 está alinhado ao argumento dele contra o sim/não frágil. Manter e explicar assim na página `/trust`: ninguém é "despessoalizado" por uma rejeição; a pessoa vê o que falta.
2. **Promessa honesta de custo de Sybil.** Nunca "à prova de IA/bot". A frase certa é a de mecanismo: cada identidade falsa custa carteira, histórico, tempo e taxas; spam em massa fica caro. Publicar esse modelo de ameaças (quem ataca, quanto custa, o que ainda passa) é credibilidade neutra aplicada.
3. **Regra pública, simples e estável.** Fórmula do score documentada (tetos por rede, retorno decrescente, testnet valendo pouco), mesma regra para todos, mudanças raras e anunciadas. Nada de ajuste manual de score de pessoa específica — isso quebraria a neutralidade crível.
4. **Privacidade do passe por padrão.** Passe privado retorna 404 em tudo; visibilidade é opt-in; carteira mascarada. O mínimo revelado para a decisão de quem consulta.
5. **API como infraestrutura neutra.** Comunidades consultam "humano verificado? score?" com chave e rate limit; a regra é a mesma para qualquer comunidade. Sem vender exceção.

### Próxima fase (na ordem do pensamento dele)

1. **Nullifier por contexto na API.** O salto conceitual mais importante: em vez de a comunidade receber sempre o mesmo identificador da pessoa, ela recebe uma prova com **nullifier daquele escopo** (ex.: aquele airdrop, aquele servidor). A pessoa prova "sou humana única e ainda não usei aqui" sem ser rastreável entre comunidades. Começar com compromisso assinado + nullifier derivado (passo real e honesto), evoluir para prova ZK de pertencimento ao conjunto de verificados (Semaphore é a referência).
2. **Sinais sociais como segunda perna.** Atividade on-chain sozinha é comprável com tempo e dinheiro; vouching com custo (quem atesta perde score/reputação se atestar bot) é a perna complementar que ele recomenda. Desenhar com desconto por correlação: dez atestações do mesmo círculo valem menos que três de círculos diferentes.
3. **Idade e diversidade de sinais, não só volume.** Tempo de carteira, redes diferentes, contrapartes diversas — retorno decrescente em tudo, no espírito quadrático: o segundo sinal independente vale mais que o décimo sinal igual.
4. **Re-registro e recuperação.** Permitir rotacionar a carteira do passe cancelando a anterior (destrói o mercado de passe vendido/roubado) e, depois, recuperação social com guardians. Perder a chave não pode apagar a humanidade da pessoa.
5. **Credencial soulbound opcional.** Emitir o selo Verified Human como credencial não transferível que outras aplicações leem, sem transformar o passe em ativo negociável. Sem token, sem mercado secundário de humanidade.
6. **Transparência verificável.** Código e fórmula auditáveis, página de status/health pública, `security.txt`, relatórios de auditoria publicados. Credibilidade neutra se prova mostrando, não afirmando.

### Não fazer (armadilhas que o estudo condena)

1. **Não coletar biometria nem documento** para "resolver de vez" — troca o nosso diferencial pela centralização e pelo problema de consentimento do World ID. Se um dia houver nível forte opcional, que seja decisão explícita e separada, nunca o caminho padrão.
2. **Não prometer ZK antes de existir.** Score de atividade não é prova ZK; dizer que é destruiria exatamente a credibilidade que o método dele exige.
3. **Não virar oráculo opaco de humanidade.** Nada de modelo de IA caixa-preta decidindo quem é humano sem regra legível e contestável.
4. **Não vender nem leiloar humanidade**: sem token de passe, sem transferência de selo, sem "score premium" comprável. Influência comprável é plutocracia com outro nome.
5. **Não guardar o que não precisamos**: grafo social completo, histórico bruto e dados pessoais são passivo de privacidade e alvo de coerção. Guardar compromissos e hashes; revelar o mínimo.
6. **Não mudar a regra toda hora** nem criar exceção para parceiro grande. Neutralidade crível morre na primeira exceção silenciosa.

---

## Fontes

Primárias (Vitalik e coautores):

- What do I think about biometric proof of personhood? (2023) — https://vitalik.eth.limo/general/2023/07/24/biometric.html
- Soulbound (2022) — https://vitalik.eth.limo/general/2022/01/26/soulbound.html
- Decentralized Society: Finding Web3's Soul (Weyl, Ohlhaver, Buterin, 2022) — https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4105763
- On Collusion (2019) — https://vitalik.eth.limo/general/2019/04/03/collusion.html
- A Flexible Design for Funding Public Goods (Buterin, Hitzig, Weyl) — https://arxiv.org/pdf/1809.06421
- What do I think about Community Notes? (2023) — https://vitalik.eth.limo/general/2023/08/16/communitynotes.html
- My techno-optimism (2023) — https://vitalik.eth.limo/general/2023/11/27/techno_optimism.html
- The promise and challenges of crypto + AI applications (2024) — https://vitalik.eth.limo/general/2024/01/30/cryptoai.html
- Simplifying the L1 (2025) — https://vitalik.eth.limo/general/2025/05/03/simplel1.html
- Blockchain Privacy and Regulatory Compliance: Towards a Practical Equilibrium / Privacy Pools (Buterin et al., 2023) — https://privacy-pools-website.vercel.app/whitepaper.pdf
- Credible neutrality (ensaio de 2020, republicado) — https://wiki.p2pfoundation.net/Credible_Neutrality

Referências técnicas e críticas:

- Semaphore — Proofs — https://docs.semaphore.pse.dev/guides/proofs
- MACI — What is MACI? — https://maci.pse.dev/docs/introduction
- Críticas a SBTs/pluralidade e ao World ID: debates públicos citados na seção 6 (Polynya sobre SBTs; Vinay Gupta sobre pluralidade; reguladores sobre coleta biométrica e consentimento, incluindo o Brasil).

## Addendum — status 2026-12-19 (Front 6)

O estudo acima não muda; só o status do que a §7 ("Próxima fase")
previa:

- **Nullifier por contexto na API: ENTREGUE** — ZK Groth16 com
  nullifier por audiência ao vivo desde 2026-12-17 (ver
  `ZK-DESIGN.md`); cerimônia multi-party segue pendente.
- **Sinais sociais como segunda perna: ENTREGUE (parcial)** — caminho
  social Discord ao vivo desde 2026-12-17 (Community Verified, teto
  40); vouching com custo ainda não existe.
- **Idade e diversidade de sinais: ENTREGUE (parcial)** — fonte de
  idade da carteira existe (multi-chain, 2026-12-18) e o bar A exige
  90+ dias; pesos V2 seguem em shadow, sem calibração.
- **Re-registro e recuperação: PENDENTE** — recuperação existe via
  códigos (contas passkey); rotação da carteira do passe cancelando
  a anterior ainda não existe.
- **Credencial soulbound opcional: ENTREGUE (parcial)** — credencial
  Ed25519 com pseudônimo por audiência; sem token, sem mercado
  secundário (por desenho).
- **Transparência verificável: EM ANDAMENTO** — health/status
  públicos, security.txt, auditorias internas no repo; auditoria
  externa e bug bounty seguem não contratados.
