# Cross-platform performance evidence

Inertia keeps performance evidence in test-only benchmark harnesses. The
harnesses do not widen the preload API, persist product telemetry, change GPU
selection, relax the Electron sandbox, or bypass filesystem and process-tree
checks.

## Reproduce the measurements

Use Node 22 from `.nvmrc` and the reviewed dependency graph:

```sh
npm ci
npm run benchmark:platform
npm run benchmark:desktop
npm run benchmark:renderer-primitives
```

`benchmark:platform` measures product filesystem traversal, nested Git status,
identical SQLite append fixtures, active provider-stream decoding, a
representative production ProviderManager/CLI-harness lifecycle, confirmed
process-tree termination overhead, raw process startup, deterministic terminal
framing, and a real node-pty lifecycle. It writes
`performance-results/platform-<platform>-<architecture>.json`.

The same command also runs `tests/performance/checkpoint.benchmark.test.ts`,
which times five repeated checkpoints of a 20-file and a 12,000-file
repository with one edited and one untracked file, and writes
`performance-results/checkpoint-<platform>-<architecture>.json`. Because a
checkpoint reuses the repository index, unchanged tracked files should cost
almost nothing; the smoke gate fails when the large median exceeds six times
the small one or 10 s. On an Apple Silicon Mac the ratio is about 1.0 to 1.3
(roughly 110 ms and 140 ms); the previous capture measured 18.0 (97 ms and
1,755 ms).

`benchmark:desktop` builds Inertia and launches the real Electron application
under `NODE_ENV=test`, which deliberately disables provider discovery. It is a
provider-disabled test-mode baseline for a fresh-profile launch, a reused-profile
launch, 1.5 seconds of idle CPU/RSS, an authoritative 300-turn/600-message
transcript, a separate recovered compatibility-history stress case, file-tree
interaction, terminal creation, split-chat activation, forced-GC post-close
reclamation, eight repeated Files/Terminal/split open-close cycles, a 600-frame
long-session soak, shutdown, display scale, GPU feature observations, and
per-process metrics
for the main, renderer, supervised utility runtime, GPU, and other Electron
utility processes. It writes
`performance-results/desktop-<platform>-<architecture>.json`.
The renderer series forces a V8 collection before each sample and records both
live JavaScript heap and operating-system working set. Treat peak working set as
a high-water observation, not proof of retained live work; use the post-close,
repeated-cycle, and soak deltas to decide whether product optimization is due.
The deterministic streaming scenario measures the full provider-to-paint path,
stage-by-stage attribution, visible update gaps, long tasks, frames, WAL growth,
and memory. A stable/local run records five isolated samples; hosted CI records
three so it remains bounded while still measuring more than one run. Every
stage reports sample count, minimum, median, p95, and maximum, and the JSON keeps
the raw per-sample runtime and renderer marks. Its required stable-host targets
are under 100 ms to first paint and under 100 ms at p95 between visible updates;
under 50 ms remains aspirational.
The enforced cross-platform ceiling is intentionally looser so noisy hosted
runners catch catastrophic regressions without pretending to be a lab.
The platform report separately compares first-flush candidates of 12, 16, and
24 ms across the 64, 80, and 96 ms sustained persistence/projection cadences
with exact write, byte, CPU, memory, and ordering evidence. The selected
baseline is 12 ms first flush and 64 ms sustained cadence because the desktop
provider-to-paint measurements below confirmed the candidate's lower first
paint latency without increasing sustained update count or WAL growth.

`benchmark:renderer-primitives` compares the production renderer workspace
ordering path with its replaced per-comparison locale setup. It warms both
paths, records seven samples of 25 repeated 540-entry sorts, and asserts that
both produce the same directory-first, natural, case-preserving order. It is a
profiler-friendly engineering benchmark rather than an absolute timing gate.

Platform streaming reports retain every visible gap alongside its source wait,
buffered wait and SQLite write time, with matching array indices. Source callback
gaps are recorded separately. This makes a failed wall-time sample diagnosable;
none of these components is subtracted from the enforced latency budgets.

