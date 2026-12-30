import { useCallback, useEffect, useState } from "react";
import type { AccountStatus } from "@/lib/dashboard-status";
import { apiGet } from "./api";
import type { ApiKeyInfo, LinkedAccountInfo, PasskeyInfo } from "./types";

export type Loadable<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: T };

const LOADING = { status: "loading" } as const;

interface Parts {
  account: Loadable<AccountStatus>;
  linked: Loadable<LinkedAccountInfo[]>;
  passkeys: Loadable<PasskeyInfo[]>;
  apiKeys: Loadable<ApiKeyInfo[]>;
}
export type AccountPart = keyof Parts;

const READERS: { [K in AccountPart]: () => Promise<Extract<Parts[K], { status: "ready" }>["data"]> } = {
  account: () => apiGet<AccountStatus>("/api/auth/account-status"),
  linked: async () => {
    const data = await apiGet<{ identityId?: string; linked?: LinkedAccountInfo[] }>("/api/auth/linked");
    const linked = data.linked ?? [];
    // An identity always has at least one method: an empty list means
    // the route swallowed a failed read.
    if (data.identityId && linked.length === 0) throw new Error("linked accounts unavailable");
    return linked;
  },
  passkeys: async () => (await apiGet<{ passkeys: PasskeyInfo[] }>("/api/auth/passkey/list")).passkeys,
  apiKeys: async () => (await apiGet<{ keys: ApiKeyInfo[] }>("/api/api-keys")).keys,
};

const PARTS = Object.keys(READERS) as AccountPart[];

export interface AccountData extends Parts {
  reload: (...parts: AccountPart[]) => void;
  updateApiKeys: (change: (keys: ApiKeyInfo[]) => ApiKeyInfo[]) => void;
}

/**
 * Secondary dashboard data. Each part loads and fails on its own, so
 * one broken read never blanks the page.
 *
 * `enabled` must stay false until /api/auth/session has answered: that
 * call may rotate the session and revoke the token these requests
 * would otherwise still be carrying.
 */
export function useAccountData(enabled: boolean): AccountData {
  const [parts, setParts] = useState<Parts>({
    account: LOADING,
    linked: LOADING,
    passkeys: LOADING,
    apiKeys: LOADING,
  });

  const read = useCallback((part: AccountPart) => {
    READERS[part]().then(
      (data) => setParts((current) => ({ ...current, [part]: { status: "ready", data } })),
      () =>
        // Keep showing the last good data when a background refresh fails.
        setParts((current) =>
          current[part].status === "ready" ? current : { ...current, [part]: { status: "error" } },
        ),
    );
  }, []);

  useEffect(() => {
    if (enabled) PARTS.forEach(read);
  }, [enabled, read]);

  const reload = useCallback(
    (...wanted: AccountPart[]) => {
      const list = wanted.length > 0 ? wanted : PARTS;
      setParts((current) => {
        const next = { ...current };
        for (const part of list) if (next[part].status === "error") next[part] = LOADING;
        return next;
      });
      list.forEach(read);
    },
    [read],
  );

  const updateApiKeys = useCallback((change: (keys: ApiKeyInfo[]) => ApiKeyInfo[]) => {
    setParts((current) => ({
      ...current,
      apiKeys: {
        status: "ready",
        data: change(current.apiKeys.status === "ready" ? current.apiKeys.data : []),
      },
    }));
  }, []);

  return { ...parts, reload, updateApiKeys };
}
