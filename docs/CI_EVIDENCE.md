# CI Architecture & Evidence Policy

This document is the technical reference for Inertia's CI workflow, evidence
planning, cache isolation, and security invariants.

## Triggers and Concurrency

- **CI (`.github/workflows/ci.yml`)** runs on:
  - `pull_request` targeting `main` (`opened`, `reopened`, `synchronize`, `ready_for_review`, `converted_to_draft`).
  - `push` to `main`.
  - Nightly `schedule` (full certification across all six native targets and benchmarks).
  - No `merge_group` trigger is configured.
- Superseded `pull_request` and `push` runs cancel their predecessors via workflow-level `concurrency`.
- **Release (`.github/workflows/release-platforms.yml`)** is a separate, non-cancellable tag owner with queued per-channel publication (`queue: max`, `cancel-in-progress: false`), validated by `npm run check:workflow-concurrency`.
- **Provider drift (`.github/workflows/provider-contract-drift.yml`)** runs weekly and on manual dispatch outside required merge checks, without repository secrets.

## Change Classification Tiers

`scripts/ci/change-classifier.mjs` and `scripts/ci/evidence-plan.mjs` compute a
deterministic, machine-readable plan from NUL-delimited `--no-renames` Git diffs
(moves are treated as deletion plus addition). Unknown, unsafe, or unavailable
comparisons fail open to full native evidence. Mixed changes take the union.

| Tier | Scope | Required Evidence |
| --- | --- | --- |
| `docs` | Non-runtime documentation and markdown assets | `gate` only (workflow lint, migration lineage, provider pin checks, `check:quality`, CPU budget, and `user-docs` when `README.md` or `docs/user/**` changed). |
| `gate_only` | `.github/dependabot.yml` or synchronized version-only `package.json`/`package-lock.json` bumps | `gate` only (no native matrices, no `node-22-minimum`). |
| `renderer` | Renderer source and renderer DOM tests | `gate`, canonical Linux coverage (`pr-linux-core`), and Linux Electron interaction/recovery sentinels (`pr-linux-lifecycle`). |
| `provider` | Provider adapters and harnesses | `gate`, canonical Linux coverage (`pr-linux-core`), Linux/Windows/macOS lifecycle sentinels, portable conformance (`npm run test:portable`), and Windows native Codex checks. |
| `cad` | CAD bridge sources, sync script, and CAD tests | `gate`, `cad-sketchup`, `cad-autocad`, canonical Linux coverage (`pr-linux-core`), and Linux/Windows/macOS lifecycle sentinels. |
| `os_packaging` | OS-specific packaging/installer assets | `gate`, `node-22-minimum`, canonical Linux coverage (`pr-linux-core` when Linux is not in the selected matrix), and both architectures of the affected OS. |
| `primary` | Shared lifecycle, runtime, migrations, contracts, E2E helpers, benchmarks, or unmodeled `src/`/`tests/` files | `gate`, `node-22-minimum`, and primary targets (Linux x64, Windows x64, macOS arm64). |
| `native` | Workflows, CI scripts, dependency graphs, native/ABI, updater, guardian, or unknown root changes | `gate`, `node-22-minimum`, and all six native targets (Linux x64/ARM64, Windows x64/ARM64, macOS arm64/x64); `.github/workflows/ci.yml` edits also run `cad-sketchup` and `cad-autocad`. |

**Version-only `package*.json` diffing:** When both head `package.json` and
`package-lock.json` declare the exact same valid SemVer version (including
`packages[""].version`) and differ from the base commit only in those version
fields, the classifier stays in `gate_only`. Any dependency, script, engine,
desynchronized version, or build-config edit expands to `native`.

## Job Graph

```text
classify
  └─► gate
        ├─► node-22-minimum            (primary, native, os_packaging, and nightly/main runs)
        ├─► cad-sketchup / cad-autocad (CAD tier, ci.yml edits, and nightly)
        ├─► PR sentinels               (narrow renderer / provider / cad / os_packaging tiers)
        ├─► test (matrix)              (packaging, units/portable, fuses, guardian, smoke;
        │                               non-primary PR targets also run runtime-recovery E2E)
        ├─► electron (matrix)          (display-sensitive + isolated projects; isolated shard
        │                               and worker counts come from scripts/ci/platforms.json;
        │                               the last isolated shard also runs runtime-recovery)
        ├─► windows-unit ×4            (duration-balanced LPT shards, single-worker)
        ├─► macos-arm64-unit ×2        (sharded macOS arm64 unit runs)
        └─► macos-x64-unit ×2          (sharded macOS x64 unit runs whenever macOS x64 is planned)
              └─► merge-ready          (if: !cancelled(); fail-closed needs.*.result gate)
                    └─► report-nightly (nightly certification summary)
```

