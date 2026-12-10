# Release review corrections (#356)

This review was reproduced against `a74fc93b`, the final-feature integration
above main `65bfbb18`. It supplements the exact public v0.0.54 to v0.0.55
review; it does not claim all 83 items in the independent issue were proven or
resolved. PR #357 incorporates the bounded corrections below.

| Finding | Confirmed behavior and correction | Regression evidence |
| --- | --- | --- |
| D1 | An unreadable but valid backup was deleted when the primary was missing/corrupt. Operational validation failures now abort before quarantine, and rejected originals remain. Strict integrity, structural and foreign-key validation remain required for restore. | `tests/server/database-recovery.test.ts`: real permission failures preserve bytes; restored permissions recover the saved conversation; injected SQLite access/I/O/lock failures preserve the primary. |
| D3 | Git can create a branch before worktree creation fails. The pending recovery record now remains until the existing double-read inspection proves no branch, target or registration remains. | `tests/server/git-worktree-cleanup.test.ts`: real unwritable parent, pre-existing branch, and branch-lock failure. |
| S3 | Persistence exceptions in provider-result or cancellation handling could skip exact cleanup after watchdogs had stopped. The tracked stop now starts even when cancellation cannot be saved. Terminal completion and ownership release still require their existing persistence and cleanup proofs. | `tests/server/turn-controller-result-persistence.test.ts` and `turn-controller-cancellation-persistence.test.ts`: deferred receipts, persistent write errors, successful retry, and missing/mismatched/force-detached quarantine. |
| P1 | Cursor had initiated termination, but MCP cleanup rejection allowed its result to return before joining it. Termination is now always joined; either cleanup failure remains explicit. | `tests/server/cursor-acp-cleanup-join.test.ts`: real ACP SDK over in-memory streams, normal completion, early cancellation and simultaneous cleanup failure. |
| M3 | Storage/listener failure could leave Private Connect starting and updates busy. Failure handling now includes gateway construction, persistence and listening; cleanup respects the attempt's port ownership. | `tests/main/private-connect/service-enable-failures.test.ts`: storage error, Node listener error, ready-state persistence failure and fresh retry. |
| S4 | Runtime shutdown waited for admitted review/compaction commands that had not received lifetime cancellation. Both now request their exact provider stop during quiescence, retaining phase ordering, deadlines and checkout authority until cleanup is confirmed. | `tests/server/runtime-shutdown-isolated-cancellation.test.ts`, `isolated-run-controller.test.ts` and `conversation-compaction-commands.test.ts`: prelaunch cancellation, deferred cleanup, unconfirmed ownership and no false success. |
| S5 | Terminal output disconnected a valid shared runtime backlog above 1 MiB. Terminal delivery now shares the existing transport policy, retaining its 64 MiB cap and 5-second stall deadline. | `tests/server/terminal-socket.test.ts`: hydration, progress, stalls, oversize, immediate/async write failure and delivery ownership. |
| X1 | Two assertions assumed English number grouping. They now verify the existing system-localized counts; prompt rejection and unenforced-budget wording remain asserted. | Both affected DOM suites: 19 passed under `ca_ES.UTF-8` and 19 under `en_US.UTF-8`; original code failed two assertions in Catalan. |

## Claims requiring different treatment

- **S1:** the existing checkpoint command explicitly confirms whole-project
  restoration. A disposable Git repository proved that later unstaged edits
  have no automatic recovery snapshot, while later untracked files survive and
  staged blobs remain in the unchanged real index. Conversation ownership,
  verified checkout paths and shared-checkout active-run exclusion are enforced.
  This behavior is unchanged from public v54; a recovery snapshot/Undo remains
  a separate safety improvement.
- **S2:** the capability-refusal example is already covered by
  `provider-run-admission-cleanup.test.ts`: an exact no-spawn receipt permits
  failure settlement and retry. Unexpected/post-start throws intentionally
  retain ownership. Clearing ownership on every synchronous throw is unsafe.
- **D2:** actual SQLite query plans confirm compaction queries can scan history
  by turn ID. No user-visible latency threshold was established by that query
  plan alone. Indexing remains a separate measured performance follow-up.