`npm run benchmark:platform:smoke` adds deliberately generous catastrophic
budgets to every exploratory cadence: first-projection samples stay below
500 ms, and sustained visible gaps stay below 500 ms at p95. Only the shipped
12/64 cadence also has the tighter 75 ms median first-projection and 175 ms p95
visible-gap ceilings. Maximum visible gaps remain diagnostic evidence rather
than an additional single-sample gate. For example, [main CI run 34040805795](https://github.com/eduardtomas1/inertia/actions/runs/34040805795/job/101507203513)
recorded one 798.802 ms gap on Windows ARM64 while that candidate's p95 was
95.607 ms: the source waited 215.856 ms, the buffer waited 582.493 ms, and the
SQLite write took 0.453 ms. The source itself also stalled for 507.909 ms.
All raw samples and their components remain in the report; the gate does not
subtract host time, discard slow observations, or retry until a sample passes.
Hosted CI is too noisy for lab-grade latency gates, so the smoke gate also checks structural
properties such as bounded terminal frames. CI runs both harnesses on native
Windows x64 and ARM64, Linux x64 and ARM64 under X11/Xvfb, and macOS x64 and
arm64 runners and retains the JSON reports for 14 days.

Native package smoke records authoritative main-process runtime-ready and
before-quit timestamps, the child exit timestamp, and post-exit cleanup timing
in `performance-results/package-*.json`. On Linux this measures the unpacked
application produced alongside the AppImage, not AppImage mount time.

## Fixture and measurement definitions

- Workspace list: 500 root files and 40 root directories, five measured runs
  after one warm-up.
- Workspace search: 480 nested files, five measured runs after one warm-up.
- Git scan: one root and eight nested repositories, three measured runs after
  one warm-up.
- SQLite append: three separately initialized databases, 500 messages per
  sample, after a separate warm-up database. No sample inherits rows from a
  previous sample.
- SQLite fresh open: a fresh database and migrations. Operating-system cache is
  uncontrolled; this is not described as a cold storage-cache result.
- Active provider stream: 5,000 ordered NDJSON events fragmented across
  non-record-aligned input chunks and checked through the production line and
  total-event budgets.
- Provider harness lifecycle: three representative Claude CLI runs through the
  production ProviderManager, child-environment sanitation, provider invocation,
  process spawn, bounded NDJSON decoder, 200 ordered stream callbacks, result
  normalization, and owned run settlement.
- Process-tree lifecycle: three native Node children stopped through Inertia's
  confirmed process-tree terminator. This isolates termination overhead and is
  not labeled as an end-to-end provider run. Windows uses
  taskkill/child-resource confirmation; POSIX uses a detached process group.
- Terminal framing: 10,000 ordered one-character PTY callbacks. Delivery is
  capped at 16,384 UTF-16 code units per terminal payload and eight milliseconds
  before a partial flush.
- Real PTY lifecycle: three node-pty launches that each emit 2,000 lines and
  exit normally. Each line has explicit record, ID, and payload delimiters. A
  stateful terminal parser accepts only complete CSI/OSC controls and CR, LF,
  or CRLF record boundaries before asserting all 2,000 IDs and payloads in
  order. Focused fixtures reject dropped, reordered, duplicated, fused, or
  malformed records and controls. On Windows this exercises node-pty's ConPTY
  backend.
- Desktop cold start: a fresh Electron profile with a pre-seeded runtime
  database in provider-disabled `NODE_ENV=test`; operating-system cache is
  uncontrolled.
- Desktop warm start: the same provider-disabled profile and database only
  after the prior utility-runtime PID is confirmed gone.
- Authoritative long conversation: 300 turns created through
  `beginAgentTurn`, valid running/settled lifecycle transitions, turn-owned
  user/assistant messages, representative Markdown/code, plans, reasoning,
  activities, and Git artifact summaries. The report asserts no compatibility
  disclosure, virtualization, 300 total timeline rows, bounded mounted rows,
  real `.message-scroll` scrolling, changed scroll positions, top/bottom
  reachability, DOM descendants, and 120 post-animation-frame samples. The
  report estimates the observed refresh cadence, separates animation-frame
  intervals from `longtask` observations, records median/p90/p95/maximum frame
  intervals, and correlates overruns with row remounting and layout measurement
  only as observational co-occurrence—not proof of causation.
- Recovered compatibility history: a separate legacy/orphan fixture starts
  collapsed, mounts content only when opened, and releases it on close. It is
  not used as ordinary long-conversation scrolling evidence.
- Follow-latest streaming: starts at the live edge, checks the real
  `.message-scroll` viewport, simulates reader navigation away from the bottom,
  verifies streaming does not force-follow history, then records whether Jump
  to latest reached the bounded streaming threshold, its immediate gap, final
  answer visibility, and the post-settlement gap. The final settled viewport is
  required to be within two pixels of the real bottom; no threshold result is
  labeled as exact bottom reachability.
- Workspace release: records DOM nodes, mounted virtual rows, terminal panels,
  xterm containers, loaded workspace surfaces, and split panes immediately,
  five seconds, and thirty seconds after tools, terminal, and split view close.
  JavaScript heap and process working sets remain separate observations.
- Long-session soak: five authoritative 120-frame scroll passes (600 real
  viewport frames) interleaved with tool cycles, with post-soak JS heap,
  renderer working set, and mounted-row samples.
- Prefetched-surface first opens: Settings and the command palette are loaded
  during idle time, so they must open without a lazy handoff. The fresh-profile
  launch opens both once as an ungated warm-up. Five later relaunches of the
  same profile and database each wait 1.5 seconds of idle and open both again.
  Every one of those opens must show the surface before the task that delivered
  the click or shortcut ends; a surface that was not loaded can only appear in
  a later task. The cold New duo dialog is measured the same way as the
  control and must appear in a later task. The fastest of the five relaunches
  must also stay under 100 ms (250 ms on the hosted Intel macOS runner). The
  report keeps the warm-up, every sample and the minimum/median/p95/maximum of
  each surface.
- Runtime payload budget (`tests/server/runtime-payload-budget.test.ts`, part
  of `npm test`): 1,000 conversations with one completed turn each, 200 of them
  archived, and one chat with 40 turns of eight command activities filled to
  the 32 KiB activity and 256 KiB turn detail limits. It records the shell
  snapshot's JSON bytes and the median of five build-and-serialize samples,
  the latest history page as a `request.result` event, one full-size
  `agent.activity` event, and one `conversation.shell.updated` event with 20
  runs, each against a fixed ceiling. Every event also passes the renderer's
  event schema.
- Split workload: Inertia's supported two-chat split view. Inertia intentionally
  owns one primary `BrowserWindow`; the benchmark does not invent a multi-window
  architecture.

Reports contain runtime, OS, CPU model/core count, RAM, display/session facts,
and GPU feature status. They exclude hostnames, account names, workspace paths,
environment contents, prompts, credentials, and provider output.

The desktop report describes the exact Electron process environment with a
normalized `displayServer` (`x11`, `wayland`, or `none`), normalized
`sessionType`, and boolean `displayPresent`/`waylandPresent` fields. It never
stores raw display identifiers. The platform report is a separate Node-process
observation and must not be used as a proxy for an Xvfb-wrapped desktop run.

## Same-host optimization evidence

### 2026-08-22 benchmark-first pass

The baseline was `3ab2be7d126a3ccd648889ed53145e481a3204ba` on
macOS arm64 with Node 22.23.2. The server workspace result compares the median
of three complete baseline report medians with the median of five optimized
report medians. The renderer primitive result is the median of five independent
benchmark invocations; every invocation contains seven measured samples after
a warm-up. Each desktop result is the median of three complete reports, and
each report contains five isolated streaming samples.

| Scenario | Baseline | Optimized | Change |
| --- | ---: | ---: | ---: |
| 540-entry server workspace list | 17.016 ms | 9.766 ms | 42.6% faster |
| 25 × 540-entry renderer workspace sort | 190.78 ms | 13.23 ms | 93.1% faster |
| First provider delta → painted text | 32 ms | 20 ms | 37.5% faster |
| Streaming visible-update p95 | 76.1 ms | 76.1 ms | unchanged |
| Visible updates per stream | 11 | 11 | unchanged |
| SQLite WAL after five streams | 4,198,312 bytes | 4,173,592 bytes | 0.6% lower |

The workspace change reuses immutable `Intl.Collator` instances in the server
page ordering and renderer tree ordering paths. It preserves the existing
locale, numeric, case-sensitivity, directory-first, and path-tie semantics;
the focused workspace contracts assert that order. The stream change moves
only the first durable projection from 24 ms to 12 ms. The 64 ms sustained
cadence, 16,384-character safety valve, persist-before-project ordering,
terminal flush, and output limits are unchanged.

Three final desktop runs at each stream setting kept long tasks at zero,
mounted-row bounds intact, and cleanup/soak memory within the existing range.
The renderer bundle measurements were unchanged to 0.1 KiB. Coarse cold start,
Files first-open, terminal, and split timings varied across runs and are not
claimed as improvements.

The final-tree Electron capture below is visual no-regression evidence for the
affected streaming surface. It uses the deterministic README fixture and shows
the real dark-theme Work view during an active streamed response; latency
claims come from the instrumented desktop reports above, not from the image.

![Inertia Work view during an active streamed response](screenshots/inertia-performance-streaming-no-regression.png)

The investigation rejected these hypotheses:

- Loopback WebSocket deflate reduced bytes but took 11.8–29.4 ms versus
  3.4–4.7 ms plain and consumed materially more CPU, so compression stays off.
- Reusing timestamp formatters produced a large percentage microbenchmark win
  but saved too little absolute work at the bounded mounted-row count; that
  experiment was removed after desktop results stayed inconclusive.
- Transcript virtualization already held six mounted rows across 300 turns at
  approximately 120 Hz with no long tasks, so overscan, row estimates, and
  subscription fanout were left unchanged.
- Search, Git, database write, provider lifecycle, terminal framing, resource
  cleanup, packaging, and bundle inspection did not reveal an evidence-backed
  product change in this pass.

The first untouched desktop baseline also exposed a benchmark race: native
`<details>` became open before React committed recovered-history children. The
harness now waits for those children before counting them; one pre-fix run
failed and the next passed, while all six post-fix desktop runs passed.

### 2026-10-05 tool activity hot path

Before this change every Codex `item/commandExecution/outputDelta` became a
running activity update. Each one read and rewrote the activity row, rewrote
the command's workspace run, sent an `agent.activity` event carrying the whole
detail, and sent a conversation shell event (three queries) although nothing in
the shell had changed. The renderer then re-sorted every conversation and
replaced its snapshot for each of those events.

Running updates to an activity that already exists are now kept in memory and
saved, then shown, at most once per 64 ms window, the same sustained cadence as
streamed text. A new activity, a terminal update, an approval or input request,
a plan, renderer hydration and turn settlement save pending updates first, so
activity events keep their order and nothing is shown before it is saved. A
failed timed save fails the turn like a failed text save. The conversation
shell is sent only when a command's workspace run is created or changes label
or status, or when work resumes after a retry or a delegation, and the
renderer keeps its snapshot object when a shell event matches what it already
shows.

Codex command output is now one Output section, appended without a heading
per chunk and without trimming whitespace. The Codex event handler holds the
unfinished last line of each command and releases it at a line feed, at a
carriage return followed by more output, before terminal input, when the
command completes, or once it passes 1 KiB (cut at its last space, or whole
when it has none). An open private key block is held until its END line, up to
16 KiB. Each released piece is scrubbed whole, so a credential (`ghp_`,
`Bearer`, `xoxb-`, a JWT, a private key) or a workspace path that arrives split
across chunks is redacted like one that arrives in one piece. Credentials are
still scrubbed one piece at a time, so a secret that straddles the 1 KiB cut of
a single line longer than 1 KiB relies on the projection's rescan of the open
line, which starts at its last line feed and covers at most 1 KiB. The cost is
latency for an unfinished line: a prompt without a line feed shows when it
ends, when the command completes, or at 1 KiB.

The completion no longer repeats the command, nor the output that already
streamed. Codex stops sending output deltas after a per-command limit, so when
the completed output is longer than what streamed and continues it (checked on
the last 64 streamed characters), the unseen ending is appended; when it
differs, the completed output is added as its own Output section. Before, a
repeated identical chunk was dropped and every chunk got its own `Output:`
heading, then the completion appended the command and the whole output again.

Once an update would not fit in what is left of the 256 KiB per-turn detail
budget, the activity keeps the detail it has, including its command line, and
the new part is dropped. Before, that update cut the stored detail down to the
few characters left, which could replace the command line with a fragment of
the omission marker.

Five hundred output deltas delivered in ten 64 ms windows
(`tests/server/provider-activity-lifecycle.test.ts`). After the change the
twelve writes are the ten windows, the unfinished last line released when the
command completes, and the completion itself:

| Measure | Before | After |
| --- | ---: | ---: |
| Activity row writes | 501 | 12 |
| Workspace run writes | 501 | 1 |
| `agent.activity` events | 502 | 13 |
| Bytes in those events | 2,751,255 | 37,008 |
| Conversation shell events | 502 | 2 |
| Stored detail for 4,390 characters of output | 13,325 | 4,417 |

Payload budgets on the same Mac (`tests/server/runtime-payload-budget.test.ts`):
the shell snapshot of 1,000 conversations is 2,023,310 bytes and takes about
10 ms to build and serialize (ceilings: 2,200 bytes per conversation and
250 ms, loose enough for hosted runners); the latest history page of the heavy
chat holds 20 of its 40 turns in 5,513,713 bytes (ceiling 6 MiB); one
full-size `agent.activity` event is 34,345 bytes (ceiling 36 KiB), so the
4 MiB replay ring holds about 122 of them; one shell event with 20 runs is
9,690 bytes (ceiling 12 KiB). The fixture output is ASCII and the ceilings
hold only for that: the limits count UTF-16 characters, so 32 KiB of
three-byte characters is about 96 KiB in one event. The runs carry `canStop`
as stored (`false`); the live value adds at most one byte per run.

`npm run benchmark:desktop:built`, three interleaved runs each of a main build
(`b6865e11`) and this branch on the same Mac, medians: first streamed delta to
paint 22 vs 21 ms, p95 visible-update gap 76.8 vs 76.3 ms, completion to final
paint 276 vs 262 ms, 300-turn transcript p95 frame 10.2 vs 10.0 ms, warm
runtime interactive 1,221 vs 1,205 ms, and no long tasks in either. Cold
runtime interactive moved between about 1.2 and 1.4 s in both builds (1,291 vs
1,432 ms here; a second interleaved set against the branch just before this
change measured 1,391 vs 1,205 ms), which is run-to-run noise.

Still open: tool output travels inline in history pages and activity events
instead of loading when a row is expanded, archived chats stay in the shell
snapshot, and the desktop benchmark streams text only, so it does not exercise
tool activity.

### 2026-12-26 turn event projection

`benchmarks/turn-event-projection.test.ts` drives the production
`TurnController` with a fake provider in a chat that already holds 20 turns
and 800 delegated tasks, and reports the CPU time the local runtime spends per
provider event: 4,000 streamed text deltas, 1,000 command output deltas and
1,000 delegated task updates, best of three rounds.

```sh
npx vitest run --config vitest.benchmark.config.ts benchmarks/turn-event-projection.test.ts
```

A CPU profile of a turn of the same shape on V0.0.96 showed three costs that
did not depend on what the event carried:

- 13% of the CPU compiled SQL. The orchestration event store, the provider
  backing, merge-back and history reads and the workspace path authority
  prepared their statements on every call. They now reuse the connection's
  prepared statements, like the rest of the persistence layer.
- Every text delta, text snapshot, approval, input request and plan
  acknowledged the run: a write transaction, about eight queries and six
  schema parses, almost always with nothing left to do. An acknowledgement
  that changed nothing is now skipped until the chat's orchestration log gains
  an event, after one indexed read of the log's head event. Orchestration
  entities change only through their own chat's log, so an unchanged head
  means an unchanged answer.
- Every delegated task update searched all delegated tasks of the chat for its
  parent and children, and checked the workspace folder on disk to obtain the
  path it redacts from provider text. The lookups now use the turn's own index,
  which holds at most 128 tasks, and the redaction root is the stored checkout
  path. A delegated task update for a chat whose folder was removed mid-run is
  now recorded like every other provider event instead of failing.

CPU per event on the same Mac (Apple M5 Pro, Node 22.23.2): three runs of each
revision, interleaved revision by revision in one session, shown as median
(lowest to highest):

| Revision | Text delta | Command output delta | Delegated task update |
| --- | ---: | ---: | ---: |
| V0.0.96 | 133.1 µs (131.5 to 189.2) | 27.3 µs (27.0 to 41.9) | 270.8 µs (244.8 to 397.2) |
| Prepared statements reused | 60.4 µs (57.0 to 73.3) | 28.3 µs (24.8 to 30.8) | 227.6 µs (218.5 to 282.9) |
| Delegated task lookups scoped to the turn | 66.1 µs (56.0 to 99.8) | 28.9 µs (26.1 to 42.6) | 144.1 µs (113.1 to 298.9) |
| Settled acknowledgements skipped | 12.4 µs (11.7 to 13.2) | 29.2 µs (26.2 to 30.0) | 142.0 µs (140.2 to 155.4) |

From V0.0.96 to the last row a text delta costs 90.7% less runtime CPU and a
delegated task update 47.6% less, by the medians. The Mac was shared with
other work, so a single run moves by up to a factor of two under load;
compare runs of one session only. Command output deltas were already batched
by the 2026-10-05 change and did not move. This is runtime CPU, not visible
latency: text is still shown at the 12 ms first and 64 ms sustained cadence,
so the gain is headroom when several chats stream at once and on slower
machines. The desktop benchmark was not run for this pass.

Measured and left alone: opening the store takes about 11 ms warm and starting
the runtime without providers about 38 ms, so startup is not bound by the
runtime; a Git status refresh spawns four or five Git processes per
repository, already in parallel; loading the latest page of the heavy chat
takes about 8 ms, close to half of it estimating the page's JSON size.

### Historical V0.0.21 to V0.0.24 evidence

The implementation baseline was `4640bbab6a49ffabd4dc211ef9d70b3c8c47e1e9`
(`v0.0.21`). Measurements used Node 22.23.2 on macOS arm64 25.6.0, an Apple M5
Pro with 15 logical CPUs and 24 GiB RAM. The desktop display scale was 2.0.

| Scenario | Baseline | Optimized | Change |
| --- | ---: | ---: | ---: |
| 540-entry workspace list, median | 21.462 ms | 16.855 ms | 21.5% faster |
| 10,000 terminal callbacks, frames | 10,000 | 1 | 99.99% fewer |
| 10,000 terminal callbacks, framed bytes | 890,000 | 10,088 | 98.9% fewer |

The terminal result is a deterministic worst-case framing fixture, not a claim
that every real terminal burst becomes one frame. Large output remains bounded
to 16,384-code-unit payloads, partial output flushes within eight milliseconds,
pending output flushes before exit or managed close, slow consumers are
terminated at the existing 1 MiB WebSocket backpressure ceiling, and disposal
cancels later sends. The real macOS PTY fixture completed in a 47.943 ms median;
every one of its 2,000 ordered lines was reconstructed and asserted.

Search, Git scan, SQLite, and raw process-spawn controls did not receive product
changes in this pass and remained within ordinary run-to-run noise. The desktop
harness was introduced with this change, so its provider-disabled test-mode run
is observational and is not presented as a general provider-enabled baseline or
a before/after optimization claim. The earlier V0.0.23 report also recorded
the following historical observations, but its 600-message fixture inserted
standalone messages and scrolled `.response-timeline`; those messages rendered
as recovered compatibility history and the assignment was a no-op. That result
is retained only as a baseline defect, not as normal transcript evidence:

- fresh-profile runtime interactivity in 733.5 ms and reused-profile
  interactivity in 497.8 ms;
- invalid compatibility-history scroll p95 of 9.7 ms with no frames over 25 ms;
- terminal creation in 26.0 ms and split-chat activation in 188.4 ms;
- shutdown with confirmed utility-runtime exit in 134.2 ms (workload run) and
  237.2 ms (warm relaunch).

The same run separated Browser/main, Tab/renderer, utility runtime, GPU, and
Chromium utility RSS/CPU. Renderer working set grew from about 165 MiB before
the workload to about 578 MiB after long-scroll, files, terminal, and split-chat
activation. The current benchmark keeps JavaScript heap, DOM/observer,
terminal-session, repeated-cycle, and soak evidence separate from OS
working-set retention. Working-set growth alone is not treated as a JavaScript
leak or a deterministic macOS gate; if live objects are released while native
Chromium memory remains high, the report classifies that as native retention.

### Final V0.0.24 stabilization sample

The final local sample used Node 22.23.2 on the same Apple M5 Pro/macOS arm64
host. Five deterministic streams produced these distributions in milliseconds:

| Stage | Min | Median | p95 | Max |
| --- | ---: | ---: | ---: | ---: |
| Provider delta → channel accepted | 0 | 0 | 1 | 1 |
| First-flush wait | 24 | 25 | 26 | 26 |
| SQLite append | 0 | 0 | 1 | 1 |
| Projection creation | 0 | 0 | 0 | 0 |
| Runtime serialization/send | 0 | 0 | 0 | 0 |
| Renderer WebSocket receipt | 0 | 0 | 1 | 1 |
| Renderer state projection | 0 | 0 | 0 | 0 |
| React live-text commit | 1 | 1 | 1 | 1 |
| Commit → visible paint | 2 | 4 | 7 | 7 |
| Total first delta → paint | 28 | 31 | 34 | 34 |
| Provider completion → terminal persistence | 0 | 1 | 1 | 1 |
| Terminal projection | 0 | 0 | 1 | 1 |
| Final Markdown commit | 51 | 52 | 53 | 53 |
| Final answer paint | 2 | 3 | 4 | 4 |

The end-to-end marker measurement was 29–35 ms to first visible paint and
88–92 ms from provider completion to the final painted answer. Reader
navigation was preserved in every sample. That completion figure is not
comparable with current reports: the final-answer paint marker is now recorded
only on the first frame where the persisted answer is visible and within the
live-edge threshold of the bottom (`tests/performance/desktop.benchmark.spec.ts`),
so it includes following the answer to the bottom after settlement. Three
local reports from a main build on 2026-10-05 measured 269, 276 and 281 ms.
Their stage medians account for about 16 ms of that (terminal persistence 1,
final Markdown commit 11, final answer paint 4); the rest is the wait for the
answer to reach the live edge, which no stage covers yet. The immediate
streaming bottom gap was at most 25 px; after terminal settlement and final
Git-artifact layout it was 0 px in every sample.

The renderer-receipt interval begins at a causal marker recorded immediately
before the runtime sends the WebSocket event. The separate send-accepted marker
remains in raw traces for same-process serialization/send cost, but it is not
used as the cross-process receipt origin because the renderer can receive the
message before the sender resumes after `send()`.

On the authoritative 300-turn transcript, the measured display cadence was
approximately 120 Hz. Frame intervals were 8.3 ms median, 8.6 ms p90, 9.3 ms
p95, and 16.8 ms maximum, with no observed long tasks. Six virtual rows stayed
mounted at both ends of the transcript; layout measurement was 1.5 ms median, 1.9 ms
p95, and 2.2 ms maximum. These are stable-host observations, not a general
claim that every device or hosted compositor is proven smooth.

After terminal, tools, and split view closed, terminal panels, xterm containers,
loaded workspace surfaces, and split panes were all zero immediately and after
5/30 seconds. DOM nodes remained bounded at 782/782/790 and JavaScript heap was
17.1/16.6/16.8 MiB. Renderer working set remained about 273 MiB, illustrating
why native Chromium retention is reported separately rather than called a leak.

## Platform investigation and limitations

### Windows

The shared file-list batching reduces repeated parent `realpath` work while
retaining per-entry parent identity checks, symlink rejection, and containment
verification. Terminal batching targets the small callback cadence observed
with ConPTY. Three-OS CI additionally exercises native Codex discovery,
node-pty, packaged startup/shutdown, Windows path handling, and the full E2E
suite.

Hosted Windows evidence does not isolate Microsoft Defender, installed NSIS
startup, NTFS storage type, integrated versus discrete GPU behavior, or every
DPI configuration. No Defender exclusion, unsafe temp relocation, forced GPU,
or DPI flag is added.

### Linux

CI measures native node-pty, file/Git traversal, desktop process metrics, PDF
and canvas E2E coverage, the unpacked application, AppImage creation and
validation, fuse state, and X11/Xvfb package smoke. Inertia keeps Chromium's
automatic GPU/Ozone selection and existing font fallbacks.

Hosted CI does not provide a native Wayland comparison, real AppImage
mount-to-first-paint timing, desktop font-family inventory, or representative
GPU hardware. Those require a physical Linux matrix; the reports record
normalized session type, display/Wayland presence, scale, and GPU status for the
exact desktop process so such runs remain comparable. The Linux package report
retains `packageKind: linux-unpacked`; software-rendered Xvfb GPU status remains
an observation rather than a physical-GPU claim.

### macOS

The same-host run measures APFS-backed traversal, native node-pty, CoreText
rendering through the real UI, scale 2.0, secure-storage-compatible startup,
and renderer/GPU process cost. Inertia does not use a blanket power-save
blocker, so this PR does not disable App Nap.

Local and pull-request packages are ad-hoc signed. They cannot substantiate
Gatekeeper quarantine, Developer ID notarization, stapled-ticket first launch,
or long background App Nap/power behavior. Those must be measured on a genuine
release candidate without changing signing or hardened-runtime settings.

On the local macOS 25.6 host, packaged smoke reached `runtime-stopped` and
`app-exit` but the Electron main process remained resident beyond the existing
15-second deadline. An isolated build of untouched `origin/main` at `4640bba`
failed identically, while the latest exact-main hosted macOS 15 package smoke
was green. This is recorded as a baseline host limitation rather than attributed
to this PR; exact-head hosted CI remains required before review readiness.

## Provider streaming and T3 Code comparison

Active streaming remains covered by deterministic provider protocol,
persistence, WebSocket coalescing, renderer projection, and E2E fixtures. The
platform benchmark additionally times bounded parsing of a deterministic 5,000
event stream and three provider-enabled representative runs through the
production ProviderManager and Claude CLI harness, including environment,
spawn, protocol, ordered callbacks, and settlement. A separate direct-child
scenario is named only as process-tree lifecycle overhead. The desktop benchmark
is explicitly provider-disabled `NODE_ENV=test`; it neither calls a live
external provider nor collects private provider output. Provider spawn/stop
correctness and complete process-tree confirmation remain release-blocking
through `test:portable` and the lifecycle suites.

On the same macOS host, the representative provider-enabled CLI harness
lifecycle completed in a 43.729 ms median while preserving all 200 ordered text
callbacks per sample. The separately named process-tree termination floor was
15.789 ms median; it is not presented as provider startup evidence.

T3 Code's current first-party design uses a persistent Rust resource-monitor
child with bounded in-memory history and OS counters, requests
`app.getAppMetrics()` only while diagnostics is open, and does not persist a
telemetry database. Its web and mobile clients share one connection runtime and
one authenticated RPC WebSocket per environment, with platform layers adapting
background and lifecycle capabilities rather than owning retry policy. See the
upstream [resource telemetry](https://github.com/pingdotgg/t3code/blob/5192f777fe54c2a2a359f6c25ecf5fbde46d49b0/docs/internals/resource-telemetry.md)
and [connection runtime](https://github.com/pingdotgg/t3code/blob/5192f777fe54c2a2a359f6c25ecf5fbde46d49b0/docs/internals/connection-runtime.md)
documents inspected for this comparison.

The useful pattern for this PR is demand and ownership, not implementation
copying: Inertia observes Electron process roles only inside the benchmark and
retains its existing one sandboxed renderer connection to one supervised
utility runtime, with provider and PTY children created on demand. Adding a
persistent telemetry sidecar or mobile connection layer would be an architecture
change outside measured optimization scope.
