/**
 * Passkey tests — real ES256 signatures, fake authenticator.
 *
 * Generates a real P-256 keypair in-test, builds real attestation /
 * assertion responses (CBOR attestationObject, real signatures over
 * the real challenge), and checks the positive paths plus the
 * negatives: wrong challenge, wrong origin, wrong rpIdHash, replayed
 * counter, reused challenge, tampered signature, expired challenge.
 *
 * No database needed: uses in-memory stores. Run with:
 *   bun scripts/test-passkey.ts
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import {
  authenticationOptions,
  b64urlDecode,
  b64urlEncode,
  createMemoryStores,
  listPasskeys,
  deletePasskey,
  PasskeyError,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
  type AuthenticationResponseJson,
  type RegistrationResponseJson,
} from "../lib/passkey";
import chromeFixture from "./fixtures/passkey-chrome.json";
import { PASSKEY_DEFAULT_DISPLAY_NAME, passkeyDisplayNameBodySchema, resolveRegisterDisplayName } from "../lib/passkey-routes";

const IDENTITY = "0x1234567890abcdef1234567890abcdef12345678";
const HOST = "localhost";
const ORIGIN = "http://localhost:3000";
const RP_ID = "localhost";

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function expectCode(name: string, code: string, fn: () => Promise<unknown>) {
  await check(name, async () => {
    try {
      await fn();
    } catch (error) {
      if (error instanceof PasskeyError && error.code === code) return;
      throw new Error(`expected PasskeyError ${code}, got ${error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error)}`);
    }
    throw new Error(`expected PasskeyError ${code}, but the call succeeded`);
  });
}

/* ---------------- minimal CBOR encoder (test-only) ---------------- */

function cborHead(major: number, value: number): Buffer {
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 256) return Buffer.from([(major << 5) | 24, value]);
  if (value < 65536) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(value, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(value, 1);
  return b;
}

function cborInt(n: number): Buffer {
  return n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n);
}

function cborBytes(data: Buffer): Buffer {
  return Buffer.concat([cborHead(2, data.length), data]);
}

function cborText(text: string): Buffer {
  const data = Buffer.from(text, "utf8");
  return Buffer.concat([cborHead(3, data.length), data]);
}

function cborMap(pairs: [Buffer, Buffer][]): Buffer {
  return Buffer.concat([cborHead(5, pairs.length), ...pairs.flatMap(([k, v]) => [k, v])]);
}

/* ---------------- fake authenticator ---------------- */

