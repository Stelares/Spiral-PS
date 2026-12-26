/**
 * Phase 5 webhook tests (pure + local delivery queue, no network,
 * no DB, no real secrets).
 * Verifies: signing/verification round-trip (server, node:crypto),
 * tamper/wrong-secret/stale-timestamp rejection, secret rotation,
 * idempotency-key stability, payload privacy (no wallet, no exact
 * score), retry schedule + max attempts + dead-lettering, delivery
 * disabled by default, and cross-check: server-signed events verify
 * under the SDK (WebCrypto) implementation.
 * Run: bun scripts/test-webhooks.ts
 */
import {
  buildWebhookEvent,
  emitWebhookEvent,
  getWebhookSigningSecret,
  hashWebhookSecret,
  newWebhookEventId,
  scoreBandFromPoints,
  signWebhookEvent,
  verifyWebhookSignature,
  WEBHOOK_IDEMPOTENCY_RETENTION_HOURS,
  WEBHOOK_REPLAY_WINDOW_SECONDS,
  webhooksEnabled,
  type WebhookEventPayload,
} from "../lib/webhooks";
import {
  clearWebhookDeliveries,
  enqueueWebhookDelivery,
  listWebhookDeliveries,
  loadEndpointsFromEnv,
  nextRetryDelayMs,
  processDueDeliveries,
  deliveryEnabled,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS_MS,
  type WebhookEndpoint,
  type WebhookEndpointConfig,
} from "../lib/webhooks-delivery";
import { signWebhookEvent as sdkSign, verifyWebhookSignature as sdkVerify } from "../sdk/webhooks";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const SECRET = "whsec_test_only_never_a_real_secret";
const OLD_SECRET = "whsec_test_previous_secret";
const NOW_MS = 1_800_000_000_000; // fixed clock for determinism
const NOW_S = Math.floor(NOW_MS / 1000);

function demoPayload(): WebhookEventPayload {
  return buildWebhookEvent("verification.granted", {
    passId: "spiral_demo",
    handle: "demo",
    seal: "verified-human",
    previousSeal: "none",
    scoreBand: "75-100",
    createdAt: new Date(NOW_MS),
    id: "evt_test_fixed_id_0001",
  });
}

// --- (1) signing round-trip (server) ---
const signed = signWebhookEvent(SECRET, demoPayload(), { timestamp: NOW_S });
check("signed event carries the four headers", [
  signed.headers["Spiral-Signature"]?.startsWith("v1="),
  signed.headers["Spiral-Timestamp"] === String(NOW_S),
  signed.headers["Spiral-Idempotency-Key"] === "evt_test_fixed_id_0001",
  signed.headers["Spiral-Event"] === "verification.granted",
].every(Boolean));
check("idempotency key equals the event id", signed.idempotencyKey === signed.id);
const ok = verifyWebhookSignature({
  secrets: SECRET,
  rawBody: signed.body,
  timestamp: signed.headers["Spiral-Timestamp"],
  signature: signed.headers["Spiral-Signature"],
  nowMs: NOW_MS,
});
check("server verify accepts its own signature", ok.valid === true);

// --- (2) tamper / wrong secret / malformed ---
check(
  "tampered body is rejected",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: signed.body.replace("75-100", "below-50"),
    timestamp: NOW_S,
    signature: signed.signature,
    nowMs: NOW_MS,
  }).reason === "signature-mismatch",
);
check(
  "wrong secret is rejected",
  verifyWebhookSignature({
    secrets: "whsec_some_other_secret",
    rawBody: signed.body,
    timestamp: NOW_S,
    signature: signed.signature,
    nowMs: NOW_MS,
  }).reason === "signature-mismatch",
);
check(
  "malformed signature is rejected",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: signed.body,
    timestamp: NOW_S,
    signature: "not-a-v1-signature",
    nowMs: NOW_MS,
  }).reason === "malformed-signature",
);
check(
  "missing signature is rejected",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: signed.body,
    timestamp: NOW_S,
    signature: "",
    nowMs: NOW_MS,
  }).reason === "missing-signature",
);

