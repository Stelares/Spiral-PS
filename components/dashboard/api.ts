/** POSTs JSON. The thrown message is safe to show, or empty when the
 *  request never got an answer and the caller's own message fits better. */
export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw new Error("");
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.error?.message ?? "");
  return json.data as T;
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(path, { signal: AbortSignal.timeout(20_000) });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(`${path} failed`);
  return json.data as T;
}