- **Windows ARM64 cold shell startup (Refs #356):** the managed-action
  helper's ComSpec-unset PowerShell fixture took 5.8-16.5s to print its first
  marker on fresh `windows-11-arm` runners (0.3s on x64). The cause was
  architecture, not ConPTY. The helper is an AnyCPU .NET Framework image built
  by the in-box `csc`, which cannot target ARM64, and Windows 11 ARM64 runs
  every such image as x64 under emulation (`xtajit64se.dll` and
  `Framework64\clr.dll` loaded, with or without a 4.8.1 TargetFramework
  attribute). Windows PowerShell is an ARM64X image, so when the emulated
  helper created it, it also ran as x64. That first x64 PowerShell on a runner
  paid the one-time emulation cost for its x64 .NET images, about 6-16s.
  Later launches took 1.0s, against 0.25s natively. Direct launches from
  native Node were never affected; they loaded `FrameworkArm64\clr.dll`.
  This is also why warming PowerShell from Node did not help: it warmed the
  native ARM64 images, not the x64 ones the helper used
  ([run 47189239427](https://github.com/eduardtomas1/inertia/actions/runs/47189239427),
  [run 47283876523](https://github.com/eduardtomas1/inertia/actions/runs/47283876523)).
  The helper now reads the payload's PE machine. On an ARM64 host it creates
  an ARM64 or ARM64X image with `PROC_THREAD_ATTRIBUTE_MACHINE_TYPE` set to
  ARM64, which is what a native parent gets by default. x64, x86 and AnyCPU
  payloads keep their default architecture, because forcing ARM64 on them
  fails with error 216. Bare command names and x64 hosts are unchanged. On
  three fresh ARM64 runners the first helper-launched PowerShell printed its
  marker in 0.66-0.76s, and later launches took 0.6s
  ([run 47284929217](https://github.com/eduardtomas1/inertia/actions/runs/47284929217)).
  The fixture is back on the shared 4s marker deadline. A new ARM64-only case
  asserts that the helper-launched shell loads no x64 emulator. Both passed in
  two complete release shards 5/6 on fresh ARM64 runners (302 files), in a
  single-file ARM64 run and on x64
  ([run 47286599408](https://github.com/eduardtomas1/inertia/actions/runs/47286599408)).

The database permission and worktree permission witnesses require an
unprivileged POSIX user. Their Windows cases remain covered by injected
operational errors and portable ownership assertions; they do not claim POSIX
permission semantics on Windows. Provider and Private Connect regressions use
synthetic/in-memory services and never spend a real reset credit.

The combined `a74fc93b` gate passed 8,553 tests, 1,310 portable contracts and ten
native macOS ARM64 scenarios before these later corrections. Those results are
baseline evidence, not certification of the subsequent commits. PR #357 tracks
final combined validation and the separate Windows managed-action Stop and
usage-popover geometry corrections. The Linux Limits fixture now owns a real
private D-Bus/Secret Service session and asserts encrypted storage; it does not
weaken the production refusal to store credentials with a plaintext backend.

## Status on v0.0.92

Re-triaged on 2026-12-10 against `afb26f54e` (v0.0.92). Every finding was
checked against current source, not against the earlier evidence. Statuses:
**fixed** (the reported defect is gone; the PR and code or test that proves it
are cited), **by-design** (a recorded decision to keep the behavior),
**deferred** (still present, but it is structure, tests, tooling or unmeasured
performance rather than a correctness or safety bug), **unconfirmed** (could
not be established on this host). No finding was obsolete outright. Gemini's
ACP harness was replaced by Antigravity (#367), and the drift fixes P1, P4–P6,
P9 and P10 are present in all four current ACP adapters (Cursor, Kimi, Grok,
Antigravity).

Totals: 54 fixed, 6 by-design, 21 deferred, 2 unconfirmed, 0 still-present
correctness bugs. Every Critical and High correctness finding is fixed. The
two remaining High items (X2, P2) are structural.

| ID | Sev | Status | Evidence on v0.0.92 |
| --- | --- | --- | --- |
| X1 | High | fixed | #357; #393 pins LANG/LC_ALL/TZ for tests and collates with fixed English |
| X2 | High | deferred | `scripts/check-architecture.mjs:17` ceiling remains; structural |
| X3 | Med | by-design | Released migration lineage is immutable; #391 added a fallback without rewriting migration 18 |
| S1 | Crit | fixed | #359: durable "Before checkpoint restore" recovery checkpoint persisted before the first destructive Git call, with a 60 s deadline (`src/server/runtime/checkpoint-restoration.ts:47-67`); `checkpoints.test.ts`. Whole-project scope stays, behind explicit confirmation |
| S2 | High | fixed | Refusal receipts clear ownership only for proven no-spawn (`turn-controller.ts:895-907`); `provider-run-admission-cleanup.test.ts` |
| S3 | High | fixed | #357: result handler wrapped (`turn-controller.ts:859-867`); `turn-controller-result-persistence.test.ts` |
| S4 | High | fixed | #357/#359: bounded quiescence, then owned-resource phases still run (`runtime-shutdown.ts:102-141`); `runtime-shutdown-*.test.ts` |
| S5 | High | fixed | #357: `terminal-socket.ts:9` delegates to `sendRuntimeEvent`; `terminal-socket.test.ts` |
| S6 | Med | deferred | #392 reads status once per activity; per-event timer re-arm remains (perf, unmeasured) |
| S7 | Med | fixed | #399: `SerializedRuntimeEvent`, serialized once per distinct payload (`runtime-sequencing.ts:204`) |
| S8 | Med | deferred | #392 replaced the predicate snapshots; the discarded `currentSnapshot()` at `index.ts:1050` and the detached-policy snapshot remain (perf) |
| S9 | Med | fixed | #359: `DocumentAttachmentError` allowlist (`runtime/attachments/attachment-errors.ts:6`) |
| S10 | Med | fixed | #359/#605: title re-read and written without an intervening await, truncated by grapheme (`message-send-command.ts:973-978`, `conversation-title.ts`) |
| S11 | Med | fixed | #359: `state()` only filters; the clear is locked, tombstoned and session-bound (`agent-workflow-controller.ts:375-380`) |
| S12 | Med | fixed | #359: async zlib (`turn-git-artifacts.ts:166-167`) |
| S13 | Low | fixed | #359: cancel markers only while preparing (`duo-launch-coordinator.ts:253`). The per-conversation workflow maps are still unpruned (minor, deferred) |
| S14 | Low | fixed | #777: one `privateConnectRefusal` gate for all Private Connect entry points (`index.ts:988,1098-1108`) |
| S15 | Low | deferred | Structure |
| D1 | Crit | fixed | #357/#359: operational failures abort, inconsistent schemas refuse startup without replacement, originals are preserved; `database-recovery*.test.ts` |
| D2 | High | fixed | #359: settlement filters include `conversation_id`; query-plan test in `stream-text-storage.test.ts` |
| D3 | Med | fixed | #357: `notAdded` only when inspection proves absent (`git/worktrees.ts:728`); `git-worktree-cleanup.test.ts` |
| D4 | Med | fixed | #359: Git 2.36 admission (`git/worktree-support.ts:15`) |
| D5 | Med | fixed | #400: bounded per-connection statement cache |
| D6 | Med | by-design | Startup validation kept deliberately; a clean-shutdown sentinel cannot prove the database was not modified afterwards |
| D7 | Med | fixed | #392: `git.diff` broadcasts only on review change (`source-control-commands.ts:491`). The bracketing identity spawns are by design |
| D8 | Med | by-design | CAS writes return the actual stored row, and the caller publishes that real state (`duo-launch-coordinator.ts:695`); no lost-race failure reproduced |
| D9 | Low | fixed | #400: targeted reference query, strict codec kept |
| D10 | Low | deferred | Structure |
| D11 | Low | fixed | #391 (closes #368): bounded migration 18 fallback |
| D12 | Low | fixed | `removeWorktree(force)` deleted (d4b26d6a1); `removeOwnedWorktree` keeps checkouts by design |
| D13 | Low | fixed | #359: Git label and incremental stderr counter |
| D14 | Low | deferred | The failure claim is disproven: built-app E2E `renderer-background.spec.ts:184,228` waits for `databaseBackup.lastValidatedAt`. The eval worker on a second SQLite engine remains structural |
| P1 | High | fixed | #357: termination always joined (cursor `:749`, kimi `:687`, grok `:740`, antigravity `:715`); `cursor-acp-cleanup-join.test.ts` |
| P2 | High | deferred | Structure. Four ACP adapters now, all carrying the shared fixes |
| P3 | Med | fixed | #359: `cursor-acp-failures.ts` sanitizes; other adapters use `sanitizeProviderFailureSummary` |
| P4 | Med | fixed | #359/#367: `AcpSecretRedactor` and `setEncoding("utf8")` in all four |
| P5 | Med | fixed | #359: `acpPermissionDetail` in all four |
| P6 | Med | fixed | #359: plan-mode refusal in all four (Cursor `cursor-acp-permissions.ts:82`) |
| P7 | Med | by-design | Two validation boundaries kept deliberately |
| P8 | Med | deferred | Structure |
| P9 | Low | fixed | #359: budget charged before parse, whitespace and CR skipped (all four `*-support.ts` / `cursor-acp-framing.ts`); `acp-line-budget.test.ts` |
| P10 | Low | fixed | #359: `promptInFlight` cancel gate in all four; usage and NUL validation |
| P11 | Low | fixed | #359: flag removed |
| P12 | Low | fixed | #359: one capped buffer with surrogate-safe trim |
| M1 | High | fixed | #394: amortized pruning; fsync skipped only for hot `runtime.state` |
| M2 | Med | fixed | #359: transient and permission failures retry on the next put (`detached-chat-draft-store.ts:420-452`). Unsafe or changed evidence stays fail-closed by design |
| M3 | Med | fixed | #357: `service-enable-failures.test.ts` |
| M4 | Med | fixed | #359: launchers and executables are revealed, not opened (`main/project-path-open.ts:94-110`); file links route through it |
| M5 | Med | deferred | Still present: about 19 runtime `NODE_ENV` checks in `src/main`, and the main `define` (`electron.vite.config.ts:67-74`) does not set `NODE_ENV`. Packaged E2E and package-smoke depend on these hooks, exploiting them needs local launch-environment control, and removing them needs replacement artifact certification |
| M6 | Med | by-design | Revalidation kept; metadata cannot prove the bytes are unchanged |
| M7 | Med | unconfirmed | Needs native Electron session or RSS measurement |
| M8 | Med | by-design | Distinct cleanup evidence per branch; no deduplication while cleanup semantics differ |
| M9 | Low | deferred | Structure; no mismatched channel found |
| M10 | Low | fixed | #359: `runtime-supervisor.ts:119` |
| M11 | Low | fixed | #459: dead `launchAppImage` and `installAppImageUpdate` removed. The per-boundary hashes are by design |
| M12 | Low | fixed | #359: ASCII comparison (`app-update-handoff.ts:262-264`) |
| M13 | Low | deferred | Perf, unmeasured |
| M14 | Low | fixed | #589: bounded retained notification set (`main/index.ts:623-630`) |
| M15 | Low | fixed | #359: typed codes, explicit `uncertain` (`private-connect/service.ts:635`) |
| R1 | High | fixed | #401: streaming store; `streaming-render-isolation.dom.test.tsx` |
| R2 | High | fixed | #359: memoized `previewEditable` (`FilesPanel.tsx:305`) |
| R3 | Med | fixed | #359: `turn.tsx:435`; `response-timeline-virtualization.test.ts` |
| R4 | Med | fixed | #359: publish on change only |
| R5 | Med | fixed | #359: removes only submitted IDs after accepted ownership |
| R6 | Med | fixed | #359: layout seeded from last measurement |
| R7 | Med | fixed | #359: 200 ms debounce, identity dependencies |
| R8 | Med | fixed | #359: explicit `reconciliationState` (`useMultiSpawn.ts:960-963`) |
| R9 | Med | deferred | `react/refs`, `react/purity` and related rules still off (`.oxlintrc.json:15-20`) |
| R10 | Med | deferred | Structure |
| R11 | Low | fixed | #389: stable line ref (`FilesPanel.tsx:364`) |
| R12 | Low | fixed | #359: running turn uses its own stream (`hooks/usePlanSteps.ts:47`) |
| R13 | Low | fixed | #389: listener bound once (`viewport.tsx:1172-1174`) |
| T1 | High | fixed | #359: `Number.isSafeInteger` (`run-state-schema.ts:14`) |
| T2 | Med | deferred | #393 added the `never` exhaustiveness check (`server-event-discriminants.ts:472`); field-level linkage or zod is not done |
| T3 | Med | deferred | Renderer-only packages still in `dependencies`; moving them needs notices and six-target package proof |
| T4 | Med | deferred | Tests |
| T5 | Med | deferred | Tests |
| T6 | Med | deferred | Windows durations refreshed (#797, #803); suite cost remains |
| T7 | Low | unconfirmed | Windows-only; needs a native sharing-violation witness |
| T8 | Low | deferred | Structure |
| T9 | Low | fixed | #393: renderer-specific floors removed; global floors 81/76.5/82/83.5 (`vitest.config.ts:95-99`) |
| T10 | Low | deferred | Tooling |
| T11 | Low | deferred | Tests |

Focused verification on v0.0.92 (macOS ARM64, Node 22): 23 suites covering
the Critical, High and fixed Medium rows pass, 691 tests with 7 platform skips.
Windows-only (T7) and native-Electron (M7) behavior was not exercised.
