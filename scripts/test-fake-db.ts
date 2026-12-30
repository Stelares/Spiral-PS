/**
 * Shared fake Postgres pool for handler-level sandbox tests.
 *
 * The route handlers read the database through lib/db's getDb(),
 * which returns a Pool cached on globalThis (`spiralPool`) — so a
 * test can install this fake BEFORE calling a handler and the real
 * route code (webhook, claim, Discord interactions, plans, discord
 * lib) runs against in-memory tables instead of a live database.
 * No DATABASE_URL to a real server is ever needed; the dummy URL
 * below is localhost-only and only exists so databaseUrl() returns
 * defined. Nothing here touches production.
 *
 * The fake emulates the EXACT SQL the handlers issue (same
 * statements, same parameter order) with Postgres semantics where
 * it matters for the test: ON CONFLICT DO NOTHING dedup, the
 * guarded claim UPDATE (guild_id IS NULL OR guild_id = $1), the
 * free-cap advisory-lock transaction, and the social-pass
 * replace-vs-preserve upsert. It is a simulation, not Postgres:
 * concurrent claims serialize through the event loop between
 * awaits, the way two separate Postgres statements would not — the
 * atomicity proven here is the single guarded UPDATE, which is
 * atomic in Postgres by construction.
 *
 * Usage (before importing any route that calls getDb):
 *   const db = installFakeDb();
 *   db.seedPass("spiral_...", { address, score, isVerified });
 *   const { POST } = await import("../app/api/stripe/webhook/route");
 */
import type { Pool } from "pg";
import { hashSubject } from "../lib/auth-identity";
import { decryptField, discordDbHash, encryptField } from "../lib/crypto";

export interface FakeStripeOrder {
  plan: string;
  customerEmail: string | null;
  subscriptionId: string | null;
  paymentIntentId?: string | null;
  /** Omitted = recorded before payment status was stored. */
  paymentStatus?: string | null;
  guildId: string | null;
  claimedAt: Date | null;
  createdAt: Date;
}

export interface FakePass {
  address: string;
  score: number;
  isVerified: boolean;
  updatedAt: Date;
  /** When the wallet was first verified here (v2_users.created_at).
   *  Decides grandfathering in computeVerificationState. */
  createdAt: Date;
}

export interface FakeVerificationRow {
  id: string;
  identity_id: string;
  method: string;
  provider: string | null;
  status: string;
  evidence: Record<string, unknown> | null;
  passed_at: Date;
  expires_at: Date | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
}

export interface FakeSocialPass {
  id: string;
  provider: string;
  providerUserId: string;
  score: number;
  sealed: boolean;
  signals: unknown;
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastCompleteAt: Date | null;
}

interface QueryResult<T> {
  rows: T[];
  rowCount?: number | null;
}

const norm = (sql: string) => sql.replace(/\s+/g, " ").trim();

/**
 * Audit 2026-12-26 (§2.6 item 6) — the fake stores Discord ids in
 * PLAINTEXT (its maps are keyed by the raw id, exactly like the
 * pre-migration database), while the lib code now passes ciphertext +
 * hash. These helpers translate: a lookup by hash matches the stored
 * key whose hash equals it, an insert decrypts the ciphertext param
 * back to the key, and a read returns the id re-encrypted so the
 * lib's decrypt path is exercised. Test scripts keep addressing the
 * fake by raw id (e.g. fakeDb.discordLinks.get(USER_HIGH)).
 */
function keyByHash(
  keys: Iterable<string>,
  scope: "guild" | "user",
  hash: string,
  plain: string,
): string | undefined {
  for (const key of keys) {
    if (key === plain || discordDbHash(scope, key) === hash) return key;
  }
  return undefined;
}

function clash(): Error {
  const err = new Error("duplicate key value violates unique constraint") as Error & { code?: string };
  err.code = "23505";
  return err;
}

export class FakePool {
  stripeEvents = new Map<string, { eventType: string; receivedAt: Date }>();
  stripeOrders = new Map<string, FakeStripeOrder>();
  stripeObjectStates = new Map<string, { state: string; eventAt: Date }>();
  guildPlans = new Map<
    string,
    {
      plan: string;
      endsAt: string | null;
      source?: string | null;
      manual?: { plan: string; endsAt: string | null } | null;
      updatedAt?: Date;
    }
  >();
  rateLimits = new Map<string, { count: number; windowStart: number; expiresAt: number }>();
  discordGuilds = new Map<string, { roleId: string; minScore: number; allowSocial: boolean; basicRoleId: string | null }>();
  discordLinks = new Map<string, { passId: string; createdAt: Date }>();
  identityLinks = new Map<string, { identityId: string; createdAt: Date }>();
  discordLinkCodes = new Map<
    string,
    { discordUserId: string; guildId: string; expiresAt: Date; usedAt: Date | null }
  >();
  discordGrants = new Map<string, { passId: string; grantedAt: Date; roleIds?: string; expirySeenAt?: Date | null }>();
  shieldDecisions: {
    guildId: string;
    applicantHash: string;
    decision: string;
    reason: string;
    detail: string;
    valueTier: string;
    method: string;
    seal: string;
    legacyScore: number;
    rulesVersion: string;
    decidedAt: Date;
  }[] = [];
  passes = new Map<string, FakePass>();
  /** Spent ZK nullifier hashes (v2_zk_nullifiers), for the
   *  /api/zk/nullifiers/<hash> lookup (P2-9 test). */
  nullifiers = new Set<string>();
  /** Admin audit rows (v2_admin_audit), for the logAdminAction
   *  ipHash check (P2-3 test): only the ip hash is captured. */
  adminAudit: { ipHash: string; action?: string; target?: string; plan?: string; createdAt?: Date }[] = [];

  /** Marks a nullifier hash as spent, so the lookup answers used: true. */
  seedNullifier(hash: string): void {
    this.nullifiers.add(hash);
  }
  socialPasses = new Map<string, FakeSocialPass>();
  socialLinks = new Map<string, { socialPassId: string }>();
  /** Wallet address (lowercased) -> identity, for the verification
   *  state read (lib/verification.ts): findIdentityByLinkedAccount
   *  matches on the SHA-256 subject hash, getLinkedWalletAddress
   *  returns the address as a legacy-plaintext secret_encrypted
   *  (decryptField passes non-enc: values through unchanged). */
  walletIdentities = new Map<string, { identityId: string; address: string }>();
  identityWallets = new Map<string, string>();
  /** When each wallet of an identity was linked (v2_linked_accounts). */
  linkedWallets = new Map<string, Date[]>();
  /** v2_verifications rows per identity, newest first. */
  verificationRows = new Map<string, FakeVerificationRow[]>();
  freeReservations = new Map<string, { reservedAt: Date }>();
  /** Every SQL string the handlers issued, in order. */
  queries: string[] = [];
  /** Fail the next query, whatever it is. */
  failNext = false;
  /** Fail the next query whose SQL contains this substring (one-shot). */
  failNextMatching: string | null = null;

