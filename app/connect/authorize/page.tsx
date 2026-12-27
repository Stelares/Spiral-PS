import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { validateAuthorizeRequest } from "@/lib/connect-server";
import { getDictionary } from "@/lib/i18n-server";
import type { ConnectScope } from "@/lib/connect";

export default async function ConnectAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const dict = await getDictionary();
  const d = dict.connectAuthorize;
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
          <span className="eyebrow">{d.eyebrow}</span>
          <h1>{d.invalidTitleA}<span className="accent">{d.invalidTitleB}</span></h1>
          <p className="lead">
            {result && !result.ok
              ? `${result.error}: ${result.errorDescription}`
              : d.invalidDefault}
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
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.signInTitleA}<span className="accent">{d.signInTitleB}</span>
        </h1>
        <p className="lead">
          <strong>{request.clientId}</strong>
          {d.leadA}
        </p>
      </div>

      <div className="card rise rise-1">
        <h2>{d.learnTitleA}{request.clientId}{d.learnTitleB}</h2>
        <p>{d.learnText}</p>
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
                  <strong>{d.scopes[scope as ConnectScope].title}.</strong>{" "}
                  {d.scopes[scope as ConnectScope].detail}
                  {scope === "openid" ? d.requiredNote : ""}
                </label>
              </li>
            ))}
          </ul>
          <p>{d.notLearnText}</p>
          <div className="btn-row">
            <button type="submit" name="decision" value="approve" className="btn btn-primary">
              {d.approveBtn}
            </button>
            <button type="submit" name="decision" value="deny" className="btn btn-outline">
              {d.denyBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
