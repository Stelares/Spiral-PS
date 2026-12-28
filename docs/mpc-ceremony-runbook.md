# Spiral ID — Groth16 multi-party ceremony runbook

**Date:** 2026-12-27 · **Status:** procedure only — **no ceremony has been run.**
**Decision basis:** `docs/decision-mpc-vs-plonk.md` (recommends Option A:
Groth16 multi-party ceremony, 3–5 contributors, 3–5 weeks from Dev's
decision). **Procedure basis:** `scripts/zk-ceremony-mpc.md` §§2–5 and
`ZK-DESIGN.md` §5. **Do not execute any step in this document without
Dev's explicit decision to hold the ceremony** (contributors named,
coordinator named, date window set). Nothing in this file generates
keys or runs a setup.

**What changes, and what does not.** The circuit
(`circuits/spiral-human.circom`, Circom 2.2.2, bn128, Powers of Tau
power 12), the R1CS, browser proving, and the server verifier
(`lib/zk.ts`) stay exactly as they are. The only code change is the
artifact swap + `ZK_ARTIFACT_VERSION` 1 → 2 in `lib/zk-prove.ts`.
Today the setup is single-operator local (`scripts/zk-setup.ts`,
one contribution); after this ceremony it is multi-party, and the
security claim becomes: the setup holds if **any one** contributor
honestly discarded their randomness.

---

## 1. Roles

| Role | Who | What they do | What they must NOT do |
|---|---|---|---|
| **Coordinator** | Named by Dev (one person). Operator, not a trusted party. | Schedules the sequence, moves files between contributors, runs `verify` after every step, assembles and publishes the transcript, performs the artifact swap + version bump, announces the vkey change. | Contribute randomness in either phase — **or**, if they do, they count as one contributor among N and the ceremony still needs the other independent contributors. |
| **Contributor** (3–5) | Named by Dev. Suggested mix: Dev + 2–4 independent people — a community operator, an integrator, an auditor, or a trusted third party. | On their own machine, add their own randomness to the phase-1 file and then to the phase-2 file, verify their output, publish their hash + name + entropy string before handing on. | Share infrastructure with another contributor. Two contributors on one machine count as **one** contributor. |
| **Verifier** (anyone) | Public. | Re-run every `verify` command against the published files; check the served vkey against the transcript. | — |
| **Dev** (owner) | Decides, announces. | Names contributors + coordinator, sets the date window, approves the deploy, announces the vkey change. | — |

**Independence rule.** Each contributor uses their own hardware, their
own OS install, their own network. No shared VM, no shared account, no
shared machine with another contributor. Nobody who shares
infrastructure with another contributor counts as independent.

**No funds move.** Contributing is a few commands on your own machine.
There is no payment, no token, no wallet interaction, no transaction
to sign, and no deposit. Nobody sends or receives money at any step.

## 2. Timeline (3–5 weeks from Dev's decision)

| Step | Owner | Time |
|---|---|---|
| 0. **Dev decides:** names 3–5 contributors, names coordinator, sets date window | Dev | Day 0 |
| 1. Contributors confirm the checklist (Appendix C): independent machine, pinned toolchain verified, fresh randomness source | Each contributor | Week 1 |
| 2. Coordinator: `snarkjs powersoftau new bn128 12 pot12_0000.ptau`, publishes hash | Coordinator | Week 1–2 |
| 3. Phase 1, sequential: each contributor runs `powersoftau contribute` + `powersoftau verify` on their own machine, publishes output hash + entropy string before handing on | Contributors | 1–2 days |
| 4. Coordinator: `powersoftau prepare phase2` → `pot12_final.ptau`; `groth16 setup` on `circuits/build/spiral-human.r1cs` → `spiral-human_0000.zkey` | Coordinator | Same day |
| 5. Phase 2, sequential: each contributor runs `zkey contribute` + `zkey verify`, publishes hash + entropy string before handing on | Contributors | 1–2 days |
| 6. Coordinator: `zkey export verificationkey` → `lib/zk-vkey.json`; assembles transcript (§5) and publishes it in the repo | Coordinator | Same day |
| 7. Ship: bump `ZK_ARTIFACT_VERSION` 1 → 2; replace `public/zk/spiral-human.wasm` + `.zkey`, re-split chunks (`scripts/split-zk-artifacts.py`), update `public/zk/chunks/manifest.json` via `scripts/assemble-zk.ts`; replace `lib/zk-vkey.json` + `circuits/build/` outputs; archive ceremony-v1 | Coordinator + ID | 1 day |
| 8. Verify: `bun scripts/test-zk.ts` (15 checks) + `bun scripts/zk-check-artifacts.ts` locally; deploy; confirm `/.well-known/zk-vkey.json` equals the ceremony vkey; one browser proof verified offline with snarkjs | ID | Deploy day |
| 9. Announce: update `ZK-DESIGN.md` §5, `circuits/README.md` §1, `/trust` + `/docs` wording — "single-operator local ceremony" becomes "multi-party ceremony, N contributors, transcript <link>"; publish vkey + transcript before or with the deploy | ID + Dev | With deploy |