const { publicKey: ecPublicKey, privateKey: ecPrivateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ecJwk = ecPublicKey.export({ format: "jwk" });
const ecX = Buffer.from(ecJwk.x as string, "base64url");
const ecY = Buffer.from(ecJwk.y as string, "base64url");

function coseKeyEs256(): Buffer {
  return cborMap([
    [cborInt(1), cborInt(2)],
    [cborInt(3), cborInt(-7)],
    [cborInt(-1), cborInt(1)],
    [cborInt(-2), cborBytes(ecX)],
    [cborInt(-3), cborBytes(ecY)],
  ]);
}

function rpIdHash(rpId = RP_ID): Buffer {
  return createHash("sha256").update(rpId, "utf8").digest();
}

function clientData(type: "webauthn.create" | "webauthn.get", challenge: string, origin = ORIGIN): string {
  return b64urlEncode(Buffer.from(JSON.stringify({ type, challenge, origin }), "utf8"));
}

/** ASN.1 DER, the format WebAuthn requires for ES256 (node's default). */
function signEs256(data: Buffer): Buffer {
  return sign("sha256", data, ecPrivateKey);
}

function registrationAuthData(credentialId: Buffer, rpHash = rpIdHash()): Buffer {
  const cose = coseKeyEs256();
  const out = Buffer.alloc(37 + 16 + 2 + credentialId.length + cose.length);
  rpHash.copy(out, 0);
  out[32] = 0x41; // UP + AT
  out.writeUInt32BE(0, 33);
  // aaguid: 16 zero bytes at 37..53
  out.writeUInt16BE(credentialId.length, 53);
  credentialId.copy(out, 55);
  cose.copy(out, 55 + credentialId.length);
  return out;
}

function attestationObject(fmt: "none" | "packed", authData: Buffer, clientDataBytes: Buffer): string {
  const attStmt =
    fmt === "none"
      ? cborMap([])
      : cborMap([
          [cborText("alg"), cborInt(-7)],
          [cborText("sig"), cborBytes(signEs256(Buffer.concat([authData, createHash("sha256").update(clientDataBytes).digest()])) )],
        ]);
  return b64urlEncode(
    cborMap([
      [cborText("fmt"), cborText(fmt)],
      [cborText("attStmt"), attStmt],
      [cborText("authData"), cborBytes(authData)],
    ]),
  );
}

function makeRegistrationResponse(
  challenge: string,
  credentialId: Buffer,
  fmt: "none" | "packed" = "none",
  origin = ORIGIN,
  rpHash = rpIdHash(),
): RegistrationResponseJson {
  const clientDataB64 = clientData("webauthn.create", challenge, origin);
  const authData = registrationAuthData(credentialId, rpHash);
  return {
    id: b64urlEncode(credentialId),
    rawId: b64urlEncode(credentialId),
    type: "public-key",
    response: {
      clientDataJSON: clientDataB64,
      attestationObject: attestationObject(fmt, authData, b64urlDecode(clientDataB64)),
    },
  };
}

function makeAssertionResponse(
  challenge: string,
  credentialId: Buffer,
  signCount: number,
  opts: { origin?: string; rpHash?: Buffer; tamperSignature?: boolean; userHandle?: string | null } = {},
): AuthenticationResponseJson {
  const clientDataB64 = clientData("webauthn.get", challenge, opts.origin ?? ORIGIN);
  const rpHash = opts.rpHash ?? rpIdHash();
  const authData = Buffer.alloc(37);
  rpHash.copy(authData, 0);
  authData[32] = 0x05; // UP + UV
  authData.writeUInt32BE(signCount, 33);
  const signed = Buffer.concat([authData, createHash("sha256").update(b64urlDecode(clientDataB64)).digest()]);
  const signature = signEs256(signed);
  // The last byte belongs to the S value: still valid DER, wrong signature.
  if (opts.tamperSignature) signature[signature.length - 1] = (signature[signature.length - 1] as number) ^ 0x01;
  return {
    id: b64urlEncode(credentialId),
    rawId: b64urlEncode(credentialId),
    type: "public-key",
    response: {
      clientDataJSON: clientDataB64,
      authenticatorData: b64urlEncode(authData),
      signature: b64urlEncode(signature),
      userHandle: opts.userHandle ?? null,
    },
  };
}

/* ---------------- run ---------------- */

const stores = createMemoryStores();
const credentialId = randomBytes(32);

console.log("passkey tests (in-memory stores, real ES256 signatures)");

await check("registration fmt=none succeeds", async () => {
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  if (options.rp.id !== "localhost") throw new Error(`rp.id is ${options.rp.id}`);
  if (options.attestation !== "none") throw new Error("attestation is not none");
  if (!options.pubKeyCredParams.some((p) => p.alg === -7)) throw new Error("ES256 missing");
  const result = await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, credentialId), HOST, stores);
  if (result.credentialId !== b64urlEncode(credentialId)) throw new Error("credential id mismatch");
});

await check("registration shows the display name, not the raw identity id", async () => {
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  if (options.user.name !== "Dev") throw new Error(`user.name is ${options.user.name}`);
  if (options.user.name === IDENTITY.toLowerCase()) throw new Error("user.name leaks the raw identity id");
  if (b64urlDecode(options.user.id).toString("utf8") !== IDENTITY.toLowerCase()) {
    throw new Error("user.id no longer binds the identity");
  }
});

