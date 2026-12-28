// es dictionary, part D (sections: discordLink, giveaway, pricingSuccess, connectAuthorize, connectCallback, connectDemo, account, privacy, terms, dashboard, admin).
// Split from lib/i18n/es.ts: a single file over ~98 KB cannot be
// uploaded by scripts/deploy-vercel.py (MAX_ARG_STRLEN on
// the upload_file argv). Keep every part well under it.
export const esD = {
  discordLink: {
    metaTitle: "Vincular Discord",
    metaDescription: "Vincula tu Spiral Pass a tu cuenta de Discord y reclama el rol de Humano Verificado.",
    eyebrow: "Spiral ID × Discord",
    heroTitleA: "Una firma. ",
    heroTitleB: "Rol concedido.",
    leadB: ": tu historial de cartera habla por ti.",
    checking: "Comprobando tu sesión…",
    noCodeText: "Esta página necesita el enlace privado que te da Discord. Ejecuta ",
    noCodeTextB: " en tu servidor y toca el botón que te envíe.",
    noCodeBtn: "Cómo funciona el bot",
    signedOutIntro:
      "Dos formas de demostrar que eres humano: elige una. El enlace caduca en 15 minutos, así que no dejes esta pestaña mucho tiempo.",
    walletTitle: "Con cartera (más fuerte):",
    walletText: " conecta tu cartera y firma un mensaje gratuito: puntuación de 0 a 100, sello de Humano Verificado a los 50.",
    verifyWalletBtn: "Verificar con cartera",
    noWalletTitle: "Sin cartera:",
    noWalletText:
      " puntuamos tu propia cuenta de Discord: antigüedad de la cuenta, tiempo en este servidor, roles, boosts, hasta 40 puntos, sello Verificado por la Comunidad a los 28. Prueba más débil, y solo si este servidor lo activó. ",
    verifyWithoutBtn: "Verificar sin cartera",
    googleTitle: "Con Google o una clave de acceso:",
    googleText: " inicia sesión, pasa la verificación humana y vincula como ",
    googleTextB:
      ": cuenta autenticada + verificación antibot aprobada. No es el sello de Humano Verificado, y no necesita cartera.",
    googleBtn: "Continuar con Google / Clave de acceso",
    basicIntroA:
      "Iniciaste sesión sin cartera. Pasa la verificación humana y vincula esta cuenta de Discord como ",
    basicIntroB:
      ": cuenta autenticada + verificación antibot aprobada. No es el sello de Humano Verificado; vincular una cartera después es opcional.",
    humanCheckBtn: "Hacer la verificación humana",
    alreadyPassed: "¿Ya pasaste la verificación? Vincula ahora.",
    linkBasicBtn: "Vincular como Verificado Básico",
    grantedTitleSocial: "Verificado por la Comunidad",
    grantedTitleBasic: "Verificado Básico",
    grantedTitleWallet: "Humano verificado",
    grantedSuffix: " — rol concedido.",
    grantedBasicText:
      "Vuelve a Discord; el rol de Verificado Básico ya está en tu perfil. (Cuenta autenticada + verificación humana aprobada: no es el sello de Humano Verificado.)",
    grantedWalletA: "Puntuación ",
    grantedWalletB: ". Vuelve a Discord; el rol de Humano Verificado ya está en tu perfil.",
    grantedSocialNote: " (Prueba solo de Discord: no es el sello de Humano Verificado.)",
    linkedTitle: "Vinculado.",
    linkedBasicText:
      "Este servidor aún no ha elegido un rol de Verificado Básico: pide a un administrador que ejecute /setup con un basic_role.",
    linkedScoreA: "Tu puntuación es ",
    linkedScoreB: " y este servidor pide ",
    linkedScoreC: ".",
    linkedSocialRaise:
      "Las cuentas de Discord más antiguas, más tiempo de participación aquí y más roles la suben: ejecuta /verify en Discord de nuevo más tarde, o verifícate con una cartera para la puntuación completa de 0 a 100.",
    linkedWalletRaise:
      "Aumenta tu actividad on-chain, pulsa Recheck Score en tu panel y ejecuta /verify en Discord de nuevo para reclamar el rol.",
    openDashboard: "Abrir panel",
    tryAgain: "Intentar de nuevo",
    linkErrorDefault: "Error al vincular. Ejecuta /verify en Discord para obtener un enlace nuevo.",
    linkErrorNetwork: "Fallo de red. Comprueba tu conexión e inténtalo de nuevo.",
    linkConfirmText:
      "¿Vincular este Spiral Pass a tu cuenta de Discord? Un pase, una cuenta de Discord: eso es lo que hace caros a los bots.",
    linkClaimBtn: "Vincular y reclamar rol",
  },
  giveaway: {
    metaTitle: "Spiral ID para Sorteos",
    metaDescription:
      "Los bots de sorteos recogen participaciones gratis. Spiral ID hace que cada participante demuestre un historial real de cartera, o una cuenta de Discord antigua, antes de poder participar. Sin documentos, sin biometría.",
    metaOgTitle: "Spiral ID para Sorteos — Solo ganan los humanos",
    metaTwitterDescription:
      "Los bots de sorteos recogen participaciones gratis. Los miembros demuestran que son humanos en un minuto: con cartera, o sin ella usando Discord.",
    eyebrow: "Spiral ID para sorteos",
    heroTitleA: "Tu sorteo. ",
    heroTitleB: "Solo ganan los humanos.",
    lead: "Los bots de sorteos recogen participaciones gratis: una persona, cien cuentas, y tus miembros reales nunca tuvieron oportunidad. Spiral ID hace que cada participante demuestre un historial real antes de entrar: una firma de cartera, o una cuenta de Discord antigua. Sin documentos, sin escaneo facial, nada que filtrar.",
    addBot: "Añadir Spiral ID a Discord",
    botSoon: "El bot se está lanzando",
    seePricing: "Ver precios",
    mechAria: "Datos del sorteo",
    mech1: " firma gratuita",
    mech2: " puntos mínimos en el plan Gratis",
    mech3: " verificados / mes en Gratis",
    step2Title: "Los miembros se verifican en un minuto",
    step2Text:
      "Cada miembro conecta una cartera, firma un mensaje gratuito y recibe una puntuación de su historial on-chain real: 50 o más, una verificación humana reciente y una cartera activa más de 90 días dan el sello de Humano Verificado. ¿Sin cartera? Mira la vía sin cartera abajo.",
    step3Title: "Sortea solo entre humanos verificados",
    step3Text:
      "Restringe el canal del sorteo o el rol de participación a miembros Humano Verificado y sortea al ganador entre personas que demostraron ser humanas. /stats muestra cuántos miembros se verificaron en tu servidor.",
    waysEyebrow: "Dos formas de demostrarlo",
    waysTitle: "Un mínimo para carteras. Uno menor solo para Discord.",
    ways: [
      {
        title: "Con cartera — Humano Verificado",
        text: "Puntuación de 0 a 100 a partir del historial on-chain en 5 mainnets EVM: antigüedad de la cuenta, transacciones, redes, tiempo. 50 o más, una verificación humana reciente y una cartera activa más de 90 días dan el sello de Humano Verificado. La verificación completa: úsala para sorteos de cualquier valor.",
      },
      {
        title: "Sin cartera — Verificado por la Comunidad",
        text: "Puntúa la antigüedad de la cuenta de Discord, el tiempo en el servidor, los roles y los boosts: máx. 40, sello a los 28, reverificado cada 30 días. Más débil por diseño y claramente etiquetado: solo para sorteos de bajo valor (menos de unos 10 $ por cuenta). El servidor lo activa voluntariamente; nunca es Humano Verificado.",
      },
    ],
    onePassA:
      "Un pase se vincula a una cuenta de Discord: crear una segunda participación exige crear un segundo historial de cartera, o una segunda cuenta de Discord antigua con meses de participación y roles. Detalles en la ",
    onePassB: ".",
    onePassDocs: "documentación",
    honestEyebrow: "Límites honestos",
    honestTitle: "Caro de falsificar. No es magia.",
    honestText:
      "Una cartera comprada o antigua aún puede pasar: ningún sistema es 100 % a prueba de bots. Lo que hace Spiral ID es subir el precio: cada participación falsa necesita una cartera con historial real, tiempo real y comisiones reales. Y la vía sin cartera es más débil a propósito: una cuenta antigua comprada que entró hace meses y ganó roles aún puede pasarla, por eso solo sirve para sorteos de bajo valor y el sello se etiqueta Verificado por la Comunidad, nunca Humano Verificado. A escala de comunidad, la diferencia entre una inundación y un goteo es el precio de falsificar una cuenta más.",
    readDocs: "Leer la documentación",
    trustSafety: "Confianza y Seguridad",
    faqEyebrow: "FAQ",
    faqTitle: "Preguntas, respondidas",
    faq: [
      {
        q: "¿Los miembros necesitan una cartera para participar?",
        a: "No. Los miembros con cartera se verifican con una firma gratuita. Los miembros sin cartera pueden verificarse solo con su cuenta de Discord, si el administrador activó la vía sin cartera con /setup social:true. Mira «Sin cartera — Verificado por la Comunidad» arriba para ver cómo funciona y cuáles son sus límites.",
      },
      {
        q: "¿Qué pasa si un miembro real puntúa menos de 50?",
        a: "Aún no recibe el rol. Su puntuación crece a medida que crece el historial de su cartera: la antigüedad, la actividad y las redes cuentan, y puede volver a comprobarla cuando quiera. Una cartera nueva sin historial puntúa bajo a propósito: es el precio que también pagan los bots.",
      },
      {
        q: "¿El bot lee nuestros mensajes?",
        a: "No. El bot solo pide Gestionar roles, nunca Administrador, y no puede leer mensajes. Concede el rol, nada más. La puntuación de un miembro nunca se publica en tus canales.",
      },
      {
        q: "¿Cuánto cuesta?",
        a: "Gratis para los miembros, siempre. Para el servidor, el plan Gratis cubre 1 servidor y hasta 100 miembros verificados al mes, suficiente para la mayoría de los sorteos pequeños. Community (9 $/mes) es ilimitado, con puntuación mínima personalizada.",
      },
    ],
    finalTitle: "Sé caro de falsificar.",
    finalText:
      "Prueba gratis en tu próximo sorteo: tus miembros se verifican en un minuto y solo los humanos pueden ganar.",
    discordBtn: "Spiral ID para Discord",
  },
  pricingSuccess: {
    metaTitle: "Pago completado",
    metaDescription: "El pago de tu plan de Spiral ID se confirmó: actívalo en tu servidor de Discord.",
    eyebrow: "Pago completado",
    heroTitleA: "Pagado. ",
    heroTitleB: "Ahora apúntalo a tu servidor.",
    lead: "Stripe confirmó tu pago. Un último paso: dinos a qué servidor de Discord pertenece este plan, y se activará en cuanto lo reclames aquí. Si ya elegiste tu servidor antes de pagar, el plan ya está activo en él: no necesitas reclamarlo.",
    receiptTitle: "Encuentra tu recibo",
    receiptTextA:
      "Esta página necesita la sesión de checkout de Stripe. Abre el enlace de confirmación de pago del correo del recibo, o escribe a ",
    receiptTextB: " con el correo con el que pagaste y el nombre de tu servidor: lo activamos a mano.",
    noteA:
      "No se cobra nada más automáticamente aparte de tu plan: los planes mensuales se renuevan a través de Stripe, y puedes cancelar en cualquier momento desde el recibo de Stripe o por correo a ",
    noteB: ".",
    backPricing: "Volver a Precios",
    addBot: "Añadir el bot",
    claimTitle: "Actívalo en tu servidor",
    claimText:
      "Pega el ID de tu servidor de Discord y el correo con el que pagaste. Para copiar el ID del servidor: activa el Modo Desarrollador en Discord, haz clic derecho en el nombre del servidor, Copiar ID del servidor.",
    claimGuildLabel: "ID del servidor de Discord",
    claimGuildPlaceholder: "1582737720625860640",
    claimEmailLabel: "Correo usado en el checkout",
    claimEmailPlaceholder: "tu@comunidad.com",
    claimActivate: "Activar plan",
    claimActivating: "Activando…",
    claimErrorDefault: "No se pudo activar el plan",
    claimErrorNetwork: "Error de red: inténtalo de nuevo",
    claimDoneTitle: "Plan activo",
    claimDoneA: "El plan ",
    claimDoneB: " ya está activo en tu servidor. Los miembros pueden verificarse con ",
    claimDoneC: " y tus límites se actualizan de inmediato.",
    claimEndsA: " Esta campaña dura hasta el ",
    claimEndsB: ".",
    claimStatsA: "Ejecuta ",
    claimStatsB: " en tu servidor para ver el plan y el uso. ¿Preguntas? ",
  },
  pricingCancelled: {
    metaTitle: "Checkout cancelado",
    metaDescription: "El checkout de Spiral ID fue cancelado — no se cobró nada.",
    eyebrow: "Checkout cancelado",
    heroTitleA: "Sin cargo. ",
    heroTitleB: "Nada cambió.",
    lead: "Saliste del checkout antes de pagar, así que no se cobró nada y tu plan no cambió. El plan Gratis sigue cubriendo hasta 100 miembros verificados al mes.",
    backPricing: "Volver a Precios",
    addBot: "Añadir el bot",
  },
  connectAuthorize: {
    eyebrow: "Spiral Connect",
    invalidTitleA: "Solicitud de inicio de sesión ",
    invalidTitleB: "no válida.",
    invalidDefault: "No se pudo validar esta solicitud de autorización.",
    signInTitleA: "Iniciar sesión con ",
    signInTitleB: "¿Spiral ID?",
    leadA: " está pidiendo que inicies sesión con tu Spiral ID. Apruébalo solo si reconoces esta app.",
    learnTitleA: "Qué sabrá ",
    learnTitleB: "",
    learnText:
      "Desmarca lo que prefieras no compartir: la app solo recibe lo que quede marcado. El inicio de sesión en sí siempre está incluido y no se puede desmarcar.",
    notLearnText:
      "No sabrá tu dirección de cartera ni tu puntuación exacta: esos datos nunca se comparten. Tu ID aquí es privado de esta app y no puede vincularse a tu ID en ninguna otra app.",
    requiredNote: " (Obligatorio: es el propio inicio de sesión.)",
    approveBtn: "Aprobar inicio de sesión",
    denyBtn: "Denegar",
    scopes: {
      openid: {
        title: "Iniciar sesión",
        detail: "Obligatorio. La app recibe un ID privado tuyo que solo ella puede usar: ni tu cartera, ni tu nombre.",
      },
      "profile-minimal": {
        title: "Tu handle de Spiral Pass",
        detail: "Tu @handle público, si definiste uno. Nada más sobre tu pase.",
      },
      verified_human: {
        title: "Si tienes el sello de Humano Verificado",
        detail: "Un simple sí o no. La app nunca ve tu dirección de cartera.",
      },
      basic_verified: {
        title: "Si tienes Verificado Básico",
        detail:
          "Un simple sí o no: tu cuenta autenticada pasó la verificación humana. No es el sello de Humano Verificado: ese necesita cartera, 50+ puntos y una cartera activa más de 90 días.",
      },
      score_band: {
        title: "Tu franja de puntuación",
        detail: "Una franja aproximada: menos de 50, 50–74 o 75–100. Nunca tu puntuación exacta.",
      },
    },
  },
  connectCallback: {
    eyebrow: "Spiral Connect — Demostración",
    heroTitleA: "Sesión iniciada con ",
    heroTitleB: "Spiral ID.",
    exchanging: "Intercambiando el código de autorización…",
    errorPrefix: "El inicio de sesión no se completó: ",
    noCode: "No se devolvió ningún código de autorización.",
    noPkce: "Este navegador no inició el inicio de sesión (faltan los datos PKCE). Empieza de nuevo desde la página de demostración.",
    stateMismatch: "State no coincide: esta respuesta no pertenece al inicio de sesión que inició este navegador.",
    tokenFailed: "falló el intercambio del token",
    claimsTitle: "Claims verificados del ID-token",
    subLabel: "Tu ID para esta app (sub)",
    verifiedHumanLabel: "Humano Verificado",
    scoreBandLabel: "Franja de puntuación",
    yes: "Sí",
    no: "No",
    claimsTextA:
      "Eso es todo lo que supo la app: un ID privado, si tienes el sello de Humano Verificado y una franja aproximada de puntuación. Sin dirección de cartera, sin puntuación exacta. En una integración real, la app verifica la firma de este token en ",
    claimsTextB: " antes de confiar en él.",
    claimsJwks: "/.well-known/jwks.json",
  },
  connectDemo: {
    metaTitle: "Spiral Connect — Demostración",
    metaDescription:
      "Demo de Continuar con Spiral ID: el flujo real de Código de Autorización con PKCE en este sitio: inicia sesión, consiente y ve los claims verificados del ID-token. Solo dev/pruebas.",
    eyebrow: "Spiral Connect — Demostración",
    heroTitleA: "Continuar con ",
    heroTitleB: "Spiral ID.",
    leadA:
      "Un inicio de sesión para cualquier app, demostrando que eres humano: sin documentos, sin biometría y sin entregar a la app tu cartera ni tu puntuación exacta. Esta demo ejecuta el flujo real en este sitio para el cliente público de demostración ",
    leadB: ".",
    leadClient: "spiral-demo",
    googleBtn: "Continuar con Google",
    spiralBtn: "Continuar con Spiral ID",
    starting: "Iniciando sesión…",
    googleNote:
      "El inicio de sesión con Google es una opción del integrador: Spiral ID no proporciona un proveedor de Google. La app que integra Spiral Connect configura su propio cliente OAuth de Google y su URI de redirección; Spiral ID nunca ve credenciales de Google.",
    demoNoteA: "Continuar con Spiral ID ejecuta el flujo real para el cliente público de demostración ",
    demoNoteB:
      ": tu navegador genera el verificador y el desafío PKCE, inicias sesión con tu cartera y apruebas los scopes solicitados, y la página de callback muestra los claims verificados del ID-token (tu ID privado para esta app, Humano Verificado, franja de puntuación). Scopes aquí: openid + verified_human + score_band; sin dirección de cartera, sin puntuación exacta.",
    howTitle: "Cómo funciona el flujo de la demo",
    steps: [
      {
        title: "PKCE (S256).",
        text: "Tu navegador genera un verificador secreto de código y envía solo su desafío SHA-256 con la solicitud de inicio de sesión, así que un código de autorización robado no sirve solo.",
      },
      {
        title: "State y nonce.",
        text: "Valores aleatorios nuevos vinculan este inicio de sesión a este navegador y frenan el replay y el CSRF.",
      },
      {
        title: "Inicio de sesión y consentimiento.",
        text: "Inicias sesión con tu cartera (o identidad) y apruebas los scopes solicitados en la página de consentimiento: la app solo sabe lo que apruebas.",
      },
      {
        title: "Intercambio de código.",
        text: "La página de callback intercambia el código de autorización de un solo uso por tokens de acceso, ID y refresh, y muestra los claims verificados del ID-token.",
      },
      {
        title: "Scopes granulares.",
        text: "La demo solo pide openid + verified_human + score_band. La app recibe un seudónimo por pares y sabe si estás verificado; nunca tu dirección de cartera ni tu puntuación exacta.",
      },
      {
        title: "Solo redirecciones registradas.",
        text: "El código de autorización solo puede volver a una URI de redirección que la app registró con antelación (localhost aquí, subdominios spiralid.com en producción).",
      },
    ],
    googlePara:
      "Google aparece como opción porque los integradores pueden ofrecerlo junto a Spiral ID: cada integrador configura su propio proveedor de Google. Spiral ID no crea ningún proveedor de Google ni llama a ninguna API de Google. Las claves de acceso/WebAuthn son un paso futuro, pendiente de una decisión de soporte de navegador/plataforma.",
  },
  account: {
    metaTitle: "Cuenta",
    metaDescription: "Tu cuenta de Spiral ID: métodos de inicio de sesión vinculados, códigos de recuperación y cierre de sesión.",
    eyebrow: "Cuenta",
    heroTitleA: "Tu ",
    heroTitleB: "cuenta.",
    lead: "Todas las formas de iniciar sesión en esta identidad Spiral, y cómo volver a entrar si las pierdes todas.",
    emailExists:
      "Ya existe una cuenta con este correo en otro método de inicio de sesión. Creamos una identidad Spiral aparte para este inicio de sesión: tus cuentas no se fusionaron. Vincula tu cartera abajo si eres la misma persona.",
    linkedTitle: "Métodos de inicio de sesión vinculados",
    linkedText:
      "Cada método de abajo abre esta misma identidad Spiral. La vinculación es explícita: iniciar sesión con un proveedor nuevo nunca fusiona dos identidades por sí solo.",
    onlyMethodNote:
      "Este es tu único método de inicio de sesión. Vincula otro abajo antes de desvincular este: una identidad sin forma de volver a entrar queda bloqueada.",
    linkWallet: "Vincular una cartera",
    linkGoogle: "Vincular Google",
    linkGoogleDisabled: "Vincular Google: no configurado",
    linkGoogleDisabledTitle: "El inicio de sesión con Google aún no está configurado",
    walletOnlyNote:
      "Iniciaste sesión solo con tu cartera, así que aún no hay una identidad Spiral a la que vincular. Vincular Google aquí crea una y vincula tu cartera a ella.",
    recoveryTitle: "Códigos de recuperación",
    recoveryText:
      "Diez códigos de un solo uso con los que volver a entrar si pierdes todos los demás métodos. Generar unos nuevos invalida los antiguos sin usar. Guárdalos en un lugar seguro: solo almacenamos hashes, así que nunca podrán mostrarse de nuevo.",
    recoveryNoIdentity:
      "Los códigos de recuperación pertenecen a una identidad Spiral. Vincula Google arriba (o inicia sesión con una identidad) para configurarlos.",
    saveNow: "Guárdalos ahora: no se mostrarán de nuevo.",
    generateBtn: "Generar códigos de recuperación",
    generateNewBtn: "Generar nuevos códigos de recuperación",
    signOutTitle: "Cerrar sesión",
    signOutText:
      "Cerrar sesión en todas partes termina las sesiones de esta identidad en todos los dispositivos y navegadores, incluidas las sesiones de cartera vinculadas a ella.",
    signOutEverywhere: "Cerrar sesión en todas partes",
    signOutHere: "Cerrar sesión aquí",
    unlinkBtn: "Desvincular",
    unlinkedSuffixM: " desvinculado.",
    unlinkedSuffixF: " desvinculada.",
    unlinkError: "No se pudo desvincular ese método de inicio de sesión.",
    signOutEverywhereError: "No se pudo cerrar sesión en todas partes. Inténtalo de nuevo.",
    codesError: "No se pudieron generar los códigos de recuperación.",
    providerWallet: "Cartera",
    providerGoogle: "Google",
    providerPasskey: "Clave de acceso",
    providerRecovery: "Código de recuperación",
  },
  privacy: {
    metaTitle: "Política de Privacidad",
    metaDescription: "Cómo trata Spiral ID tus datos: prueba de humanidad sin documentos ni biometría.",
    eyebrow: "Privacidad",
    title: "Política de Privacidad",
    updated: "Última actualización: 15 de diciembre de 2026",
    divergenceNote:
      "Esta página es una traducción del original en inglés. En caso de divergencia, prevalece la versión en inglés.",
    introA: "Spiral ID te permite demostrar que eres humano ",
    introB:
      ". Esta política explica, en lenguaje sencillo, la pequeña cantidad de datos que sí tratamos, por qué, y las opciones que tienes. Para preguntas o solicitudes de privacidad, contacta con ",
    introC: ".",
    sections: [
      {
        heading: "Lo que nunca recopilamos",
        paras: [],
        items: [
          "Ningún documento oficial, pasaporte o número de identidad.",
          "Ninguna biometría: sin huellas dactilares, reconocimiento facial ni escaneos de iris.",
          "Ninguna contraseña, frase semilla ni clave privada: no las introduzcas nunca en ningún lugar que afirme ser Spiral ID.",
          "No se necesita ningún nombre, correo electrónico ni número de teléfono para verificarse o tener un Spiral Pass.",
          "Nunca asumimos la custodia de tus fondos. Firmar un mensaje de inicio de sesión es gratis y no mueve nada.",
        ],
        leaded: [],
      },
      {
        heading: "Lo que recopilamos",
        paras: [],
        items: [],
        leaded: [
          {
            lead: "Dirección de cartera:",
            text: "la dirección pública que conectas y con la que firmas. Una dirección de cartera es pública on-chain, pero aun así puede ser un dato personal cuando puede vincularse a una persona, y la tratamos como tal.",
          },
          {
            lead: "Puntuación de humanidad:",
            text: "una puntuación de 0 a 100 y el estado del sello, calculados en nuestro servidor a partir de la actividad on-chain pública de tu cartera (recuentos de transacciones y presencia de saldo nativo) en redes EVM como Ethereum, Polygon, Base, Arbitrum y Optimism, además de actividad limitada en testnet.",
          },
          {
            lead: "Ajustes de Spiral Pass:",
            text: "tu handle opcional, el código corto del pase, la opción de visibilidad (privado por defecto) y la fecha de alta.",
          },
          {
            lead: "Datos de inicio de sesión:",
            text: "un nonce de un solo uso (un valor aleatorio que firmas para demostrar el control de la cartera), almacenado cifrado y válido unos 10 minutos, y una cookie de sesión descrita abajo.",
          },
          {
            lead: "Claves de API, si creas alguna:",
            text: "solo un hash con salt de cada clave, nunca la clave en sí, además de una etiqueta que eliges, un recuento de uso y la hora del último uso.",
          },
          {
            lead: "Datos técnicos y de seguridad:",
            text: "registros estándar del servidor y registros de limitación de tasa usados para operar y proteger el servicio. Los buckets de limitación se almacenan con identificadores con hash, no como direcciones IP ni direcciones de cartera en texto plano.",
          },
          {
            lead: "Si nos escribes un correo:",
            text: "tu dirección de correo y lo que incluyas en el mensaje.",
          },
        ],
      },
      {
        heading: "Cookies",
        paras: [
          "Usamos una cookie de sesión firmada, http-only y Secure para mantenerte conectado hasta 30 días. Cerrar sesión la borra y revoca esa sesión en nuestro servidor. No usamos esta cookie para publicidad.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Por qué usamos estos datos",
        paras: [
          "Solo para operar Spiral ID: demostrar que controlas tu cartera, calcular tu puntuación, emitir y mostrar tu Spiral Pass, responder a solicitudes de verificación, proporcionar la API y prevenir bots, abusos y ataques. Según donde vivas, las bases legales son la ejecución del servicio que pediste, nuestro interés legítimo en la seguridad y la lucha contra el abuso, tu consentimiento cuando optas por algo (por ejemplo, hacer público tu pase) y las obligaciones legales cuando apliquen. No vendemos datos personales.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Qué es público y qué se comparte",
        paras: [],
        items: [],
        leaded: [
          {
            lead: "Tu Spiral Pass es privado por defecto.",
            text: "Los pases privados devuelven «no encontrado» en la página del pase, en la API y en el sello. Si haces público tu pase, cualquiera con el enlace puede ver tu sello, tu puntuación, tu dirección de cartera enmascarada, tu handle o código corto y tu fecha de alta. Puedes volver a hacerlo privado en cualquier momento.",
          },
          {
            lead: "Consultas de cartera:",
            text: "como la puntuación deriva de actividad on-chain pública, nuestra API pública puede devolver la puntuación y el estado del sello de cualquier dirección de cartera que alguien consulte, incluida una cartera cuyo pase es privado. No revela un pase privado, un handle ni una fecha de alta.",
          },
          {
            lead: "Endpoints de blockchain:",
            text: "para leer la actividad pública, enviamos la dirección de la cartera puntuada a endpoints RPC públicos de las redes relevantes. Esos operadores pueden ver la dirección consultada, como cualquiera puede en un explorador de bloques.",
          },
          {
            lead: "Proveedores de infraestructura:",
            text: "los proveedores de alojamiento, base de datos, limitación de tasa y correo procesan datos en nuestro nombre para que el servicio funcione. Pueden operar en otros países, así que los datos pueden procesarse fuera de tu país.",
          },
          {
            lead: "Verificación humana:",
            text: "si haces la verificación humana opcional, Cloudflare Turnstile ejecuta sus comprobaciones en tu navegador. Solo recibimos si la verificación pasó, y guardamos un hash del token del desafío para evitar la reutilización: sin documentos y sin datos biométricos.",
          },
          {
            lead: "Solicitudes legales:",
            text: "podemos divulgar los datos limitados que tenemos si lo exige la ley o un proceso legal válido.",
          },
        ],
      },
      {
        heading: "Datos públicos de blockchain",
        paras: [
          "La actividad on-chain es pública por naturaleza y está fuera de nuestro control. Cualquiera puede ver las transacciones vinculadas a una dirección de cartera en un explorador de bloques, y no podemos eliminar ni cambiar registros de blockchain. Eliminar tus datos de Spiral ID no borra tu historial on-chain, y una puntuación siempre puede recalcularse a partir de esa actividad pública.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Durante cuánto tiempo guardamos los datos",
        paras: [
          "Tu dirección de cartera, tu puntuación, los ajustes del pase y los hashes de claves de API se guardan mientras exista tu Spiral ID, hasta que los elimines o nos lo pidas. Los nonces caducan en minutos y las sesiones en 30 días; los registros de sesiones revocadas y los datos de limitación de tasa se guardan solo el tiempo necesario para la seguridad. Los registros del servidor y las copias de seguridad se guardan solo el tiempo razonablemente necesario para las operaciones y la seguridad, y luego se eliminan o se sobrescriben en el curso ordinario.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Tus opciones y derechos",
        paras: [
          {
            pre: "Desde tu panel puedes hacer privado tu pase, cambiar o quitar tu handle, revocar claves de API y cerrar sesión. Para solicitar acceso, corrección o eliminación de tus datos de Spiral ID, o para oponerte a un uso, restringirlo o retirar el consentimiento cuando el consentimiento era la base, escribe a ",
            link: "privacy@spiralid.com",
            post: ". Para no actuar sobre los datos de otra persona, es posible que te pidamos firmar un mensaje con tu cartera para demostrar que la controlas; no te pediremos documentos, tu frase semilla ni tu clave privada. Responderemos dentro del plazo exigido por la ley que te aplique.",
          },
          "Leyes como la LGPD de Brasil y el RGPD de la UE/Reino Unido pueden darte derechos adicionales, incluido reclamar ante tu autoridad local de protección de datos (en Brasil, la ANPD). La eliminación tiene límites que no podemos evitar: registros públicos de blockchain, copias de un pase que hiciste público y que otros guardaron, y datos que debemos conservar por seguridad o por motivos legales. Si inicias sesión de nuevo tras la eliminación, se creará un nuevo registro de Spiral ID.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Seguridad",
        paras: [
          {
            pre: "El tráfico se cifra con TLS y HSTS. El inicio de sesión usa un nonce de un solo uso y de corta duración, almacenado con cifrado de sobre AES-256-GCM, para que una firma capturada no pueda reutilizarse. Las claves de API se muestran una vez, se almacenan solo como hashes y son revocables de inmediato. Aplicamos límites de tasa, cabeceras de seguridad y validación de entradas en todo el servicio. Ningún sistema es perfectamente seguro; si encuentras una vulnerabilidad, cuéntanoslo en ",
            link: "privacy@spiralid.com",
            post: ".",
          },
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Menores",
        paras: [
          "Spiral ID no está dirigido a menores y está pensado para adultos (véanse nuestros Términos). Si crees que un menor nos ha proporcionado datos, contacta con nosotros y los eliminaremos.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Cambios",
        paras: [
          "Si esta política cambia, actualizaremos esta página y su fecha, y destacaremos aquí los cambios relevantes. El uso continuado de Spiral ID después de que un cambio entre en vigor significa que aceptas la política actualizada.",
        ],
        items: [],
        leaded: [],
      },
    ],
  },
  terms: {
    metaTitle: "Términos de Servicio",
    metaDescription: "Términos de servicio de Spiral ID: prueba de humanidad sin documentos ni biometría.",
    eyebrow: "Términos",
    title: "Términos de Servicio",
    updated: "Última actualización: 15 de diciembre de 2026",
    divergenceNote:
      "Esta página es una traducción del original en inglés. En caso de divergencia, prevalece la versión en inglés.",
    intro: {
      pre: "Al usar Spiral ID —el sitio web, Spiral Pass y la API pública— aceptas estos términos y nuestra Política de Privacidad. Si no estás de acuerdo, no uses el servicio. Preguntas: ",
      link: "legal@spiralid.com",
      post: ".",
    },
    sections: [
      {
        heading: "1. Elegibilidad",
        paras: [
          "Debes tener al menos 18 años y capacidad legal para aceptar estos términos. Si usas Spiral ID o su API para una organización, confirmas que estás autorizado para vincular a esa organización. Eres responsable de cumplir las leyes que te apliquen.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "2. El servicio",
        paras: [
          {
            pre: "Spiral ID es una señal de prueba de humanidad. Conectas una cartera y firmas un mensaje gratuito para demostrar que la controlas: sin documentos, sin biometría, sin contraseña y sin aprobación de transacción ni de token. Calculamos una puntuación de humanidad (0–100) en nuestro servidor a partir de la actividad on-chain pública de la cartera en varias redes; una puntuación de 50 o más, junto con una verificación humana reciente y una cartera activa más de 90 días, da el sello de Humano Verificado, que puedes compartir mediante un Spiral Pass en ",
            code: "spiralid.com/@handle",
            mid: " o un enlace corto ",
            code2: "spiralid.com/p/<code>",
            post: ". Nunca asumimos la custodia de tus fondos ni de tus claves.",
          },
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "3. Qué es la puntuación, y qué no es",
        paras: [
          "La puntuación es una señal de actividad, no una garantía. No demuestra identidad legal, unicidad, intención ni fiabilidad, y no es una prueba de conocimiento cero por sí sola: hoy se calcula en nuestro servidor a partir de datos públicos, y no afirmamos lo contrario. La actividad puede simularse o una cartera con historial puede cambiar de manos, así que el sello eleva el coste de la humanidad falsa en lugar de eliminarla. Las puntuaciones, los umbrales y la metodología pueden cambiar a medida que mejoramos el sistema, y tu puntuación puede subir o bajar según cambien la actividad y los datos de red. Las comunidades y plataformas deciden por sí mismas cómo usar la señal.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "4. Tus responsabilidades",
        paras: [],
        items: [
          "Verifica solo carteras que controles, y mantén tu cartera, tus claves y tus dispositivos seguros. Nunca pedimos tu frase semilla ni tu clave privada.",
          "Eres responsable de la actividad de tu cartera, tu pase y tus claves de API.",
          "Mantén los ajustes de visibilidad y handle de tu pase como los quieres; un pase público es visible para cualquiera con el enlace.",
        ],
        leaded: [],
      },
      {
        heading: "5. Uso aceptable",
        paras: [
          "No debes:",
          {
            pre: "Si encuentras una vulnerabilidad de seguridad, repórtala a ",
            link: "privacy@spiralid.com",
            post: " en lugar de explotarla.",
          },
        ],
        items: [
          "usar bots, scripts o automatización para crear pases, inflar puntuaciones o simular actividad humana;",
          "operar varias carteras o pases para eludir límites de una persona, bloqueos, límites de tasa o reglas de elegibilidad, o para reclamar recompensas destinadas a personas distintas (abuso Sybil);",
          "comprar, vender, alquilar o transferir una cartera, pase, handle o sello para tergiversar quién está detrás;",
          "suplantar a otra persona u organización, o usar un handle que infrinja marcas o engañe a otros;",
          "extraer, enumerar o sondear pases, handles o códigos cortos, o intentar acceder a pases privados o a datos de otros usuarios;",
          "interferir, sobrecargar o atacar el servicio, eludir límites de tasa o controles de seguridad, o usar Spiral ID para infringir la ley o facilitar el fraude.",
        ],
        leaded: [],
      },
      {
        heading: "6. Spiral Pass y handles",
        paras: [
          "Tu pase es privado hasta que lo haces público, y puedes volver a hacerlo privado o quitar tu handle en cualquier momento desde tu panel. Los handles se asignan por orden de llegada y pueden recuperarse si suplantan a otros, infringen derechos, están reservados o violan estos términos. Un pase es una señal sobre la actividad de una cartera, no un documento de identidad, y no debe presentarse como tal.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "7. API y claves de API",
        paras: [],
        items: [
          "La API pública de verificación permite a comunidades y plataformas comprobar un pase público o la puntuación de una cartera. Los pases privados devuelven «no encontrado».",
          "Se aplican límites de tasa: actualmente 60 solicitudes/minuto por IP sin clave, y 600 solicitudes/minuto por clave y por IP con una clave válida. Podemos cambiar los límites para proteger el servicio.",
          "Las claves de API se muestran completas una vez, las guardamos solo como hashes, y son tu responsabilidad: mantenlas en secreto, no las compartas ni las incorpores en código público, y revoca cualquier clave que sospeches expuesta. La actividad con tu clave se trata como tuya. Hasta 10 claves activas por cartera.",
          "No uses la API para crear perfiles de personas más allá del estado de verificación que devuelve, para enumerar pases o carteras a escala, ni para revender acceso bruto a la API. Usa la caché con respeto y respeta las respuestas de limitación de tasa.",
        ],
        leaded: [],
      },
      {
        heading: "8. Servicios y redes de terceros",
        paras: [
          "Spiral ID depende de tu proveedor de cartera, de redes públicas de blockchain y endpoints RPC, y de proveedores de infraestructura. No los controlamos; sus datos pueden estar retrasados, incompletos o no disponibles, y sus propios términos se aplican a tu uso de ellos. Las transacciones on-chain que hagas en otros lugares son tu responsabilidad y son irreversibles.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "9. Propiedad",
        paras: [
          "Spiral ID, su nombre, logotipo, sello, sitio web y software pertenecen a Spiral ID o a sus licenciantes. Estos términos te dan un derecho limitado, no exclusivo y revocable a usar el servicio y a mostrar tu propio Spiral Pass y sello con veracidad. Tu cartera y tu actividad on-chain siguen siendo tuyas. Si nos envías comentarios, podemos usarlos para mejorar el servicio sin deberte nada.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "10. Suspensión y terminación",
        paras: [
          "Podemos suspender o terminar el acceso, revocar claves de API, recuperar handles o hacer privado un pase si violas estos términos, abusas del servicio o creas riesgo para Spiral ID o para otros, de inmediato cuando sea necesario para detener un abuso en curso. Puedes dejar de usar Spiral ID en cualquier momento, hacer privado tu pase, revocar tus claves y solicitar la eliminación de tus datos como se describe en la Política de Privacidad. Las secciones que por naturaleza deben sobrevivir a la terminación (propiedad, responsabilidad y estas frases) sobreviven.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "11. Disponibilidad y exenciones",
        paras: [
          "El servicio se proporciona «tal cual» y «según disponibilidad», sin garantías de ningún tipo. No prometemos que el servicio será ininterrumpido o libre de errores, que ninguna puntuación sea precisa o completa, o que ninguna comunidad acepte un Spiral Pass. Podemos cambiar, suspender o interrumpir funciones, incluida la metodología de puntuación y el comportamiento de la API, manteniendo el contrato publicado de la API tan estable como nos sea razonablemente posible.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "12. Limitación de responsabilidad",
        paras: [
          "En la máxima medida permitida por la ley, Spiral ID no es responsable de daños indirectos, incidentales o consecuentes, lucro cesante, recompensas o airdrops perdidos, ni de pérdidas por decisiones tuyas o de terceros basadas en una puntuación o un sello, por el compromiso de tu cartera o clave, o por redes y servicios de terceros. Nada en estos términos limita la responsabilidad que no puede limitarse por ley, ni los derechos que tengas bajo la ley aplicable de consumo o de protección de datos.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "13. Cambios en estos términos",
        paras: [
          "Podemos actualizar estos términos a medida que evoluciona el servicio. La versión actualizada se publicará aquí con una fecha nueva, y los cambios relevantes se destacarán aquí. El uso continuado después de que un cambio entre en vigor significa que aceptas los términos actualizados; si no los aceptas, deja de usar el servicio.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "14. Contacto",
        paras: [
          {
            pre: "Preguntas legales sobre estos términos: ",
            link: "legal@spiralid.com",
            mid: ". Preguntas de privacidad y solicitudes de datos: ",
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
    metaTitle: "Panel",
    metaDescription:
      "Tu panel de Spiral ID: puntuación de humanidad, visibilidad del Spiral Pass y handle.",
    eyebrow: "Spiral ID — Panel",
    navAria: "Secciones del panel",
    copied: "Copiado ✓",
    copy: "Copiar",
    done: "Listo",
    copyCredential: "Copiar credencial",
    issueCredential: "Emitir credencial",
    sections: {
      overview: { label: "Resumen", short: "Resumen", hint: "Sello y puntuación" },
      spiralPass: { label: "Spiral Pass", short: "Pass", hint: "Comparte tu prueba" },
      score: { label: "Puntuación", short: "Puntuación", hint: "Señales y límites" },
      developers: { label: "Desarrolladores", short: "Devs", hint: "API y credencial" },
      security: { label: "Seguridad", short: "Seguridad", hint: "Sesión y acceso" },
    },
    sealStates: {
      verifiedHuman: "Verified Human",
      notVerified: "Aún no verificado",
      accountVerified: "Cuenta verificada",
      basicVerified: "Basic Verified",
      walletLinked: "Billetera vinculada",
      communityVerified: "Community Verified",
    },
    missing: {
      wallet: "una billetera vinculada",
      score: "50 puntos",
      humanCheck: "una verificación humana reciente",
      walletAge: "una billetera activa por más de 90 días",
    },
    joinAnd: " y ",
    actionFailed: "La acción falló. Inténtalo de nuevo.",
    passIdCopied: "ID de pase copiado.",
    passIdCopyFailed: "No se pudo copiar el ID de pase. Inténtalo de nuevo.",
    scoreUpdated: "Puntuación actualizada: {n} / 100.",
    recheckFailed: "No se pudo volver a calcular tu puntuación. Inténtalo de nuevo.",
    apiKeyCreated: "Clave de API creada. Cópiala ahora: no se volverá a mostrar.",
    apiKeyCreateFailed: "No se pudo crear la clave de API.",
    apiKeyRevoked: "Clave de API revocada. Deja de funcionar de inmediato.",
    apiKeyRevokeFailed: "No se pudo revocar la clave de API.",
    credentialIssued:
      "Credencial firmada emitida. No revela billetera ni puntuación exacta.",
    credentialFailed: "No se pudo emitir la credencial.",
    basicCredentialIssued:
      "Credencial Basic Verified emitida. Solo prueba que tu cuenta pasó la verificación humana, nunca el sello Verified Human.",
    basicCredentialCopied: "Credencial Basic Verified copiada.",
    basicCredentialFailed: "No se pudo emitir la credencial Basic Verified.",
    zkNeedsSeal:
      "Las pruebas de conocimiento cero necesitan el sello Verified Human: 50+ puntos, una verificación humana reciente y una billetera activa por más de 90 días.",
    zkCommitmentRegistered:
      "Commitment ZK registrado por 30 días. Guarda tu secreto: perderlo significa que este commitment no se puede usar.",
    zkCommitmentFailed: "No se pudo registrar el commitment ZK.",
    zkAudienceInvalid:
      "La audiencia debe tener entre 1 y 64 caracteres: letras, números, punto, guion o guion bajo.",
    zkProofVerified:
      "Prueba de conocimiento cero verificada: no se reveló billetera ni puntuación exacta.",
    zkProofFailed: "No se pudo crear la prueba ZK.",
    zkProofArtifactFailed:
      "No se pudieron cargar los archivos de prueba. Comprueba tu conexión e inténtalo de nuevo.",
    zkProofTimeout:
      "La prueba tardó demasiado en este dispositivo. Cierra otras pestañas e inténtalo de nuevo.",
    zkScopedInvalid:
      "La app y la acción deben tener entre 1 y 32 caracteres: letras, números, guion o guion bajo, sin puntos.",
    zkAppLabel: "ID de la app",
    zkAppPlaceholder: "App — p. ej., mi-app-discord",
    zkActionLabel: "ID de la acción",
    zkActionPlaceholder: "Acción — p. ej., votar",
    zkScopedNote:
      "Limita la prueba a una app + una acción: el mismo secreto prueba por separado por app y acción, así una prueba no se puede reutilizar en otro lugar. Deja ambos en blanco para probar para la audiencia de arriba.",
    zkScopedAudienceLabel: "Audiencia con ámbito",
    loadErrorTitle: "No se pudo cargar tu panel",
    loadErrorText: "Comprueba tu conexión e inténtalo de nuevo.",
    tryAgain: "Intentar de nuevo",
    loading: "Cargando…",
    // Lista de inicio (Área 3): verificar → pass → sello, según el
    // estado real de la cuenta. Solo se muestra mientras algo esté
    // pendiente: una cuenta completa nunca la ve.
    onboarding: {
      title: "Qué hacer ahora",
      pending: "Pendiente",
      verifyLabel: "Verifica tu cuenta",
      verifyHint: "Haz la verificación humana — sin billetera — o vincula una billetera.",
      passLabel: "Crea tu Spiral Pass",
      passHint: "Verifícate una vez y tu pass se crea con tu puntuación.",
      sealLabel: "Obtén el sello Verified Human",
      sealHint: "Puntuación 50+, una verificación humana reciente y una billetera activa desde hace más de 90 días.",
    },
    mobileScoreVerified: "Verified Human, puntuación {n} de 100",
    mobileScoreUnverified: "Puntuación {n} de 100, aún no verificado",
    bell: {
      title: "Notificaciones",
      unreadOne: "Notificaciones, 1 sin leer",
      unreadOtherA: "Notificaciones, ",
      unreadOtherB: " sin leer",
      accountStatus: "estado de la cuenta",
      empty: "Estás al día. Nada necesita tu atención.",
      foot: "Estado de la cuenta en vivo; aún no hay notificaciones push.",
    },
    welcomeBack: "Bienvenido de nuevo, humano.",
    almostThere: "Casi listo.",
    basicVerifiedHeading: "Basic Verified.",
    chooseHow: "Elige cómo verificarte.",
    subSealActive: "Tu sello está activo. Gestiona tu pase, puntuación y uso compartido abajo.",
    subPassExists: "Tu pase existe: ahora consigue el sello Verified Human.",
    subBasicVerified:
      "Tu cuenta pasó la verificación humana. Emite una credencial Basic Verified abajo o vincula una billetera para llegar al sello Verified Human.",
    subWalletLinked: "Tu billetera está vinculada: verifícate una vez para crear tu Spiral Pass.",
    subSignedIn: "Tienes la sesión iniciada. Elige una forma de verificarte, sin billetera.",
    notifications: {
      basicVerifiedBody:
        "Tu cuenta pasó la verificación humana. Emite una credencial firmada Basic Verified aquí o vincula una billetera para llegar al sello Verified Human.",
      createPassTitle: "Crea tu Spiral Pass",
      createPassBody: "Tu billetera está vinculada: verifícate una vez para crear tu pase.",
      verifyChoiceTitle: "Elige cómo verificarte",
      verifyChoiceBody:
        "Una verificación humana no necesita billetera; vincular una billetera añade evidencia on-chain.",
      sealActiveTitle: "Sello Verified Human activo",
      sealActiveBody: "Puntuación {n} / 100. Comparte tu Spiral Pass donde quieras.",
      humanCheckNeededTitle: "Se necesita verificación humana para tu sello",
      humanCheckNeededBody: "Puntuación {n} / 100: el sello también necesita {missing}.",
      pointsToSealOne: "{n} punto para tu sello",
      pointsToSealOther: "{n} puntos para tu sello",
      pointsToSealBody:
        "Puntuación {n} / 100: el sello empieza en 50. La actividad en mainnet cuenta más.",
      grandfatheredTitle: "Sello por actividad on-chain",
      grandfatheredBody:
        "En tu próxima revalidación, se necesitará una verificación humana reciente para mantener el sello Verified Human.",
      grandfatheredBodyWithDate:
        "En tu próxima revalidación ({date}), se necesitará una verificación humana reciente para mantener el sello Verified Human.",
      scorePartialTitle: "Algunas redes no se pudieron leer",
      scorePartialBody: "Tu puntuación guardada está protegida. Vuelve a calcularla en un momento.",
      passPrivateTitle: "Tu pase es privado",
      passPrivateBody: "Solo tú puedes verlo. Hazlo público para compartir tu enlace.",
      passNoHandleTitle: "Reclama tu @handle",
      passNoHandleBody: "Tu pase es público. Un handle hace que tu enlace sea spiralid.com/@tu.",
      passLiveTitle: "Tu pase está activo",
      passLiveBody: "spiralid.com/@{handle}: cópialo y compártelo donde quieras.",
      apiKeysActiveOne: "1 clave de API activa",
      apiKeysActiveOther: "{n} claves de API activas",
      apiKeysActiveBody: "Las comunidades pueden verificar con tu clave. Revócala cuando quieras.",
      sessionExpiringTitle: "La sesión caduca pronto",
      sessionExpiringBody: "Este inicio de sesión termina el {date}. Vuelve a entrar para seguir.",
      soon: "pronto",
    },
    noPass: {
      basicIntroA: "Tu cuenta con sesión iniciada pasó la verificación humana",
      basicIntroValidUntil: " — válido hasta el {date}",
      basicIntroB:
        ". Eso es lo que significa Basic Verified: una cuenta autenticada más una comprobación antibot superada. No es el sello Verified Human y nunca implica una identidad única: el sello necesita una billetera, más de 50 puntos y una billetera activa por más de 90 días.",
      basicCredTitle: "Credencial firmada Basic Verified",
      basicCredText:
        "Demuestra el nivel básico a una comunidad sin revelar nada más. La comunidad verifica la firma sin conexión. Caduca cuando caduque tu verificación humana.",
      basicCredIssuedTitle: "Tu credencial Basic Verified",
      basicCredIssuedNote: " — compártela solo con esa comunidad.",
      audienceLabel: "Audiencia",
      audiencePlaceholder: "Audiencia — p. ej., my-discord",
      linkWalletOptional: "Vincular una billetera (opcional)",
      linkWalletNote:
        "Vincular una billetera es opcional: añade evidencia on-chain para el sello Verified Human.",
      walletLinkedTitle: "Tu billetera está vinculada",
      walletLinkedText: "Verifícate una vez para crear tu Spiral Pass y calcular tu puntuación.",
      signedInTitle: "Has iniciado sesión",
      signedInText:
        "Tienes la sesión iniciada. Una verificación humana lleva un minuto y no necesita billetera; vincular una billetera añade tu historial on-chain como evidencia; Discord también funciona sin billetera.",
      takeHumanCheck: "Haz la verificación humana",
      linkWallet: "Vincular una billetera",
      humanCheckNote:
        "Pasar la verificación humana es una evidencia. Por sí sola no prueba que eres humano.",
      passPanelText:
        "Tu Spiral Pass se crea cuando te verificas: guarda tu sello y tu puntuación, y tú eliges un handle y si es público. Hasta entonces no hay nada que compartir.",
      noPassYet: "Aún no hay pase",
      scorePanelText:
        "La puntuación se calcula en el servidor a partir de actividad on-chain real cuando vinculas una billetera. Los límites por red impiden el farming; la testnet vale poco. La puntuación es una parte del sello Verified Human: también necesita una verificación humana reciente y una billetera activa por más de 90 días.",
      noScoreYet: "Aún no hay puntuación",
      sealThreshold: "Umbral del sello",
      sealThresholdValue: "50 / 100 puntos + verificación humana + billetera de 90 días",
      stillNeeded: "Aún falta",
      stillNeededWallet: "Una billetera vinculada: empieza en la página Verificar.",
      devPanelText:
        "Las claves de API y la credencial de sello firmada necesitan un Spiral Pass: prueban cosas sobre un pase, y aquí aún no hay pase. Si pasaste la verificación humana, emite una credencial Basic Verified desde Resumen: solo prueba que tu cuenta pasó la verificación, para una comunidad.",
      verifyToCreate: "Verifícate para crear tu pase",
      securityNoteNoPass:
        "Sin contraseña, documento ni biometría: tu método de inicio de sesión es la clave. Solo el estado actual; no se registra ningún historial de actividad.",
    },
    panelEyebrows: {
      pass: "01 — Tu prueba",
      score: "02 — El mecanismo",
      developers: "03 — Para comunidades",
      security: "04 — Sin contraseña que filtrar",
    },
    passTitle: "Spiral Pass",
    scoreTitle: "Desglose de la puntuación",
    devTitle: "Para desarrolladores",
    securityTitle: "Seguridad",
    docsLink: "Documentación →",
    trustLink: "Confianza →",
    signInMethod: "Método de inicio de sesión",
    methodWallet: "Firma de billetera",
    methodGoogle: "Google",
    methodPasskey: "Passkey",
    methodRecovery: "Código de recuperación",
    sessionStarted: "Sesión iniciada",
    sessionExpires: "La sesión caduca",
    overview: {
      sealActiveTitle: "Tu sello Verified Human está activo.",
      scoreTitle: "Puntuación {n} de 100: el sello empieza en 50.",
      sealActiveText:
        "Comparte tu Spiral Pass donde sea que un humano deba respaldar la billetera.",
      score50Text:
        "La puntuación de tu billetera es 50+, pero el sello también necesita {missing}. Consulta Puntuación para ver qué falta.",
      needPointsOne: "Te falta 1 punto: la actividad en mainnet cuenta más. Consulta Puntuación.",
      needPointsOther:
        "Te faltan {n} puntos: la actividad en mainnet cuenta más. Consulta Puntuación.",
      grandfatheredNote:
        "Tu sello proviene solo de la actividad on-chain. En tu próxima revalidación, se necesitará una verificación humana reciente para mantenerlo.",
      grandfatheredNoteWithDate:
        "Tu sello proviene solo de la actividad on-chain. En tu próxima revalidación ({date}), se necesitará una verificación humana reciente para mantenerlo.",
      walletLabel: "Billetera",
      activeNetworks: "Redes activas",
      mainnetOne: "red principal",
      mainnetOther: "redes principales",
      txCounted: "Transacciones contadas",
      lastChecked: "Última comprobación",
      recheckScore: "Recalcular puntuación",
      viewPublicPass: "Ver pase público",
      previewPrivate: "Vista previa del pase (privado)",
      thresholdSeal: "sello 50",
      verifiedState: "✓ Humano Verificado",
      notVerifiedState: "Aún no verificado",
    },
    passPanel: {
      publicBadge: "Público",
      privateBadge: "Privado",
      previewScoreA: "Puntuación ",
      previewScoreB: " / 100 · ",
      previewPrivateSuffix: " · solo tú puedes ver esta vista previa",
      qrAlt: "Código QR con enlace a tu Spiral Pass: {url}",
      sharingSetupAria: "Configuración para compartir",
      steps: ["Elige tu handle", "Haz público tu pase", "Copia y comparte tu enlace"],
      handleLabel: "1 · Tu handle",
      handlePlaceholder: "tunombre",
      save: "Guardar",
      handleHint: "3–24 letras minúsculas, números o guiones bajos.",
      removeHandle: "Quitar handle",
      removing: "Quitando…",
      handleSaved: "Handle guardado: spiralid.com/@{handle}",
      handleRemoved: "Handle quitado.",
      publicLabel: "2 · Pase público",
      publicText: "Cualquiera con tu enlace puede ver tu sello y tu puntuación.",
      privateText: "Solo tú puedes ver tu pase. Actívalo para compartirlo.",
      makePublicAria: "Hacer público el Spiral Pass",
      nowPrivate: "Tu Spiral Pass ahora es privado.",
      nowPublic: "¡Tu Spiral Pass es público! ¡Comparte tu enlace!",
      shareLabel: "3 · Compartir",
      copyPassLink: "Copiar enlace del pase",
      passLinkCopied: "Enlace del Spiral Pass copiado.",
      viewPass: "Ver pase →",
      previewPrivateLink: "Vista previa (privado) →",
      makePublicFirstTitle: "Haz público tu pase primero",
      makePublicFirstNote: "Haz público tu pase para copiar y compartir el enlace.",
      embedBadge: "Insertar insignia",
      embedPublicText: "Muestra tu sello en tu sitio o perfil:",
      embedPrivateText:
        "Haz público tu pase primero: la insignia solo carga para pases públicos.",
      copyBadgeCode: "Copiar código de la insignia",
      badgeCopied: "Código de la insignia copiado.",
    },
    scorePanel: {
      intro:
        "Calculada en el servidor a partir de actividad on-chain real. Los límites por red impiden el farming; la testnet vale poco. La puntuación es una parte del sello Verified Human: también necesita una verificación humana reciente y una billetera activa por más de 90 días.",
      signalsUnavailable:
        "Señales de red no disponibles por ahora: tu puntuación guardada aparece arriba. Vuelve a calcularla en un momento.",
      signalUnavailable: "no disponible",
      signalPoints: "{n} / {m} puntos",
      signalUnavailableDetail: "No se pudo leer por ahora; nunca cuenta en tu contra.",
      txSentOne: "{n} transacción enviada",
      txSentOther: "{n} transacciones enviadas",
      signalErrorTimeout: "Tiempo agotado: la red no respondió a tiempo.",
      signalErrorUnreachable: "No se pudo contactar con los RPC públicos de esta red.",
      whyNoActivity: "Aún no hay transacciones en esta red: 0 puntos.",
      whyBelowActive: "Menos de 3 transacciones, así que no cuenta como activa para la bonificación de amplitud.",
      whyNearCap: "Cerca del límite: solo quedan {n} puntos aquí.",
      whyDiminishing: "Rendimientos decrecientes: las primeras transacciones valieron más.",
      holdsBalance: "tiene saldo",
      noBalance: "sin saldo nativo",
      testnetWeight: "testnet, peso bajo",
      testnetBadge: "Testnet",
      bonuses: "Bonificaciones",
      bonusPoints: "+{n} puntos",
      bonusDetail: "Actividad en varias redes +{a} puntos ({n} de 5 mainnets activas) · saldos nativos +{b} puntos",
      howTitle: "Cómo funciona la puntuación",
      howFormula:
        "Cada red paga puntos con rendimientos decrecientes: las primeras transacciones valen más y las siguientes cada vez menos. Cada red tiene un límite: ninguna red por sí sola sostiene la puntuación.",
      howCaps:
        "Límites: Ethereum 55 · Polygon 22 · Base 22 · Arbitrum 18 · Optimism 18 · Polygon Amoy testnet 5.",
      howBreadth:
        "Bonificación de amplitud: hasta +14 puntos por actividad en varias mainnets; una red cuenta como activa con 3 o más transacciones.",
      howBalance:
        "Bonificación de saldo: +2 puntos por cada mainnet donde la billetera mantiene saldo nativo, hasta +6.",
      howHonesty:
        "La puntuación es una señal de actividad on-chain. Hace que los ataques de bots y Sybil sean caros: no prueba humanidad por sí sola, y ningún sistema es a prueba de IA.",
      improveTitle: "Cómo mejorar tu puntuación",
      improveNetwork: "{label}: {n} de {m} puntos. Todavía hay hasta {h} puntos más disponibles en esta red.",
      improveBreadth:
        "Bonificación de amplitud: {n} puntos ahora, {a} de 5 mainnets activas. Hasta {h} puntos más.",
      improveBalance:
        "Bonificación de saldo: {n} de 6 puntos. Hasta {h} puntos más por mantener saldo nativo en más mainnets (+2 cada una).",
      improveCeiling:
        "Tu puntuación está en el techo de esta fórmula: todas las redes están cerca de su límite y ambas bonificaciones están al máximo.",
      evidenceTitle: "Evidencia on-chain",
      evidenceLink: "Ver actividad en {network}",
      scoreStale:
        "Esta puntuación tiene más de 90 días: necesita revalidación. Pulsa Recalcular puntuación para renovarla. Tu sello se mantiene hasta que la actualices.",
      scoreFresh:
        "La puntuación se actualiza automáticamente cada vez que abres el panel y cuando pulsas Recalcular puntuación. Después de 90 días sin una lectura nueva, el pase se marca para revalidación; el sello en sí no se retira.",
      stillNeededSealActive: "Nada — sello activo",
      pointsOne: "{n} punto",
      pointsOther: "{n} puntos",
      networksRead: "Redes leídas",
      networksReadPartial: " · parcial, puntuación guardada protegida",
      nextStep: "Próximo paso:",
      nextStepMissing: "{missing} — empieza en la página Verificar.",
      nextStepDefault:
        "actividad en mainnet (Ethereum pesa más); luego, actualiza la puntuación.",
    },
    devPanel: {
      introA: "Las comunidades y plataformas pueden comprobar este pase con una solicitud",
      introPublic: ":",
      introPrivate: " cuando sea público:",
      checkThisPass: "comprobar este pase",
      copyExample: "Copiar ejemplo",
      apiExampleCopied: "Ejemplo de API copiado.",
      apiNote:
        "Devuelve sello, puntuación, billetera enmascarada, y la evidencia de verificación detrás del sello. Los pases privados devuelven 404. Límite: 60/min sin clave, 600/min con clave.",
      apiKeysTitle: "Claves de API",
      apiKeysText:
        "Para tu comunidad o plataforma. Las claves se guardan solo como hash y se muestran completas una sola vez, al crearlas.",
      newKeyTitle: "Copia tu nueva clave ahora",
      newKeyNote: " — por seguridad, no se volverá a mostrar.",
      copyKey: "Copiar clave",
      apiKeyCopied: "Clave de API copiada.",
      savedIt: "Ya la guardé",
      keyNameLabel: "Nombre de la clave",
      keyNamePlaceholder: "Nombre de la clave — p. ej., bot de Discord",
      createKey: "Crear clave",
      loadingKeys: "Cargando tus claves…",
      noKeys:
        "Aún no hay claves de API. Crea una arriba: tu comunidad la usa para verificar pases con la API.",
      keyCreated: "Creada el {date}",
      keyUsesOne: "{n} uso",
      keyUsesOther: "{n} usos",
      keyLastUsed: "usada por última vez el {date}",
      keyNeverUsed: "nunca usada",
      keyRevoked: "revocada",
      revoke: "Revocar",
      credentialTitle: "Credencial firmada",
      credentialText:
        "Demuestra tu sello a una comunidad sin revelar tu billetera, handle ni puntuación exacta. La comunidad verifica la firma sin conexión, sin ninguna llamada de vuelta a Spiral ID. Válido 30 días; indica la audiencia para que las credenciales no se puedan vincular entre comunidades.",
      credentialIssuedTitle: "Tu credencial firmada",
      credentialIssuedNote: " — compártela solo con esa comunidad.",
      credentialCopied: "Credencial copiada.",
      zkTitle: "Prueba de conocimiento cero",
      zkText:
        "Prueba Groth16 real: demuestra que tienes el sello Verified Human a una comunidad sin revelar tu billetera, handle ni puntuación exacta. El secreto se genera en tu navegador y nunca sale de él; solo el commitment se registra con nosotros durante 30 días. Verificar una prueba la usa una vez para esa comunidad. Configuración: ceremonia local de un solo operador; consulta Confianza para la advertencia honesta.",
      zkNeedsSealNote:
        "Necesita el sello Verified Human: 50+ puntos, una verificación humana reciente y una billetera activa por más de 90 días.",
      zkSecretTitle: "Tu secreto ZK",
      zkSecretNote:
        " — guárdalo. Quien lo tenga puede probar con tu commitment hasta que caduque.",
      copySecret: "Copiar secreto",
      zkSecretCopied: "Secreto ZK copiado.",
      commitmentLabel: "Commitment",
      createCommitment: "Crear commitment ZK",
      rotateCommitment: "Rotar commitment ZK",
      proveVerify: "Probar y verificar",
      zkVerifiedNote:
        "✓ Prueba verificada para esta audiencia — nullifier registrado, así que esta prueba no se puede reutilizar ahí.",
    },
    securityPanel: {
      passCreated: "Pase creado",
      passId: "ID del pase",
      copyPassIdAria: "Copiar el ID completo del pase",
      securityNotePass:
        "Sin contraseña, documento ni biometría: la firma de tu billetera es la clave. Solo el estado actual; no se registra ningún historial de actividad.",
    },
  },
  admin: {
    metaTitle: "Admin",
    metaDescription:
      "Panel de administrador del propietario de Spiral ID: planes de servidor, claves de API y recuentos de uso.",
    eyebrow: "Solo el propietario",
    navAria: "Secciones del admin",
    title: "Admin",
    subtitle:
      "Planes de servidor, claves de API y uso — verificados en el servidor, 404 para todos los demás.",
    ownerOnly: "Solo el propietario",
    requestFailed: "La solicitud falló — revisa tu conexión e inténtalo de nuevo.",
    requestFailedStatus: "La solicitud falló ({status})",
    sections: {
      usage: { label: "Uso", short: "Uso", hint: "Recuentos" },
      plans: { label: "Planes de servidor", short: "Planes", hint: "Servidores de Discord" },
      keys: { label: "Claves de API", short: "Claves", hint: "Emitir y revocar" },
      audit: { label: "Registro de auditoría", short: "Auditoría", hint: "Últimas 50" },
    },
    usage: {
      title: "Uso",
      dbMissing: "Base de datos no configurada — los recuentos no están disponibles.",
      stats: {
        users: "Usuarios",
        identities: "Identidades",
        passes: "Pases",
        verifications: "Verificaciones",
        discordGrants: "Concesiones de Discord",
        guildPlans: "Planes de servidor",
        stripeOrders: "Pedidos de Stripe",
      },
      note: "Solo recuentos — sin contenido de filas ni datos personales en esta pantalla.",
      setupA: "Configuración: el acceso es una lista con una única identidad, definida en la variable de entorno ",
      setupB:
        " . La identidad del propietario viene de la sesión — con la sesión iniciada como Dev, ",
      setupC: " la devuelve como ",
      setupD:
        ". Sin la variable, nadie puede abrir este panel. Las sesiones sin identidad (solo billetera) nunca pasan. Los planes de servidor aquí hacen exactamente lo mismo que ",
      setupE:
        " hace. Las claves de API usan la misma emisión y almacenamiento HMAC-SHA256 de antes — la clave completa se muestra una sola vez, al crearla, y nunca más.",
    },
    plans: {
      title: "Planes de servidor",
      guildIdLabel: "ID del servidor",
      guildIdPlaceholder: "ID del servidor de Discord",
      planLabel: "Plan",
      endsAtLabel: "Termina el (opcional — obligatorio para campaña)",
      setPlan: "Establecer plan",
      planSet: "Servidor {guild} → {plan}",
      planSetUntil: " hasta {date}",
      planSetEffective: " (efectivo: {plan})",
      dbMissing: "Base de datos no configurada — los planes no están disponibles.",
      empty:
        "Aún no hay planes de servidor guardados. Cada servidor sin registro está en el plan Free.",
      endsAt: "Termina el",
      updated: "Actualizado",
    },
    keys: {
      labelLabel: "Etiqueta de la nueva clave",
      labelPlaceholder: "ej.: Prize Cabin — platform",
      issueKey: "Emitir clave",
      newKeyTitle: "Nueva clave para “{name}” — se muestra una sola vez, cópiala ahora:",
      copyKey: "Copiar clave",
      copied: "Copiado",
      hide: "Ocultar",
      dbMissing: "Base de datos no configurada — las claves no están disponibles.",
      empty: "Aún no se ha emitido ninguna clave de API.",
      active: "Activa",
      revoked: "Revocada",
      revokeConfirm:
        "¿Revocar la clave de API “{name}”? Es inmediato y no se puede deshacer.",
      keyRevoked: "Clave “{name}” revocada.",
      prefix: "Prefijo",
      created: "Creada",
      uses: "Usos",
      lastUsed: "Último uso",
      revokedAt: "Revocada",
    },
    audit: {
      title: "Registro de auditoría",
      latest: "Últimas 50",
      dbMissing: "Base de datos no configurada — las entradas de auditoría no están disponibles.",
      empty:
        "Aún no hay acciones de administrador registradas. Emitir o revocar una clave y establecer un plan de servidor escriben una entrada aquí.",
      target: "Objetivo",
      change: "Cambio",
      note: "Solo se añaden: las entradas nunca se editan ni se eliminan por el código. La IP de la solicitud se guarda solo como un hash truncado.",
    },
  },
};