The ceremony itself is ~2–4 days of wall-clock if contributors
respond same-day; the rest is scheduling, review, and the deploy
window. It is sequential — one contributor at a time — not one
sitting.

## 3. Coordinator steps (exact)

All commands run from the repo root unless noted. File naming
convention: `pot12_000i.ptau` (phase 1, i = contribution index),
`spiral-human_000i.zkey` (phase 2). N = number of contributors.

### 3.1 Before phase 1

```sh
# Fresh Powers of Tau, power 12, bn128. Publish the SHA-256 immediately.
snarkjs powersoftau new bn128 12 pot12_0000.ptau
sha256sum pot12_0000.ptau
```

Publish `pot12_0000.ptau`'s hash in the transcript channel before
sending the file to contributor 1. Send the file to contributor 1
over a channel they trust (see §6 on file transfer).

### 3.2 Between contributors (both phases)

After each contribution, before passing the file on:

1. Receive the contributor's output file.
2. Receive the contributor's published row: output SHA-256, `--name`,
   `-e` entropy string, timestamp, full `verify` output.
3. Run the phase's `verify` command yourself (§4). **Do not pass on
   a file you have not verified.**
4. Record the row in the transcript draft (§5).
5. Send the verified file to the next contributor.

### 3.3 Between the phases

```sh
# After the last phase-1 contribution (pot12_000N.ptau):
snarkjs powersoftau prepare phase2 pot12_000N.ptau pot12_final.ptau
sha256sum pot12_final.ptau

# Circuit-specific setup on the existing R1CS (do NOT recompile the circuit):
snarkjs groth16 setup circuits/build/spiral-human.r1cs \
  pot12_final.ptau spiral-human_0000.zkey
sha256sum spiral-human_0000.zkey
```

Publish both hashes before phase 2 starts. The phase-1 output
(`pot12_final.ptau`) is reusable for other circuits at the same
power; the phase-2 zkey is specific to `spiral-human.circom`.

### 3.4 After phase 2

```sh
snarkjs zkey export verificationkey spiral-human_000N.zkey lib/zk-vkey.json
sha256sum spiral-human_000N.zkey
# Vkey equality is parsed-JSON equality, NEVER byte SHA: snarkjs
# writes the vkey with its own whitespace and key order, so the byte
# SHA of lib/zk-vkey.json changes on every export even when the vkey
# is identical (the live vkey and the repo vkey are parsed-JSON
# equal with different byte SHAs — verified 2026-12-28). The .zkey
# above is binary, so its SHA-256 is a real fingerprint; the vkey
# is JSON, so compare the parsed objects:
node -e "const fs=require('fs');const a=JSON.parse(fs.readFileSync('./lib/zk-vkey.json','utf8'));const b=JSON.parse(fs.readFileSync('./vkey-to-check.json','utf8'));const eq=JSON.stringify(a)===JSON.stringify(b);console.log(eq?'VKEY MATCH (parsed JSON)':'VKEY MISMATCH');process.exit(eq?0:1)"
# Optional, for the archive:
snarkjs zkey export bellman spiral-human_000N.zkey circuits/archive/ceremony-v2/spiral-human_000N.bellman
```

