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

export interface FakeStripeOrder {
  plan: string;
  customerEmail: string | null;
  subscriptionId: string | null;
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

export class FakePool {
  stripeEvents = new Map<string, { eventType: string; receivedAt: Date }>();
  stripeOrders = new Map<string, FakeStripeOrder>();
  guildPlans = new Map<string, { plan: string; endsAt: string | null }>();
  rateLimits = new Map<string, { count: number; windowStart: number; expiresAt: number }>();
  discordGuilds = new Map<string, { roleId: string; minScore: number; allowSocial: boolean; basicRoleId: string | null }>();
  discordLinks = new Map<string, { passId: string; createdAt: Date }>();
  identityLinks = new Map<string, { identityId: string; createdAt: Date }>();
  discordLinkCodes = new Map<
    string,
    { discordUserId: string; guildId: string; expiresAt: Date; usedAt: Date | null }
  >();
  discordGrants = new Map<string, { passId: string; grantedAt: Date }>();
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
  socialPasses = new Map<string, FakeSocialPass>();
  socialLinks = new Map<string, { socialPassId: string }>();
  /** Wallet address (lowercased) -> identity, for the verification
   *  state read (lib/verification.ts): findIdentityByLinkedAccount
   *  matches on the SHA-256 subject hash, getLinkedWalletAddress
   *  returns the address as a legacy-plaintext secret_encrypted
   *  (decryptField passes non-enc: values through unchanged). */
  walletIdentities = new Map<string, { identityId: string; address: string }>();
  identityWallets = new Map<string, string>();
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

  /** Same interpreter, for the pooled client reserveFreeGrantSlot uses. */
  async connect(): Promise<{
    query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
    release(): void;
  }> {
    return {
      query: <T>(sql: string, params?: unknown[]) => this.query<T>(sql, params),
      release: () => undefined,
    };
  }

  on(): this {
    return this;
  }

