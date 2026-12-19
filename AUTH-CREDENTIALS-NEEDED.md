# Spiral ID — ligar Google e Apple

Sem isto, nada quebra: carteira e passkey funcionam, e os botões
Google/Apple mostram "not configured yet". Login social **nunca**
prova humanidade — só dá acesso à conta.

## O que falta (só tu podes fazer)

| Valor | Onde criar | Custo |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` | Google Cloud Console | Grátis |
| `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Apple Developer | **US$ 99/ano** (programa pago, obrigatório) |

Nenhum destes valores existe hoje no código, no `.env` nem na
Vercel — os botões devolvem 501 até serem configurados. Nada foi
inventado aqui: copia os valores reais das consolas.

## 1. Google — grátis, ~10 min no celular

1. Abre **console.cloud.google.com** → cria um projeto (ou usa um
   existente).
2. **APIs & Services → OAuth consent screen** → **External** →
   nome do app **Spiral ID**, e-mail de apoio `suport@spiralid.com`.
   Âmbito: `openid`, `email`, `profile`. Enquanto estiver em
   *Testing*, só os e-mails listados como test users entram —
   publica o app (*Publish App*) para qualquer pessoa entrar.
3. **APIs & Services → Credentials → Create Credentials →
   OAuth client ID → Web application**. Nome: `Spiral ID web`.
4. Em **Authorized redirect URIs**, adiciona exatamente:
   - `https://www.spiralid.com/api/auth/oidc/google/callback`
   - `https://app.spiralid.com/api/auth/oidc/google/callback`
   - Local (opcional): `http://localhost:3000/api/auth/oidc/google/callback`
   - Cada Preview tem o seu endereço — para testar o Google numa
     Preview, adiciona o endereço dela
     (`https://<preview>.vercel.app/api/auth/oidc/google/callback`).
5. Copia o **Client ID** e o **Client secret** (só aparecem uma
   vez na criação).

## 2. Apple — precisa do programa pago (US$ 99/ano)

1. Entra em **developer.apple.com/programs** e inscreve-te no
   **Apple Developer Program** (US$ 99/ano), como organização
   (UPPE STORE LTDA) para o acesso pertencer à empresa.
2. **Certificates, Identifiers & Profiles → Identifiers → + →
   Services IDs**. Identificador: `com.spiralid.signin`,
   descrição `Spiral ID Sign in`. Liga **Sign in with Apple**.
3. Na Services ID, **Configure** ao lado de Sign in with Apple:
   - Primary App ID: o App ID do Spiral ID (cria um primeiro se
     não houver, ex. `com.spiralid.app`).
   - **Domains and Subdomains**: `spiralid.com`
   - **Return URLs** — adiciona exatamente:
     - `https://www.spiralid.com/api/auth/oidc/apple/callback`
     - `https://app.spiralid.com/api/auth/oidc/apple/callback`
     - Local (opcional): `http://localhost:3000/api/auth/oidc/apple/callback`
     - A Apple **não aceita endereços de Preview** — testa o
       login Apple só em www/app.
4. **Identifiers → Keys → +** → nome `Spiral ID Sign in key`,
   liga **Sign in with Apple** → Configure → escolhe a Services
   ID do passo 2. **Descarrega o ficheiro `.p8` uma vez** — a
   Apple só o mostra uma vez. Anota o **Key ID**.
5. Anota o **Team ID** (canto superior direito da conta, ou
   página Membership).

## 3. Onde colar na Vercel

**Vercel → projeto `code-id` → Settings → Environment Variables**,
ambientes **Production + Preview**:

- `GOOGLE_CLIENT_ID` ← Client ID do Google
- `GOOGLE_CLIENT_SECRET` ← Client secret do Google
- `APPLE_CLIENT_ID` ← Services ID (`com.spiralid.signin`)
- `APPLE_TEAM_ID` ← Team ID
- `APPLE_KEY_ID` ← Key ID
- `APPLE_PRIVATE_KEY` ← conteúdo completo do `.p8`, com
  `-----BEGIN PRIVATE KEY-----` e `-----END PRIVATE KEY-----`
  (aceita quebras de linha reais ou `\n` — o código trata as
  duas). **Chave privada: só na Vercel, nunca num ficheiro,
  repo ou chat.** Se vazar, revoga a chave e cria outra.

Depois de guardar: **faz um redeploy** — variáveis novas só
valem para deploys novos.

## 4. Como testar (no iPhone)

1. Abre https://www.spiralid.com/sign-in → **Continue with
   Google** (ou Apple) → autoriza → deves cair no dashboard.
2. Em `/auth/account` deve aparecer o método ligado.
3. Teste negativo: entra com uma conta Google cujo e-mail já
   pertence a outra identidade → cria-se uma identidade
   **separada**, sem juntar contas, e aparece o aviso
   `email-exists`.

## 5. Criar conta sem Google/Apple — já funciona

Não precisas do Google/Apple para ter conta: **passkey já
funciona** e não precisa de carteira nem de e-mail.

1. Abre https://www.spiralid.com/sign-in?mode=create no iPhone.
2. Toca **Create a passkey** → confirma com Face ID / Touch ID.
3. **Guarda os códigos de recuperação** que aparecem uma vez —
   são a única forma de recuperar a conta se perderes a passkey.
4. Toca **Continue to Dashboard**. Da próxima vez, **Continue
   with Passkey** entra direto.

Teste real a fazer no aparelho (ainda não provado em aparelho
real — o navegador em nuvem não abre o prompt WebAuthn):
criação → códigos → dashboard → **Sign Out** → dashboard
bloqueado outra vez. Se algum passo falhar, é esse o bloqueio.

## 6. Detalhes técnicos (para referência)

- Redirect URI é sempre `{origin}/api/auth/oidc/{google|apple}/callback`
  — é o endereço da página que iniciou o login, por isso www e
  app têm URIs diferentes.
- Âmbito: `openid email profile`. Tokens verificados por JWKS
  (RS256/ES256); `state`+`nonce` em cookie HMAC de 10 min.
- Apple: o `client_secret` é um JWT ES256 assinado com a chave
  `.p8` (válido 180 dias, dentro do máximo de 6 meses da Apple),
  e a Apple devolve o código por **form POST** — o callback
  aceita GET e POST (corrigido em 2026-12-18; antes só tinha
  GET e o login Apple falharia com 405).
- Só se guarda hash SHA-256 do `sub` do fornecedor e do e-mail.
  O e-mail **nunca** junta contas: colisão cria identidade
  separada com aviso. A Apple pode devolver um e-mail relay
  em vez do real — é tratado igual.
- Rotação: segredo Google — cria outro na consola, atualiza a
  Vercel, apaga o antigo. Chave Apple — cria outra, atualiza
  `APPLE_KEY_ID`/`APPLE_PRIVATE_KEY`, revoga a antiga.