Assemble the transcript (§5), publish it in the repo, and hand the
package to step 7 (shipping). Shipping is a deployment event, not a
file swap — see §7.

## 4. Contribution flow (what each contributor does)

Each contributor does this **twice**: once in phase 1 (Powers of
Tau), once in phase 2 (zkey). The two phases use different commands
but the same discipline.

### 4.1 Before contributing

- [ ] Independent machine: your own hardware, your own OS install,
      no shared VM, no shared account with another contributor.
- [ ] Pinned toolchain verified (Appendix C): Circom 2.2.2,
      snarkjs 0.8.0, circomlib 2.0.5. A different version
      invalidates comparability.
- [ ] Received the previous file over a channel you trust, and
      **verified its hash against the hash the previous contributor
      published**. Do not contribute on top of an unverified file.
- [ ] Fresh randomness source available (OS CSPRNG; snarkjs reads
      it directly). Do not reuse randomness, seeds, or entropy
      strings from any other ceremony, test, or contributor.
- [ ] Generate your public entropy string from a local random
      source: `openssl rand -hex 32`. This is *additional* entropy
      on top of snarkjs's own randomness, not a replacement for it.
      You will publish this string — it is public by design.

### 4.2 Phase 1 — contribute

```sh
# i = your index (0-based input file), output is the next index.
snarkjs powersoftau contribute pot12_000i.ptau pot12_000{i+1}.ptau \
  --name="contributor-<your-handle>-<n>" -e="<your entropy string>"

# Verify YOUR output before handing it on:
snarkjs powersoftau verify pot12_000{i+1}.ptau
sha256sum pot12_000{i+1}.ptau
```

### 4.3 Phase 2 — contribute

```sh
snarkjs zkey contribute spiral-human_000{i}.zkey spiral-human_000{i+1}.zkey \
  --name="contributor-<your-handle>-<n>" -e="<your entropy string>"

# Verify YOUR output before handing it on:
snarkjs zkey verify circuits/build/spiral-human.r1cs \
  pot12_final.ptau spiral-human_000{i+1}.zkey
sha256sum spiral-human_000{i+1}.zkey
```

### 4.4 During and after

- [ ] Ran the `contribute` command yourself, on your own machine,
      in a terminal you control. Nobody else typed the command or
      had access to the machine while it ran.
- [ ] Supplied your own `--name` and `-e` entropy string; recorded
      both in the transcript.
- [ ] Did **not** copy, upload, or back up any intermediate file
      that could contain your randomness. snarkjs discards the toxic
      waste after the contribution; your job is to not preserve it
      anywhere else — no shell history with secrets, no screenshots
      of the terminal, no disk image of the machine taken
      mid-ceremony.
- [ ] Published the SHA-256 of your output file plus your name,
      entropy string, timestamp, and the **full** verification
      output — before handing the file on.
- [ ] Destroyed your local copy of the *input* file if it was
      passed to you privately (the coordinator keeps the canonical
      chain; contributors keep only their published hashes, not the
      files).
- [ ] Confirmed in the transcript that the next contributor
      verified *your* output before building on it.

## 5. Transcript publication

The transcript is published in the repo (e.g.
`circuits/archive/ceremony-v2/TRANSCRIPT.md`) and linked from
`/transparency` or `/docs`, plus the final vkey hash. It contains:

- Ordered list of contributors (handle + public identity link),
  one row per contribution: input hash, output hash, `--name`,
  `-e` entropy string, timestamp, and the **full** `verify` output
  (not a summary).
- The coordinator's `powersoftau new`, `prepare phase2`, and
  `groth16 setup` commands with their hashes.
- The final `zkey export verificationkey` output hash and the
  published vkey.
- The archive location of every file (wasm, zkey, vkey, ptau
  files), so anyone can re-run every `verify` command against the
  published files and get the same result.