/* N5 (2026-12-20 audit): register-options used to fall back to the
 * raw identity id for a Google-only session (no wallet address, so
 * `maskAddress(...) ?? identityKey` resolved to the 41-char
 * `identity_…` id). The fallback must resolve to the friendly
 * default instead; the masked wallet address must still win for
 * wallet sessions, and an explicit displayName must still win over
 * both. */
const GOOGLE_IDENTITY = "identity_00000000-0000-4000-8000-000000000002";

await check("N5: Google-only session (no wallet) gets the friendly default, never the raw identity id", async () => {
  for (const address of [null, undefined] as const) {
    const resolved = resolveRegisterDisplayName(undefined, address);
    if (resolved !== PASSKEY_DEFAULT_DISPLAY_NAME) throw new Error(`resolved name is ${resolved}`);
    if (resolved.startsWith("identity_")) throw new Error("resolved name leaks the raw identity id");
  }
  const options = await registrationOptions(GOOGLE_IDENTITY, resolveRegisterDisplayName(undefined, null), HOST, stores);
  const userName = options.user.name;
  if (userName !== "Spiral ID member") throw new Error(`user.name is ${userName}`);
  if (userName.startsWith("identity_")) throw new Error("user.name leaks the raw identity id");
  if (b64urlDecode(options.user.id).toString("utf8") !== GOOGLE_IDENTITY.toLowerCase()) {
    throw new Error("user.id no longer binds the identity");
  }
});

await check("N5: wallet session still shows the masked address", async () => {
  const resolved = resolveRegisterDisplayName(undefined, IDENTITY);
  if (resolved !== "0x1234…5678") throw new Error(`resolved name is ${resolved}`);
  const options = await registrationOptions(IDENTITY, resolved, HOST, stores);
  if (options.user.name !== "0x1234…5678") throw new Error(`user.name is ${options.user.name}`);
});

await check("N5: explicit displayName still wins over the masked address", async () => {
  const resolved = resolveRegisterDisplayName("Dev", IDENTITY);
  if (resolved !== "Dev") throw new Error(`resolved name is ${resolved}`);
});

/* OBS-C5 (2026-12-20 audit): the display name reaches the device
 * picker verbatim (`user.name`), so it must be trimmed and free of
 * control characters. A blank-after-trim or control-char name falls
 * back to the masked wallet / friendly default instead of reaching
 * the picker; the shared schema rejects it at the route. */
await check("OBS-C5: displayName is trimmed and control chars fall back", async () => {
  if (resolveRegisterDisplayName("  Dev  ", IDENTITY) !== "Dev") {
    throw new Error("explicit name was not trimmed");
  }
  if (resolveRegisterDisplayName("a\u0001b", IDENTITY) !== "0x1234…5678") {
    throw new Error("control-char name did not fall back to the masked wallet");
  }
  if (resolveRegisterDisplayName("   ", null) !== PASSKEY_DEFAULT_DISPLAY_NAME) {
    throw new Error("blank name did not fall back to the friendly default");
  }
});

await check("OBS-C5: schema trims and rejects control chars in displayName", async () => {
  const trimmed = passkeyDisplayNameBodySchema.safeParse({ displayName: "  Dev  " });
  if (!trimmed.success || trimmed.data.displayName !== "Dev") {
    throw new Error("schema did not trim the display name");
  }
  if (passkeyDisplayNameBodySchema.safeParse({ displayName: "a\u0007b" }).success) {
    throw new Error("schema accepted a control character");
  }
  if (passkeyDisplayNameBodySchema.safeParse({ displayName: "   " }).success) {
    throw new Error("schema accepted a blank display name");
  }
  if (!passkeyDisplayNameBodySchema.safeParse({}).success) {
    throw new Error("schema rejected an empty body (default must apply)");
  }
});

await check("registration fmt=packed self-attestation succeeds", async () => {
  const credId = randomBytes(32);
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  const result = await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, credId, "packed"), HOST, stores);
  if (result.credentialId !== b64urlEncode(credId)) throw new Error("credential id mismatch");
});