// --- (3) replay window (5 minutes) ---
check(
  "timestamp 301s old is rejected",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: signed.body,
    timestamp: NOW_S - 301,
    signature: signWebhookEvent(SECRET, demoPayload(), { timestamp: NOW_S - 301 }).signature,
    nowMs: NOW_MS,
  }).reason === "timestamp-outside-window",
);
check(
  "timestamp 300s old is accepted",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: signed.body,
    timestamp: NOW_S - 300,
    signature: signWebhookEvent(SECRET, demoPayload(), { timestamp: NOW_S - 300 }).signature,
    nowMs: NOW_MS,
  }).valid === true,
);
check(
  "timestamp 301s in the future is rejected",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: signed.body,
    timestamp: NOW_S + 301,
    signature: signWebhookEvent(SECRET, demoPayload(), { timestamp: NOW_S + 301 }).signature,
    nowMs: NOW_MS,
  }).reason === "timestamp-outside-window",
);
check("replay window is 300s", WEBHOOK_REPLAY_WINDOW_SECONDS === 300);
check("idempotency retention is >= 24h", WEBHOOK_IDEMPOTENCY_RETENTION_HOURS >= 24);

// --- (4) secret rotation: current + previous both accepted ---
const rotated = signWebhookEvent(OLD_SECRET, demoPayload(), { timestamp: NOW_S });
check(
  "previous secret still verifies during rotation",
  verifyWebhookSignature({
    secrets: [SECRET, OLD_SECRET],
    rawBody: rotated.body,
    timestamp: NOW_S,
    signature: rotated.signature,
    nowMs: NOW_MS,
  }).valid === true,
);
check(
  "retired secret stops verifying after rotation",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: rotated.body,
    timestamp: NOW_S,
    signature: rotated.signature,
    nowMs: NOW_MS,
  }).reason === "signature-mismatch",
);

// --- (5) payload privacy: band only, never wallet or exact score ---
const payloadJson = JSON.stringify(demoPayload());
check("payload has no wallet field", !/wallet/i.test(payloadJson) && !/0x[0-9a-f]{40}/i.test(payloadJson));
check("payload has no exact score field", !/"score"\s*:/.test(payloadJson));
check("payload carries the band only", demoPayload().scoreBand === "75-100");
check("scoreBandFromPoints cutoffs", [
  scoreBandFromPoints(0) === "below-50",
  scoreBandFromPoints(49) === "below-50",
  scoreBandFromPoints(50) === "50-74",
  scoreBandFromPoints(74) === "50-74",
  scoreBandFromPoints(75) === "75-100",
  scoreBandFromPoints(100) === "75-100",
].every(Boolean));
check("event ids are unique", newWebhookEventId() !== newWebhookEventId());
check("event ids carry the evt_ prefix", newWebhookEventId().startsWith("evt_"));

// --- (6) secret provisioning: env only, hashed storage, never logged ---
check("no signing secret configured by default", getWebhookSigningSecret() === null);
check("webhooks disabled by default", webhooksEnabled() === false);
const hashed = hashWebhookSecret(SECRET);
check("secret hash is a scoped sha256, not the secret", hashed.length === 64 && !hashed.includes(SECRET));
check("same secret hashes deterministically", hashWebhookSecret(SECRET) === hashed);
check("different secrets hash differently", hashWebhookSecret(OLD_SECRET) !== hashed);

// --- (7) emit is fail-open logging only ---
check(
  "emit for a private pass returns null (no webhook)",
  emitWebhookEvent({
    type: "verification.granted",
    passId: "spiral_demo",
    seal: "verified-human",
    scoreBand: "75-100",
    isPublic: false,
  }) === null,
);
const emitted = emitWebhookEvent({
  type: "verification.changed",
  passId: "spiral_demo",
  handle: "demo",
  seal: "verified-human",
  previousSeal: "verified-human",
  scoreBand: "50-74",
  isPublic: true,
});
check("emit without a secret still returns an id, never throws", emitted !== null && "id" in emitted);