Anyone must be able to re-run every `verify` against the published
files. A transcript that cannot be re-verified is not a transcript —
it is a claim.

**Third-party reproduction** (no ceremony needed): rebuild the
circuit from source (`circuits/README.md` §3, without re-running
the ceremony), then run `bun scripts/test-zk.ts` (proves with the
shipped zkey, verifies with the shipped vkey) and
`bun scripts/zk-check-artifacts.ts` (manifest hashes + vkey exported
from the shipped zkey matches `lib/zk-vkey.json`). If the vkey in
the transcript matches the vkey served at
`/.well-known/zk-vkey.json`, the served setup is the ceremony's
setup. "Matches" means parsed-JSON equality (same keys and values),
never byte equality: the served file and the repo file may carry
different whitespace and therefore different byte SHAs — see §3.4.

## 6. File transfer between contributors

- Transfer the current file directly to the next contributor (or
  via the coordinator) over a channel both sides trust. The file
  itself is **not secret** — the proving key is public by design —
  but its hash is the trust anchor: the receiver must check the
  SHA-256 against the hash the previous contributor published
  before contributing on top of it.
- Never transfer a file whose hash was not published first. Never
  contribute on top of a file whose hash does not match the
  published one — stop and tell the coordinator.
- Do not use a shared drive, shared account, or shared machine as
  the transfer point between two contributors; that would break
  the independence rule.

## 7. Shipping the ceremony (deployment event)

1. **Bump `ZK_ARTIFACT_VERSION`** in `lib/zk-prove.ts` (1 → 2).
   The wasm/zkey URLs carry `?v=N` and are served immutable for a
   year; without the bump, browsers and the service worker keep
   proving with the old ceremony and verification against the new
   vkey fails. This is the single most common way to break ZK
   after a re-setup.
2. Replace `public/zk/spiral-human.wasm` + `.zkey`, re-split the
   chunks (`scripts/split-zk-artifacts.py`), and update
   `public/zk/chunks/manifest.json` via `scripts/assemble-zk.ts`
   (it verifies hashes; a mismatch fails the build).
3. Replace `lib/zk-vkey.json` and `circuits/build/*.zkey` /
   `*.ptau` with the ceremony outputs. Keep the old files — do not
   overwrite them in place without a copy.
4. Run `bun scripts/test-zk.ts` (15 checks) and
   `bun scripts/zk-check-artifacts.ts` locally, then verify in
   production: fetch `/.well-known/zk-vkey.json` and confirm it
   equals the ceremony vkey (parsed-JSON equality, not byte SHA —
   see §3.4); prove once in the browser and verify the proof
   offline with snarkjs.
5. Update `ZK-DESIGN.md` §5 (setup record), `circuits/README.md`
   §1 (artifact table + sizes), and the `/trust` + `/docs` wording:
   the setup stops being "single-operator local ceremony" and
   becomes "multi-party ceremony, N contributors, transcript
   <link>".

## 8. Key rotation / lifecycle

- **No scheduled rotation.** The ceremony is re-run only if
  (a) compromise is suspected, (b) the circuit changes (phase 2
  must be redone; phase 1 can be reused), or (c) a second circuit
  forces the PLONK question open again (`docs/decision-mpc-vs-plonk.md`).
- **Versioned archive, never delete.** Every ceremony gets its own
  directory — e.g. `circuits/archive/ceremony-v1/` (current
  single-operator artifacts), `ceremony-v2/` (this MPC ceremony) —
  holding wasm, zkey, vkey, ptau files, and transcript. Old proofs
  cannot be re-verified after a rollback decision without the old
  vkey, and old commitments are bound to the ceremony they were
  registered under.
- **Never reuse a version number.** `ZK_ARTIFACT_VERSION` only ever
  goes up; artifacts are served immutable for a year and `?v=N` is
  the cache-buster.

## 9. Verification of the final artifact

Before the deploy is announced, all of these must pass:

- [ ] `bun scripts/test-zk.ts` — 15 checks, all green.
- [ ] `bun scripts/zk-check-artifacts.ts` — manifest hashes match;
      vkey exported from the shipped zkey matches `lib/zk-vkey.json`.
