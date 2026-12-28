# Licensing

This file maps which parts of the Spiral ID repository are under which
license, and what that means for integrators, auditors, and contributors.
It is documentation, **not legal advice**. If you need a binding
interpretation, ask a lawyer and, for commercial production use of the
Business Source License work, contact the Licensor.

The Licensor named in the root [`LICENSE`](LICENSE) is **Spiral ID**.

## License map

| Path | License | SPDX |
| --- | --- | --- |
| Repository root and every path **except** `sdk/` and `circuits/` | Business Source License 1.1 | `BUSL-1.1` |
| [`sdk/`](sdk/) (SDK sources, examples, `sdk/LICENSE`, `sdk/NOTICE`) | Apache License 2.0 | `Apache-2.0` |
| [`circuits/`](circuits/) (circuit source, circuit docs, `circuits/LICENSE`, `circuits/NOTICE`) | Apache License 2.0 | `Apache-2.0` |

Directories that carry their own `LICENSE` file (`sdk/` and `circuits/`)
are **excluded** from the root Business Source License and are governed
only by the license file in that directory.

The root [`LICENSE`](LICENSE) stays the Business Source License 1.1 for
the application and backend. Its Licensor, Change Date, Change License,
and Additional Use Grant are unchanged. BSL 1.1 covenant 4 forbids
modifying the license text except for those parameters, so this carve-out
is recorded here rather than inserted into `LICENSE`.

## What each license means

### Business Source License 1.1 (application and backend)

BSL 1.1 is **source-available**, not an Open Source license. You may
copy, modify, and make **non-production** use of the Licensed Work.
Production use requires a commercial license from the Licensor unless
an Additional Use Grant says otherwise (the current grant is `None`).

On the Change Date (**2030-12-28**), or the fourth anniversary of the
first publicly available distribution of a specific version, whichever
comes first, that version becomes available under the Change License
(**Apache License, Version 2.0**).

The BSL does not grant trademark rights in the Spiral ID name or logos.

### Apache License 2.0 (`sdk/` and `circuits/`)

Apache 2.0 is a permissive Open Source license. Integrators may use,
modify, and redistribute the SDK and the circuit sources, including in
production, subject to the Apache 2.0 conditions (preserve copyright and
license notices, state changes, include `NOTICE` attributions when you
redistribute). Patent grant and termination terms are in those `LICENSE`
files.

Compiled proving artifacts shipped with the application (`circuits/build/`,
`circuits/archive/`, `public/zk/`, `lib/zk-vkey.json`) are build outputs
of the Apache-licensed circuit. Redistributing those artifacts as part of
the hosted Spiral ID application remains subject to the root BSL unless
you are using the circuit sources themselves under Apache 2.0.

## Integrators

- Call the public HTTP API, or copy [`sdk/`](sdk/) into your project,
  under Apache 2.0.
- Rebuild or audit the circuit from [`circuits/spiral-human.circom`](circuits/spiral-human.circom)
  under Apache 2.0.
- Running a modified copy of the Next.js application or backend in
  production is BSL production use and needs a commercial license from
  the Licensor.

## Auditors

- Application, auth, score engine, and server code: BSL 1.1 (review and
  non-production analysis are allowed; production deployment of a fork
  is not).
- SDK and circuit sources: Apache 2.0.
- Security reports: see [`SECURITY.md`](SECURITY.md) and
  `https://www.spiralid.com/.well-known/security.txt`.

## Contributors

By submitting a contribution you agree that:

- changes under `sdk/` or `circuits/` are licensed under Apache 2.0;
- changes anywhere else are licensed under the root BSL 1.1 (and later
  under the Change License when that version converts).

This repository recommends the [Developer Certificate of Origin](https://developercertificate.org/)
sign-off (`git commit -s`). See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## SPDX headers

Source files under `sdk/` that are original Spiral ID work carry
`SPDX-License-Identifier: Apache-2.0`. The live circuit
`circuits/spiral-human.circom` is Apache-2.0 via `circuits/LICENSE`;
it is left without an SPDX header because `scripts/zk-check-artifacts.ts`
hash-pins that file to the ceremony-v1 snapshot. Generated witness
JavaScript, compiled binaries, ceremony snapshots, and proving keys are
left unmarked so hashes and tooling stay stable.