// --- (8) retry schedule: 1m, 5m, 30m, 2h, 8h; 5 attempts max ---
check("retry delays are 1m/5m/30m/2h/8h", JSON.stringify([...WEBHOOK_RETRY_DELAYS_MS]) === JSON.stringify([60_000, 300_000, 1_800_000, 7_200_000, 28_800_000]));
check("max attempts is 5", WEBHOOK_MAX_ATTEMPTS === 5);
check(
  "next retry delay steps through the schedule",
  nextRetryDelayMs(1) === 60_000 &&
    nextRetryDelayMs(2) === 300_000 &&
    nextRetryDelayMs(3) === 1_800_000 &&
    nextRetryDelayMs(4) === 7_200_000,
);
check("no retry after the 5th attempt (dead-letter)", nextRetryDelayMs(5) === null);

// --- (9) endpoint loading: env only, HTTPS only, secrets never logged ---
check("no endpoints by default", loadEndpointsFromEnv(undefined).length === 0);
check("unparseable env yields no endpoints", loadEndpointsFromEnv("not json").length === 0);
const endpoints = loadEndpointsFromEnv(
  JSON.stringify([
    { url: "https://receiver.example.com/hooks/spiral", secret: SECRET },
    { url: "http://insecure.example.com/hooks", secret: SECRET },
    { url: "https://no-secret.example.com/hooks" },
    { url: "not a url", secret: SECRET },
  ] as WebhookEndpointConfig[]),
);
check("only the valid HTTPS endpoint with a secret loads", endpoints.length === 1);
check("endpoint stores only the secret hash, not the raw value", endpoints[0]?.secretHash === hashed);
check("delivery disabled without the enable flag", deliveryEnabled(endpoints) === false);

// --- (10) delivery queue: success, retry, dead-letter ---
clearWebhookDeliveries();
const endpoint: WebhookEndpoint = endpoints[0];
const payloads = new Map<string, WebhookEventPayload>([[demoPayload().id, demoPayload()]]);
const signedEvent = signWebhookEvent(SECRET, demoPayload(), { timestamp: NOW_S });

const okFetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
const delivery1 = enqueueWebhookDelivery(endpoint, signedEvent, NOW_MS);
let result = await processDueDeliveries([endpoint], payloads, okFetch, NOW_MS);
check("2xx marks the delivery delivered", result.delivered === 1 && delivery1.status === "delivered");
check("delivered delivery has no next attempt", delivery1.nextAttemptAt === null);

clearWebhookDeliveries();
const failFetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
const delivery2 = enqueueWebhookDelivery(endpoint, signedEvent, NOW_MS);
let now = NOW_MS;
for (let attempt = 1; attempt <= 5; attempt++) {
  result = await processDueDeliveries([endpoint], payloads, failFetch, now);
  const d = listWebhookDeliveries()[0];
  if (attempt < 5) {
    check(`attempt ${attempt} failure schedules a retry`, d.status === "pending" && d.attempts === attempt && d.nextAttemptAt === now + WEBHOOK_RETRY_DELAYS_MS[attempt - 1]);
    now = d.nextAttemptAt as number;
  } else {
    check("5th failure dead-letters, never retries forever", d.status === "dead-lettered" && d.attempts === 5 && d.nextAttemptAt === null);
  }
}
check("dead-lettered delivery keeps its last status", listWebhookDeliveries()[0].lastStatus === 500);

// --- (11) cross-check: server-signed verifies under the SDK (WebCrypto) ---
const sdkResult = await sdkVerify({
  secret: SECRET,
  rawBody: signed.body,
  timestamp: signed.headers["Spiral-Timestamp"],
  signature: signed.headers["Spiral-Signature"],
  nowMs: NOW_MS,
});
check("SDK verifies a server-signed event", sdkResult.valid === true);
const sdkTampered = await sdkVerify({
  secret: SECRET,
  rawBody: signed.body.replace("75-100", "below-50"),
  timestamp: signed.headers["Spiral-Timestamp"],
  signature: signed.headers["Spiral-Signature"],
  nowMs: NOW_MS,
});
check("SDK rejects a tampered body", sdkTampered.valid === false);
const sdkSigned = await sdkSign(SECRET, signed.body, NOW_S);
check(
  "SDK signing matches server signing byte for byte",
  sdkSigned === signed.signature,
);

console.log(`\nwebhooks: ${passed}/${total} checks passed`);
if (passed !== total) process.exitCode = 1;