await check("registration fmt=packed with bad sig is rejected", async () => {
  const credId = randomBytes(32);
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  const response = makeRegistrationResponse(options.challenge, credId, "packed");
  // Corrupt the attestation signature by rebuilding with a wrong sig:
  const clientDataB64 = clientData("webauthn.create", options.challenge);
  const authData = registrationAuthData(credId);
  const badSig = sign("sha256", Buffer.from("something else"), ecPrivateKey);
  const attObj = b64urlEncode(
    cborMap([
      [cborText("fmt"), cborText("packed")],
      [cborText("attStmt"), cborMap([[cborText("alg"), cborInt(-7)], [cborText("sig"), cborBytes(badSig)]])],
      [cborText("authData"), cborBytes(authData)],
    ]),
  );
  void clientDataB64;
  response.response.attestationObject = attObj;
  await expectCode("  (packed bad sig)", "BAD_ATTESTATION", () =>
    verifyRegistration(IDENTITY, options.challenge, response, HOST, stores),
  );
});

await expectCode("registration rejects wrong challenge", "CHALLENGE_INVALID", async () => {
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  await verifyRegistration(IDENTITY, b64urlEncode(randomBytes(32)), makeRegistrationResponse(options.challenge, randomBytes(32)), HOST, stores);
});

await expectCode("registration rejects wrong origin", "BAD_ORIGIN", async () => {
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, randomBytes(32), "none", "https://evil.example.com"), HOST, stores);
});

await expectCode("registration rejects wrong rpIdHash", "RP_ID_MISMATCH", async () => {
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, randomBytes(32), "none", ORIGIN, rpIdHash("evil.example.com")), HOST, stores);
});

await expectCode("registration rejects reused challenge", "CHALLENGE_INVALID", async () => {
  const options = await registrationOptions(IDENTITY, "Dev", HOST, stores);
  const credId = randomBytes(32);
  await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, credId), HOST, stores);
  await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, randomBytes(32)), HOST, stores);
});

await expectCode("registration rejects expired challenge", "CHALLENGE_INVALID", async () => {
  const { challenge } = await stores.challenges.create(IDENTITY.toLowerCase(), "registration", -1000);
  await verifyRegistration(IDENTITY, challenge, makeRegistrationResponse(challenge, randomBytes(32)), HOST, stores);
});

await check("authentication succeeds and returns the identity", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  if (options.allowCredentials.length === 0) throw new Error("allowCredentials empty for known identity");
  const result = await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 1), HOST, IDENTITY, stores);
  if (result.identityId !== IDENTITY.toLowerCase()) throw new Error(`identity is ${result.identityId}`);
});

await check("discoverable authentication (no identity hint) succeeds", async () => {
  const options = await authenticationOptions(null, HOST, stores);
  if (options.allowCredentials.length !== 0) throw new Error("discoverable options should have empty allowCredentials");
  const userHandle = b64urlEncode(Buffer.from(IDENTITY.toLowerCase(), "utf8"));
  const result = await verifyAuthentication(
    options.challenge,
    makeAssertionResponse(options.challenge, credentialId, 2, { userHandle }),
    HOST,
    null,
    stores,
  );
  if (result.identityId !== IDENTITY.toLowerCase()) throw new Error("discoverable identity mismatch");
});

await expectCode("authentication rejects wrong challenge", "CHALLENGE_INVALID", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(b64urlEncode(randomBytes(32)), makeAssertionResponse(options.challenge, credentialId, 3), HOST, IDENTITY, stores);
});

await expectCode("authentication rejects wrong origin", "BAD_ORIGIN", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 3, { origin: "https://evil.example.com" }), HOST, IDENTITY, stores);
});

await expectCode("authentication rejects wrong rpIdHash", "RP_ID_MISMATCH", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 3, { rpHash: rpIdHash("evil.example.com") }), HOST, IDENTITY, stores);
});

await expectCode("authentication rejects tampered signature", "BAD_SIGNATURE", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 3, { tamperSignature: true }), HOST, IDENTITY, stores);
});