- **`gate`** executes once per candidate: checksum-pinned `actionlint` 1.7.12,
  database migration lineage (`verify-database-lineage.mjs`) and semantic
  migration tests, conditional `user-docs` checks, provider SDK pin checks,
  `npm run check:quality`, browser-evidence CPU budget, conditional Linux
  guardian toolchain + `npm run build:bundle`, and bounded `performance_smoke`
  checks.
- **Draft PRs** still run feedback checks, but `merge-ready` intentionally fails
  until the PR leaves draft state.
- **`merge-ready`** runs with `if: ${{ !cancelled() }}` and verifies the
  classifier plan identity, candidate SHA, source head, draft state, lane, and
  every upstream `needs.<job>.result` directly from GitHub Actions expressions
  (zero REST polling). Any missing, skipped, failed, cancelled, or unplanned
  non-skipped job fails closed.

## Main-Reused Verification (`main-reused`)

Pushes to `main` never trust `github.event.before` blindly. Certification reuse
is allowed **only** when `scripts/ci/validation-baseline.mjs` proves via bounded
read-only GitHub API checks (using only `actions: read` and `contents: read`)
that:

1. The `main` commit has 1 parent (squash/rebase) or 2 parents (merge commit)
   and is linked to a single merged pull request targeting `main` in the same
   repository.
2. Every pull request referencing `sourceHead` targets `main` in the same
   repository.
3. The commit's Git tree hash is identical to the merged PR head's Git tree hash.
4. The first parent (`main` prior commit) is an ancestor of that PR head.
5. A completed, successful `pull_request` run of `.github/workflows/ci.yml` for
   `sourceHead` on that PR's head branch (created at or before `merged_at`, with
   matching PR metadata when present) has a single completed, successful
   `merge-ready` job in `GET /actions/runs/{id}/jobs?filter=latest`.

When reuse succeeds, `main` still runs `classify`, `gate`, and `merge-ready`
while skipping redundant native matrices. Any missing PR, tree mismatch,
ancestry failure, non-`main` PR on `sourceHead`, or API error falls back to the
complete `native` plan with `--all-history` migration-lineage verification.

## Release Test Evidence

The release workflow builds, signs, smokes, benchmarks, and publishes every
package itself. Its unit and Electron end-to-end checks are listed in
`scripts/ci/release-evidence.mjs`, and each one names the CI job that runs the
same command on the same runner. Before those checks start,
`release-evidence.mjs` (in the `evidence` job, beside `quality`) looks for
passing CI jobs on the exact release source tree:

1. The certified pull-request run of the release commit, found with the same
   proof as `main-reused` (single merged PR, identical tree, parent ancestry,
   successful `merge-ready`).
2. Completed `push` or nightly `schedule` runs of `ci.yml` on the exact
   release commit on `main`.

Runs older than seven days are ignored. A check is skipped only when every CI
job it names completed successfully exactly once in one of those runs, at that
run's head commit. Everything else, including every Windows ARM64 unit shard
(CI runs only the portable subset there), runs in the release. A lookup
failure never removes a check: whatever could not be proved runs in the
release. The job summary lists each reused check with a link to the CI job
that passed. A manual dispatch with `run_all_checks` turns reuse off. The
planner runs from the trusted workflow commit, so a dispatch can rebuild a tag
cut before the planner existed. Reuse also requires both workflows,
`.github/actions`, the planner, `evidence-plan.mjs`, and `platforms.json` to be
identical in the workflow commit and the release tree: the mapping is proved by
the release tree's own tests, so a dispatch that rebuilds an older tag from a
newer workflow runs every check.

What a release runs therefore depends on which CI runs the tagged commit
already has. Measured against `main` on 2026-12-04, with job durations from the
v0.0.89 and v0.0.90 releases:

| Tagged commit has | Checks that still run | Longest test job | Tag to published |
| --- | --- | --- | ---: |
| Its pull-request run only | 9 unit, 8 Electron | macOS x64 unit shard, 28–38 min | about 40–44 min |
| Its native-tier pull-request run (rehearsed on `3e261469`) | 6 unit, 8 Electron | macOS x64 isolated Electron shard 1/2, 32.0 min | test phase measured at 33.9 min, so about 36–38 min |
| Its pull-request run and a green nightly | the 6 Windows ARM64 unit shards | Windows ARM64 unit shard, 22–25 min | about 30 min |
| Before reuse (v0.0.89, v0.0.90) | all 32 | | 74–78 min |

The first row is a primary-tier pull request. Its CI runs Linux x64, Windows x64
and macOS arm64, so the release runs the macOS x64, Linux ARM64 and Windows
ARM64 checks itself. A native-tier pull request runs units on all six targets
but Electron only on the primary three; the nightly runs both on all six. No CI
run covers the full Windows ARM64 unit shards. A release tagged
on a commit that has passed its nightly is the fastest. With all 32 checks,
macOS jobs also queue for the account's limit of five macOS runners.

The rehearsal ran the release's own quality, planner, unit and Electron jobs from
a throwaway workflow, so builds, signing and publishing (8–21 min builds in
parallel, then 2–4 min publishing) are taken from the v0.0.89 and v0.0.90
releases. In every two-shard run measured, the first isolated shard's own tests
were the heavier half, and it also ran the sequential runtime-recovery suite
(1.8–4.0 min). The recovery suite now runs on the last shard, so it fills
the lighter shard instead of lengthening the heavier one.

`tests/scripts/release-evidence.test.ts` keeps the mapping honest: each named
CI job must exist, run on the same runner, and run the release command (Linux
x64 CI runs the same suite under coverage) in a step whose condition depends
only on the runner OS and the matrix entry and holds for that entry, and the
release Electron test steps must equal CI's. Every job after the publisher
checks its result explicitly, because an implicit `success()` would skip it
whenever a planned-empty test job was skipped. The publisher accepts a skipped unit or Electron job
only when the plan selected no checks of that kind.

Reused verdicts come from CI runs that may restore the dependency cache. The
release artifacts never do: every package is still built from a clean
`npm ci`. This is the same trust that `main-reused` already gives a
certified pull-request run.

## Cache Isolation

- **Strictly uncached lanes:** `.github/workflows/release-platforms.yml` and the
  `node-22-minimum` job never read or write dependency/binary caches.
- **Version-independent `node_modules` key:** Cache keys hash the normalized
  dependency specification rather than the package version string so routine
  version bumps do not invalidate warm caches.
- **Split binary caches:** `electron-binary` and `electron-builder-cache` are
  cached separately with bounded preparation timeouts and child-process retries
  (`prepare-electron-binary.mjs`, `prepare-nsis-compiler.mjs`).
- **No cross-job build artifact reuse:** Packaging (`test`) and Electron E2E
  (`electron`) jobs build independently from the pinned commit SHA.

## Security Invariants

- **Action pinning & credentials:** All third-party GitHub Actions are pinned to
  full 40-character commit SHAs, and checkouts set `persist-credentials: false`
  with explicit `ref` pinning.
- **Dependency auditing:** Production dependencies are audited at `moderate`+
  severity (`npm audit --omit=dev --audit-level=moderate`). Additionally,
  `scripts/check-dependency-audit.mjs` treats `electron` as an always-shipped
  package—blocking it at `moderate`+ severity and unconditionally rejecting any
  exception entry targeting `electron` or any shipped dependency. Dev-only
  `high`/`critical` exceptions require a GHSA ID, written justification, and an
  expiry <= 92 days.
- **Packaged runtime integrity:** Native targets verify Electron fuses
  (`verify:fuses`), static runtime process guardian binaries, checksum-verified
  Windows N-1 upgrade installers (`download-windows-n-minus-one.mjs`, bounded
  pagination up to 500 releases), `SHA256SUMS.txt` digests, signatures, SBOMs,
  and build provenance.
- **Branch protection:** `main` requires pull requests, up-to-date branches,
  resolved conversations, and the exact GitHub Actions `merge-ready` check with
  no administrator bypass.