- [ ] Production: `/.well-known/zk-vkey.json` equals the ceremony
      vkey from the transcript.
- [ ] One browser proof (prove in the browser, verify offline with
      snarkjs) against the new artifacts.
- [ ] Transcript published in the repo and linked from
      `/transparency` or `/docs`, with the final vkey hash.
- [ ] `ZK-DESIGN.md` §5, `circuits/README.md` §1, `/trust` +
      `/docs` wording updated.

## 10. Abort / rollback rules

### Abort (during the ceremony)

- **Any `verify` failure:** stop. The chain is broken at that
  step. Discard that output, redo the contribution from the last
  good file. Never "fix" a bad file by editing it.
- **Hash mismatch on receipt:** stop. Do not contribute on top of
  the file. Tell the coordinator; the previous contributor
  re-sends or re-does their contribution from the last good file.
- **A contributor becomes unavailable mid-ceremony:** the
  coordinator may skip them (fewer contributors, still valid —
  minimum 3 total) or replace them with a new independent
  contributor. Record the change in the transcript with the reason.
  Never rush a contributor into running the command on someone
  else's machine — that would void their independence.
- **A contributor's randomness is suspected leaked or preserved
  (e.g. intermediate file uploaded, machine imaged):** discard
  that contribution and redo it from the last good file. If the
  leak is discovered after the ceremony shipped, treat it as a
  compromise (§8) and re-run the ceremony.
- **Wrong toolchain version discovered:** discard every
  contribution made with it and redo from the last good file made
  with the pinned toolchain.

### Rollback (after shipping)

- Rollback = restore the previous ceremony's artifacts (wasm,
  zkey, vkey), **bump `ZK_ARTIFACT_VERSION` again** (never reuse a
  version number — a reused `?v=N` can serve the wrong ceremony
  from cache), and re-run the tests (§9).
- A rollback is itself a ceremony change and gets its own
  transcript entry, with the reason.
- **Never purge recorded nullifiers on rollback** — replay
  protection must survive a ceremony change. Proofs already
  presented and nullifiers already recorded stay recorded.
- Expiry bounds the damage: commitments live 30 days
  (`ZK_COMMITMENT_TTL_DAYS` in `lib/zk.ts`), so a bad ceremony
  ages out of the live commitment set within a month.
- **Announce every vkey change publicly before or with the
  deploy** — a silent vkey swap looks exactly like a compromise.
  Publish the new vkey, the transcript, and the reason before or
  with the deploy, never after.

## 11. Out of scope

Discord accepting ZK proofs (Phase 2, not implemented), Merkle-tree
membership (Phase 3), on-chain activity inside the circuit
(Phase 4). None of those change this ceremony. Revisit PLONK only
when a second circuit is actually planned, with its circuit list in
hand.

---

## Appendix A — Contributor invitation drafts

Ready to paste into Discord DM, email, or any channel. Replace the
`[bracketed]` fields. No funds move at any step — say so in the
message.

### A.1 Short DM (Discord / Telegram)

> Hi [name] — I'm running a multi-party trusted-setup ceremony for
> Spiral ID's zero-knowledge proof system, and I'd like you to be
> one of the contributors.
>
> What it is: our proof-of-humanity circuit (Groth16) needs a
> trusted setup. Right now it was set up by one person — me. A
> ceremony replaces that with 3–5 independent contributors, each
> adding their own randomness on their own machine. The setup is
> secure if even one contributor honestly discards their
> randomness.
>
> What I'd ask of you: run two short commands on your own computer
> (one for each phase), verify the output, and publish the hash.
> About 30–60 minutes of your time, split across two short
> sessions a day or two apart, sometime in [date window]. You'll
> need Node 22 + snarkjs 0.8.0 installed — I'll send exact
> commands.
>
> No money moves anywhere: no wallet, no transaction, no payment.
> Your contribution is public by design — your handle, the hash of
> your output, and the entropy string you choose will be listed in
> the published transcript.
>
> Interested? If yes, I'll send the checklist and the schedule.