  seedPass(
    passId: string,
    pass: { address: string; score: number; isVerified: boolean; updatedAt?: Date; createdAt?: Date },
  ): void {
    const updatedAt = pass.updatedAt ?? new Date();
    this.passes.set(passId, {
      address: pass.address,
      score: pass.score,
      isVerified: pass.isVerified,
      updatedAt,
      createdAt: pass.createdAt ?? updatedAt,
    });
  }

  /**
   * Seeds the verification state lib/verification.ts reads for a
   * wallet: the wallet<->identity link plus the wallet + antibot
   * rows. `ageDays` is the wallet-age evidence (null = unknown,
   * caps the bar); `humanCheckExpiresAt` null/omitted means no
   * human check row at all. A wallet seeded without this call has
   * no identity and no human check — its Verified Human state is
   * false unless grandfathered by an old v2_users.created_at.
   */
  seedWalletVerification(
    address: string,
    opts: { identityId: string; ageDays?: number | null; humanCheckExpiresAt?: Date | null },
  ): void {
    const normalized = address.trim().toLowerCase();
    this.walletIdentities.set(hashSubject(normalized), {
      identityId: opts.identityId,
      address: normalized,
    });
    this.identityWallets.set(opts.identityId, normalized);
    const now = new Date();
    const rows: FakeVerificationRow[] = [
      {
        id: `ver-wallet-${opts.identityId}`,
        identity_id: opts.identityId,
        method: "wallet",
        provider: "evm",
        status: "passed",
        evidence:
          typeof opts.ageDays === "number" ? { ageDays: opts.ageDays } : {},
        passed_at: now,
        expires_at: null,
        revoked_at: null,
        revoke_reason: null,
      },
    ];
    if (opts.humanCheckExpiresAt) {
      rows.push({
        id: `ver-antibot-${opts.identityId}`,
        identity_id: opts.identityId,
        method: "antibot",
        provider: "turnstile",
        status: "passed",
        evidence: {},
        passed_at: now,
        expires_at: opts.humanCheckExpiresAt,
        revoked_at: null,
        revoke_reason: null,
      });
    }
    this.verificationRows.set(opts.identityId, rows);
  }

  seedSocialPass(pass: FakeSocialPass): void {
    this.socialPasses.set(pass.providerUserId, pass);
  }

  seedStripeEvent(eventId: string, eventType: string, receivedAt: Date): void {
    this.stripeEvents.set(eventId, { eventType, receivedAt });
  }

  guildPlan(guildId: string): { plan: string; endsAt: string | null } {
    return this.guildPlans.get(guildId) ?? { plan: "free", endsAt: null };
  }

  order(sessionId: string): FakeStripeOrder | undefined {
    return this.stripeOrders.get(sessionId);
  }

