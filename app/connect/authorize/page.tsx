import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { validateAuthorizeRequest } from "@/lib/connect-server";
import type { ConnectScope } from "@/lib/connect";

/** Plain-English explanation of each scope — what the app will learn. */
const SCOPE_DESCRIPTIONS: Record<ConnectScope, { title: string; detail: string }> = {
  openid: {
    title: "Sign you in",
    detail: "Required. The app learns a private ID for you that only it can use — not your wallet, not your name.",
  },
  "profile-minimal": {
    title: "Your Spiral Pass handle",
    detail: "Your public @handle, if you set one. Nothing else about your pass.",
  },
  verified_human: {
    title: "Whether you hold the Verified Human seal",
    detail: "A simple yes or no. The app never sees your wallet address.",
  },
  basic_verified: {
    title: "Whether you hold Basic Verified",
    detail: "A simple yes or no: your signed-in account passed the human check. It is not the Verified Human seal — that needs a wallet, 50+ points, and a wallet active 90+ days.",
  },
  score_band: {
    title: "Your score band",
    detail: "A coarse band — below 50, 50–74, or 75–100. Never your exact score.",
  },
};

export default async function ConnectAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") params.set(key, value);
  }
  const session = await getSession().catch(() => null);
  if (!session) {
    redirect(`/auth/sign-in?return=${encodeURIComponent(`/api/connect/authorize?${params.toString()}`)}`);
  }
  const result = await validateAuthorizeRequest(params).catch(() => null);
  if (!result || !result.ok) {
    return (
      <div className="wrap page signature-page">
        <div className="page-hero page-hero-left rise">
          <span className="eyebrow">Spiral Connect</span>
          <h1>Sign-in request <span className="accent">not valid.</span></h1>
          <p className="lead">
            {result && !result.ok
              ? `${result.error}: ${result.errorDescription}`
              : "This authorization request could not be validated."}
          </p>
        </div>
      </div>
    );
  }
  const { request } = result;
  const hiddenFields = [
    ["response_type", "code"],
    ["client_id", request.clientId],
    ["redirect_uri", request.redirectUri],
    ["scope", request.scopes.join(" ")],
    ["state", request.state],
    ["nonce", request.nonce],
    ["code_challenge", request.codeChallenge],
    ["code_challenge_method", "S256"],
  ] as const;

  return (
    <div className="wrap page signature-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral Connect</span>
        <h1>
          Sign in with <span className="accent">Spiral ID?</span>
        </h1>
        <p className="lead">
          <strong>{request.clientId}</strong> is asking to sign you in with
          your Spiral ID. Approve only if you recognize this app.
        </p>
      </div>

      <div className="card rise rise-1">
        <h2>What {request.clientId} will learn</h2>
        <p>
          Uncheck anything you would rather not share — the app only
          gets what stays checked. Signing in itself is always
          included and cannot be unchecked.
        </p>
        <form method="post" action="/api/connect/consent">
          {hiddenFields.map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <ul>
            {request.scopes.map((scope) => (
              <li key={scope}>
                <label>
                  <input
                    type="checkbox"
                    name="granted_scope"
                    value={scope}
                    defaultChecked
                    disabled={scope === "openid"}
                  />{" "}
                  <strong>{SCOPE_DESCRIPTIONS[scope].title}.</strong>{" "}
                  {SCOPE_DESCRIPTIONS[scope].detail}
                  {scope === "openid" ? " (Required — this is the sign-in itself.)" : ""}
                </label>
              </li>
            ))}
          </ul>
          <p>
            It will <strong>not</strong> learn your wallet address or your exact
            score — those are never shared. Your ID here is private to this
            app and cannot be linked to your ID in any other app.
          </p>
          <div className="btn-row">
            <button type="submit" name="decision" value="approve" className="btn btn-primary">
              Approve sign-in
            </button>
            <button type="submit" name="decision" value="deny" className="btn btn-outline">
              Deny
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