await expectCode("authentication rejects reused challenge", "CHALLENGE_INVALID", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 3), HOST, IDENTITY, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 4), HOST, IDENTITY, stores);
});

await expectCode("authentication rejects replayed counter", "COUNTER_REPLAY", async () => {
  // Stored counter is now 3 (from the reused-challenge test's first
  // successful assertion). Replaying counter 3 must fail.
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credentialId, 3), HOST, IDENTITY, stores);
});

await expectCode("authentication rejects unknown credential", "UNKNOWN_CREDENTIAL", async () => {
  const options = await authenticationOptions(IDENTITY, HOST, stores);
  await verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, randomBytes(32), 1), HOST, IDENTITY, stores);
});

await check("list masks the credential id and exposes no full id (P2-9)", async () => {
  const listed = await listPasskeys(IDENTITY, stores);
  if (listed.length < 2) throw new Error(`expected >= 2 passkeys, got ${listed.length}`);
  if (listed.some((row) => !row.id.includes("…"))) throw new Error("masked id missing ellipsis");
  // The full credential id must not appear anywhere in the response.
  if (listed.some((row) => "credentialId" in row)) throw new Error("list exposes a credentialId field");
  const fullId = b64urlEncode(credentialId);
  if (JSON.stringify(listed).includes(fullId)) throw new Error("list exposes the full credential id");
});

await check("delete removes a passkey by its masked id (wallet sign-in remains)", async () => {
  const listed = await listPasskeys(IDENTITY, stores);
  const target = listed[listed.length - 1];
  if (!target) throw new Error("nothing to delete");
  const result = await deletePasskey(IDENTITY, target.id, stores);
  if (!result.deleted) throw new Error("delete returned false");
  const after = await listPasskeys(IDENTITY, stores);
  if (after.some((row) => row.id === target.id)) throw new Error("passkey still listed");
});

await expectCode("delete refuses another identity's passkey", "NOT_FOUND", async () => {
  const listed = await listPasskeys(IDENTITY, stores);
  const target = listed[0];
  if (!target) throw new Error("nothing to test");
  await deletePasskey("0x0000000000000000000000000000000000000000", target.id, stores);
});

await expectCode("delete refuses an unknown masked id", "NOT_FOUND", async () => {
  await deletePasskey(IDENTITY, "AAAAAA…AAAA", stores);
});

/* Wallet-less signup (P0 2026-12-18): a fresh identity_ id — the kind
 * signup-options mints — must round-trip registration + login exactly
 * like a wallet address did, and a signup challenge must be bound to
 * its own identity. */
const SIGNUP_IDENTITY = "identity_00000000-0000-4000-8000-000000000001";
let signupCredentialId: Buffer | null = null;

await check("signup: fresh identity registers a passkey", async () => {
  const options = await registrationOptions(SIGNUP_IDENTITY, "Spiral ID member", HOST, stores);
  if (options.user.id !== b64urlEncode(Buffer.from(SIGNUP_IDENTITY, "utf8"))) {
    throw new Error("user id is not the fresh identity id");
  }
  const credId = randomBytes(32);
  const result = await verifyRegistration(
    SIGNUP_IDENTITY,
    options.challenge,
    makeRegistrationResponse(options.challenge, credId),
    HOST,
    stores,
  );
  signupCredentialId = credId;
  if (result.credentialId !== b64urlEncode(credId)) throw new Error("credential id mismatch");
});

await check("signup: fresh identity signs in with its passkey", async () => {
  if (!signupCredentialId) throw new Error("no signup credential");
  const options = await authenticationOptions(SIGNUP_IDENTITY, HOST, stores);
  const verified = await verifyAuthentication(
    options.challenge,
    makeAssertionResponse(options.challenge, signupCredentialId, 1),
    HOST,
    SIGNUP_IDENTITY,
    stores,
  );
  if (verified.identityId !== SIGNUP_IDENTITY.toLowerCase()) {
    throw new Error(`login resolved to ${verified.identityId}`);
  }
});