### A.2 Email

**Subject:** Invitation: contributor for Spiral ID's ZK trusted-setup ceremony

> Hi [name],
>
> I'm Dev, founder of Spiral ID (https://www.spiralid.com) —
> proof of humanity with no document and no biometrics, built on a
> Groth16 zero-knowledge circuit.
>
> I'm holding a multi-party trusted-setup ceremony for that circuit
> and inviting you to be one of 3–5 contributors. Today the setup
> was done by a single operator; the ceremony removes that single
> point of trust. The setup is secure if any one contributor
> honestly discards their randomness, so each contributor's
> independence is the whole point.
>
> **What you would do**
> - On your own machine, with your own OS install, run two short
>   commands (one per phase, a day or two apart) using the pinned
>   toolchain: Circom 2.2.2, snarkjs 0.8.0, circomlib 2.0.5.
> - Verify your output with the matching `verify` command and
>   publish the SHA-256 hash, your name, and the entropy string
>   you chose, before handing the file on.
> - Never copy, upload, or back up any intermediate file — the
>   randomness must exist only in the running command.
>
> **Time:** roughly 30–60 minutes total, split across two short
> sessions, within [date window]. The ceremony is sequential, so
> your turn is a specific slot, not a meeting.
>
> **What it is not:** there is no payment, no token, no wallet
> interaction, and no transaction to sign. No funds move at any
> step. Your contribution is public by design: your handle (with a
> link to a public identity of your choice), the hash of your
> output, and your entropy string will appear in the published
> transcript, in our repo and linked from our transparency page.
>
> **Requirements:** your own hardware and OS install (not shared
> with any other contributor), Node 22.x, and the ability to run
> the pinned snarkjs commands. I'll send the exact checklist and
> commands when you confirm.
>
> If you're in, reply here and I'll send the schedule. If the dates
> don't work, no problem — just let me know.
>
> Thanks,
> Dev — Spiral ID (https://www.spiralid.com)

### A.3 Follow-up / confirmation (after they say yes)

> Great, thank you. Here's what happens next:
>
> 1. I'll send you the contributor checklist (machine, toolchain,
>    randomness) — please confirm each item.
> 2. On [date], I'll send you the phase-1 file + its published
>    hash. Check the hash, run the contribute + verify commands
>    (I'll paste the exact commands), and publish your output hash
>    + name + entropy string here before sending the file on.
> 3. A day or two later, same thing for phase 2.
>
> Your slot is [date/time window]. If anything slips, tell me as
> soon as you can — the ceremony waits for contributors, it never
> rushes one.
>
> One rule above all: run the commands yourself, on your own
> machine, and don't keep any copy of the intermediate files.

---

## Appendix B — Coordinator announcement draft (publish with the deploy)

> **Spiral ID's ZK setup is now multi-party.**
>
> Our Groth16 trusted setup was previously done by a single
> operator. It has now been replaced by a multi-party ceremony
> with [N] independent contributors: [handles with links].
>
> The verification key changed as a result. The new vkey is
> published at https://www.spiralid.com/.well-known/zk-vkey.json
> and the full ceremony transcript — every contribution hash,
> entropy string, and verification output — is published at
> [transcript link].
>
> Nothing else changed: same circuit, same proof format, same
> verifier. If you verify proofs offline, update to the new vkey.

---

## Appendix C — Tooling / commands checklist

### C.1 What each contributor needs

| Requirement | Detail |
|---|---|
| Machine | Own hardware, own OS install. No shared VM, no shared account with another contributor. |
| OS | macOS, Linux, or Windows with WSL2. Any OS snarkjs runs on. |
| Node.js | **22.x** (repo `engines` pin). Check: `node --version` |
| Bun | Installed (repo scripts use `bun`). Check: `bun --version` |
| snarkjs | **0.8.0** — `package.json` (`"snarkjs": "^0.8.0"`). Check: `npx snarkjs --version` or `bunx snarkjs --version` |
| Circom | **2.2.2** binary (external; not on PATH by default — pass as `CIRCOM_BIN`). Contributors only need it if they rebuild the circuit to check the R1CS; the ceremony itself needs snarkjs only. Check: `circom --version` |
| circomlib | **2.0.5** (circuit templates). Only needed for a rebuild, same as Circom. |
| Hash tool | `sha256sum` (Linux) or `shasum -a 256` (macOS). |
| Entropy source | `openssl rand -hex 32` (or any local CSPRNG). |

### C.2 Verify your toolchain (run before your turn)

```sh
node --version        # expect v22.x
bun --version
npx snarkjs --version # expect 0.8.0
sha256sum --version   # Linux; macOS: shasum -a 256 --version
openssl rand -hex 32  # test only — do NOT reuse this output as your entropy string
```

If any version differs from the pins, stop and tell the coordinator —
a different toolchain version invalidates comparability. Do not
upgrade or downgrade on your own.

### C.3 Exact commands per contributor

```sh
# 0. Check the file you received against the published hash FIRST.
sha256sum pot12_000i.ptau            # phase 1 input
# macOS: shasum -a 256 pot12_000i.ptau
# If the hash does not match the published one: STOP, tell the coordinator.

# 1. Generate your public entropy string (fresh, never reused).
openssl rand -hex 32

# 2a. PHASE 1 — contribute (i = your input index):
snarkjs powersoftau contribute pot12_000i.ptau pot12_000{i+1}.ptau \
  --name="contributor-<your-handle>-<n>" -e="<your entropy string>"

# 2b. PHASE 1 — verify your output before handing it on:
snarkjs powersoftau verify pot12_000{i+1}.ptau
sha256sum pot12_000{i+1}.ptau

# 3. Publish: output SHA-256 + --name + -e string + timestamp + full verify output.
#    Then send the file to the next contributor / coordinator.

# 4a. PHASE 2 — contribute (same pattern, different command):
snarkjs zkey contribute spiral-human_000{i}.zkey spiral-human_000{i+1}.zkey \
  --name="contributor-<your-handle>-<n>" -e="<your entropy string>"

# 4b. PHASE 2 — verify your output before handing it on:
snarkjs zkey verify circuits/build/spiral-human.r1cs \
  pot12_final.ptau spiral-human_000{i+1}.zkey
sha256sum spiral-human_000{i+1}.zkey

# 5. Publish the same row again (phase 2), then destroy your local copy
#    of the input file if it was passed to you privately.
```

### C.4 How to verify your contribution landed in the transcript

1. Find your row in the published transcript
   (`circuits/archive/ceremony-v2/TRANSCRIPT.md`): your handle,
   your `--name`, your `-e` string, your input and output hashes.
2. Check the output hash in your row equals the hash you published
   (the `sha256sum` you ran in step 2b/4b).
3. Check the *next* contributor's row lists your output hash as
   their input hash — that is the proof the chain continued from
   your contribution.
4. Check the final vkey: export it yourself from the final zkey
   and compare with the published vkey and with the vkey served at
   `/.well-known/zk-vkey.json`:
   ```sh
   snarkjs zkey export verificationkey spiral-human_000N.zkey /tmp/check-vkey.json
   diff /tmp/check-vkey.json lib/zk-vkey.json
   curl -s https://www.spiralid.com/.well-known/zk-vkey.json | diff - /tmp/check-vkey.json
   ```
5. If any of these fail, raise it with the coordinator and Dev
   before the deploy is announced — after the announcement, a
   correction is a rollback (§10), not a quiet fix.

### C.5 Coordinator verification commands (after every step)

```sh
# Phase 1 output received:
snarkjs powersoftau verify pot12_000{i+1}.ptau
sha256sum pot12_000{i+1}.ptau   # must match the contributor's published hash

# Phase 2 output received:
snarkjs zkey verify circuits/build/spiral-human.r1cs \
  pot12_final.ptau spiral-human_000{i+1}.zkey
sha256sum spiral-human_000{i+1}.zkey

# Final artifact check (before shipping):
bun scripts/test-zk.ts
bun scripts/zk-check-artifacts.ts
```
