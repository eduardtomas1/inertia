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
