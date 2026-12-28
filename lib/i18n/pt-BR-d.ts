// ptBR dictionary, part D (sections: discordLink, giveaway, pricingSuccess, connectAuthorize, connectCallback, connectDemo, account, privacy, terms, dashboard, admin).
// Split from lib/i18n/pt-BR.ts: a single file over ~98 KB cannot be
// uploaded by scripts/deploy-vercel.py (MAX_ARG_STRLEN on
// the upload_file argv). Keep every part well under it.
export const ptBRD = {
  discordLink: {
    metaTitle: "Vincular Discord",
    metaDescription: "Vincule seu Spiral Pass à sua conta do Discord e receba o cargo de Humano Verificado.",
    eyebrow: "Spiral ID × Discord",
    heroTitleA: "Uma assinatura. ",
    heroTitleB: "Cargo concedido.",
    leadB: " — seu histórico de carteira fala por você.",
    checking: "Verificando sua sessão…",
    noCodeText: "Esta página precisa do link privado que o Discord fornece. Execute ",
    noCodeTextB: " no seu servidor e toque no botão que ele enviar.",
    noCodeBtn: "Como o bot funciona",
    signedOutIntro:
      "Duas formas de provar que você é humano — escolha uma. O link expira em 15 minutos, então não saia desta aba por muito tempo.",
    walletTitle: "Com carteira (mais forte):",
    walletText: " conecte sua carteira e assine uma mensagem gratuita — pontuação de 0 a 100, selo de Humano Verificado aos 50.",
    verifyWalletBtn: "Verificar com carteira",
    noWalletTitle: "Sem carteira:",
    noWalletText:
      " pontuamos sua própria conta do Discord — idade da conta, tempo neste servidor, cargos, boosts — até 40 pontos, selo Verificado pela Comunidade aos 28. Prova mais fraca, e só se este servidor ativou. ",
    verifyWithoutBtn: "Verificar sem carteira",
    googleTitle: "Com Google ou chave de acesso:",
    googleText: " entre, passe na verificação humana e vincule como ",
    googleTextB:
      " — conta autenticada + verificação antibot aprovada. Não é o selo de Humano Verificado, e não precisa de carteira.",
    googleBtn: "Continuar com Google / Chave de acesso",
    basicIntroA:
      "Você entrou sem carteira. Passe na verificação humana e vincule esta conta do Discord como ",
    basicIntroB:
      " — conta autenticada + verificação antibot aprovada. Não é o selo de Humano Verificado; vincular uma carteira depois é opcional.",
    humanCheckBtn: "Fazer a verificação humana",
    alreadyPassed: "Já passou na verificação? Vincule agora.",
    linkBasicBtn: "Vincular como Verificado Básico",
    grantedTitleSocial: "Verificado pela Comunidade",
    grantedTitleBasic: "Verificado Básico",
    grantedTitleWallet: "Humano verificado",
    grantedSuffix: " — cargo concedido.",
    grantedBasicText:
      "Volte ao Discord; o cargo de Verificado Básico já está no seu perfil. (Conta autenticada + verificação humana aprovada — não é o selo de Humano Verificado.)",
    grantedWalletA: "Pontuação ",
    grantedWalletB: ". Volte ao Discord; o cargo de Humano Verificado já está no seu perfil.",
    grantedSocialNote: " (Prova só do Discord — não é o selo de Humano Verificado.)",
    linkedTitle: "Vinculado.",
    linkedBasicText:
      "Este servidor ainda não escolheu um cargo de Verificado Básico — peça a um administrador para executar /setup com um basic_role.",
    linkedScoreA: "Sua pontuação é ",
    linkedScoreB: " e este servidor pede ",
    linkedScoreC: ".",
    linkedSocialRaise:
      "Contas do Discord mais antigas, mais tempo de participação aqui e mais cargos aumentam a pontuação — execute /verify no Discord novamente mais tarde, ou verifique-se com uma carteira para a pontuação completa de 0 a 100.",
    linkedWalletRaise:
      "Aumente sua atividade on-chain, toque em Recheck Score no seu painel e execute /verify no Discord novamente para receber o cargo.",
    openDashboard: "Abrir painel",
    tryAgain: "Tentar novamente",
    linkErrorDefault: "Falha ao vincular. Execute /verify no Discord para receber um novo link.",
    linkErrorNetwork: "Falha de rede. Verifique sua conexão e tente novamente.",
    linkConfirmText:
      "Vincular este Spiral Pass à sua conta do Discord? Um passe, uma conta do Discord — é isso que deixa os bots caros.",
    linkClaimBtn: "Vincular e receber cargo",
  },
  giveaway: {
    metaTitle: "Spiral ID para Sorteios",
    metaDescription:
      "Bots de sorteio coletam inscrições de graça. A Spiral ID faz cada participante provar um histórico real de carteira — ou uma conta do Discord antiga — antes de poder participar. Sem documentos, sem biometria.",
    metaOgTitle: "Spiral ID para Sorteios — Só humanos ganham",
    metaTwitterDescription:
      "Bots de sorteio coletam inscrições de graça. Os membros provam que são humanos em um minuto — com carteira, ou sem ela usando o Discord.",
    eyebrow: "Spiral ID para sorteios",
    heroTitleA: "Seu sorteio. ",
    heroTitleB: "Só humanos ganham.",
    lead: "Bots de sorteio coletam inscrições de graça — uma pessoa, cem contas, e seus membros reais nunca tiveram chance. A Spiral ID faz cada participante provar um histórico real antes de entrar: uma assinatura de carteira, ou uma conta do Discord antiga. Sem documentos, sem escaneamento facial, nada para vazar.",
    addBot: "Adicionar a Spiral ID ao Discord",
    botSoon: "Bot em lançamento",
    seePricing: "Ver preços",
    mechAria: "Dados do sorteio",
    mech1: " assinatura gratuita",
    mech2: " pontos mínimos no plano Gratuito",
    mech3: " verificados / mês no Gratuito",
    step2Title: "Os membros se verificam em um minuto",
    step2Text:
      "Cada membro conecta uma carteira, assina uma mensagem gratuita e recebe uma pontuação do seu histórico on-chain real — 50 ou mais, uma verificação humana recente e uma carteira ativa há mais de 90 dias garantem o selo de Humano Verificado. Sem carteira? Veja o caminho sem carteira abaixo.",
    step3Title: "Sorteie apenas entre humanos verificados",
    step3Text:
      "Restrinja o canal do sorteio ou o cargo de participação a membros Humano Verificado e sorteie o vencedor entre pessoas que provaram ser humanas. /stats mostra quantos membros se verificaram no seu servidor.",
    waysEyebrow: "Duas formas de provar",
    waysTitle: "Um mínimo para carteiras. Um menor só para o Discord.",
    ways: [
      {
        title: "Com carteira — Humano Verificado",
        text: "Pontuação de 0 a 100 a partir do histórico on-chain em 5 mainnets EVM: idade da conta, transações, redes, tempo. 50 ou mais, uma verificação humana recente e uma carteira ativa há mais de 90 dias garantem o selo de Humano Verificado. A verificação completa — use para sorteios de qualquer valor.",
      },
      {
        title: "Sem carteira — Verificado pela Comunidade",
        text: "Pontua a idade da conta do Discord, o tempo no servidor, cargos e boosts: máx. 40, selo aos 28, reverificado a cada 30 dias. Mais fraco por design e claramente identificado — apenas para sorteios de baixo valor (menos de US$ 10 por conta). O servidor opta por ele; nunca é Humano Verificado.",
      },
    ],
    onePassA:
      "Um passe se vincula a uma conta do Discord — criar uma segunda inscrição exige criar um segundo histórico de carteira, ou uma segunda conta do Discord antiga com meses de participação e cargos. Detalhes na ",
    onePassB: ".",
    onePassDocs: "documentação",
    honestEyebrow: "Limites honestos",
    honestTitle: "Caro de falsificar. Não é mágica.",
    honestText:
      "Uma carteira comprada ou antiga ainda pode passar — nenhum sistema é 100% à prova de bots. O que a Spiral ID faz é aumentar o preço: cada inscrição falsa precisa de uma carteira com histórico real, tempo real e taxas reais. E o caminho sem carteira é mais fraco de propósito: uma conta antiga comprada que entrou há meses e ganhou cargos ainda pode passar, por isso ele só serve para sorteios de baixo valor e o selo é identificado como Verificado pela Comunidade, nunca Humano Verificado. Em escala de comunidade, a diferença entre uma inundação e um gotejamento é o preço de falsificar mais uma conta.",
    readDocs: "Ler a documentação",
    trustSafety: "Confiança e Segurança",
    faqEyebrow: "FAQ",
    faqTitle: "Perguntas, respondidas",
    faq: [
      {
        q: "Os membros precisam de carteira para participar?",
        a: "Não. Membros com carteira se verificam com uma assinatura gratuita. Membros sem carteira podem se verificar apenas com a conta do Discord — se o administrador ativou o caminho sem carteira com /setup social:true. Veja \"Sem carteira — Verificado pela Comunidade\" acima para saber como funciona e quais são os limites.",
      },
      {
        q: "E se um membro real pontuar menos de 50?",
        a: "Ele ainda não recebe o cargo. A pontuação cresce conforme o histórico da carteira cresce — idade, atividade e redes contam — e ele pode verificar novamente a qualquer momento. Uma carteira nova sem histórico pontua pouco de propósito: é o preço que os bots também pagam.",
      },
      {
        q: "O bot lê nossas mensagens?",
        a: "Não. O bot pede apenas Gerenciar Cargos — nunca Administrador — e não consegue ler mensagens. Ele concede o cargo, nada mais. A pontuação de um membro nunca é publicada nos seus canais.",
      },
      {
        q: "Quanto custa?",
        a: "Grátis para os membros, sempre. Para o servidor, o plano Gratuito cobre 1 servidor e até 100 membros verificados por mês — o suficiente para a maioria dos sorteios pequenos. O Community (US$ 9/mês) é ilimitado, com pontuação mínima personalizada.",
      },
    ],
    finalTitle: "Seja caro de falsificar.",
    finalText:
      "Faça o teste gratuito no seu próximo sorteio — seus membros se verificam em um minuto, e só humanos podem ganhar.",
    discordBtn: "Spiral ID para Discord",
  },
  pricingSuccess: {
    metaTitle: "Pagamento concluído",
    metaDescription: "O pagamento do seu plano Spiral ID foi confirmado — ative-o no seu servidor do Discord.",
    eyebrow: "Pagamento concluído",
    heroTitleA: "Pago. ",
    heroTitleB: "Agora aponte-o para o seu servidor.",
    lead: "A Stripe confirmou seu pagamento. Um último passo: diga-nos a qual servidor do Discord este plano pertence, e ele será ativado assim que você resgatá-lo aqui. Se você já escolheu seu servidor antes de pagar, o plano já está ativo nele — não é preciso resgatar.",
    receiptTitle: "Encontre seu recibo",
    receiptTextA:
      "Esta página precisa da sessão de checkout da Stripe. Abra o link de confirmação de pagamento no e-mail do recibo, ou escreva para ",
    receiptTextB: " com o e-mail usado no pagamento e o nome do seu servidor — nós ativamos manualmente.",
    noteA:
      "Nada mais é cobrado automaticamente além do seu plano: planos mensais são renovados pela Stripe, e você pode cancelar a qualquer momento pelo recibo da Stripe ou por e-mail para ",
    noteB: ".",
    backPricing: "Voltar para Preços",
    addBot: "Adicionar o bot",
    claimTitle: "Ative-o no seu servidor",
    claimText:
      "Cole o ID do seu servidor do Discord e o e-mail usado no pagamento. Para copiar o ID do servidor: ative o Modo Desenvolvedor no Discord, clique com o botão direito no nome do servidor, Copiar ID do Servidor.",
    claimGuildLabel: "ID do servidor do Discord",
    claimGuildPlaceholder: "1582737720625860640",
    claimEmailLabel: "E-mail usado no checkout",
    claimEmailPlaceholder: "voce@comunidade.com",
    claimActivate: "Ativar plano",
    claimActivating: "Ativando…",
    claimErrorDefault: "Não foi possível ativar o plano",
    claimErrorNetwork: "Erro de rede — tente novamente",
    claimDoneTitle: "Plano ativo",
    claimDoneA: "O plano ",
    claimDoneB: " agora está ativo no seu servidor. Os membros podem se verificar com ",
    claimDoneC: " e seus limites são atualizados imediatamente.",
    claimEndsA: " Esta campanha vai até ",
    claimEndsB: ".",
    claimStatsA: "Execute ",
    claimStatsB: " no seu servidor para ver o plano e o uso. Dúvidas? ",
  },
  pricingCancelled: {
    metaTitle: "Checkout cancelado",
    metaDescription: "Seu checkout da Spiral ID foi cancelado — nada foi cobrado.",
    eyebrow: "Checkout cancelado",
    heroTitleA: "Nada cobrado. ",
    heroTitleB: "Nada mudou.",
    lead: "Você saiu do checkout antes de pagar, então nada foi cobrado e seu plano não mudou. O plano Grátis continua cobrindo até 100 membros verificados por mês.",
    backPricing: "Voltar para Preços",
    addBot: "Adicionar o bot",
  },
  connectAuthorize: {
    eyebrow: "Spiral Connect",
    invalidTitleA: "Pedido de login ",
    invalidTitleB: "inválido.",
    invalidDefault: "Não foi possível validar este pedido de autorização.",
    signInTitleA: "Entrar com ",
    signInTitleB: "Spiral ID?",
    leadA: " está pedindo para você entrar com sua Spiral ID. Aprove apenas se você reconhecer este app.",
    learnTitleA: "O que ",
    learnTitleB: " vai saber",
    learnText:
      "Desmarque qualquer item que você prefira não compartilhar — o app só recebe o que ficar marcado. O login em si está sempre incluído e não pode ser desmarcado.",
    notLearnText:
      "Ele não saberá seu endereço de carteira nem sua pontuação exata — esses dados nunca são compartilhados. Seu ID aqui é privado deste app e não pode ser vinculado ao seu ID em nenhum outro app.",
    requiredNote: " (Obrigatório — é o próprio login.)",
    approveBtn: "Aprovar login",
    denyBtn: "Recusar",
    scopes: {
      openid: {
        title: "Entrar com sua conta",
        detail: "Obrigatório. O app recebe um ID privado seu que só ele pode usar — não sua carteira, não seu nome.",
      },
      "profile-minimal": {
        title: "Seu handle do Spiral Pass",
        detail: "Seu @handle público, se você definiu um. Nada mais sobre seu passe.",
      },
      verified_human: {
        title: "Se você tem o selo de Humano Verificado",
        detail: "Um simples sim ou não. O app nunca vê seu endereço de carteira.",
      },
      basic_verified: {
        title: "Se você tem o Verificado Básico",
        detail:
          "Um simples sim ou não: sua conta autenticada passou na verificação humana. Não é o selo de Humano Verificado — ele exige carteira, 50+ pontos e carteira ativa há mais de 90 dias.",
      },
      score_band: {
        title: "Sua faixa de pontuação",
        detail: "Uma faixa aproximada — abaixo de 50, 50–74 ou 75–100. Nunca sua pontuação exata.",
      },
    },
  },
  connectCallback: {
    eyebrow: "Spiral Connect — Demonstração",
    heroTitleA: "Login feito com ",
    heroTitleB: "Spiral ID.",
    exchanging: "Trocando o código de autorização…",
    errorPrefix: "O login não foi concluído: ",
    noCode: "Nenhum código de autorização foi retornado.",
    noPkce: "Este navegador não iniciou o login (dados PKCE ausentes). Comece novamente pela página de demonstração.",
    stateMismatch: "State incompatível — esta resposta não pertence ao login iniciado por este navegador.",
    tokenFailed: "falha na troca do token",
    claimsTitle: "Claims verificados do ID-token",
    subLabel: "Seu ID para este app (sub)",
    verifiedHumanLabel: "Humano Verificado",
    scoreBandLabel: "Faixa de pontuação",
    yes: "Sim",
    no: "Não",
    claimsTextA:
      "Isso é tudo que o app soube: um ID privado, se você tem o selo de Humano Verificado e uma faixa aproximada de pontuação. Sem endereço de carteira, sem pontuação exata. Em uma integração real, o app verifica a assinatura deste token em ",
    claimsTextB: " antes de confiar nele.",
    claimsJwks: "/.well-known/jwks.json",
  },
  connectDemo: {
    metaTitle: "Spiral Connect — Demonstração",
    metaDescription:
      "Demonstração do Continuar com Spiral ID: o fluxo real de Código de Autorização com PKCE neste site — entre, consinta e veja os claims verificados do ID-token. Somente para dev/teste.",
    eyebrow: "Spiral Connect — Demonstração",
    heroTitleA: "Continuar com ",
    heroTitleB: "Spiral ID.",
    leadA:
      "Um login para qualquer app, provando que você é humano — sem documentos, sem biometria e sem entregar ao app sua carteira ou sua pontuação exata. Esta demonstração executa o fluxo real neste site para o cliente público de demonstração ",
    leadB: ".",
    leadClient: "spiral-demo",
    googleBtn: "Continuar com o Google",
    spiralBtn: "Continuar com Spiral ID",
    starting: "Iniciando login…",
    googleNote:
      "O login com Google é uma opção do integrador: a Spiral ID não fornece um provedor Google. O app que integra o Spiral Connect configura seu próprio cliente OAuth do Google e URI de redirecionamento; a Spiral ID nunca vê credenciais do Google.",
    demoNoteA: "Continuar com Spiral ID executa o fluxo real para o cliente público de demonstração ",
    demoNoteB:
      ": seu navegador gera o verificador e o desafio PKCE, você entra com sua carteira e aprova os escopos solicitados, e a página de callback mostra os claims verificados do ID-token (seu ID privado para este app, Humano Verificado, faixa de pontuação). Escopos aqui: openid + verified_human + score_band — sem endereço de carteira, sem pontuação exata.",
    howTitle: "Como funciona o fluxo da demonstração",
    steps: [
      {
        title: "PKCE (S256).",
        text: "Seu navegador gera um verificador secreto de código e envia apenas seu desafio SHA-256 com o pedido de login — assim, um código de autorização roubado é inútil sozinho.",
      },
      {
        title: "State e nonce.",
        text: "Valores aleatórios novos vinculam este login a este navegador e impedem replay e CSRF.",
      },
      {
        title: "Login e consentimento.",
        text: "Você entra com sua carteira (ou identidade) e aprova os escopos solicitados na página de consentimento — o app só sabe o que você aprovar.",
      },
      {
        title: "Troca de código.",
        text: "A página de callback troca o código de autorização de uso único por tokens de acesso, ID e refresh, e mostra os claims verificados do ID-token.",
      },
      {
        title: "Escopos granulares.",
        text: "A demonstração pede apenas openid + verified_human + score_band. O app recebe um pseudônimo pareado e sabe se você é verificado — nunca seu endereço de carteira ou sua pontuação exata.",
      },
      {
        title: "Apenas redirecionamentos registrados.",
        text: "O código de autorização só pode retornar para uma URI de redirecionamento que o app registrou com antecedência (localhost aqui, subdomínios spiralid.com em produção).",
      },
    ],
    googlePara:
      "O Google aparece como opção porque os integradores podem oferecê-lo junto com a Spiral ID — cada integrador configura seu próprio provedor Google. A Spiral ID não cria provedor Google nem chama nenhuma API do Google. Chaves de acesso/WebAuthn são um passo futuro, aguardando uma decisão de suporte de navegador/plataforma.",
  },
  account: {
    metaTitle: "Conta",
    metaDescription: "Sua conta Spiral ID: métodos de login vinculados, códigos de recuperação e saída.",
    eyebrow: "Conta",
    heroTitleA: "Sua ",
    heroTitleB: "conta.",
    lead: "Todas as formas de entrar nesta identidade Spiral — e como recuperar o acesso se perder todas elas.",
    emailExists:
      "Já existe uma conta com este e-mail em outro método de login. Criamos uma identidade Spiral separada para este login — suas contas não foram unificadas. Vincule sua carteira abaixo se for a mesma pessoa.",
    linkedTitle: "Métodos de login vinculados",
    linkedText:
      "Cada método abaixo abre esta mesma identidade Spiral. A vinculação é explícita — entrar com um novo provedor nunca une duas identidades por conta própria.",
    onlyMethodNote:
      "Este é seu único método de login. Vincule outro abaixo antes de desvincular este — uma identidade sem forma de retorno fica bloqueada.",
    linkWallet: "Vincular uma carteira",
    linkGoogle: "Vincular Google",
    linkGoogleDisabled: "Vincular Google — não configurado",
    linkGoogleDisabledTitle: "O login com Google ainda não está configurado",
    walletOnlyNote:
      "Você entrou apenas com sua carteira, então ainda não há uma identidade Spiral para vincular. Vincular o Google aqui cria uma e vincula sua carteira a ela.",
    recoveryTitle: "Códigos de recuperação",
    recoveryText:
      "Dez códigos de uso único que permitem voltar a entrar se você perder todos os outros métodos. Gerar novos invalida os antigos não usados. Guarde-os em um lugar seguro — armazenamos apenas hashes, então eles nunca mais poderão ser exibidos.",
    recoveryNoIdentity:
      "Os códigos de recuperação pertencem a uma identidade Spiral. Vincule o Google acima (ou entre com uma identidade) para configurá-los.",
    saveNow: "Salve estes agora — eles não serão exibidos novamente.",
    generateBtn: "Gerar códigos de recuperação",
    generateNewBtn: "Gerar novos códigos de recuperação",
    signOutTitle: "Sair",
    signOutText:
      "Sair em todos os lugares encerra as sessões desta identidade em todos os dispositivos e navegadores — incluindo sessões de carteira vinculadas a ela.",
    signOutEverywhere: "Sair em todos os lugares",
    signOutHere: "Sair aqui",
    unlinkBtn: "Desvincular",
    unlinkedSuffixM: " desvinculado.",
    unlinkedSuffixF: " desvinculada.",
    unlinkError: "Não foi possível desvincular esse método de login.",
    signOutEverywhereError: "Não foi possível sair em todos os lugares. Tente novamente.",
    codesError: "Não foi possível gerar os códigos de recuperação.",
    providerWallet: "Carteira",
    providerGoogle: "Google",
    providerPasskey: "Chave de acesso",
    providerRecovery: "Código de recuperação",
  },
  privacy: {
    metaTitle: "Política de Privacidade",
    metaDescription: "Como a Spiral ID trata seus dados: prova de humanidade sem documentos ou biometria.",
    eyebrow: "Privacidade",
    title: "Política de Privacidade",
    updated: "Última atualização: 15 de dezembro de 2026",
    divergenceNote:
      "Esta página é uma tradução do original em inglês. Em caso de divergência, prevalece a versão em inglês.",
    introA: "A Spiral ID permite provar que você é humano ",
    introB:
      ". Esta política explica, em linguagem simples, a pequena quantidade de dados que tratamos, por quê, e as escolhas que você tem. Para dúvidas ou pedidos de privacidade, entre em contato pelo ",
    introC: ".",
    sections: [
      {
        heading: "O que nunca coletamos",
        paras: [],
        items: [
          "Nenhum documento oficial, passaporte ou número de identidade.",
          "Nenhuma biometria: sem impressão digital, reconhecimento facial ou escaneamento de íris.",
          "Nenhuma senha, frase-semente ou chave privada — nunca as digite em nenhum lugar que afirme ser a Spiral ID.",
          "Nenhum nome, endereço de e-mail ou número de telefone é necessário para se verificar ou ter um Spiral Pass.",
          "Nunca assumimos a custódia dos seus fundos. Assinar uma mensagem de login é gratuito e não move nada.",
        ],
        leaded: [],
      },
      {
        heading: "O que coletamos",
        paras: [],
        items: [],
        leaded: [
          {
            lead: "Endereço da carteira:",
            text: "o endereço público que você conecta e com o qual assina. Um endereço de carteira é público on-chain, mas ainda pode ser dado pessoal quando pode ser vinculado a uma pessoa, e nós o tratamos assim.",
          },
          {
            lead: "Pontuação de humanidade:",
            text: "uma pontuação de 0 a 100 e o estado do selo, calculados no nosso servidor a partir da atividade on-chain pública da sua carteira (contagens de transações e presença de saldo nativo) em redes EVM como Ethereum, Polygon, Base, Arbitrum e Optimism, além de atividade limitada em testnet.",
          },
          {
            lead: "Configurações do Spiral Pass:",
            text: "seu handle opcional, código curto do passe, escolha de visibilidade (privado por padrão) e data de adesão.",
          },
          {
            lead: "Dados de login:",
            text: "um nonce único (um valor aleatório que você assina para provar o controle da carteira), armazenado criptografado e válido por cerca de 10 minutos, e um cookie de sessão descrito abaixo.",
          },
          {
            lead: "Chaves de API, se você criar:",
            text: "apenas o hash com salt de cada chave — nunca a chave em si — além de um rótulo que você escolhe, uma contagem de uso e a hora do último uso.",
          },
          {
            lead: "Dados técnicos e de segurança:",
            text: "logs padrão do servidor e registros de limitação de taxa usados para operar e proteger o serviço. Os buckets de limitação são armazenados com identificadores com hash, não como endereços IP ou endereços de carteira em texto puro.",
          },
          {
            lead: "Se você nos enviar um e-mail:",
            text: "seu endereço de e-mail e o que você incluir na mensagem.",
          },
        ],
      },
      {
        heading: "Cookies",
        paras: [
          "Usamos um cookie de sessão assinado, http-only e Secure para mantê-lo conectado por até 30 dias. Sair limpa o cookie e revoga essa sessão no nosso servidor. Não usamos este cookie para publicidade.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Por que usamos estes dados",
        paras: [
          "Apenas para operar a Spiral ID: provar que você controla sua carteira, calcular sua pontuação, emitir e exibir seu Spiral Pass, responder a pedidos de verificação, fornecer a API e impedir bots, abusos e ataques. Dependendo de onde você mora, as bases legais são a execução do serviço que você pediu, nosso interesse legítimo em segurança e combate a abusos, seu consentimento quando você opta por algo (por exemplo, tornar seu passe público) e obrigações legais quando aplicáveis. Não vendemos dados pessoais.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "O que é público e o que é compartilhado",
        paras: [],
        items: [],
        leaded: [
          {
            lead: "Seu Spiral Pass é privado por padrão.",
            text: "Passes privados retornam \"não encontrado\" na página do passe, na API e no selo. Se você tornar seu passe público, qualquer pessoa com o link pode ver seu selo, pontuação, endereço de carteira mascarado, handle ou código curto e data de adesão. Você pode torná-lo privado novamente a qualquer momento.",
          },
          {
            lead: "Consultas de carteira:",
            text: "como a pontuação é derivada de atividade on-chain pública, nossa API pública pode retornar a pontuação e o estado do selo de qualquer endereço de carteira consultado — inclusive de uma carteira cujo passe é privado. Ela não revela um passe privado, handle ou data de adesão.",
          },
          {
            lead: "Endpoints de blockchain:",
            text: "para ler a atividade pública, enviamos o endereço da carteira sendo pontuada para endpoints RPC públicos das redes relevantes. Esses operadores podem ver o endereço consultado, como qualquer pessoa pode em um explorador de blocos.",
          },
          {
            lead: "Provedores de infraestrutura:",
            text: "provedores de hospedagem, banco de dados, limitação de taxa e e-mail processam dados em nosso nome para que o serviço funcione. Eles podem operar em outros países, então os dados podem ser processados fora do seu país.",
          },
          {
            lead: "Verificação humana:",
            text: "se você fizer a verificação humana opcional, o Cloudflare Turnstile executa suas verificações no seu navegador. Nós só recebemos se a verificação passou, e armazenamos um hash do token do desafio para impedir reutilização — sem documentos e sem dados biométricos.",
          },
          {
            lead: "Pedidos legais:",
            text: "podemos divulgar os dados limitados que temos se exigido por lei ou por um processo legal válido.",
          },
        ],
      },
      {
        heading: "Dados públicos de blockchain",
        paras: [
          "A atividade on-chain é pública por natureza e está fora do nosso controle. Qualquer pessoa pode ver transações vinculadas a um endereço de carteira em um explorador de blocos, e não podemos excluir nem alterar registros de blockchain. Excluir seus dados da Spiral ID não apaga seu histórico on-chain, e uma pontuação sempre pode ser recalculada a partir dessa atividade pública.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Por quanto tempo guardamos os dados",
        paras: [
          "Seu endereço de carteira, pontuação, configurações do passe e hashes de chaves de API são mantidos enquanto sua Spiral ID existir, até você excluí-los ou nos pedir. Nonces expiram em minutos e sessões em 30 dias; registros de sessões revogadas e dados de limitação de taxa são mantidos apenas pelo tempo necessário para a segurança. Logs do servidor e eventuais backups são mantidos apenas pelo tempo razoavelmente necessário para operações e segurança, e depois excluídos ou sobrescritos no curso normal.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Suas escolhas e direitos",
        paras: [
          {
            pre: "No seu painel, você pode tornar seu passe privado, alterar ou remover seu handle, revogar chaves de API e sair. Para solicitar acesso, correção ou exclusão dos seus dados da Spiral ID — ou para se opor a um uso, restringi-lo, ou retirar o consentimento quando o consentimento era a base — envie um e-mail para ",
            link: "privacy@spiralid.com",
            post: ". Para não agirmos sobre os dados de outra pessoa, podemos pedir que você assine uma mensagem com sua carteira para provar que a controla; não pediremos documentos, sua frase-semente ou sua chave privada. Responderemos dentro do prazo exigido pela lei aplicável a você.",
          },
          "Leis como a LGPD do Brasil e o GDPR da UE/Reino Unido podem dar a você direitos adicionais, incluindo reclamar à sua autoridade local de proteção de dados (no Brasil, a ANPD). A exclusão tem limites que não podemos contornar: registros públicos de blockchain, cópias de um passe que você tornou público e que outros salvaram, e dados que devemos manter por segurança ou motivos legais. Se você entrar novamente após a exclusão, um novo registro da Spiral ID será criado.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Segurança",
        paras: [
          {
            pre: "O tráfego é criptografado com TLS e HSTS. O login usa um nonce único e de curta duração, armazenado com criptografia de envelope AES-256-GCM, para que uma assinatura capturada não possa ser reutilizada. As chaves de API são exibidas uma vez, armazenadas apenas como hashes e revogáveis imediatamente. Aplicamos limites de taxa, cabeçalhos de segurança e validação de entrada em todo o serviço. Nenhum sistema é perfeitamente seguro; se você encontrar uma vulnerabilidade, conte-nos pelo ",
            link: "privacy@spiralid.com",
            post: ".",
          },
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Crianças",
        paras: [
          "A Spiral ID não é direcionada a crianças e é destinada a adultos (veja nossos Termos). Se você acredita que uma criança nos forneceu dados, entre em contato e nós os excluiremos.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Alterações",
        paras: [
          "Se esta política mudar, atualizaremos esta página e sua data, e destacaremos as alterações relevantes aqui. O uso continuado da Spiral ID após a entrada em vigor de uma alteração significa que você aceita a política atualizada.",
        ],
        items: [],
        leaded: [],
      },
    ],
  },
  terms: {
    metaTitle: "Termos de Serviço",
    metaDescription: "Termos de serviço da Spiral ID: prova de humanidade sem documentos ou biometria.",
    eyebrow: "Termos",
    title: "Termos de Serviço",
    updated: "Última atualização: 15 de dezembro de 2026",
    divergenceNote:
      "Esta página é uma tradução do original em inglês. Em caso de divergência, prevalece a versão em inglês.",
    intro: {
      pre: "Ao usar a Spiral ID — o site, o Spiral Pass e a API pública — você concorda com estes termos e com nossa Política de Privacidade. Se não concordar, não use o serviço. Dúvidas: ",
      link: "legal@spiralid.com",
      post: ".",
    },
    sections: [
      {
        heading: "1. Elegibilidade",
        paras: [
          "Você deve ter pelo menos 18 anos e ser legalmente capaz de concordar com estes termos. Se você usa a Spiral ID ou sua API para uma organização, confirma que está autorizado a vincular essa organização. Você é responsável por cumprir as leis aplicáveis a você.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "2. O serviço",
        paras: [
          {
            pre: "A Spiral ID é um sinal de prova de humanidade. Você conecta uma carteira e assina uma mensagem gratuita para provar que a controla — sem documentos, sem biometria, sem senha e sem aprovação de transação ou token. Calculamos uma pontuação de humanidade (0–100) no nosso servidor a partir da atividade on-chain pública da carteira em várias redes; uma pontuação de 50 ou mais, junto com uma verificação humana recente e uma carteira ativa há mais de 90 dias, garante o selo de Humano Verificado, que você pode compartilhar por meio de um Spiral Pass em ",
            code: "spiralid.com/@handle",
            mid: " ou um link curto ",
            code2: "spiralid.com/p/<code>",
            post: ". Nunca assumimos a custódia dos seus fundos ou chaves.",
          },
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "3. O que a pontuação é — e o que não é",
        paras: [
          "A pontuação é um sinal de atividade, não uma garantia. Ela não prova identidade legal, unicidade, intenção ou confiabilidade, e não é uma prova de conhecimento zero por si só: hoje ela é calculada no nosso servidor a partir de dados públicos, e não afirmamos o contrário. A atividade pode ser simulada ou uma carteira com histórico pode trocar de mãos, então o selo aumenta o custo da humanidade falsa em vez de eliminá-la. Pontuações, limites e metodologia podem mudar à medida que melhoramos o sistema, e sua pontuação pode subir ou descer conforme a atividade e os dados de rede mudam. Comunidades e plataformas decidem por si mesmas como usar o sinal.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "4. Suas responsabilidades",
        paras: [],
        items: [
          "Verifique apenas carteiras que você controla, e mantenha sua carteira, chaves e dispositivos seguros. Nunca pedimos sua frase-semente ou chave privada.",
          "Você é responsável pela atividade sob sua carteira, passe e chaves de API.",
          "Mantenha as configurações de visibilidade e handle do seu passe como pretende; um passe público é visível para qualquer pessoa com o link.",
        ],
        leaded: [],
      },
      {
        heading: "5. Uso aceitável",
        paras: [
          "Você não deve:",
          {
            pre: "Se você encontrar uma vulnerabilidade de segurança, reporte-a para ",
            link: "privacy@spiralid.com",
            post: " em vez de explorá-la.",
          },
        ],
        items: [
          "usar bots, scripts ou automação para criar passes, inflar pontuações ou simular atividade humana;",
          "operar várias carteiras ou passes para contornar limites de uma pessoa, banimentos, limites de taxa ou regras de elegibilidade, ou para reivindicar recompensas destinadas a pessoas distintas (abuso Sybil);",
          "comprar, vender, alugar ou transferir uma carteira, passe, handle ou selo para deturpar quem está por trás dele;",
          "personificar outra pessoa ou organização, ou usar um handle que infrinja marcas registradas ou engane outras pessoas;",
          "raspar, enumerar ou sondar passes, handles ou códigos curtos, ou tentar acessar passes privados ou dados de outros usuários;",
          "interferir, sobrecarregar ou atacar o serviço, contornar limites de taxa ou controles de segurança, ou usar a Spiral ID para infringir a lei ou facilitar fraudes.",
        ],
        leaded: [],
      },
      {
        heading: "6. Spiral Pass e handles",
        paras: [
          "Seu passe é privado até você torná-lo público, e você pode torná-lo privado ou remover seu handle a qualquer momento no seu painel. Handles são por ordem de chegada e podem ser retomados se personificarem outras pessoas, infringirem direitos, forem reservados ou violarem estes termos. Um passe é um sinal sobre a atividade de uma carteira, não um documento de identidade, e não deve ser apresentado como tal.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "7. API e chaves de API",
        paras: [],
        items: [
          "A API pública de verificação permite que comunidades e plataformas verifiquem um passe público ou a pontuação de uma carteira. Passes privados retornam \"não encontrado\".",
          "Aplicam-se limites de taxa: atualmente 60 requisições/minuto por IP sem chave, e 600 requisições/minuto por chave e por IP com uma chave válida. Podemos alterar os limites para proteger o serviço.",
          "As chaves de API são exibidas por completo uma vez, armazenadas por nós apenas como hashes, e são sua responsabilidade: mantenha-as em segredo, não as compartilhe nem as incorpore em código público, e revogue qualquer chave que suspeite ter sido exposta. A atividade feita com sua chave é tratada como sua. Até 10 chaves ativas por carteira.",
          "Não use a API para criar perfis de indivíduos além do estado de verificação que ela retorna, para enumerar passes ou carteiras em escala, ou para revender acesso bruto à API. Faça cache com respeito e honre as respostas de limitação de taxa.",
        ],
        leaded: [],
      },
      {
        heading: "8. Serviços e redes de terceiros",
        paras: [
          "A Spiral ID depende do seu provedor de carteira, de redes públicas de blockchain e endpoints RPC, e de provedores de infraestrutura. Não os controlamos; seus dados podem estar atrasados, incompletos ou indisponíveis, e os próprios termos deles se aplicam ao seu uso. Transações on-chain que você faz em outros lugares são sua responsabilidade e são irreversíveis.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "9. Propriedade",
        paras: [
          "A Spiral ID, seu nome, logotipo, selo, site e software pertencem à Spiral ID ou a seus licenciadores. Estes termos concedem a você um direito limitado, não exclusivo e revogável de usar o serviço e de exibir seu próprio Spiral Pass e selo com veracidade. Sua carteira e sua atividade on-chain continuam sendo suas. Se você nos enviar feedback, podemos usá-lo para melhorar o serviço sem lhe dever nada.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "10. Suspensão e encerramento",
        paras: [
          "Podemos suspender ou encerrar o acesso, revogar chaves de API, retomar handles ou tornar um passe privado se você violar estes termos, abusar do serviço ou criar risco para a Spiral ID ou outras pessoas — imediatamente quando necessário para interromper um abuso em andamento. Você pode parar de usar a Spiral ID a qualquer momento, tornar seu passe privado, revogar suas chaves e solicitar a exclusão dos seus dados conforme descrito na Política de Privacidade. Seções que por natureza devem sobreviver ao encerramento (propriedade, responsabilidade e estas frases) sobrevivem.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "11. Disponibilidade e isenções",
        paras: [
          "O serviço é fornecido \"como está\" e \"conforme disponível\", sem garantias de qualquer tipo. Não prometemos que o serviço será ininterrupto ou livre de erros, que qualquer pontuação seja precisa ou completa, ou que qualquer comunidade aceitará um Spiral Pass. Podemos alterar, suspender ou descontinuar recursos, incluindo a metodologia de pontuação e o comportamento da API, mantendo o contrato publicado da API tão estável quanto razoavelmente possível.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "12. Limitação de responsabilidade",
        paras: [
          "Na máxima extensão permitida por lei, a Spiral ID não é responsável por danos indiretos, incidentais ou consequentes, lucros cessantes, recompensas ou airdrops perdidos, ou perdas decorrentes de decisões suas ou de terceiros com base em uma pontuação ou selo, de comprometimento de carteira ou chave do seu lado, ou de redes e serviços de terceiros. Nada nestes termos limita a responsabilidade que não pode ser limitada por lei, nem direitos que você tenha sob a lei aplicável de defesa do consumidor ou de proteção de dados.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "13. Alterações nestes termos",
        paras: [
          "Podemos atualizar estes termos conforme o serviço evolui. A versão atualizada será publicada aqui com uma nova data, e alterações relevantes serão destacadas aqui. O uso continuado após a entrada em vigor de uma alteração significa que você aceita os termos atualizados; se não os aceitar, pare de usar o serviço.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "14. Contato",
        paras: [
          {
            pre: "Dúvidas legais sobre estes termos: ",
            link: "legal@spiralid.com",
            mid: ". Dúvidas de privacidade e pedidos de dados: ",
            link2: "privacy@spiralid.com",
            post: ".",
          },
        ],
        items: [],
        leaded: [],
      },
    ],
  },
  dashboard: {
    metaTitle: "Painel",
    metaDescription:
      "Seu painel Spiral ID: pontuação de humanidade, visibilidade do Spiral Pass e handle.",
    eyebrow: "Spiral ID — Painel",
    navAria: "Seções do painel",
    copied: "Copiado ✓",
    copy: "Copiar",
    done: "Concluir",
    copyCredential: "Copiar credencial",
    issueCredential: "Emitir credencial",
    sections: {
      overview: { label: "Visão geral", short: "Visão geral", hint: "Selo e pontuação" },
      spiralPass: { label: "Spiral Pass", short: "Pass", hint: "Compartilhe sua prova" },
      score: { label: "Pontuação", short: "Pontuação", hint: "Sinais e limites" },
      developers: { label: "Desenvolvedores", short: "Devs", hint: "API e credencial" },
      security: { label: "Segurança", short: "Segurança", hint: "Sessão e acesso" },
    },
    sealStates: {
      verifiedHuman: "Verified Human",
      notVerified: "Ainda não verificado",
      accountVerified: "Conta verificada",
      basicVerified: "Basic Verified",
      walletLinked: "Carteira vinculada",
      communityVerified: "Community Verified",
    },
    missing: {
      wallet: "uma carteira vinculada",
      score: "50 pontos",
      humanCheck: "um human check recente",
      walletAge: "uma carteira ativa há mais de 90 dias",
    },
    joinAnd: " e ",
    actionFailed: "A ação falhou. Tente novamente.",
    passIdCopied: "Pass ID copiado.",
    passIdCopyFailed: "Não foi possível copiar o Pass ID. Tente novamente.",
    scoreUpdated: "Pontuação atualizada: {n} / 100.",
    recheckFailed: "Não foi possível recalcular sua pontuação. Tente novamente.",
    apiKeyCreated: "Chave de API criada. Copie agora — ela não será mostrada novamente.",
    apiKeyCreateFailed: "Não foi possível criar a chave de API.",
    apiKeyRevoked: "Chave de API revogada. Ela para de funcionar imediatamente.",
    apiKeyRevokeFailed: "Não foi possível revogar a chave de API.",
    credentialIssued:
      "Credencial assinada emitida. Ela não revela carteira nem pontuação exata.",
    credentialFailed: "Não foi possível emitir a credencial.",
    basicCredentialIssued:
      "Credencial Basic Verified emitida. Ela prova apenas que sua conta passou no human check — nunca o selo Verified Human.",
    basicCredentialCopied: "Credencial Basic Verified copiada.",
    basicCredentialFailed: "Não foi possível emitir a credencial Basic Verified.",
    zkNeedsSeal:
      "Provas de conhecimento zero precisam do selo Verified Human — 50+ pontos, um human check recente e uma carteira ativa há mais de 90 dias.",
    zkCommitmentRegistered:
      "Commitment ZK registrado por 30 dias. Guarde seu segredo — perdê-lo significa que este commitment não pode ser usado.",
    zkCommitmentFailed: "Não foi possível registrar o commitment ZK.",
    zkAudienceInvalid:
      "A audiência deve ter de 1 a 64 caracteres: letras, números, ponto, hífen ou sublinhado.",
    zkProofVerified:
      "Prova de conhecimento zero verificada — nenhuma carteira ou pontuação exata foi revelada.",
    zkProofFailed: "Não foi possível criar a prova ZK.",
    zkProofArtifactFailed:
      "Não foi possível carregar os arquivos de prova. Verifique sua conexão e tente novamente.",
    zkProofTimeout:
      "A prova demorou demais neste aparelho. Feche outras abas e tente novamente.",
    zkScopedInvalid:
      "App e ação devem ter de 1 a 32 caracteres: letras, números, hífen ou sublinhado — sem pontos.",
    zkAppLabel: "ID do app",
    zkAppPlaceholder: "App — ex.: meu-app-discord",
    zkActionLabel: "ID da ação",
    zkActionPlaceholder: "Ação — ex.: votar",
    zkScopedNote:
      "Restrinja a prova a um app + uma ação: o mesmo segredo prova separadamente por app e ação, então uma prova não pode ser reutilizada em outro lugar. Deixe os dois em branco para provar para a audiência acima.",
    zkScopedAudienceLabel: "Audiência com escopo",
    loadErrorTitle: "Não foi possível carregar seu painel",
    loadErrorText: "Verifique sua conexão e tente novamente.",
    tryAgain: "Tentar novamente",
    loading: "Carregando…",
    // Checklist de início (Área 3): verificar → pass → selo, a
    // partir do estado real da conta. Só aparece enquanto algo
    // estiver pendente — uma conta pronta nunca vê isso.
    onboarding: {
      title: "O que fazer agora",
      pending: "A fazer",
      verifyLabel: "Verifique sua conta",
      verifyHint: "Faça o human check — sem carteira — ou vincule uma carteira.",
      passLabel: "Crie seu Spiral Pass",
      passHint: "Verifique-se uma vez e seu pass é criado com sua pontuação.",
      sealLabel: "Ganhe o selo Verified Human",
      sealHint: "Pontuação 50+, um human check recente e uma carteira ativa há mais de 90 dias.",
    },
    mobileScoreVerified: "Verified Human, pontuação {n} de 100",
    mobileScoreUnverified: "Pontuação {n} de 100, ainda não verificado",
    bell: {
      title: "Notificações",
      unreadOne: "Notificações, 1 não lida",
      unreadOtherA: "Notificações, ",
      unreadOtherB: " não lidas",
      accountStatus: "status da conta",
      empty: "Você está em dia. Nada precisa da sua atenção.",
      foot: "Status da conta ao vivo — ainda sem notificações push.",
    },
    welcomeBack: "Bem-vindo de volta, humano.",
    almostThere: "Quase lá.",
    basicVerifiedHeading: "Basic Verified.",
    chooseHow: "Escolha como se verificar.",
    subSealActive: "Seu selo está ativo. Gerencie seu passe, pontuação e compartilhamento abaixo.",
    subPassExists: "Seu passe existe — agora conquiste o selo Verified Human.",
    subBasicVerified:
      "Sua conta passou no human check. Emita uma credencial Basic Verified abaixo ou vincule uma carteira para chegar ao selo Verified Human.",
    subWalletLinked: "Sua carteira está vinculada — verifique-se uma vez para criar seu Spiral Pass.",
    subSignedIn: "Você está logado. Escolha um caminho de verificação — sem carteira.",
    notifications: {
      basicVerifiedBody:
        "Sua conta passou no human check. Emita uma credencial assinada Basic Verified aqui ou vincule uma carteira para chegar ao selo Verified Human.",
      createPassTitle: "Crie seu Spiral Pass",
      createPassBody: "Sua carteira está vinculada — verifique-se uma vez para criar seu passe.",
      verifyChoiceTitle: "Escolha como se verificar",
      verifyChoiceBody:
        "Um human check não precisa de carteira; vincular uma carteira adiciona evidência on-chain.",
      sealActiveTitle: "Selo Verified Human ativo",
      sealActiveBody: "Pontuação {n} / 100. Compartilhe seu Spiral Pass em qualquer lugar.",
      humanCheckNeededTitle: "Human check necessário para seu selo",
      humanCheckNeededBody: "Pontuação {n} / 100 — o selo também precisa de {missing}.",
      pointsToSealOne: "{n} ponto para o seu selo",
      pointsToSealOther: "{n} pontos para o seu selo",
      pointsToSealBody:
        "Pontuação {n} / 100 — o selo começa em 50. Atividade em mainnet conta mais.",
      grandfatheredTitle: "Selo por atividade on-chain",
      grandfatheredBody:
        "Na sua próxima revalidação, um human check recente será necessário para manter o selo Verified Human.",
      grandfatheredBodyWithDate:
        "Na sua próxima revalidação ({date}), um human check recente será necessário para manter o selo Verified Human.",
      scorePartialTitle: "Algumas redes não puderam ser lidas",
      scorePartialBody: "Sua pontuação guardada está protegida. Recalcule em um momento.",
      passPrivateTitle: "Seu passe é privado",
      passPrivateBody: "Só você pode vê-lo. Torne-o público para compartilhar seu link.",
      passNoHandleTitle: "Garanta seu @handle",
      passNoHandleBody: "Seu passe é público. Um handle deixa seu link spiralid.com/@você.",
      passLiveTitle: "Seu passe está no ar",
      passLiveBody: "spiralid.com/@{handle} — copie e compartilhe em qualquer lugar.",
      apiKeysActiveOne: "1 chave de API ativa",
      apiKeysActiveOther: "{n} chaves de API ativas",
      apiKeysActiveBody: "Comunidades podem verificar com sua chave. Revogue quando quiser.",
      sessionExpiringTitle: "A sessão expira em breve",
      sessionExpiringBody: "Este login termina em {date}. Entre novamente para continuar.",
      soon: "em breve",
    },
    noPass: {
      basicIntroA: "Sua conta logada passou no human check",
      basicIntroValidUntil: " — válido até {date}",
      basicIntroB:
        ". Isso é o que Basic Verified significa: uma conta autenticada mais um check antibot aprovado. Não é o selo Verified Human e nunca implica uma identidade única — o selo precisa de uma carteira, 50+ pontos e uma carteira ativa há mais de 90 dias.",
      basicCredTitle: "Credencial assinada Basic Verified",
      basicCredText:
        "Prove o nível básico para uma comunidade sem revelar mais nada. A comunidade verifica a assinatura offline. Ela morre quando seu human check expirar.",
      basicCredIssuedTitle: "Sua credencial Basic Verified",
      basicCredIssuedNote: " — compartilhe apenas com essa comunidade.",
      audienceLabel: "Audiência",
      audiencePlaceholder: "Audiência — ex.: my-discord",
      linkWalletOptional: "Vincular uma carteira (opcional)",
      linkWalletNote:
        "Vincular uma carteira é opcional — adiciona evidência on-chain para o selo Verified Human.",
      walletLinkedTitle: "Sua carteira está vinculada",
      walletLinkedText: "Verifique-se uma vez para criar seu Spiral Pass e calcular sua pontuação.",
      signedInTitle: "Você está conectado",
      signedInText:
        "Você está logado. Um human check leva um minuto e não precisa de carteira; vincular uma carteira adiciona seu histórico on-chain como evidência; o Discord também funciona sem carteira.",
      takeHumanCheck: "Faça o human check",
      linkWallet: "Vincular uma carteira",
      humanCheckNote:
        "Passar no human check é uma evidência. Sozinho, não prova que você é humano.",
      passPanelText:
        "Seu Spiral Pass é criado quando você se verifica — ele guarda seu selo e sua pontuação, e você escolhe um handle e se ele é público. Até lá, não há nada para compartilhar.",
      noPassYet: "Sem passe ainda",
      scorePanelText:
        "A pontuação é calculada no servidor a partir de atividade on-chain real quando você vincula uma carteira. Limites por rede impedem farming; testnet vale pouco. A pontuação é uma parte do selo Verified Human — ele também precisa de um human check recente e de uma carteira ativa há mais de 90 dias.",
      noScoreYet: "Sem pontuação ainda",
      sealThreshold: "Limite do selo",
      sealThresholdValue: "50 / 100 pontos + human check + carteira de 90 dias",
      stillNeeded: "Ainda falta",
      stillNeededWallet: "Uma carteira vinculada — comece na página Verificar.",
      devPanelText:
        "Chaves de API e a credencial de selo assinada precisam de um Spiral Pass — elas provam coisas sobre um passe, e não há passe aqui ainda. Se você passou no human check, emita uma credencial Basic Verified em Visão geral: ela prova apenas que sua conta passou no check, para uma comunidade.",
      verifyToCreate: "Verifique-se para criar seu passe",
      securityNoteNoPass:
        "Sem senha, documento ou biometria — seu método de login é a chave. Só o estado atual; nenhum histórico de atividade é registrado.",
    },
    panelEyebrows: {
      pass: "01 — Sua prova",
      score: "02 — O mecanismo",
      developers: "03 — Para comunidades",
      security: "04 — Sem senha para vazar",
    },
    passTitle: "Spiral Pass",
    scoreTitle: "Detalhamento da pontuação",
    devTitle: "Para desenvolvedores",
    securityTitle: "Segurança",
    docsLink: "Documentação →",
    trustLink: "Confiança →",
    signInMethod: "Método de login",
    methodWallet: "Assinatura de carteira",
    methodGoogle: "Google",
    methodPasskey: "Passkey",
    methodRecovery: "Código de recuperação",
    sessionStarted: "Sessão iniciada",
    sessionExpires: "Sessão expira",
    overview: {
      sealActiveTitle: "Seu selo Verified Human está ativo.",
      scoreTitle: "Pontuação {n} de 100 — o selo começa em 50.",
      sealActiveText:
        "Compartilhe seu Spiral Pass em qualquer lugar onde um humano precise estar por trás da carteira.",
      score50Text:
        "A pontuação da sua carteira é 50+, mas o selo também precisa de {missing}. Veja Pontuação para o que falta.",
      needPointsOne: "Falta 1 ponto — atividade em mainnet conta mais. Veja Pontuação.",
      needPointsOther:
        "Faltam {n} pontos — atividade em mainnet conta mais. Veja Pontuação.",
      grandfatheredNote:
        "Seu selo vem só da atividade on-chain. Na sua próxima revalidação, um human check recente será necessário para mantê-lo.",
      grandfatheredNoteWithDate:
        "Seu selo vem só da atividade on-chain. Na sua próxima revalidação ({date}), um human check recente será necessário para mantê-lo.",
      walletLabel: "Carteira",
      activeNetworks: "Redes ativas",
      mainnetOne: "rede principal",
      mainnetOther: "redes principais",
      txCounted: "Transações contadas",
      lastChecked: "Última verificação",
      recheckScore: "Recalcular pontuação",
      viewPublicPass: "Ver passe público",
      previewPrivate: "Pré-visualizar passe (privado)",
      thresholdSeal: "selo 50",
      verifiedState: "✓ Humano Verificado",
      notVerifiedState: "Ainda não verificado",
    },
    passPanel: {
      publicBadge: "Público",
      privateBadge: "Privado",
      previewScoreA: "Pontuação ",
      previewScoreB: " / 100 · ",
      previewPrivateSuffix: " · só você pode ver esta pré-visualização",
      qrAlt: "Código QR com link para seu Spiral Pass: {url}",
      sharingSetupAria: "Configuração de compartilhamento",
      steps: ["Escolha seu handle", "Torne seu passe público", "Copie e compartilhe seu link"],
      handleLabel: "1 · Seu handle",
      handlePlaceholder: "seunome",
      save: "Salvar",
      handleHint: "3–24 letras minúsculas, números ou sublinhados.",
      removeHandle: "Remover handle",
      removing: "Removendo…",
      handleSaved: "Handle salvo: spiralid.com/@{handle}",
      handleRemoved: "Handle removido.",
      publicLabel: "2 · Passe público",
      publicText: "Qualquer pessoa com seu link pode ver seu selo e sua pontuação.",
      privateText: "Só você pode ver seu passe. Ative para compartilhá-lo.",
      makePublicAria: "Tornar o Spiral Pass público",
      nowPrivate: "Seu Spiral Pass agora é privado.",
      nowPublic: "Seu Spiral Pass é público. Compartilhe seu link!",
      shareLabel: "3 · Compartilhar",
      copyPassLink: "Copiar link do passe",
      passLinkCopied: "Link do Spiral Pass copiado.",
      viewPass: "Ver passe →",
      previewPrivateLink: "Pré-visualizar (privado) →",
      makePublicFirstTitle: "Torne seu passe público primeiro",
      makePublicFirstNote: "Torne seu passe público para copiar e compartilhar o link.",
      embedBadge: "Incorporar selo",
      embedPublicText: "Mostre seu selo no seu site ou perfil:",
      embedPrivateText:
        "Torne seu passe público primeiro — o selo só carrega para passes públicos.",
      copyBadgeCode: "Copiar código do selo",
      badgeCopied: "Código do selo copiado.",
    },
    scorePanel: {
      intro:
        "Calculada no servidor a partir de atividade on-chain real. Limites por rede impedem farming; testnet vale pouco. A pontuação é uma parte do selo Verified Human — ele também precisa de um human check recente e de uma carteira ativa há mais de 90 dias.",
      signalsUnavailable:
        "Sinais de rede indisponíveis no momento — sua pontuação guardada aparece acima. Recalcule em um momento.",
      signalUnavailable: "indisponível",
      signalPoints: "{n} / {m} pontos",
      signalUnavailableDetail: "Não foi possível ler agora — nunca conta contra você.",
      txSentOne: "{n} transação enviada",
      txSentOther: "{n} transações enviadas",
      signalErrorTimeout: "Tempo esgotado — a rede não respondeu a tempo.",
      signalErrorUnreachable: "Não foi possível alcançar os RPCs públicos desta rede.",
      whyNoActivity: "Nenhuma transação ainda nesta rede — 0 pontos.",
      whyBelowActive: "Menos de 3 transações, então não conta como ativa para o bônus de amplitude.",
      whyNearCap: "Perto do limite — restam só {n} pontos aqui.",
      whyDiminishing: "Retornos decrescentes: as primeiras transações valeram mais.",
      holdsBalance: "tem saldo",
      noBalance: "sem saldo nativo",
      testnetWeight: "testnet, peso pequeno",
      testnetBadge: "Testnet",
      bonuses: "Bônus",
      bonusPoints: "+{n} pontos",
      bonusDetail: "Atividade em várias redes +{a} pontos ({n} de 5 mainnets ativas) · saldos nativos +{b} pontos",
      howTitle: "Como a pontuação funciona",
      howFormula:
        "Cada rede paga pontos com retornos decrescentes: as primeiras transações valem mais, as seguintes valem cada vez menos. Cada rede tem um limite — nenhuma rede sozinha carrega a pontuação.",
      howCaps:
        "Limites: Ethereum 55 · Polygon 22 · Base 22 · Arbitrum 18 · Optimism 18 · Polygon Amoy testnet 5.",
      howBreadth:
        "Bônus de amplitude: até +14 pontos por atividade em várias mainnets — uma rede conta como ativa com 3+ transações.",
      howBalance:
        "Bônus de saldo: +2 pontos por mainnet em que a carteira tem saldo nativo, até +6.",
      howHonesty:
        "A pontuação é um sinal de atividade on-chain. Ela torna ataques de bots e Sybil caros — não prova humanidade sozinha, e nenhum sistema é à prova de IA.",
      improveTitle: "Como melhorar sua pontuação",
      improveNetwork: "{label} — {n} de {m} pontos. Até {h} pontos a mais ainda estão disponíveis nesta rede.",
      improveBreadth:
        "Bônus de amplitude — {n} pontos agora, {a} de 5 mainnets ativas. Até {h} pontos a mais.",
      improveBalance:
        "Bônus de saldo — {n} de 6 pontos. Até {h} pontos a mais por manter saldo nativo em mais mainnets (+2 cada).",
      improveCeiling:
        "Sua pontuação está no teto desta fórmula — todas as redes estão perto do limite e os dois bônus estão no máximo.",
      evidenceTitle: "Evidência on-chain",
      evidenceLink: "Ver atividade em {network}",
      scoreStale:
        "Esta pontuação tem mais de 90 dias — precisa de revalidação. Toque em Recalcular pontuação para atualizar. Seu selo continua até você recalcular.",
      scoreFresh:
        "A pontuação é atualizada automaticamente toda vez que você abre o painel e quando toca em Recalcular pontuação. Após 90 dias sem uma leitura nova, o passe é marcado para revalidação — o selo em si não é removido.",
      stillNeededSealActive: "Nada — selo ativo",
      pointsOne: "{n} ponto",
      pointsOther: "{n} pontos",
      networksRead: "Redes lidas",
      networksReadPartial: " · parcial, pontuação guardada protegida",
      nextStep: "Próximo passo:",
      nextStepMissing: "{missing} — comece na página Verificar.",
      nextStepDefault:
        "atividade em mainnet (Ethereum pesa mais); depois, recalcule a pontuação.",
    },
    devPanel: {
      introA: "Comunidades e plataformas podem conferir este passe com uma requisição",
      introPublic: ":",
      introPrivate: " quando ele estiver público:",
      checkThisPass: "verificar este passe",
      copyExample: "Copiar exemplo",
      apiExampleCopied: "Exemplo de API copiado.",
      apiNote:
        "Retorna selo, pontuação, carteira mascarada — e as evidências de verificação por trás do selo. Passes privados retornam 404. Limite: 60/min sem chave, 600/min com chave.",
      apiKeysTitle: "Chaves de API",
      apiKeysText:
        "Para sua comunidade ou plataforma. As chaves são guardadas apenas como hash e mostradas por completo uma única vez, na criação.",
      newKeyTitle: "Copie sua nova chave agora",
      newKeyNote: " — por segurança, ela não será mostrada novamente.",
      copyKey: "Copiar chave",
      apiKeyCopied: "Chave de API copiada.",
      savedIt: "Já salvei",
      keyNameLabel: "Nome da chave",
      keyNamePlaceholder: "Nome da chave — ex.: bot do Discord",
      createKey: "Criar chave",
      loadingKeys: "Carregando suas chaves…",
      noKeys:
        "Ainda não há chaves de API. Crie uma acima — sua comunidade a usa para verificar passes com a API.",
      keyCreated: "Criada em {date}",
      keyUsesOne: "{n} uso",
      keyUsesOther: "{n} usos",
      keyLastUsed: "usada pela última vez em {date}",
      keyNeverUsed: "nunca usada",
      keyRevoked: "revogada",
      revoke: "Revogar",
      credentialTitle: "Credencial assinada",
      credentialText:
        "Prove seu selo para uma comunidade sem revelar sua carteira, handle ou pontuação exata. A comunidade verifica a assinatura offline — sem nenhuma chamada de volta para a Spiral ID. Válido por 30 dias; indique a audiência para que as credenciais não possam ser ligadas entre comunidades.",
      credentialIssuedTitle: "Sua credencial assinada",
      credentialIssuedNote: " — compartilhe apenas com essa comunidade.",
      credentialCopied: "Credencial copiada.",
      zkTitle: "Prova de conhecimento zero",
      zkText:
        "Prova Groth16 de verdade: prove que você tem o selo Verified Human para uma comunidade sem revelar sua carteira, handle ou pontuação exata. O segredo é gerado no seu navegador e nunca sai dele; só o commitment é registrado com a gente por 30 dias. Verificar uma prova a usa uma vez para aquela comunidade. Configuração: cerimônia local de um único operador — veja Confiança para a ressalva honesta.",
      zkNeedsSealNote:
        "Precisa do selo Verified Human — 50+ pontos, um human check recente e uma carteira ativa há mais de 90 dias.",
      zkSecretTitle: "Seu segredo ZK",
      zkSecretNote:
        " — guarde-o. Quem o tiver pode provar com seu commitment até ele expirar.",
      copySecret: "Copiar segredo",
      zkSecretCopied: "Segredo ZK copiado.",
      commitmentLabel: "Commitment",
      createCommitment: "Criar commitment ZK",
      rotateCommitment: "Rotacionar commitment ZK",
      proveVerify: "Provar e verificar",
      zkVerifiedNote:
        "✓ Prova verificada para esta audiência — nullifier registrado, então esta prova não pode ser reutilizada aí.",
    },
    securityPanel: {
      passCreated: "Passe criado",
      passId: "ID do passe",
      copyPassIdAria: "Copiar o ID completo do passe",
      securityNotePass:
        "Sem senha, documento ou biometria — a assinatura da sua carteira é a chave. Só o estado atual; nenhum histórico de atividade é registrado.",
    },
  },
  admin: {
    metaTitle: "Admin",
    metaDescription:
      "Painel de admin do dono do Spiral ID: planos de servidor, chaves de API e contagens de uso.",
    eyebrow: "Somente o dono",
    navAria: "Seções do admin",
    title: "Admin",
    subtitle:
      "Planos de servidor, chaves de API e uso — verificados no servidor, 404 para todos os outros.",
    ownerOnly: "Somente o dono",
    requestFailed: "Falha na solicitação — verifique sua conexão e tente novamente.",
    requestFailedStatus: "Falha na solicitação ({status})",
    sections: {
      usage: { label: "Uso", short: "Uso", hint: "Contagens" },
      plans: { label: "Planos de servidor", short: "Planos", hint: "Servidores Discord" },
      keys: { label: "Chaves de API", short: "Chaves", hint: "Emitir e revogar" },
      audit: { label: "Registro de auditoria", short: "Auditoria", hint: "Últimas 50" },
    },
    usage: {
      title: "Uso",
      dbMissing: "Banco de dados não configurado — as contagens não estão disponíveis.",
      stats: {
        users: "Usuários",
        identities: "Identidades",
        passes: "Passes",
        verifications: "Verificações",
        discordGrants: "Concessões do Discord",
        guildPlans: "Planos de servidor",
        stripeOrders: "Pedidos Stripe",
      },
      note: "Só contagens — nenhum conteúdo de linha, nenhum dado pessoal nesta tela.",
      setupA: "Configuração: o acesso é uma lista com uma única identidade, definida na variável de ambiente ",
      setupB:
        " . A identidade do dono vem da sessão — com o login feito como Dev, ",
      setupC: " retorna o valor em ",
      setupD:
        ". Sem a variável, ninguém abre este painel. Sessões sem identidade (só carteira) nunca passam. Os planos de servidor aqui fazem exatamente o que ",
      setupE:
        " faz. As chaves de API usam a mesma emissão e armazenamento HMAC-SHA256 de antes — a chave completa é exibida uma vez, na criação, e nunca mais.",
    },
    plans: {
      title: "Planos de servidor",
      guildIdLabel: "ID do servidor",
      guildIdPlaceholder: "ID do servidor Discord",
      planLabel: "Plano",
      endsAtLabel: "Termina em (opcional — obrigatório para campanha)",
      setPlan: "Definir plano",
      planSet: "Servidor {guild} → {plan}",
      planSetUntil: " até {date}",
      planSetEffective: " (em vigor: {plan})",
      dbMissing: "Banco de dados não configurado — os planos não estão disponíveis.",
      empty:
        "Nenhum plano de servidor salvo ainda. Todo servidor sem registro está no plano Free.",
      endsAt: "Termina em",
      updated: "Atualizado",
    },
    keys: {
      labelLabel: "Rótulo da nova chave",
      labelPlaceholder: "ex.: Prize Cabin — platform",
      issueKey: "Emitir chave",
      newKeyTitle: "Nova chave para “{name}” — exibida uma vez, copie agora:",
      copyKey: "Copiar chave",
      copied: "Copiado",
      hide: "Ocultar",
      dbMissing: "Banco de dados não configurado — as chaves não estão disponíveis.",
      empty: "Nenhuma chave de API emitida ainda.",
      active: "Ativa",
      revoked: "Revogada",
      revokeConfirm:
        "Revogar a chave de API “{name}”? É imediato e não pode ser desfeito.",
      keyRevoked: "Chave “{name}” revogada.",
      prefix: "Prefixo",
      created: "Criada",
      uses: "Usos",
      lastUsed: "Último uso",
      revokedAt: "Revogada",
    },
    audit: {
      title: "Registro de auditoria",
      latest: "Últimas 50",
      dbMissing: "Banco de dados não configurado — as entradas de auditoria não estão disponíveis.",
      empty:
        "Nenhuma ação de admin registrada ainda. Emitir ou revogar uma chave e definir um plano de servidor gravam uma entrada aqui.",
      target: "Alvo",
      change: "Alteração",
      note: "Só acréscimo: as entradas nunca são editadas nem apagadas pelo código. O IP da solicitação é guardado só como um hash truncado.",
    },
  },
};