await expectCode("signup: challenge bound to another identity is rejected", "CHALLENGE_MISMATCH", async () => {
  const options = await registrationOptions(SIGNUP_IDENTITY, "Spiral ID member", HOST, stores);
  await verifyRegistration(
    IDENTITY,
    options.challenge,
    makeRegistrationResponse(options.challenge, randomBytes(32)),
    HOST,
    stores,
  );
});

await expectCode("authentication rejects a raw R||S signature", "BAD_SIGNATURE", async () => {
  const options = await authenticationOptions(SIGNUP_IDENTITY, HOST, stores);
  const response = makeAssertionResponse(options.challenge, signupCredentialId as Buffer, 2);
  const signed = Buffer.concat([
    b64urlDecode(response.response.authenticatorData),
    createHash("sha256").update(b64urlDecode(response.response.clientDataJSON)).digest(),
  ]);
  response.response.signature = b64urlEncode(sign("sha256", signed, { key: ecPrivateKey, dsaEncoding: "ieee-p1363" }));
  await verifyAuthentication(options.challenge, response, HOST, SIGNUP_IDENTITY, stores);
});

/* Recorded from Google Chrome, so the suite checks what a browser
 * really sends and not only what this file's own signer produces. */
await check("a sign-up and sign-in recorded from Chrome both verify", async () => {
  const { registration, authentication } = chromeFixture;
  const recorded = createMemoryStores();
  const issued = new Map([
    [registration.challenge, registration.identityId],
    [authentication.challenge, null],
  ]);
  recorded.challenges.consume = async (challenge) =>
    issued.has(challenge) ? { ok: true, identityId: issued.get(challenge) ?? null } : { ok: false };
  await verifyRegistration(registration.identityId, registration.challenge, registration.response, HOST, recorded);
  const result = await verifyAuthentication(authentication.challenge, authentication.response, HOST, null, recorded);
  if (result.identityId !== registration.identityId) throw new Error(`identity is ${result.identityId}`);
});

/* A credential row can outlive its link. It must not sign in, be
 * listed, or make the device think it is still registered. */
{
  const unlinked = new Set<string>();
  const linkStores = createMemoryStores(unlinked);
  const credId = randomBytes(32);
  const register = async () => {
    const options = await registrationOptions(SIGNUP_IDENTITY, "Dev", HOST, linkStores);
    await verifyRegistration(SIGNUP_IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, credId), HOST, linkStores);
  };
  const signIn = async (count: number) => {
    const options = await authenticationOptions(null, HOST, linkStores);
    return verifyAuthentication(options.challenge, makeAssertionResponse(options.challenge, credId, count), HOST, null, linkStores);
  };
  await check("linked passkey signs in", async () => {
    await register();
    await signIn(1);
  });
  unlinked.add(b64urlEncode(credId));
  await expectCode("unlinked passkey is refused although its row still exists", "UNKNOWN_CREDENTIAL", async () => {
    if (!(await linkStores.passkeys.get(b64urlEncode(credId)))) throw new Error("the row should still exist");
    await signIn(2);
  });
  await check("unlinked passkey is not listed or excluded from registration", async () => {
    if ((await listPasskeys(SIGNUP_IDENTITY, linkStores)).length !== 0) throw new Error("still listed");
    const options = await registrationOptions(SIGNUP_IDENTITY, "Dev", HOST, linkStores);
    if (options.excludeCredentials.length !== 0) throw new Error("still excluded");
  });
  await check("a passkey stored under a wallet address needs no link", async () => {
    const wallet = createMemoryStores(new Set([b64urlEncode(credId)]));
    const options = await registrationOptions(IDENTITY, "Dev", HOST, wallet);
    await verifyRegistration(IDENTITY, options.challenge, makeRegistrationResponse(options.challenge, credId), HOST, wallet);
    const login = await authenticationOptions(null, HOST, wallet);
    await verifyAuthentication(login.challenge, makeAssertionResponse(login.challenge, credId, 1), HOST, null, wallet);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
