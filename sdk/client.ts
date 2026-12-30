// SPDX-License-Identifier: Apache-2.0
import type {
  SpiralApiErrorCode,
  VerifyPassResponse,
  VerifyWalletResponse,
} from "./types";

/**
 * Spiral ID SDK — TypeScript client for the public verify API.
 *
 *  const spiral = new SpiralClient(); // no key: 60 req/min
 *  const pass = await spiral.verifyPass("demo");
 *  if (pass.verifiedHuman) { ... }
 *
 * With an API key (600 req/min):
 *  const spiral = new SpiralClient({ apiKey: process.env.SPIRAL_API_KEY });
 *
 * Rules:
 *  - The API key is sent only as an Authorization header to the
 *    configured base URL, and never logged. Never hard-code a key in
 *    source — read it from the environment (see sdk/examples/).
 *  - `verifiedHuman`, not the raw score, is the strong proof. A
 *    social pass scores at most 40 (on the 0–100 scale) and is
 *    never verifiedHuman.
 *  - All API failures throw SpiralApiError with a machine-readable
 *    `code` (NOT_FOUND, INVALID_API_KEY, RATE_LIMITED, ...).
 *    Network failures throw with code NETWORK_ERROR.
 */

export const DEFAULT_BASE_URL = "https://api.spiralid.com";
const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

export class SpiralApiError extends Error {
  code: SpiralApiErrorCode;
  status: number | null;
  constructor(code: SpiralApiErrorCode, message: string, status: number | null = null) {
    super(message);
    this.name = "SpiralApiError";
    this.code = code;
    this.status = status;
  }
}

export interface SpiralClientOptions {
  baseUrl?: string;
  /** `spiral_live_…` key. Optional; without one the limit is 60/min. */
  apiKey?: string;
  /** Injectable for tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: { message: string; code: string };
}

const KNOWN_CODES: SpiralApiErrorCode[] = [
  "NOT_FOUND",
  "INVALID_API_KEY",
  "RATE_LIMITED",
  "VALIDATION_ERROR",
  "INTERNAL_ERROR",
  "ERROR",
];

function toErrorCode(code: string | undefined): SpiralApiErrorCode {
  return (KNOWN_CODES as string[]).includes(code ?? "")
    ? (code as SpiralApiErrorCode)
    : "ERROR";
}

export class SpiralClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly doFetch: typeof fetch;

  constructor(options: SpiralClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.apiKey = options.apiKey ?? null;
    this.doFetch = options.fetch ?? fetch;
  }

  private async get<T>(path: string): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    let response: Response;
    try {
      response = await this.doFetch(`${this.baseUrl}${path}`, { headers });
    } catch (error) {
      throw new SpiralApiError(
        "NETWORK_ERROR",
        `Could not reach Spiral ID: ${error instanceof Error ? error.message : "network error"}`,
      );
    }
    let body: ApiEnvelope<T>;
    try {
      body = (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new SpiralApiError("INVALID_RESPONSE", "Spiral ID returned a non-JSON response", response.status);
    }
    if (!response.ok || !body.success || body.data === undefined) {
      throw new SpiralApiError(
        toErrorCode(body.error?.code),
        body.error?.message ?? `Spiral ID request failed (HTTP ${response.status})`,
        response.status,
      );
    }
    return body.data;
  }

  /** Verify a Spiral Pass by id, @handle or short code. Private
   *  passes answer 404 (NOT_FOUND), exactly like a missing pass. The
   *  "@" is sent as given: it makes the API look up a name first. */
  async verifyPass(id: string): Promise<VerifyPassResponse> {
    if (!id.replace(/^@/, "")) throw new SpiralApiError("VALIDATION_ERROR", "Pass id, handle or short code is required");
    return this.get<VerifyPassResponse>(`/api/verify/${encodeURIComponent(id)}`);
  }

  /** Live humanity score for a wallet address (no pass needed). */
  async verifyWallet(address: string): Promise<VerifyWalletResponse> {
    if (!WALLET_RE.test(address)) {
      throw new SpiralApiError("VALIDATION_ERROR", "Expected an EVM wallet address (0x + 40 hex chars)");
    }
    return this.get<VerifyWalletResponse>(`/api/verify/${address.toLowerCase()}`);
  }
}