  private maybeFail(sql: string): void {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("fake db down (injected)");
    }
    if (this.failNextMatching && sql.includes(this.failNextMatching)) {
      this.failNextMatching = null;
      throw new Error("fake db down (injected)");
    }
  }

  async query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
    const s = norm(sql);
    this.queries.push(s);
    this.maybeFail(s);
    return this.run<T>(s, params ?? []);
  }

  private lockQueues = new Map<string, Promise<void>>();

  /** Same interpreter, for code that takes a client. Advisory locks
   *  are real here: they queue by key and end with the transaction.
   *  A billing transaction that does not commit leaves no trace. */
  async connect(): Promise<{
    query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
    release(): void;
  }> {
    const held: (() => void)[] = [];
    let undo: (() => void) | null = null;
    const unlock = () => {
      undo?.();
      undo = null;
      for (const done of held.splice(0)) done();
    };
    return {
      query: async <T>(sql: string, params?: unknown[]) => {
        const s = norm(sql);
        if (s.startsWith("SELECT pg_advisory_xact_lock")) {
          const key = JSON.stringify(params ?? []);
          const previous = this.lockQueues.get(key) ?? Promise.resolve();
          this.lockQueues.set(key, new Promise<void>((resolve) => held.push(resolve)));
          await previous;
          if (params?.[0] === "stripe-billing") undo = this.billingSnapshot();
        }
        const result = await this.query<T>(sql, params);
        if (s === "COMMIT") undo = null;
        if (s === "COMMIT" || s === "ROLLBACK") unlock();
        return result;
      },
      release: unlock,
    };
  }

  private billingSnapshot(): () => void {
    const { stripeEvents, stripeOrders, stripeObjectStates, guildPlans } = this;
    const before = structuredClone({ stripeEvents, stripeOrders, stripeObjectStates, guildPlans });
    return () => Object.assign(this, before);
  }

  /** What the end of the DDL in lib/db.ts does: note the orders from
   *  before object states existed that provably had not ended. */
  private noteOldPaidOrders(): void {
    const events = [...this.stripeEvents.values()];
    const logStart = Math.min(...events.map((e) => e.receivedAt.getTime()));
    for (const [sessionId, o] of this.stripeOrders) {
      const plan = o.guildId ? this.guildPlans.get(o.guildId) : undefined;
      const key = o.subscriptionId ?? sessionId;
      if ((o.paymentStatus ?? null) !== null || !o.claimedAt || !plan || this.stripeObjectStates.has(key)) continue;
      const source = plan.source ?? null;
      const wrotePlan =
        plan.plan === o.plan &&
        (source === null || source === sessionId) &&
        Math.abs((plan.updatedAt ?? new Date()).getTime() - o.claimedAt.getTime()) <= 60_000;
      const created = o.createdAt.getTime();
      const neverEnded =
        !(plan.plan === "free" && (source === null || source === "manual" || source === sessionId)) &&
        created >= logStart &&
        !events.some((e) => e.eventType === "customer.subscription.deleted" && e.receivedAt.getTime() >= created);
      if (wrotePlan || neverEnded) this.stripeObjectStates.set(key, { state: "active", eventAt: o.claimedAt });
    }
  }

  on(): this {
    return this;
  }

  private run<T>(s: string, p: unknown[]): QueryResult<T> {
    const empty = { rows: [] as T[], rowCount: 0 };
    if (s.includes("'paid-before-tracking'")) this.noteOldPaidOrders();
    // --- DDL / schema setup: no-op -------------------------------------
    if (
      s.startsWith("CREATE TABLE") ||
      s.startsWith("CREATE INDEX") ||
      s.startsWith("CREATE UNIQUE INDEX") ||
      s.startsWith("ALTER TABLE")
    ) {
      return empty;
    }
    if (s === "SELECT 1") return { rows: [{ "?column?": 1 } as T], rowCount: 1 };
    if (s.startsWith("SELECT id FROM v2_passes WHERE short_code IS NULL")) return empty;
    if (s.startsWith("BEGIN") || s === "COMMIT" || s === "ROLLBACK") return empty;
    if (s.startsWith("SELECT pg_advisory_xact_lock")) return empty;
    if (s.startsWith("DELETE FROM v2_rate_limits")) return empty;

    // --- rate limits (lib/rate-limit.ts) -------------------------------
    if (s.startsWith("INSERT INTO v2_rate_limits")) {
      const [id, windowStart, resetAt] = p as [string, number, number];
      const prev = this.rateLimits.get(id);
      const count = prev && prev.windowStart === windowStart ? prev.count + 1 : 1;
      this.rateLimits.set(id, { count, windowStart, expiresAt: resetAt });
      return { rows: [{ count } as T], rowCount: 1 };
    }

    // --- Stripe event dedup (lib/stripe.ts) ----------------------------
    if (s.startsWith("INSERT INTO v2_stripe_events")) {
      const [id, type] = p as [string, string];
      if (this.stripeEvents.has(id)) return empty;
      this.stripeEvents.set(id, { eventType: type, receivedAt: new Date() });
      return { rows: [{ "?column?": 1 } as T], rowCount: 1 };
    }
    if (s.startsWith("DELETE FROM v2_stripe_events WHERE received_at")) {
      const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
      let pruned = 0;
      for (const [id, row] of this.stripeEvents) {
        if (row.receivedAt.getTime() < cutoff) {
          this.stripeEvents.delete(id);
          pruned++;
        }
      }
      return { rows: [], rowCount: pruned };
    }

    // --- Stripe orders ---------------------------------------------------
    if (s.startsWith("INSERT INTO v2_stripe_orders")) {
      const [sessionId, plan, email, subscriptionId, paymentIntentId, paymentStatus] = p as [
        string,
        string,
        string | null,
        string | null,
        string | null,
        string,
      ];
      const prev = this.stripeOrders.get(sessionId);
      const row: FakeStripeOrder = prev ?? {
        plan,
        customerEmail: email,
        subscriptionId,
        paymentIntentId,
        guildId: null,
        claimedAt: null,
        createdAt: new Date(),
      };
      row.paymentStatus = paymentStatus;
      if (prev) {
        row.plan = plan;
        row.customerEmail = prev.customerEmail ?? email;
        row.subscriptionId = prev.subscriptionId ?? subscriptionId;
        row.paymentIntentId = prev.paymentIntentId ?? paymentIntentId;
      }
      this.stripeOrders.set(sessionId, row);
      return { rows: [], rowCount: 1 };
    }
    // Guarded atomic claim (tryClaimOrder) — check before the plain UPDATE.
    // New params are [guildCipher, guildHash, sessionId]; the stored
    // guild id stays plaintext in the fake (decryptField passes it
    // through in the lib, same as a legacy row).
    if (
      s.startsWith("UPDATE v2_stripe_orders SET guild_id") &&
      s.includes("guild_id_hash IS NULL OR guild_id_hash = $2")
    ) {
      const [guildCipher, guildHash, sessionId] = p as [string, string, string];
      const row = this.stripeOrders.get(sessionId);
      if (!row) return empty;
      const guildId = decryptField(guildCipher);
      if (row.guildId !== null && discordDbHash("guild", row.guildId) !== guildHash) return empty;
      row.guildId = guildId;
      row.claimedAt = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("SELECT guild_id_hash FROM v2_stripe_orders WHERE session_id")) {
      const row = this.stripeOrders.get(String(p[0]));
      return row
        ? {
            rows: [{ guild_id_hash: row.guildId ? discordDbHash("guild", row.guildId) : null } as T],
            rowCount: 1,
          }
        : empty;
    }
    if (s.startsWith("SELECT session_id, plan, customer_email, subscription_id, payment_intent_id")) {
      const key = String(p[0]);
      const matches = ([sessionId, o]: [string, FakeStripeOrder]) => {
        if (s.endsWith("WHERE session_id = $1")) return sessionId === key;
        if (s.includes("OR subscription_id = $1 OR payment_intent_id = $1")) {
          return sessionId === key || o.subscriptionId === key || o.paymentIntentId === key;
        }
        return o.guildId !== null && discordDbHash("guild", o.guildId) === key;
      };
      const rows = [...this.stripeOrders.entries()].filter(matches).map(([sessionId, o]) => ({
        session_id: sessionId,
        plan: o.plan,
        customer_email: o.customerEmail,
        subscription_id: o.subscriptionId,
        payment_intent_id: o.paymentIntentId ?? null,
        payment_status: o.paymentStatus ?? null,
        guild_id: o.guildId ? encryptField(o.guildId) : null,
        claimed_at: o.claimedAt,
        created_at: o.createdAt,
      }));
      return { rows: rows as T[], rowCount: rows.length };
    }
    if (s.startsWith("INSERT INTO v2_stripe_object_states")) {
      const [id, state, , eventAt] = p as [string, string, string, Date];
      const prev = this.stripeObjectStates.get(id);
      if (prev && (prev.state === "ended" || (state !== "ended" && prev.eventAt > eventAt))) return empty;
      this.stripeObjectStates.set(id, { state, eventAt });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("SELECT object_id, state FROM v2_stripe_object_states")) {
      const rows = (p[0] as string[]).flatMap((id) => {
        const row = this.stripeObjectStates.get(id);
        return row ? [{ object_id: id, state: row.state }] : [];
      });
      return { rows: rows as T[], rowCount: rows.length };
    }

    // --- Guild plans (lib/plans.ts) --------------------------------------
    // Adopt-then-insert: the adopt UPDATE (legacy plaintext row) comes
    // first; params are [guildCipher, guildHash, plan, endsAt, plainGuildId, source,
    // manualPlan, manualEndsAt].
    if (s.startsWith("UPDATE v2_guild_plans SET guild_id")) {
      const [, , plan, endsAt, plainGuildId, source, manualPlan, manualEndsAt] = p as (string | null)[] as [
        string, string, string, string | null, string, string, string | null, string | null,
      ];
      const manual = manualPlan ? { plan: manualPlan, endsAt: manualEndsAt } : null;
      const row = this.guildPlans.get(plainGuildId);
      if (!row) return { rows: [], rowCount: 0 };
      this.guildPlans.set(plainGuildId, { plan, endsAt, source, manual, updatedAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_guild_plans")) {
      const [guildCipher, , plan, endsAt, source, manualPlan, manualEndsAt] = p as (string | null)[] as [
        string, string, string, string | null, string, string | null, string | null,
      ];
      const manual = manualPlan ? { plan: manualPlan, endsAt: manualEndsAt } : null;
      const guildId = decryptField(guildCipher);
      this.guildPlans.set(guildId, { plan, endsAt, source, manual, updatedAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("SELECT guild_id, plan, ends_at, updated_at FROM v2_guild_plans")) {
      const rows = [...this.guildPlans.entries()].map(([guildId, row]) => ({
        guild_id: encryptField(guildId),
        plan: row.plan,
        ends_at: row.endsAt ? new Date(row.endsAt) : null,
        updated_at: null,
      }));
      return { rows: rows as T[], rowCount: rows.length };
    }
    if (s.startsWith("SELECT p.plan, p.ends_at, p.order_session_id")) {
      const key = keyByHash(this.guildPlans.keys(), "guild", String(p[0]), String(p[1]));
      const row = key ? this.guildPlans.get(key) : undefined;
      if (!row) return empty;
      const updatedAt = row.updatedAt ?? new Date();
      const source = row.source ?? null;
      const inAdminLog = this.adminAudit.some(
        (a) => a.action === "guild_plan.set" && a.target === key && a.plan === row.plan && a.createdAt! >= updatedAt,
      );
      const hadOrder = [...this.stripeOrders.values()].some(
        (o) => o.guildId === key && o.plan === row.plan && o.createdAt <= updatedAt,
      );
      return {
        rows: [
          {
            plan: row.plan,
            ends_at: row.endsAt ? new Date(row.endsAt) : null,
            order_session_id: source,
            manual_plan: row.manual?.plan ?? null,
            manual_ends_at: row.manual?.endsAt ? new Date(row.manual.endsAt) : null,
            set_by_hand: source === "manual" || (source === null && (inAdminLog || !hadOrder)),
            updated_at: updatedAt,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT plan, ends_at FROM v2_guild_plans")) {
      const key = keyByHash(this.guildPlans.keys(), "guild", String(p[0]), String(p[1]));
      const row = key ? this.guildPlans.get(key) : undefined;
      if (!row) return empty;
      return {
        rows: [{ plan: row.plan, ends_at: row.endsAt ? new Date(row.endsAt) : null } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT count(DISTINCT COALESCE(discord_user_id_hash, discord_user_id))::text AS count FROM v2_discord_grants")) {
      const [guildHash, guildId, monthStart] = p as [string, string, Date];
      const users = new Set<string>();
      for (const [key, grant] of this.discordGrants) {
        const [g, user] = key.split(":");
        if ((g === guildId || discordDbHash("guild", g) === guildHash) && grant.grantedAt >= monthStart) users.add(user);
      }
      return { rows: [{ count: String(users.size) } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT count(*)::text AS count FROM v2_discord_grants WHERE ((guild_id_hash")) {
      const [guildHash, userHash, guildId, userId, monthStart] = p as [string, string, string, string, Date];
      const grant = [...this.discordGrants.entries()].find(([key, g]) => {
        const [gg, uu] = key.split(":");
        return (
          (discordDbHash("guild", gg) === guildHash || gg === guildId) &&
          (discordDbHash("user", uu) === userHash || uu === userId) &&
          g.grantedAt >= monthStart
        );
      });
      const n = grant ? 1 : 0;
      return { rows: [{ count: String(n) } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT count(*)::text AS count FROM v2_discord_grants WHERE guild_id_hash = $1 OR")) {
      const [guildHash, guildId] = p as [string, string];
      let n = 0;
      for (const key of this.discordGrants.keys()) {
        const [g] = key.split(":");
        if (g === guildId || discordDbHash("guild", g) === guildHash) n++;
      }
      return { rows: [{ count: String(n) } as T], rowCount: 1 };
    }
    // Free-cap reservation: count distinct used slots this month.
    if (s.includes("FROM ( SELECT COALESCE(discord_user_id_hash, discord_user_id) AS who FROM v2_discord_grants") && s.includes("count(*)::text AS n")) {
      const [guildHash, guildId, month] = p as [string, string, string, string];
      const monthStart = new Date(`${month}T00:00:00.000Z`);
      const users = new Set<string>();
      for (const [key, grant] of this.discordGrants) {
        const [g, user] = key.split(":");
        if ((g === guildId || discordDbHash("guild", g) === guildHash) && grant.grantedAt >= monthStart) users.add(user);
      }
      for (const key of this.freeReservations.keys()) {
        const [g, user, m] = key.split(":");
        if ((g === guildId || discordDbHash("guild", g) === guildHash) && m === month) users.add(user);
      }
      return { rows: [{ n: String(users.size) } as T], rowCount: 1 };
    }
    if (s.includes("FROM v2_discord_grants WHERE ((guild_id_hash = $1 AND discord_user_id_hash = $2)")) {
      const [guildHash, userHash, guildId, userId, month] = p as [string, string, string, string, string, string];
      const monthStart = new Date(`${month}T00:00:00.000Z`);
      const grant = [...this.discordGrants.entries()].find(([key, g]) => {
        const [gg, uu] = key.split(":");
        return (
          (discordDbHash("guild", gg) === guildHash || gg === guildId) &&
          (discordDbHash("user", uu) === userHash || uu === userId) &&
          g.grantedAt >= monthStart
        );
      });
      const reserved = [...this.freeReservations.keys()].some((key) => {
        const [gg, uu, mm] = key.split(":");
        return (
          (discordDbHash("guild", gg) === guildHash || gg === guildId) &&
          (discordDbHash("user", uu) === userHash || uu === userId) &&
          mm === month
        );
      });
      const hit = Boolean(grant) || reserved;
      return hit ? { rows: [{ "?column?": 1 } as T], rowCount: 1 } : empty;
    }
    if (s.startsWith("UPDATE v2_free_grant_reservations SET guild_id")) {
      // Adopt a legacy reservation row (params end with the plaintext
      // guild/user/month triple); a missing row is rowCount 0.
      const plainGuildId = String(p[4]);
      const plainUserId = String(p[5]);
      const month = String(p[6]);
      const hit = this.freeReservations.has(`${plainGuildId}:${plainUserId}:${month}`);
      return { rows: [], rowCount: hit ? 1 : 0 };
    }
    if (s.startsWith("INSERT INTO v2_free_grant_reservations")) {
      const [guildCipher, , userCipher, , month] = p as [string, string, string, string, string];
      const guildId = decryptField(guildCipher);
      const userId = decryptField(userCipher);
      this.freeReservations.set(`${guildId}:${userId}:${month}`, { reservedAt: new Date() });
      return { rows: [], rowCount: 1 };
    }

    // --- Shield audit log (lib/shield.ts) ---------------------------------
    // Append-only: one row per evaluation. The counts query reads the
    // log itself (velocity inputs), with the same parameter order as
    // the real SQL: guild, applicant hash, hour-ago, day-ago.
    if (s.startsWith("INSERT INTO v2_shield_decisions")) {
      const [
        guildId,
        applicantHash,
        decision,
        reason,
        detail,
        valueTier,
        method,
        seal,
        legacyScore,
        rulesVersion,
        decidedAt,
      ] = p as [string, string, string, string, string, string, string, string, number, string, string];
      this.shieldDecisions.push({
        guildId,
        applicantHash,
        decision,
        reason,
        detail,
        valueTier,
        method,
        seal,
        legacyScore,
        rulesVersion,
        decidedAt: new Date(decidedAt),
      });
      return { rows: [], rowCount: 1 };
    }
    if (s.includes("FROM v2_shield_decisions") && s.includes("FILTER")) {
      const [guildId, applicantHash, hourAgo, dayAgo] = p as [string, string, Date, Date];
      const inGuild = this.shieldDecisions.filter((r) => r.guildId === guildId);
      const applicantHour = inGuild.filter(
        (r) => r.applicantHash === applicantHash && r.decidedAt >= hourAgo,
      ).length;
      const guildHour = inGuild.filter((r) => r.decidedAt >= hourAgo).length;
      const guildDay = inGuild.filter((r) => r.decidedAt >= dayAgo).length;
      return {
        rows: [{ applicant_hour: applicantHour, guild_hour: guildHour, guild_day: guildDay } as T],
        rowCount: 1,
      };
    }

    // --- Discord guild config --------------------------------------------
    if (s.startsWith("SELECT guild_id, role_id, min_score, allow_social")) {
      // Params are [guildHash, plainGuildId]; the full and legacy
      // SELECTs share this prefix.
      const key = keyByHash(this.discordGuilds.keys(), "guild", String(p[0]), String(p[1]));
      const row = key ? this.discordGuilds.get(key) : undefined;
      if (!row) return empty;
      return {
        rows: [
          {
            guild_id: encryptField(key as string),
            role_id: encryptField(row.roleId),
            min_score: row.minScore,
            allow_social: row.allowSocial,
            basic_role_id: row.basicRoleId ? encryptField(row.basicRoleId) : null,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.startsWith("UPDATE v2_discord_guilds SET basic_role_id")) {
      const [guildHash, basicCipher] = p as [string, string | null];
      const key = keyByHash(this.discordGuilds.keys(), "guild", guildHash, "");
      const prev = key ? this.discordGuilds.get(key) : undefined;
      if (prev) {
        this.discordGuilds.set(key as string, {
          ...prev,
          basicRoleId: basicCipher ? decryptField(basicCipher) : null,
        });
      }
      return { rows: [], rowCount: prev ? 1 : 0 };
    }
    if (s.startsWith("UPDATE v2_discord_guilds SET allow_social")) {
      const [guildHash, allowSocial] = p as [string, boolean];
      const key = keyByHash(this.discordGuilds.keys(), "guild", guildHash, "");
      const prev = key ? this.discordGuilds.get(key) : undefined;
      if (prev) this.discordGuilds.set(key as string, { ...prev, allowSocial });
      return { rows: [], rowCount: prev ? 1 : 0 };
    }
    if (s.startsWith("UPDATE v2_discord_guilds SET guild_id")) {
      // Adopt a legacy guild row (params end with the plaintext guild id).
      const plainGuildId = String(p[4]);
      const row = this.discordGuilds.get(plainGuildId);
      if (!row) return { rows: [], rowCount: 0 };
      const [, , roleCipher, minScore] = p as [string, string, string, number, string];
      this.discordGuilds.set(plainGuildId, { ...row, roleId: decryptField(roleCipher), minScore });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_discord_guilds")) {
      const [guildCipher, , roleCipher, minScore, allowSocial] = p as [
        string,
        string,
        string,
        number,
        boolean | undefined,
      ];
      const guildId = decryptField(guildCipher);
      const roleId = decryptField(roleCipher);
      const prev = this.discordGuilds.get(guildId);
      this.discordGuilds.set(guildId, {
        roleId,
        minScore,
        allowSocial: allowSocial ?? prev?.allowSocial ?? false,
        basicRoleId: prev?.basicRoleId ?? null,
      });
      return { rows: [], rowCount: 1 };
    }

    // --- Discord links / link codes / grants ------------------------------
    if (s.startsWith("SELECT discord_user_id, pass_id, created_at FROM v2_discord_links WHERE discord_user_id")) {
      const key = keyByHash(this.discordLinks.keys(), "user", String(p[0]), String(p[1]));
      const row = key ? this.discordLinks.get(key) : undefined;
      if (!row) return empty;
      return {
        rows: [{ discord_user_id: encryptField(key as string), pass_id: row.passId, created_at: row.createdAt } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT discord_user_id, pass_id, created_at FROM v2_discord_links WHERE pass_id")) {
      for (const [userId, row] of this.discordLinks) {
        if (row.passId === String(p[0])) {
          return {
            rows: [{ discord_user_id: encryptField(userId), pass_id: row.passId, created_at: row.createdAt } as T],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("UPDATE v2_discord_links SET discord_user_id")) {
      // Adopt a legacy link row (params end with plaintext user + pass).
      const plainUserId = String(p[0]);
      const passId = String(p[3]);
      const row = this.discordLinks.get(plainUserId);
      if (!row || row.passId !== passId) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_discord_links")) {
      const [userCipher, , passId] = p as [string, string, string];
      const userId = decryptField(userCipher);
      if (this.discordLinks.has(userId)) return { rows: [], rowCount: 0 };
      this.discordLinks.set(userId, { passId, createdAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    // --- Identity <-> Discord links (wallet-free Basic Verified) --------
    if (s.startsWith("SELECT discord_user_id, identity_id, created_at FROM v2_identity_discord_links WHERE discord_user_id")) {
      const key = keyByHash(this.identityLinks.keys(), "user", String(p[0]), String(p[1]));
      const row = key ? this.identityLinks.get(key) : undefined;
      if (!row) return empty;
      return {
        rows: [{ discord_user_id: encryptField(key as string), identity_id: row.identityId, created_at: row.createdAt } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT discord_user_id, identity_id, created_at FROM v2_identity_discord_links WHERE identity_id")) {
      for (const [userId, row] of this.identityLinks) {
        if (row.identityId === String(p[0])) {
          return {
            rows: [{ discord_user_id: encryptField(userId), identity_id: row.identityId, created_at: row.createdAt } as T],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("UPDATE v2_identity_discord_links SET discord_user_id")) {
      const plainUserId = String(p[0]);
      const identityId = String(p[3]);
      const row = this.identityLinks.get(plainUserId);
      if (!row || row.identityId !== identityId) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_identity_discord_links")) {
      const [userCipher, , identityId] = p as [string, string, string];
      const userId = decryptField(userCipher);
      const byUser = this.identityLinks.get(userId);
      if (byUser && byUser.identityId !== identityId) {
        throw clash();
      }
      for (const [otherUser, row] of this.identityLinks) {
        if (row.identityId === identityId && otherUser !== userId) {
          throw clash();
        }
      }
      if (byUser) return { rows: [], rowCount: 0 };
      this.identityLinks.set(userId, { identityId, createdAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("DELETE FROM v2_identity_discord_links WHERE discord_user_id")) {
      const key = keyByHash(this.identityLinks.keys(), "user", String(p[0]), String(p[1]));
      const deleted = key ? this.identityLinks.delete(key) : false;
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_discord_link_codes") && s.includes("used_at IS NULL")) {
      const [userHash, plainUserId] = p as [string, string];
      for (const [hash, row] of this.discordLinkCodes) {
        if ((discordDbHash("user", row.discordUserId) === userHash || row.discordUserId === plainUserId) && !row.usedAt) {
          this.discordLinkCodes.delete(hash);
        }
      }
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_discord_link_codes")) {
      const [hash, userCipher, , guildCipher, , expiresAt] = p as [string, string, string, string, string, Date];
      this.discordLinkCodes.set(hash, {
        discordUserId: decryptField(userCipher),
        guildId: decryptField(guildCipher),
        expiresAt,
        usedAt: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("SELECT discord_user_id, guild_id, expires_at, used_at FROM v2_discord_link_codes")) {
      const row = this.discordLinkCodes.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [
          {
            discord_user_id: encryptField(row.discordUserId),
            guild_id: encryptField(row.guildId),
            expires_at: row.expiresAt,
            used_at: row.usedAt,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.startsWith("UPDATE v2_discord_link_codes SET used_at")) {
      const row = this.discordLinkCodes.get(String(p[0]));
      if (row && !row.usedAt && row.expiresAt.getTime() > Date.now()) {
        row.usedAt = new Date();
        return {
          rows: [
            {
              discord_user_id: encryptField(row.discordUserId),
              guild_id: encryptField(row.guildId),
              expires_at: row.expiresAt,
              used_at: row.usedAt,
            } as T,
          ],
          rowCount: 1,
        };
      }
      return empty;
    }
    if (s.startsWith("SELECT expires_at, used_at FROM v2_discord_link_codes")) {
      const row = this.discordLinkCodes.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [{ expires_at: row.expiresAt, used_at: row.usedAt } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("UPDATE v2_discord_grants SET guild_id")) {
      // Adopt a legacy grant row (params start with plaintext guild/user).
      const plainGuildId = String(p[0]);
      const plainUserId = String(p[1]);
      const passId = String(p[6]);
      const grant = this.discordGrants.get(`${plainGuildId}:${plainUserId}`);
      if (!grant) return { rows: [], rowCount: 0 };
      grant.passId = passId;
      grant.grantedAt = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_discord_grants")) {
      const [guildCipher, , userCipher, , passId] = p as [string, string, string, string, string];
      const guildId = decryptField(guildCipher);
      const userId = decryptField(userCipher);
      const roleIds = this.discordGrants.get(`${guildId}:${userId}`)?.roleIds;
      this.discordGrants.set(`${guildId}:${userId}`, { passId, grantedAt: new Date(), ...(roleIds ? { roleIds } : {}) });
      return { rows: [], rowCount: 1 };
    }
    if (s === "SELECT count(*)::int AS n FROM v2_discord_grants") {
      return { rows: [{ n: this.discordGrants.size } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT guild_id, discord_user_id, pass_id, granted_at, expiry_seen_at FROM v2_discord_grants")) {
      const rows = [...this.discordGrants].map(([key, grant]) => {
        const [guildId, userId] = key.split(":");
        return {
          guild_id: guildId,
          discord_user_id: userId,
          pass_id: grant.passId,
          granted_at: grant.grantedAt,
          expiry_seen_at: grant.expirySeenAt ?? null,
        } as T;
      });
      return { rows, rowCount: rows.length };
    }
    if (s.startsWith("UPDATE v2_discord_grants SET expiry_seen_at")) {
      const grant = this.discordGrants.get(`${p[0]}:${p[1]}`);
      if (grant) grant.expirySeenAt = p[2] as Date | null;
      return { rows: [], rowCount: grant ? 1 : 0 };
    }
    if (s.startsWith("SELECT is_sealed, updated_at FROM v2_social_passes WHERE id")) {
      const pass = [...this.socialPasses.values()].find((row) => row.id === p[0]);
      if (!pass) return empty;
      return { rows: [{ is_sealed: pass.sealed, updated_at: pass.updatedAt } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT u.address, u.score, u.is_verified, u.created_at, u.updated_at FROM v2_passes p")) {
      const pass = this.passes.get(String(p[0]));
      if (!pass) return empty;
      return {
        rows: [
          {
            address: pass.address,
            score: pass.score,
            is_verified: pass.isVerified,
            created_at: pass.createdAt,
            updated_at: pass.updatedAt,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT role_ids FROM v2_discord_grants") || s.startsWith("UPDATE v2_discord_grants SET role_ids")) {
      const [guildHash, userHash] = p as [string, string];
      for (const [key, grant] of this.discordGrants) {
        const [g, u] = key.split(":");
        if (discordDbHash("guild", g) !== guildHash || discordDbHash("user", u) !== userHash) continue;
        if (s.startsWith("UPDATE")) grant.roleIds = String(p[4]);
        return { rows: [{ role_ids: grant.roleIds ?? null } as T], rowCount: 1 };
      }
      return empty;
    }
    if (s.startsWith("SELECT pass_id FROM v2_discord_grants")) {
      const [guildHash, userHash, guildId, userId] = p as [string, string, string, string];
      const hit = [...this.discordGrants.entries()].find(([key]) => {
        const [g, u] = key.split(":");
        return (
          (discordDbHash("guild", g) === guildHash || g === guildId) &&
          (discordDbHash("user", u) === userHash || u === userId)
        );
      });
      if (!hit) return empty;
      return { rows: [{ pass_id: hit[1].passId } as T], rowCount: 1 };
    }
    if (s.startsWith("DELETE FROM v2_discord_grants WHERE (guild_id_hash")) {
      const [guildHash, userHash, guildId, userId] = p as [string, string, string, string];
      let n = 0;
      for (const key of [...this.discordGrants.keys()]) {
        const [g, u] = key.split(":");
        if (
          (discordDbHash("guild", g) === guildHash || g === guildId) &&
          (discordDbHash("user", u) === userHash || u === userId)
        ) {
          this.discordGrants.delete(key);
          n++;
        }
      }
      return { rows: [], rowCount: n };
    }
    if (s.startsWith("DELETE FROM v2_discord_grants WHERE discord_user_id")) {
      const [userHash, plainUserId] = p as [string, string];
      let n = 0;
      for (const key of [...this.discordGrants.keys()]) {
        const [, u] = key.split(":");
        if (discordDbHash("user", u) === userHash || u === plainUserId) {
          this.discordGrants.delete(key);
          n++;
        }
      }
      return { rows: [], rowCount: n };
    }
    if (s.startsWith("SELECT guild_id FROM v2_discord_grants")) {
      // unlinkDiscordUser reads the grant guilds, then decrypts via getGuildConfig.
      const [userHash, plainUserId] = p as [string, string];
      const rows = [...this.discordGrants.keys()]
        .filter((key) => {
          const [, u] = key.split(":");
          return discordDbHash("user", u) === userHash || u === plainUserId;
        })
        .map((key) => ({ guild_id: encryptField(key.split(":")[0]) }));
      return { rows: rows as T[], rowCount: rows.length };
    }
    if (s.startsWith("DELETE FROM v2_discord_links WHERE discord_user_id")) {
      const key = keyByHash(this.discordLinks.keys(), "user", String(p[0]), String(p[1]));
      const deleted = key ? this.discordLinks.delete(key) : false;
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_social_discord_links WHERE discord_user_id")) {
      const key = keyByHash(this.socialLinks.keys(), "user", String(p[0]), String(p[1]));
      const deleted = key ? this.socialLinks.delete(key) : false;
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_discord_link_codes WHERE discord_user_id")) {
      // Unlink sweep (the used_at variant is handled above).
      const [userHash, plainUserId] = p as [string, string];
      for (const [hash, row] of this.discordLinkCodes) {
        if (discordDbHash("user", row.discordUserId) === userHash || row.discordUserId === plainUserId) {
          this.discordLinkCodes.delete(hash);
        }
      }
      return { rows: [], rowCount: 1 };
    }

    // --- Pass scores --------------------------------------------------------
    if (s.startsWith("SELECT p.id, p.address, p.handle, p.short_code, p.is_public") && s.includes("WHERE p.address = $1")) {
      const hit = [...this.passes].find(([, pass]) => pass.address.toLowerCase() === String(p[0]).toLowerCase());
      if (!hit) return empty;
      const [id, pass] = hit;
      return {
        rows: [
          {
            id,
            address: pass.address,
            handle: null,
            short_code: null,
            is_public: false,
            created_at: pass.createdAt,
            pass_updated_at: pass.updatedAt,
            score_updated_at: pass.updatedAt,
            score: pass.score,
            is_verified: pass.isVerified,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.includes("FROM v2_passes p JOIN v2_users u")) {
      const pass = this.passes.get(String(p[0]));
      if (!pass) return empty;
      if (s.includes("u.updated_at AS score_updated_at")) {
        return {
          rows: [
            {
              score: pass.score,
              is_verified: pass.isVerified,
              address: pass.address,
              score_updated_at: pass.updatedAt,
            } as T,
          ],
          rowCount: 1,
        };
      }
      return {
        rows: [{ score: pass.score, is_verified: pass.isVerified } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("UPDATE v2_users SET score")) {
      const [address, score, isVerified] = p as [string, number, boolean];
      for (const pass of this.passes.values()) {
        if (pass.address.toLowerCase() === address.toLowerCase()) {
          pass.score = score;
          pass.isVerified = isVerified;
          pass.updatedAt = new Date();
          return { rows: [{ updated_at: pass.updatedAt } as T], rowCount: 1 };
        }
      }
      return empty;
    }

    // --- Social passes ------------------------------------------------------
    if (s.startsWith("SELECT score, is_sealed FROM v2_social_passes WHERE id")) {
      for (const pass of this.socialPasses.values()) {
        if (pass.id === String(p[0])) {
          return { rows: [{ score: pass.score, is_sealed: pass.sealed } as T], rowCount: 1 };
        }
      }
      return empty;
    }
    if (s.startsWith("SELECT id, provider, provider_user_id, score, is_sealed, signals, is_public, created_at, updated_at, last_complete_at FROM v2_social_passes WHERE provider")) {
      // Params are [provider, userHash, plainUserId]; match by hash or plaintext.
      const pass = [...this.socialPasses.values()].find(
        (row) =>
          row.provider === String(p[0]) &&
          (discordDbHash("user", row.providerUserId) === String(p[1]) || row.providerUserId === String(p[2])),
      );
      if (!pass) return empty;
      return { rows: [this.socialRow(pass) as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT id, provider, provider_user_id, score, is_sealed, signals, is_public, created_at, updated_at, last_complete_at FROM v2_social_passes WHERE id")) {
      for (const pass of this.socialPasses.values()) {
        if (pass.id === String(p[0])) {
          return { rows: [this.socialRow(pass) as T], rowCount: 1 };
        }
      }
      return empty;
    }
    if (s.startsWith("UPDATE v2_social_passes SET provider_user_id")) {
      // Adopt a legacy social pass row (params: provider, cipher, hash, plaintext user).
      const provider = String(p[0]);
      const plainUserId = String(p[3]);
      const prev = this.socialPasses.get(plainUserId);
      if (!prev || prev.provider !== provider) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_social_passes")) {
      const [id, provider, userCipher, score, sealed, signals, complete] = p as [
        string,
        string,
        string,
        number,
        boolean,
        string,
        boolean,
      ];
      const providerUserId = decryptField(userCipher);
      const prev = this.socialPasses.get(providerUserId);
      const replace = s.includes("SET score = EXCLUDED.score");
      const now = new Date();
      const row: FakeSocialPass = prev ?? {
        id,
        provider,
        providerUserId,
        score,
        sealed,
        signals: JSON.parse(signals as string),
        isPublic: false,
        createdAt: now,
        updatedAt: now,
        lastCompleteAt: complete ? now : null,
      };
      if (prev) {
        if (replace) {
          row.score = score;
          row.sealed = sealed;
          row.signals = JSON.parse(signals as string);
          if (complete) row.lastCompleteAt = now;
        } else {
          row.score = Math.max(prev.score, score);
          row.sealed = prev.sealed || sealed;
          if (score >= prev.score) row.signals = JSON.parse(signals as string);
        }
        row.updatedAt = now;
      }
      this.socialPasses.set(providerUserId, row);
      return { rows: [this.socialRow(row) as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT discord_user_id, social_pass_id, created_at FROM v2_social_discord_links WHERE discord_user_id")) {
      const key = keyByHash(this.socialLinks.keys(), "user", String(p[0]), String(p[1]));
      const row = key ? this.socialLinks.get(key) : undefined;
      if (!row) return empty;
      return {
        rows: [{ discord_user_id: encryptField(key as string), social_pass_id: row.socialPassId, created_at: new Date() } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT discord_user_id, social_pass_id, created_at FROM v2_social_discord_links WHERE social_pass_id")) {
      for (const [userId, row] of this.socialLinks) {
        if (row.socialPassId === String(p[0])) {
          return {
            rows: [{ discord_user_id: encryptField(userId), social_pass_id: row.socialPassId, created_at: new Date() } as T],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("UPDATE v2_social_discord_links SET discord_user_id")) {
      const plainUserId = String(p[0]);
      const socialPassId = String(p[3]);
      const row = this.socialLinks.get(plainUserId);
      if (!row || row.socialPassId !== socialPassId) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_social_discord_links")) {
      const [userCipher, , socialPassId] = p as [string, string, string];
      const userId = decryptField(userCipher);
      if (this.socialLinks.has(userId)) return { rows: [], rowCount: 0 };
      this.socialLinks.set(userId, { socialPassId });
      return { rows: [], rowCount: 1 };
    }

    // --- Verification state (lib/verification.ts + lib/auth-identity.ts)
    // The Discord grant reads the fresh Verified Human state for a
    // wallet: identity by wallet subject hash, linked wallet
    // address, verification rows, and the v2_users row. Seeded via
    // seedWalletVerification() / seedPass(); unseeded wallets read
    // as "no identity, no human check" (verifiedHuman false unless
    // grandfathered by an old v2_users.created_at).
    if (s.startsWith("SELECT i.id, i.created_at, i.updated_at FROM v2_identities i JOIN v2_linked_accounts l")) {
      const [provider, subjectHash] = p as [string, string];
      if (provider !== "wallet") return empty;
      const link = this.walletIdentities.get(subjectHash);
      if (!link) return empty;
      return {
        rows: [{ id: link.identityId, created_at: new Date(), updated_at: new Date() } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT id, identity_id, provider, display, created_at FROM v2_linked_accounts WHERE identity_id")) {
      const identityId = String(p[0]);
      const rows = (this.linkedWallets.get(identityId) ?? []).map((createdAt, index) => ({
        id: `link-${identityId}-${index}`,
        identity_id: identityId,
        provider: "wallet",
        display: null,
        created_at: createdAt,
      }));
      return { rows: rows as T[], rowCount: rows.length };
    }
    if (s.startsWith("SELECT secret_encrypted FROM v2_linked_accounts")) {
      const address = this.identityWallets.get(String(p[0]));
      if (!address) return empty;
      return { rows: [{ secret_encrypted: address } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT id, identity_id, method, provider, status, evidence, passed_at, expires_at, revoked_at, revoke_reason FROM v2_verifications WHERE identity_id")) {
      const rows = [...(this.verificationRows.get(String(p[0])) ?? [])].sort(
        (a, b) => b.passed_at.getTime() - a.passed_at.getTime(),
      );
      return { rows: rows as T[], rowCount: rows.length };
    }
    if (s.startsWith("SELECT score, is_verified, created_at, updated_at FROM v2_users WHERE address = $1")) {
      const wanted = String(p[0]).toLowerCase();
      for (const pass of this.passes.values()) {
        if (pass.address.toLowerCase() === wanted) {
          return {
            rows: [
              {
                score: pass.score,
                is_verified: pass.isVerified,
                created_at: pass.createdAt,
                updated_at: pass.updatedAt,
              } as T,
            ],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("SELECT address FROM v2_passes WHERE id = $1")) {
      const pass = this.passes.get(String(p[0]));
      if (!pass) return empty;
      return { rows: [{ address: pass.address } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT COUNT(*) AS n FROM v2_social_passes sp")) {
      return { rows: [{ n: "0" } as T], rowCount: 1 };
    }

    // --- ZK nullifier lookup (app/api/zk/nullifiers/[hash]) ---------
    if (s.startsWith("SELECT 1 FROM v2_zk_nullifiers WHERE nullifier_hash = $1")) {
      if (this.nullifiers.has(String(p[0]))) return { rows: [{ "?column?": 1 } as T], rowCount: 1 };
      return empty;
    }

    // --- Admin audit log (lib/admin.ts logAdminAction) ---------------
    if (s.startsWith("INSERT INTO v2_admin_audit")) {
      const after = p[4] ? (JSON.parse(String(p[4])) as { plan?: string }) : {};
      this.adminAudit.push({
        ipHash: String(p[5]),
        action: String(p[1]),
        target: String(p[2]),
        plan: after.plan,
        createdAt: new Date(),
      });
      return { rows: [] as T[], rowCount: 1 };
    }

    throw new Error(`fake db: unhandled SQL: ${s.slice(0, 100)}`);
  }

  private socialRow(pass: FakeSocialPass): Record<string, unknown> {
    return {
      id: pass.id,
      provider: pass.provider,
      provider_user_id: encryptField(pass.providerUserId),
      score: pass.score,
      is_sealed: pass.sealed,
      signals: pass.signals,
      is_public: pass.isPublic,
      created_at: pass.createdAt,
      updated_at: pass.updatedAt,
      last_complete_at: pass.lastCompleteAt,
    };
  }
}

/**
 * Install the fake pool as lib/db's cached pool and return it.
 * Must run before any route handler that calls getDb() is invoked
 * (imports may already have happened — getDb() reads the cache at
 * call time, not at import time).
 */
export function installFakeDb(): FakePool {
  // Dummy localhost URL: databaseUrl() needs *a* URL to return
  // defined; localhost never uses TLS and nothing ever connects,
  // because the cached pool below short-circuits pool creation.
  process.env.DATABASE_URL = "postgres://test:test@localhost:5432/test";
  const pool = new FakePool();
  (globalThis as unknown as { spiralPool?: Pool }).spiralPool = pool as unknown as Pool;
  return pool;
}
