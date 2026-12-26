# Spiral ID — ligar o Google

**Status 2026-12-19: o Google já está configurado e ativo em produção desde 2026-12-18 ~14:27 -03** (projeto Google Cloud `spiral-id-518116`). Este guia fica como referência para rotação ou re-setup — os passos abaixo são os mesmos. Sem isto, nada quebra: carteira e passkey funcionam, e o botão Google mostra "not configured yet". Login social **nunca** prova humanidade — só dá acesso à conta.

## Credenciais (já configuradas em produção — referência)

| Valor | Onde criar | Custo |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` | Google Cloud Console | Grátis |

Os valores já estão na Vercel (Production + Preview) desde 2026-12-18; o botão Google funciona em produção. Sem eles (ex.: ambiente novo), o botão devolve 501. Nada foi inventado aqui: copia os valores reais da consola.

## 1. Google — grátis, ~10 min no celular

1. Abre **console.cloud.google.com** → cria um projeto (ou usa um
   existente).
2. **APIs & Services → OAuth consent screen** → **External** →
   nome do app **Spiral ID**, e-mail de apoio `support@spiralid.com`.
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

## 2. Onde colar na Vercel

**Vercel → projeto `code-id` → Settings → Environment Variables**,
ambientes **Production + Preview**:

- `GOOGLE_CLIENT_ID` ← Client ID do Google
- `GOOGLE_CLIENT_SECRET` ← Client secret do Google

Depois de guardar: **faz um redeploy** — variáveis novas só
valem para deploys novos.

## 3. Como testar (no iPhone)

1. Abre https://www.spiralid.com/sign-in → **Continue with
   Google** → autoriza → deves cair no dashboard.
2. Em `/auth/account` deve aparecer o método ligado.
3. Teste negativo: entra com uma conta Google cujo e-mail já
   pertence a outra identidade → cria-se uma identidade
   **separada**, sem juntar contas, e aparece o aviso
   `email-exists`.

## 4. Criar conta sem Google — já funciona

Não precisas do Google para ter conta: **passkey já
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

## 5. Detalhes técnicos (para referência)

- Redirect URI é sempre `{origin}/api/auth/oidc/google/callback`
  — é o endereço da página que iniciou o login, por isso www e
  app têm URIs diferentes.
- Âmbito: `openid email profile`. Tokens verificados por JWKS
  (RS256); `state`+`nonce` em cookie HMAC de 10 min.
- Só se guarda hash SHA-256 do `sub` do fornecedor e do e-mail.
  O e-mail **nunca** junta contas: colisão cria identidade
  separada com aviso.
- Rotação: segredo Google — cria outro na consola, atualiza a
  Vercel, apaga o antigo.
