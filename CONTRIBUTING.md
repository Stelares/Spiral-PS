# Contributing to Spiral ID

Thank you for considering a contribution. This repository is the Spiral ID
application, backend, SDK, and ZK circuits. Please read
[`LICENSING.md`](LICENSING.md) before you start: the app is Business
Source License 1.1, and `sdk/` plus `circuits/` are Apache License 2.0.

This document is not legal advice.

## Code of conduct

Participation is governed by [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
Report unacceptable behaviour to the contact listed there.

## Security

Do not file public issues for vulnerabilities. Follow [`SECURITY.md`](SECURITY.md)
and the published contact in
`https://www.spiralid.com/.well-known/security.txt`.

## Setup

Requirements: [Bun](https://bun.sh) and Node.js 22.x.

```bash
bun install
cp .env.example .env   # fill in values; never commit a real .env
bun run dev
```

Useful scripts:

```bash
bun run typecheck
bun run lint
bun run test
bun run build
bun scripts/zk-check-artifacts.ts
```

Unit tests live under `scripts/test-*.ts`. `bun run test` runs the ones
that need no server and no database; `scripts/run-ci-tests.ts` lists them,
and gives the reason for each script that stays manual. Add a new test to
one of the two lists. Scripts that write through a running server use
`scripts/write-target.ts`, which refuses any host that is not local unless
you allow that host by name. Prefer the scripts that need
no database and no network when you are changing pure logic, for example:

```bash
bun scripts/test-sybil-cluster.ts
bun scripts/test-funding-clusters.ts
bun scripts/test-sybil-config.ts
bun scripts/test-sdk.ts
bun scripts/test-trust-engine.ts
```

## How to propose a change

1. Open an issue first for anything larger than a small fix, using the
   bug or feature templates.
2. Fork the repository and create a branch from `main`.
3. Keep commits focused. Write a clear subject line and explain why the
   change exists in the body when it is not obvious.
4. Open a pull request against `main`. Fill in the pull request template.
5. Wait for review. Do not merge your own pull request unless you are a
   maintainer and the required checks have passed.

## Commit and pull request conventions

- One logical change per commit when you can.
- Subject line in the imperative mood, about 72 characters or fewer.
- Reference the issue number when one exists (`Fixes #12`).
- Do not commit secrets, `.env` files, or production anti-Sybil values.
- Update tests and docs that your change makes wrong.

## Developer Certificate of Origin

This project recommends the [Developer Certificate of Origin 1.1](https://developercertificate.org/)
(DCO). Sign off every commit:

```bash
git commit -s
```

That adds a `Signed-off-by` line certifying that you have the right to
submit the work under the license of the files you changed. DCO fits this
repository because contributions to `sdk/` and `circuits/` are Apache 2.0
and contributions elsewhere are BSL 1.1. A separate CLA is not required
unless the Licensor later asks for one.

By contributing you agree that your work is licensed under the license
that already covers the files you touch. See [`LICENSING.md`](LICENSING.md).