  private run<T>(s: string, p: unknown[]): QueryResult<T> {
    const empty = { rows: [] as T[], rowCount: 0 };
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
    if (s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK") return empty;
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
    if (s.startsWith("DELETE FROM v2_stripe_events WHERE event_id")) {
      const deleted = this.stripeEvents.delete(String(p[0]));
      return { rows: [], rowCount: deleted ? 1 : 0 };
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
      const [sessionId, plan, email, subscriptionId] = p as [
        string,
        string,
        string | null,
        string | null,
      ];
      const prev = this.stripeOrders.get(sessionId);
      const row: FakeStripeOrder = prev ?? {
        plan,
        customerEmail: email,
        subscriptionId,
        guildId: null,
        claimedAt: null,
        createdAt: new Date(),
      };
      if (prev) {
        row.plan = plan;
        row.customerEmail = prev.customerEmail ?? email;
        row.subscriptionId = prev.subscriptionId ?? subscriptionId;
      }
      this.stripeOrders.set(sessionId, row);
      return {
        rows: [{ created_at: row.createdAt, guild_id: row.guildId } as T],
        rowCount: 1,
      };
    }
    // Guarded atomic claim (tryClaimOrder) — check before the plain UPDATE.
    if (
      s.startsWith("UPDATE v2_stripe_orders SET guild_id") &&
      s.includes("guild_id IS NULL OR guild_id = $1")
    ) {
      const [guildId, sessionId] = p as [string, string];
      const row = this.stripeOrders.get(sessionId);
      if (!row) return empty;
      if (row.guildId !== null && row.guildId !== guildId) return empty;
      row.guildId = guildId;
      row.claimedAt = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("UPDATE v2_stripe_orders SET guild_id")) {
      const [guildId, sessionId] = p as [string, string];
      const row = this.stripeOrders.get(sessionId);
      if (!row) return empty;
      row.guildId = guildId;
      row.claimedAt = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("SELECT guild_id FROM v2_stripe_orders WHERE session_id")) {
      const row = this.stripeOrders.get(String(p[0]));
      return row
        ? { rows: [{ guild_id: row.guildId } as T], rowCount: 1 }
        : empty;
    }
    if (
      s.startsWith(
        "SELECT plan, customer_email, guild_id, claimed_at, created_at FROM v2_stripe_orders",
      )
    ) {
      const row = this.stripeOrders.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [
          {
            plan: row.plan,
            customer_email: row.customerEmail,
            guild_id: row.guildId,
            claimed_at: row.claimedAt,
            created_at: row.createdAt,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT guild_id FROM v2_stripe_orders WHERE subscription_id")) {
      const [subscriptionId] = p as [string];
      const claimed = [...this.stripeOrders.values()]
        .filter((o) => o.subscriptionId === subscriptionId && o.guildId !== null)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return claimed[0]
        ? { rows: [{ guild_id: claimed[0].guildId } as T], rowCount: 1 }
        : empty;
    }

    // --- Guild plans (lib/plans.ts) --------------------------------------
    if (s.startsWith("INSERT INTO v2_guild_plans")) {
      const [guildId, plan, endsAt] = p as [string, string, string | null];
      this.guildPlans.set(guildId, { plan, endsAt });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("SELECT plan, ends_at FROM v2_guild_plans")) {
      const row = this.guildPlans.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [{ plan: row.plan, ends_at: row.endsAt ? new Date(row.endsAt) : null } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT count(DISTINCT discord_user_id)::text AS count FROM v2_discord_grants")) {
      const [guildId, monthStart] = p as [string, Date];
      const users = new Set<string>();
      for (const [key, grant] of this.discordGrants) {
        const [g, user] = key.split(":");
        if (g === guildId && grant.grantedAt >= monthStart) users.add(user);
      }
      return { rows: [{ count: String(users.size) } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT count(*)::text AS count FROM v2_discord_grants WHERE guild_id = $1 AND discord_user_id")) {
      const [guildId, userId, monthStart] = p as [string, string, Date];
      const grant = this.discordGrants.get(`${guildId}:${userId}`);
      const n = grant && grant.grantedAt >= monthStart ? 1 : 0;
      return { rows: [{ count: String(n) } as T], rowCount: 1 };
    }
    if (s.startsWith("SELECT count(*)::text AS count FROM v2_discord_grants WHERE guild_id = $1")) {
      const guildId = String(p[0]);
      let n = 0;
      for (const key of this.discordGrants.keys()) {
        if (key.split(":")[0] === guildId) n++;
      }
      return { rows: [{ count: String(n) } as T], rowCount: 1 };
    }
    // Free-cap reservation: count distinct used slots this month.
    if (s.includes("FROM ( SELECT discord_user_id FROM v2_discord_grants") && s.includes("count(*)::text AS n")) {
      const [guildId, month] = p as [string, string];
      const monthStart = new Date(`${month}T00:00:00.000Z`);
      const users = new Set<string>();
      for (const [key, grant] of this.discordGrants) {
        const [g, user] = key.split(":");
        if (g === guildId && grant.grantedAt >= monthStart) users.add(user);
      }
      for (const key of this.freeReservations.keys()) {
        const [g, user, m] = key.split(":");
        if (g === guildId && m === month) users.add(user);
      }
      return { rows: [{ n: String(users.size) } as T], rowCount: 1 };
    }
    if (s.includes("FROM v2_discord_grants WHERE guild_id = $1 AND discord_user_id = $2 AND granted_at >= $3")) {
      const [guildId, userId, month] = p as [string, string, string];
      const monthStart = new Date(`${month}T00:00:00.000Z`);
      const grant = this.discordGrants.get(`${guildId}:${userId}`);
      const reserved = this.freeReservations.has(`${guildId}:${userId}:${month}`);
      const hit = (grant && grant.grantedAt >= monthStart) || reserved;
      return hit ? { rows: [{ "?column?": 1 } as T], rowCount: 1 } : empty;
    }
    if (s.startsWith("INSERT INTO v2_free_grant_reservations")) {
      const [guildId, userId, month] = p as [string, string, string];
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
    if (s.startsWith("SELECT guild_id, role_id, min_score, allow_social FROM v2_discord_guilds")) {
      const row = this.discordGuilds.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [
          {
            guild_id: String(p[0]),
            role_id: row.roleId,
            min_score: row.minScore,
            allow_social: row.allowSocial,
            basic_role_id: row.basicRoleId ?? null,
          } as T,
        ],
        rowCount: 1,
      };
    }
    if (s.startsWith("UPDATE v2_discord_guilds SET basic_role_id")) {
      const [guildId, basicRoleId] = p as [string, string | null];
      const prev = this.discordGuilds.get(guildId);
      if (prev) this.discordGuilds.set(guildId, { ...prev, basicRoleId: basicRoleId ?? null });
      return { rows: [], rowCount: prev ? 1 : 0 };
    }
    if (s.startsWith("INSERT INTO v2_discord_guilds")) {
      const [guildId, roleId, minScore, allowSocial] = p as [
        string,
        string,
        number,
        boolean | undefined,
      ];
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
      const row = this.discordLinks.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [{ discord_user_id: String(p[0]), pass_id: row.passId, created_at: row.createdAt } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT discord_user_id, pass_id, created_at FROM v2_discord_links WHERE pass_id")) {
      for (const [userId, row] of this.discordLinks) {
        if (row.passId === String(p[0])) {
          return {
            rows: [{ discord_user_id: userId, pass_id: row.passId, created_at: row.createdAt } as T],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("INSERT INTO v2_discord_links")) {
      const [userId, passId] = p as [string, string];
      this.discordLinks.set(userId, { passId, createdAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    // --- Identity <-> Discord links (wallet-free Basic Verified) --------
    if (s.startsWith("SELECT discord_user_id, identity_id, created_at FROM v2_identity_discord_links WHERE discord_user_id")) {
      const row = this.identityLinks.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [{ discord_user_id: String(p[0]), identity_id: row.identityId, created_at: row.createdAt } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT discord_user_id, identity_id, created_at FROM v2_identity_discord_links WHERE identity_id")) {
      for (const [userId, row] of this.identityLinks) {
        if (row.identityId === String(p[0])) {
          return {
            rows: [{ discord_user_id: userId, identity_id: row.identityId, created_at: row.createdAt } as T],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("INSERT INTO v2_identity_discord_links")) {
      const [userId, identityId] = p as [string, string];
      const byUser = this.identityLinks.get(userId);
      if (byUser && byUser.identityId !== identityId) {
        const err = new Error("duplicate key value violates unique constraint") as Error & { code?: string };
        err.code = "23505";
        throw err;
      }
      for (const [otherUser, row] of this.identityLinks) {
        if (row.identityId === identityId && otherUser !== userId) {
          const err = new Error("duplicate key value violates unique constraint") as Error & { code?: string };
          err.code = "23505";
          throw err;
        }
      }
      this.identityLinks.set(userId, { identityId, createdAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("DELETE FROM v2_identity_discord_links WHERE discord_user_id")) {
      const deleted = this.identityLinks.delete(String(p[0]));
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_discord_link_codes WHERE discord_user_id = $1 AND used_at IS NULL")) {
      for (const [hash, row] of this.discordLinkCodes) {
        if (row.discordUserId === String(p[0]) && !row.usedAt) this.discordLinkCodes.delete(hash);
      }
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("INSERT INTO v2_discord_link_codes")) {
      const [hash, userId, guildId, expiresAt] = p as [string, string, string, Date];
      this.discordLinkCodes.set(hash, {
        discordUserId: userId,
        guildId,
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
            discord_user_id: row.discordUserId,
            guild_id: row.guildId,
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
              discord_user_id: row.discordUserId,
              guild_id: row.guildId,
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
    if (s.startsWith("INSERT INTO v2_discord_grants")) {
      const [guildId, userId, passId] = p as [string, string, string];
      this.discordGrants.set(`${guildId}:${userId}`, { passId, grantedAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.startsWith("DELETE FROM v2_discord_grants WHERE guild_id")) {
      const deleted = this.discordGrants.delete(`${String(p[0])}:${String(p[1])}`);
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_discord_grants WHERE discord_user_id")) {
      let n = 0;
      for (const key of [...this.discordGrants.keys()]) {
        if (key.split(":")[1] === String(p[0])) {
          this.discordGrants.delete(key);
          n++;
        }
      }
      return { rows: [], rowCount: n };
    }
    if (s.startsWith("SELECT g.guild_id, cfg.role_id")) {
      const userId = String(p[0]);
      const rows: { guild_id: string; role_id: string; basic_role_id: string | null }[] = [];
      for (const [key] of this.discordGrants) {
        const [guildId, user] = key.split(":");
        if (user !== userId) continue;
        const cfg = this.discordGuilds.get(guildId);
        if (cfg) rows.push({ guild_id: guildId, role_id: cfg.roleId, basic_role_id: cfg.basicRoleId ?? null });
      }
      return { rows: rows as T[], rowCount: rows.length };
    }
    if (s.startsWith("DELETE FROM v2_discord_links WHERE discord_user_id")) {
      const deleted = this.discordLinks.delete(String(p[0]));
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_social_discord_links WHERE discord_user_id")) {
      const deleted = this.socialLinks.delete(String(p[0]));
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    if (s.startsWith("DELETE FROM v2_discord_link_codes WHERE discord_user_id = $1")) {
      // (handled above with the used_at variant; this is the unlink sweep)
      for (const [hash, row] of this.discordLinkCodes) {
        if (row.discordUserId === String(p[0])) this.discordLinkCodes.delete(hash);
      }
      return { rows: [], rowCount: 1 };
    }

    // --- Pass scores --------------------------------------------------------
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
      const pass = this.socialPasses.get(String(p[1]));
      if (!pass || pass.provider !== String(p[0])) return empty;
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
    if (s.startsWith("INSERT INTO v2_social_passes")) {
      const [id, provider, providerUserId, score, sealed, signals, complete] = p as [
        string,
        string,
        string,
        number,
        boolean,
        string,
        boolean,
      ];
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
      const row = this.socialLinks.get(String(p[0]));
      if (!row) return empty;
      return {
        rows: [{ discord_user_id: String(p[0]), social_pass_id: row.socialPassId, created_at: new Date() } as T],
        rowCount: 1,
      };
    }
    if (s.startsWith("SELECT discord_user_id, social_pass_id, created_at FROM v2_social_discord_links WHERE social_pass_id")) {
      for (const [userId, row] of this.socialLinks) {
        if (row.socialPassId === String(p[0])) {
          return {
            rows: [{ discord_user_id: userId, social_pass_id: row.socialPassId, created_at: new Date() } as T],
            rowCount: 1,
          };
        }
      }
      return empty;
    }
    if (s.startsWith("INSERT INTO v2_social_discord_links")) {
      const [userId, socialPassId] = p as [string, string];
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

    throw new Error(`fake db: unhandled SQL: ${s.slice(0, 100)}`);
  }

  private socialRow(pass: FakeSocialPass): Record<string, unknown> {
    return {
      id: pass.id,
      provider: pass.provider,
      provider_user_id: pass.providerUserId,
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
