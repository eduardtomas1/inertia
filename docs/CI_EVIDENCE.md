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
- **Runner recovery (`.github/workflows/rerun-unacquired.yml`)** asks again for machines GitHub never supplied to a CI or Release run. See [Runner recovery](#runner-recovery).
- **Provider drift (`.github/workflows/provider-contract-drift.yml`)** runs weekly and on manual dispatch outside required merge checks, without repository secrets. See [Provider drift canary](#provider-drift-canary).
- **Visual evidence (`.github/workflows/visual-evidence.yml`)** runs when a pull request is given the `visual evidence` label, outside required merge checks. See [Visual evidence](#visual-evidence).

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
| `primary` | Shared lifecycle, runtime, migrations, contracts, E2E helpers, benchmarks, or unmodeled `src/`/`tests/` files | `gate`, `node-22-minimum`, primary targets (Linux x64, Windows x64, macOS arm64), and the Linux x64 desktop benchmark. |
| `native` | Workflows, CI scripts, dependency graphs, native/ABI, updater, guardian, or unknown root changes | `gate`, `node-22-minimum`, all six native targets (Linux x64/ARM64, Windows x64/ARM64, macOS arm64/x64), and the Linux x64 desktop benchmark; `.github/workflows/ci.yml` edits also run `cad-sketchup` and `cad-autocad`. |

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
        │                               macOS arm64 runs its whole unit suite here, on one Mac;
        │                               non-primary PR targets also run runtime-recovery E2E)
        ├─► electron (matrix)          (display-sensitive + isolated projects; isolated shard
        │                               and worker counts come from scripts/ci/platforms.json;
        │                               the last isolated shard also runs runtime-recovery)
        ├─► windows-unit ×4            (duration-balanced LPT shards, single-worker)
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

## Nightly Reporting

`report-nightly` (`scripts/ci/nightly-report.mjs`) runs only on the scheduled
event. It keeps one bot-owned issue: a failed nightly opens or reopens it and
adds a comment, and two consecutive passing nightlies close it.

A nightly is **runner-starved**, not failed, when GitHub never gave some jobs
a hosted runner. Such a job ends `cancelled` with no steps and no runner, and
GitHub annotates it "The job was not acquired by Runner of type hosted even
after multiple attempts"; `merge-ready` then sees `needs.<job>.result` as
`abandoned`. The reporter calls a night runner-starved only when all of these
hold:

1. Every failed job except `merge-ready` has that starved shape.
2. `merge-ready` failed, and every line it wrote to its `failures` step
   output is `Required job <job>: abandoned.` (or `cancelled.`). A missing or
   malformed output never counts.
3. At least one job was starved.

A runner-starved night adds a run warning. While the issue is open it also
adds a comment under its own marker, which does not count as an occurrence.
A single starved night after a passing nightly never opens or reopens the
issue. A starved night that follows a nightly that did not pass (or whose
conclusion cannot be read) does: those jobs have then gone uncertified at least
twice, so the issue is opened or reopened with a runner-capacity comment rather
than letting starvation hide for weeks. A starved night never counts as a
passing night.
Any other failure is reported exactly as before. Starved jobs are listed in
their own section, not as failing invariants. `merge-ready`'s verdict is
unchanged for every event: the output only exposes its existing failure lines.

A failed night's report also names the failing test files, one line per job
and file, under "Failing test files". The reporter reads the annotations of
each failed job (at most 20 jobs, 10 files per job) and copies only a
repository test path matching `tests/**.test.ts(x)` or `tests/**.spec.ts`,
taken from the annotation title or path. No message, test title or runner path
is copied. Reading annotations needs `checks: read`, the only permission the
job holds besides `actions: read`, `contents: read` and `issues: write`, so the
lookup does not depend on the repository being public. It is bounded to 15
seconds per job, and on any error the report is posted without that section. The tracked issue
therefore records which test failed on which night, so a recurring flake is
visible in one thread without opening logs.

Measured on the scheduled runs from 2026-11-24 to 2026-12-10:

- **Starvation hits macOS arm64 (`macos-15`) only.** GitHub annotates those
  jobs "Due to capacity constraints, jobs targeting macOS arm64 runners may
  experience longer queue times." Six of the eleven failed nights had starved
  jobs. Only 2026-12-10 (run 48616517812) overlapped a release (v0.0.92). The
  other five starved nights (2026-11-24, 12-01, 12-07, 12-08, 12-09) ran with
  no release in progress, so the Release workflow is not the cause.
- **Fewer Macs per run.** The account may run five Macs at once. A primary-tier
  pull request asks for three, a native-tier one for six and a nightly for
  nine, so one run and a release can overlap without waiting on each other for
  long.
- **No shared concurrency group.** A concurrency group shared with
  `release-platforms.yml` would only delay one workflow behind the other, and
  contention with releases is not the cause.
- **Nightlies are not rerun.** Runner recovery leaves scheduled runs alone.
  Re-run the failed jobs by hand when a starved night matters, for example
  before a release that reuses nightly evidence.
- **The schedule fires late, and GitHub causes it.** The cron is `17 3 * * *`
  (03:17 UTC). Of the 16 runs created in those 17 days, 14 were created 8.5
  to 18 hours late (11:56 to 21:25 UTC). The other two were created at 02:33
  and 04:29 UTC, and no run was created on 2026-12-02. The weekly provider drift
  schedule (`17 5 * * 1`, 05:17 UTC) was late in the same way for six weeks:
  its runs were created between 13:35 and 17:07 UTC. GitHub documents that
  `schedule` events can be delayed or dropped under load. The minute already
  avoids the top of the hour, and nothing in the repository affects the
  delay. One effect: a late nightly competes with daytime pull requests and
  releases for the account's five macOS runners.
- **The audit failures are fixed.** The Linux x64 "Audit all dependencies"
  failures of 2026-12-05 to 2026-12-09 were the tar advisories. v0.0.92
  records them as reviewed exceptions, and the step passed on 2026-12-10.

## Failure Signal and Diagnostics

- **Every test runner annotates its failures on the run.** Vitest adds its
  `github-actions` reporter on GitHub Actions by default, which annotates each
  failed test and writes the failed tests to the job summary. The Windows
  shards pass explicit reporters for their duration evidence, so
  `windows-test-shards.mjs` adds `github-actions` itself on GitHub Actions.
  Playwright runs `line` plus `github` on GitHub Actions and `line` alone
  elsewhere. Before 2026-12-26 a failed Windows shard or Electron job carried
  only "Process completed with exit code 1" (for example jobs 154214822781
  and 153505351345), and the failing test had to be found in the log.
- **Scheduled runs keep failure diagnostics for 30 days, pull requests for
  7.** A nightly failure is examined when it recurs, not the day it happens.
  The trace of the `delegation-wake.spec.ts` failure of 2026-12-17 had expired
  by 2026-12-24, before the cause was found, while that run's 14-day
  screenshots and performance evidence were still downloadable. The `test`,
  `electron` and `windows-unit` jobs set the retention from the event.
- **Time bounds follow the measured runner, not the fastest one.** On hosted
  Windows and on the Intel macOS runner (`macos-15-intel`) the default Vitest
  test bound is 30 seconds, elsewhere 15. Intel ran the same files 2 to 4
  times slower than Apple silicon (per-file median 1.7 to 3.9, p90 3.4 to
  5.0) and 1.4 times slower from one night to the next. An Electron scenario
  that walks many states declares its own bound with `test.setTimeout`
  instead of relying on the 45-second project default.
- **No retry.** Playwright retries stay at zero and a failed nightly is never
  rerun automatically. A test that fails once is reported once.

Measured on the scheduled runs from 2026-11-27 to 2026-12-25 (28 runs: 22
failed, 4 passed, 2 cancelled), by distinct cause:

| Cause | Nights | Outcome |
| --- | --- | --- |
| Advisory published against a locked dependency | 12-05 to 12-09 (tar), 12-15 and 12-16 (semver), 12-22 to 12-25 (hono, parse5) | Reviewed or updated each time; hono 4.13.28 and parse5 8.1.1 on 2026-12-26 |
| macOS arm64 jobs never acquired a runner | Among others 12-10, 12-14 and 12-22 to 12-25 | GitHub capacity; classified as runner-starved above |
| A unit test over the 15-second default on the Intel macOS runner | 12-16, 12-17, 12-18 | Each test fixed at its cause; the Intel default is now 30 seconds |
| A long display-sensitive scenario over the 45-second default | 12-12, 12-16 | Both scenarios declare 120 seconds |
| Runner network failure (checkout, Electron download, artifact upload) | 12-17, 12-20 | GitHub infrastructure; not retried |
| Tests already fixed in #797, #801 and #825 | 12-01, 12-03, 12-12, 12-13 | Fixed before this review |
| Single occurrences not reproduced (Windows font-scan stall, `delegation-wake`, desktop benchmark, fixture close) | 11-27, 11-28, 12-17 | Diagnostics had expired; see the retention change above |

## Unit Test Database Template

Vitest does not replay the migration catalog for every new database. The
first `RuntimeStore` a test file opens on a new path builds a template: a
temporary database migrated by `openRuntimeConnection` and
`runDatabaseMigrations` with the catalog that file loaded, checkpointed, closed
and read into memory. Every new database in that file is then written from
those bytes, and the store runs its normal migration path over it and finds
nothing pending.

- **One boundary, nothing switchable in production.** `RuntimeStore` opens its
  file through `openRuntimeDatabaseFile`
  (`src/server/persistence/runtime-database-file.ts`), which only constructs
  the connection. `tests/support/migrated-database-setup.ts`, a Vitest setup
  file, replaces that module for unit tests; the shipped application has no
  option, environment variable or registry that selects a template.
- **Never stale.** The template lives in the memory of the test-file process
  that built it, keyed by a digest of every migration's version, name,
  foreign-key mode and source. It is rebuilt whenever the catalog differs and
  cannot outlive the code it was built from, in watch mode included.
- **Nothing shared between workers.** No template file is shared across
  processes, so there is no lock, no cleanup race and no copy for an antivirus
  scanner to delay; each database is one exclusive write of about 1.3 MB.
- **Real paths stay real.** A path that already exists, has a `-wal`, `-shm`
  or `-journal` sibling, is `:memory:` or cannot be provisioned is left alone,
  so upgrades from older fixtures, recovery, raw `migrateRuntimeDatabase`
  calls, in-memory databases, child processes and worker threads migrate for
  real. Startup recovery still reports `first-launch`, because it runs before
  the file is opened. A test that must replay every migration through
  `RuntimeStore` on a new file calls
  `vi.unmock("../../src/server/persistence/runtime-database-file")`.
- **Proved equal.** `tests/server/migrated-database-template.test.ts` compares
  a provisioned database with a freshly migrated one: every `sqlite_schema`
  row with its root page, the pragmas (page count, schema cookie, WAL,
  auto-vacuum), and every row of every table with timestamps masked.

Measured on 2026-12-26 with `npm test -- --maxWorkers=4` on the same machine:

| | Before | After |
| --- | --- | --- |
| Full replays of 137 migrations through the store | 3,408 in 314 files | 316 (one per file, two more in the template's own test) |
| Time in those replays, summed over workers | 911 s | 83 s, plus 1.5 s writing 3,408 databases |
| Sum of test-file durations | 2,526 s | 1,511 s |
| Wall time | 837 s | 548 s |

Electron scenarios seed their databases outside Vitest and are unchanged, as
are the benchmarks, which use their own configuration.

## Renderer Bundle Budgets

`npm run check:renderer-bundle` (the last step of `npm run build` and
`npm run build:bundle`) measures every renderer closure in `out/renderer` and
compares it with a ceiling. `scripts/check-renderer-bundle.mjs` measures the
closures and enforces which chunks must stay deferred;
`scripts/renderer-bundle-budgets.mjs` compares, reports and writes ceilings.

- **Ceilings are data.** `scripts/renderer-bundle-budgets.json` holds one whole
  number of bytes per closure, keys sorted, one per line, so a change touches
  one line per closure. The reason a ceiling moved belongs in the commit and
  pull request that moved it, not in the file.
- **One headroom rule.** A written ceiling is the measured size plus 512 bytes
  (`CEILING_HEADROOM_BYTES`), for every closure. Five scheduled runs between
  2026-11-26 and 2026-12-21 measured 58 to 62 closures on Linux x64, Linux
  ARM64, macOS arm64, macOS x64, Windows x64 and Windows ARM64, and every
  closure had the same size on all six in every run, so ceilings written on
  one platform hold on the others. The 512 bytes are margin for a toolchain
  difference that has not been observed, not room to grow into.
- **Raising or lowering a ceiling is a command.** After a build,
  `npm run check:renderer-bundle -- --write` sets every ceiling to the measured
  size plus the headroom, adds closures that are newly measured and drops
  those that no longer are. Review and commit the changed lines.
- **The check reports every closure.** It prints one table with the measured
  size, ceiling and headroom left of each closure. It fails when a closure is
  over its ceiling, is measured without a ceiling, or has a ceiling and is no
  longer measured; it then lists each failing closure with the bytes over and
  the write command, and appends the failing rows to the GitHub job summary.
- **Machine-readable sizes.** `npm run check:renderer-bundle -- --json <file>`
  also writes `{ "measured": {...}, "ceilings": {...} }`, keyed by closure
  name, whether the check passes or fails. The visual evidence workflow
  compares the `measured` sizes of a pull request's base and head.

The files under `docs/pr-evidence/` and `docs/dependency-reviews/` that record
earlier budget changes describe the previous convention, in which the script
held each ceiling as a sum of deltas, and are kept as history.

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
on a commit that has passed its nightly is the fastest. With all 30 checks,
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

## Provider drift canary

The weekly canary checks the product's locked provider surface, then the
latest provider releases, with no repository secrets. It writes a
privacy-limited issue only from a separate `issues: write` job, and only on
`main`. `scripts/provider-drift-probe.mjs` runs every latest CLI under an
isolated HOME, config and temporary directory (`provider-drift-environment.mjs`)
and passes no provider credential. It covers:

| Provider | Source | Secret-free checks |
| --- | --- | --- |
| Claude Agent SDK, ACP, Anthropic, MCP and OpenCode SDKs | npm `@latest`, no install scripts | The product's SDK type surface compiles, and its runtime surface constructs |
| Codex, Claude Code, Kimi Code, OpenCode | npm `@latest` | Version and help shapes; Codex notification and request discriminants against the reviewed tables; Kimi ACP initialize; OpenCode plugin-free runtime handshake |
| OpenCode 2 | npm `@opencode/cli@latest`, installed into a folder of its own because it and `opencode-ai` both install an `opencode` command | `--version` is the published version and is 2.x. `serve --help` lists every option Inertia starts the server with (`--hostname`, `--port`). The product's isolation proof (`probeOpenCodePureIsolation`, bundled from `src/` as it is) then starts the server twice with no credential: once with plugins allowed, where a project plugin and a global plugin must both run, and once with the configuration Inertia sends, where neither may. Both starts read `/api/info`, which must report the same version, and the model list, and both must end with the server's process tree confirmed gone |
| Cursor | `cursor.com/install` download URL, checked against the expected host and path | Version, `acp --help`, ACP initialize |
| Antigravity | Google's per-target release manifest, parsed by the product's `parseAntigravityCliRelease`; the archive comes from Google's GCS prefix and must match its SHA-512 | The archive holds exactly one regular `antigravity`, as the managed install requires. `--version` is the published version and at or above `PROVIDER_VERSION_FLOORS.antigravity`. `acp --help` lists ACP and every flag Inertia passes (`--stdio`, `--process-per-session`, `--dangerously-skip-permissions`, `--login`) |
| Grok Build | x.ai's public unified feed (`x.ai/cli/unified`, falling back to its GCS mirror, as `install.sh` does): `latest`, the object's `.sha256`, then the gzip copy, whose decoded bytes must match. It runs through a `grok` link, as installed | `--version` is the published version and still identifies the unified agent host that Cursor discovery refuses. `--help` passes discovery's usage and `agent` command check and lists `--permission-mode`. `agent --help` lists `stdio` and `--always-approve` |
| Pi | npm `@earendil-works/pi-coding-agent@latest`, `--ignore-scripts` (Pi has no install script, and Inertia allows it none) | Version is 1.x. Discovery's exact offline RPC probe passes (`get_state`, thinking levels, model and command lists). A fresh RPC session under the product's launch arguments attests an owned session file (`piSessionState`'s rules), an entry tree and token usage |

The SDK type surface is `scripts/provider-drift-sdk-surface.ts`. `npm run
typecheck` compiles it against the locked packages too, so a fence that falls
behind the installed SDK fails in every pull request and not only in the
weekly run against the newest release.

Neither Grok nor Antigravity gets an ACP initialize. Signed out, `grok agent`
refuses to start, and initializing either agent outside a throwaway HOME
could touch a person's stored sign-in. Their checks stop at version and help
output. The probe imports the product parsers it can load without runtime
wiring, so it runs with `node --experimental-strip-types`. Discovery keeps a
few checks private, so the probe mirrors them, and
`tests/scripts/provider-drift-native-clis.test.ts` fails if the two differ. That
test also compares the probe's Pi checks and launch-flag lists with the
product's own functions.

Every download must end, after redirects, on one of the official origins in
`OFFICIAL_DOWNLOAD_ORIGINS` (x.ai, `storage.googleapis.com` and Antigravity's
manifest service); a redirect elsewhere is refused even when its digest would
match. Each download is bounded to 4 minutes, and the probe step has its own
25-minute timeout inside the job's 45, so a slow network still leaves time to
collect the privacy-limited result and update the issue.

OpenCode's handshake runs twice: a discover run with project plugins allowed,
which must load a project plugin (the positive control), then a `--pure` run,
which must not (the isolation proof). With plugins allowed, OpenCode 1.x
installs `@opencode-ai/plugin` (about 62 MB) into every distinct config folder
it reads: the global `$XDG_CONFIG_HOME/opencode`, `OPENCODE_CONFIG_DIR`, and
each project `.opencode`. It loads no plugin until all of them finish. The
canary used to set `OPENCODE_CONFIG_DIR` to a folder of its own, which meant
three cold installs, and run 48649350436 (OpenCode 1.19.6) hit the 120 s
discover bound. The canary now points `OPENCODE_CONFIG_DIR` at the global
folder. Both are empty, isolated folders, so OpenCode reads the same absent
global config. Measured on macOS arm64 from the canary's cache state, two
installs took 63 s and three took 97 s. Hosted runners are much slower: the
two-install discover run took about 160 to 175 s in run 48681959863. The
discover bound is now 360 s, about twice that, and the canary logs how long
each OpenCode run took so drift shows before it fails. The
`--pure` run installs nothing and keeps its 20 s bound. The app's own
OpenCode 1.x isolation proof
(`src/server/provider/opencode-pure-isolation.ts`) uses the same layout. Its
OpenCode 2.x proof writes a global plugin into a separate config folder, so it
keeps that folder.

The canary runs that OpenCode 2.x proof itself against the newest
`@opencode/cli`. `stageOpenCode2IsolationProof` bundles
`probeOpenCodePureIsolation` and the product's process-tree cleanup with
esbuild, so the canary proves the policy the app sends (chosen per version by
`openCode2PluginDenyConfig`) and not a copy of it. OpenCode 2 installs no
plugin package, so the whole proof took 11 s on macOS arm64 with 2.6.7; its
bound is 120 s, which covers two server starts, their requests and both
five-second observation windows at their own limits.
`tests/scripts/provider-drift-opencode2-runtime.test.ts` runs the staged
proof against two fixture servers and fails if a server that loads plugins
despite the policy were to pass. The proof covers the server start, the
version and model routes and plugin isolation. It sends no prompt, so turns,
permissions and events of a new OpenCode 2 release are still not exercised
anywhere without a signed-in run.

## Runner recovery

GitHub cancels a job when no machine picks it up, and that used to leave a pull
request or a release failed although nothing had been tested.
`.github/workflows/rerun-unacquired.yml` runs after every CI and Release run
and, through `scripts/ci/runner-acquisition.mjs`, reruns the failed jobs only
when all of these hold:

1. The run came from a pull request or a push, not from the schedule.
2. Every failed job except `merge-ready` was cancelled with no runner and no
   step, and GitHub annotated it as not acquired by a hosted runner.
3. The run is still current: the pull request is open at that commit, or the
   branch or tag still points at it.
4. The run has had fewer than four attempts.

One job that ran and failed stops the recovery, so a real failure is never
retried. The workflow runs the default branch's script with `actions: write` and
read access to checks, contents and pull requests.

## Visual evidence

`.github/workflows/visual-evidence.yml` produces before and after screenshots
for a pull request. It is not part of `merge-ready` and no job waits for it.

- **Trigger:** the `visual evidence` label on a pull request to `main`, drafts
  included. Pushes do not capture again; remove the label and add it back for a
  new set. Adding it while a capture runs cancels that run.
- **`build` (before, after):** the after side builds `github.sha`, the pull
  request merged onto its base, and the before side builds that merge's first
  parent, so the two differ by the pull request alone even when `main` has
  moved since the run was queued. Each side runs the steps of
  `npm run build:packaged` except the renderer budget gate, once, and hands the
  result to every capture as `build-<side>`. A build that is over budget is still
  captured; its chunk sizes are recorded and the step adds a warning. The before
  side first copies the pull request's harness over the base checkout.
- **`capture`:** unpacks its side's build and captures under the same Xvfb
  command as the Electron jobs. The before side passes `--baseline`, so a surface
  the base does not have is recorded as absent. Each side is split over four
  runners with Playwright's `--shard`, and a ninth records the scripted flows of
  the after side, with Playwright's recorder restored from a cache keyed on the
  pinned `browsers.json`. Every capture and every recording launches its own app
  from the same seed, so which runner takes a capture does not change what it
  shows. A capture costs about 7.5 seconds: a whole set takes 27 minutes on one
  runner and about 8 on four.
- **`compare`:** joins the shares of each side into one set
  (`scripts/ci/join-visual-evidence.mjs`, which fails and names the share when
  one did not finish; re-running the failed jobs completes the set), compares
  each pair pixel by pixel and writes the job summary: the two commits that were built (read from each
  set's manifest), the pairs that differ, the new captures, the
  recordings, and each renderer chunk's bytes before and after, read from the
  `renderer-bundle.json` that `scripts/check-renderer-bundle.mjs --json` wrote
  into each set. A side without that file (its build failed a structural bundle
  rule, or its commit predates the JSON output) is named instead of compared.
- **Artifacts (14 days, builds 1 day):** `visual-evidence-before`, `visual-evidence-after`,
  `visual-evidence-recordings`, `visual-evidence-comparison`, and each runner's
  share as `visual-evidence-part-<side>-<n>`. On failure also
  `ci-test-results-visual-evidence-<side>-<part>` and
  `ci-xvfb-log-visual-evidence-<side>-<part>` (7 days).
- **Permissions:** `contents: read`, no secrets, actions pinned by SHA.

The surfaces, the seeded data and the local commands are in
[`docs/screenshots/visual-t3-2026-10/README.md`](screenshots/visual-t3-2026-10/README.md).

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
