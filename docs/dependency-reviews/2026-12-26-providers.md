# Provider integration review — 2026-12-26

Reviewed on `wip/v0.0.97-providers`, which starts at `c2db1057f` (v0.0.96) and
carries `release/v0.0.97` at `88b9b37c1` (the package and CI work of the
[same day's dependency review](2026-12-26.md)). It covers every provider
integration: what release each was last read against, what the provider has
shipped since, and what Inertia had to change. A second pass on the same day,
after an independent review of the first, is folded in: findings 4, 8, 9 and
10 changed, and findings 12 to 15 are new.

Sources: published npm packages (old and new contents compared), generated
Codex App Server schemas, provider changelogs and documentation, the drift
canary's reports, and provider command-line tools downloaded into a throwaway
folder and run with a clean home and an empty environment. **No signed-in
provider session was run and no account was used.** The last section lists
what therefore rests on schemas, changelogs and fixtures only.

## Why the drift canary was red

The scheduled runs of 2026-12-14 and 2026-12-21 failed in one place: the ACP
fence file did not list `session_rewound`, a session update that Agent Client
Protocol SDK 2.15.0 added. SDK 2.16 then removed that update again, removed
`usage` from the typed prompt response and added a `token_usage` update, so a
run on 2026-12-26 failed on those instead. Every other canary check passed
against the newest releases (Codex 0.180.0, Claude Code 2.1.358, Kimi Code
2.11.0, OpenCode 1.19.6, Antigravity 1.6.4, Grok Build 2.0.25, Pi 1.12.0 and
the Cursor command-line tool).

The fence file was compiled only by the canary, against the newest SDK, so it
had been out of step with the installed 2.15.0 without any local check
noticing. `tsconfig.test.unit.json` now includes
`scripts/provider-drift-sdk-surface.ts`, and `npm run typecheck` holds the
fences to the locked packages.

## Inventory

| Integration | Last reviewed | Current release | Canary |
| --- | --- | --- | --- |
| Agent Client Protocol SDK (Cursor, Kimi Code, Grok, Antigravity) | 2.15.0 | 2.16.1 (2026-12-24); 2.16.0 (2026-12-22) taken | Failed, now fixed |
| Claude Agent SDK / Claude Code | 0.3.346 / 2.1.346 | 0.3.358 / 2.1.358; 0.3.357 taken by the dependency review | Passed |
| Codex App Server | 0.175.0 | 0.180.0 (2026-12-23) | Passed |
| OpenCode 1 (SDK and server) | 1.19.6 | 1.19.6 | Passed |
| OpenCode 2 (owned server over HTTP) | 2.0.28 | 2.6.7 (2026-12-22) | Not covered before; added by this review and passing |
| Cursor SDK | 1.5.7 | 1.7.0 (2026-12-22), taken | Passed |
| Kimi Code | 2.10.0 | 2.11.0 (2026-12-23) | Passed |
| Grok Build | No version recorded; last provider update 2026-12-10 | 2.0.25 | Passed |
| Antigravity | 1.5.28 (the floor) | 1.6.4 | Passed |
| Pi | No version recorded; 1.9.1 was current at the last provider update, 2026-12-10 | 1.12.0 (2026-12-25) | Passed |

## Findings and fixes

Severity is what a person would see today: *breaks*, *degrades*, *cosmetic*
or *none*.

1. **ACP prompt usage (degrades).** SDK 2.16 validates the `session/prompt`
   response against a schema without `usage`, so the token totals that agents
   attach to it were dropped before Inertia saw them. `AcpPromptFrames` now
   keeps the `usage` object from the raw response frame for all four ACP
   adapters, and treats it as untrusted: only non-negative safe integers are
   kept. `acp-adapter-drift.test.ts` and `acp-prompt-frames.test.ts` cover
   well-formed and malformed values.
2. **ACP session total (degrades).** `usage_update` gained `cumulativeUsage`,
   the session's total including subagents. The adapters now read it, and it
   takes precedence over prompt-response usage. The four adapters each had a
   copy of the usage code; they now share `AcpUsageProjection`
   (`acp-usage-projection.test.ts`).
3. **ACP `token_usage` (none).** The new per-request update is sent only to a
   client that advertises `session.tokenUsage`. Inertia does not, and ignores
   one that arrives anyway. The alternative, advertising it and summing the
   counts per run, would report a second figure that disagrees with the
   session total whenever a subagent runs.
4. **Claude usage limit wait (degrades).** Since Claude Code 2.1.347 a retry
   notice can carry `usage_limit` with the time the limit resets: Claude
   waits for it, up to six hours at a time. Inertia's ten-minute retry budget
   ended such a turn with *Claude exceeded the retry time limit without making
   progress.* The activity row now says Claude is waiting for a usage limit
   and when it resets, and Inertia acts on the reset time
   (`claude-retry-budget.ts`):
   - *The limit resets within 12 minutes of the first retry.* The turn waits
     until two minutes past the reset. If Claude has not continued by then, it
     ends as usage-limited.
   - *It resets later, or Claude's own next attempt is later than that.* The
     turn ends as usage-limited at the first notice, with *Claude reached an
     account usage limit. Try again after it resets.* The chat shows the limit
     and its reset at once, not ten minutes later.
   - *The notice has no well-formed reset time.* The ten-minute budget
     applies as before, and the turn ends as usage-limited.

   Why these numbers. The runtime cancels a turn that stays in its retrying
   state for 15 minutes, with a message that says nothing about limits. A wait
   must end before that, so its ceiling is 14 minutes. Two of those are kept
   after the reset, for the difference between Claude's clock and this
   machine's, Claude's own retry and the first event of the answer. That
   leaves 12 minutes as the latest reset worth waiting for. A test holds the
   ceiling below the runtime's limit.

   Only a retry notice starts or ends a wait. The progress frames Claude
   sends between notices leave it alone; in the first version such a frame
   cleared it, and the turn then ended with the retry-time message. The notice
   also reports the exhausted limit and its reset time to the usage display
   and to resume-after-reset, when it names both and the chat runs on a Claude
   account. The SDK's types do not promise a separate `rate_limit_event`
   beside the notice, and the public changelog does not say. Tests:
   `claude-retry-budget.test.ts` (each case on a fake clock, and through the
   harness), `claude-rate-limit-negotiation.test.ts` and
   `claude-sdk-message-projection.test.ts`.
5. **Claude read-only commands (none).** Claude Code now asks before a
   read-only shell command that holds `$`, brackets, a comment, an
   assignment, a line break or a non-ASCII letter. Inertia shows the approval
   card with the exact command and runs it on approval;
   `claude-permission-broker.test.ts` now proves it for supervised and
   auto-edit access. No code change.
6. **Claude, other (none).** The new terminal reason `conversation_ended`
   gets the default wording. Inertia does not set `CLAUDE_CODE_EXTRA_BODY`,
   so the thinking settings Claude Sonnet 5.6 refuses are never sent.
7. **Codex App Server 0.176–0.180 (none).** The generated notification and
   request discriminants are identical to 0.175.0; the tables are marked
   reviewed against 0.180.0. Additions are optional fields and enum values:
   a `gatewaySpendLimitExceeded` error, which reads like the existing
   spend-limit errors, new plan types, and `clientTurnId` on turns. From
   0.180 some workspace-write sessions default to automatic approval review;
   Inertia already names the user as approvals reviewer on every thread
   start, resume, fork and turn.
8. **OpenCode 2 plugin policy (degrades later).** OpenCode 2.2.3 renamed the
   policy that denies plugins and documents the old `experimental.policies`
   form as deprecated. 2.6.7 still converts it, so nothing fails today, and
   discovery would refuse the server if it stopped working. Inertia now sends
   the form each version reads (`openCode2PluginDenyConfig`,
   `opencode2-native-conversation.test.ts`). Both forms were proved against
   the real 2.0.28 and 2.6.7 servers with the credential-free isolation
   proof. No turn was run against 2.6.7. What was compared is text: the nine
   route prefixes Inertia calls and 20 of the 21 event names it reads appear
   in both the 2.0.28 and the 2.6.7 binary (finding 15 is the one that does
   not). The drift canary now runs the same proof every week against the
   newest `@opencode/cli` (see [CI evidence](../CI_EVIDENCE.md)).
9. **Kimi Code 2.11 notices (cosmetic, adopted).** Kimi sends its retry
   notice (*Model request failed; retrying (attempt 2)*) and the new *Tool
   approval review unavailable* notice as structured `notice` updates only to
   a client that advertises `session.notices`; otherwise they arrive inside
   the answer text. Inertia now advertises the capability to Kimi Code and
   shows each notice as an activity row in the turn, where other providers'
   retry and waiting notices already appear: *Kimi Code warning: Model request
   failed; retrying (attempt 2)*, with Kimi's detail line under it. The shape
   comes from the published 2.11.0 package and the ACP 2.16 schema: a
   severity, a non-empty title and an optional description. A notice has no
   kind, so Inertia does not move the turn into its retrying state from one;
   that would mean matching the wording of a title. The other three ACP
   agents are not offered the capability, and a notice from them is still
   refused as an unknown update (`acp-adapter-drift.test.ts`,
   `kimi-acp-harness.test.ts`). Kimi reports no token usage over ACP, and its
   model list is unchanged.
10. **Cursor SDK 1.7.0 (none, taken).** The Cursor command-line tool's
    subagent updates are sent only when a client asks for them. For the SDK,
    1.6.1 and 1.7.0 were compared in the published packages:
    - *Sign-in key.* `Cursor.auth.login()` now asks Cursor for a personal key
      limited to two uses: trading it for a session (`cli:session`) and the
      Cloud Agents API (`agent:*`). 1.6.1 created an unrestricted user key.
      Only when the server answers that it has no such keys does the SDK
      create the old kind; it then sends one analytics event
      (`sdk.login.legacy_key_fallback`, with the SDK version, platform and
      architecture, no key in its body) over the authenticated analytics
      channel that run events already use, and waits at most two seconds for
      it. The key's name now ends with the sign-in time, and its lifetime
      stays 90 days by default, capped at 364. What Inertia reads back,
      `apiKey` and `apiKeyExpiresAtMs`, has the same shape; Inertia's check
      of the key does not depend on its prefix; and with `store: null`, which
      Inertia passes, the SDK reads and writes no credential file. The only
      step that differs by platform is opening a browser, which Inertia turns
      off. No problem was found, and a key that can do less is the better
      one to keep in Inertia's vault.
    - *Run status.* `WAITING_FOR_BACKGROUND_WORK` is set by cloud runs only.
      Local runs, the only kind Inertia starts, report `RUNNING`, `FINISHED`
      and `ERROR`, plus `CANCELLED` and `EXPIRED` for a run that was
      replaced. The message type is shared, so Inertia now reads run status
      messages: a waiting run shows the activity row *Cursor is waiting for
      background work* and carries on, and a status the bundled SDK does not
      declare fails the run like any other malformed output
      (`cursor-sdk-harness.test.ts`). The table is typed by the SDK's status
      list, so a status added by a later SDK fails the typecheck.
    - *Background commands.* A command a local run starts in the background
      now lives until its agent closes, not until the run ends. Inertia
      closes the agent, and then the worker's whole process tree, at the end
      of every turn, so such commands still stop with the turn.
    - *Auto-review.* Team review instructions apply only with the
      `autoReview` option, which Inertia does not set.
11. **Pi, Grok Build, Antigravity (none found).** Pi's RPC documentation is
    unchanged between 1.9.1 and 1.12.0. Grok Build and Antigravity publish no
    protocol changelog; the canary's version, help and ACP initialize checks
    pass on 2.0.25 and 1.6.4.

12. **ACP usage that is not valid (degrades).** A prompt response whose
    `usage` had no valid `totalTokens` produced a usage event with every
    field empty, and that event replaced the usage saved for the chat. One
    function now decides what a valid total is, for the prompt response and
    for the session total alike, and no event is built when neither a context
    window nor a valid total was reported. The rule is where the event is
    built; the store still accepts an empty row, because compaction writes
    one on purpose. A test that passed on an empty list now states the
    expected events (`acp-adapter-drift.test.ts`,
    `acp-usage-projection.test.ts`).
13. **Prompt usage kept with its prompt (none yet).** `AcpPromptFrames` kept
    the usage of the last prompt response until the next response replaced
    it. The value now belongs to the prompt and is dropped when the next
    `session/prompt` is written (`acp-prompt-frames.test.ts`).
14. **One version parser (none yet).** `openCode2PluginDenyConfig` had its
    own pattern, which was not anchored, so a version such as `2.0.28 custom`
    chose the 2.2.3 form. It now uses the parser the version floors use, and
    anything that parser refuses gets the older form
    (`provider-version-floors.test.ts`,
    `opencode2-native-conversation.test.ts`).

15. **OpenCode 2 revert events (open, not changed).** A run stops with
    *OpenCode 2 session changed while active.* when its session is moved,
    deleted, forked or reverted. The revert check looks for an event named
    `session.reverted`, which neither the 2.0.28 nor the 2.6.7 binary
    contains: both name their revert events `session.revert.staged`,
    `session.revert.committed` and `session.revert.cleared`. So that part of
    the guard has never matched; it is not a change between the two releases.
    A session with a staged revert is still refused when a run starts. The
    guard is left as it is: which of the three events an ordinary turn emits
    can only be seen in a signed-in run, and stopping on the wrong one would
    fail every OpenCode 2 turn.

## Models and prices

- New API keys start on the current model of the price tier they had.
  Anthropic keys get Claude Fable 5.2, Claude Opus 5.6, Claude Sonnet 5.6 and
  Claude Haiku 5.5; Opus and Sonnet cost what 5.5 did, and Fable 5.2 costs
  less than 5.1. OpenAI keys start on GPT-6.2 Sol, which costs what GPT-6.1
  Sol did ($2 and $10 per million input and output tokens). GPT-6.3 Astra
  ($8 and $40) is in the key's model list to choose; the first version made
  it the default, four times the price. `backend-preset-default-prices.test.ts`
  holds every default to a price ceiling in the bundled price list. Keys
  already added keep the models saved with them.
- The bundled price list is refreshed from LiteLLM commit
  `295a1f19eb87dce950aa611153636f5eac16f797`: 508 models, 41 added, 15
  repriced, none removed. It adds Claude Opus 5.6, Claude Sonnet 5.6,
  GPT-6.2 Sol, GPT-6.2 Astra and GPT-6.3 Astra.
- Native providers list their models at run time, so no other catalog
  changes.

## Packages

| Package | Update | Why |
| --- | --- | --- |
| `@agentclientprotocol/sdk` | 2.15.0 → 2.16.0 | Findings 1–3. 2.16.0 is past the three-day cooldown. Only its three lockfile lines change, edited by hand so the 27 `libc` fields stay; the notices file is unchanged. |

| `@cursor/sdk` | 1.6.1 → 1.7.0 | Finding 10. Published 2026-12-22, past the cooldown. Only the lines of its six lockfile entries change, edited by hand; the notices file is unchanged and `npm run check:dependency-audit` passes. |

Not taken: `@agentclientprotocol/sdk` 2.16.1 (inside the cooldown; its schema
is the same as 2.16.0), `@modelcontextprotocol/sdk` 1.32.3 (no change that
reaches Inertia; left to the weekly update), and the Claude Agent SDK and
Anthropic SDK, which the dependency review owns.

## Identity pins and canary

- `acp-v1/sdk-2.16.0/<provider>` for the four ACP adapters,
  `cursor-sdk/1.7.0/owned-worker-v1`, and
  `opencode-owned-server/sdk-1.19.6+http-2.6.7`.
- `scripts/provider-drift-sdk-surface.ts`: the prompt response fence is
  `stopReason` only, `token_usage` is listed as ignored, two new fences
  hold the `usage_update` and session-total fields Inertia reads, and two
  more hold the notice fields and the `session.notices` capability.
- The canary installs `@opencode/cli@latest` and runs the product's OpenCode 2
  isolation proof against it.
- `tsconfig.test.unit.json` includes that file.

## Not verified without a signed-in run

- Which ACP agents send `cumulativeUsage` or prompt-response usage today. The
  fixtures cover both; the Cursor command-line tool still defines the
  prompt-response form, and Kimi Code sends neither.
- The live shape of Claude's `usage_limit` retry notice, how long such a
  wait lasts in practice, and whether a `rate_limit_event` comes with it.
- Kimi Code's notices as a signed-in session sends them. Their two shapes
  were read from the published 2.11.0 package.
- That an OpenAI key can use `gpt-6.2-sol`. The id is in the bundled price
  list and in the model list of the Codex 0.180.0 binary.
- Codex 0.180.0 turns, approvals and the automatic approval review default.
- Cursor sign-in with SDK 1.7.0: that Cursor's servers accept the narrower
  key for the model list and for local runs. The SDK's own declarations name
  those two uses as what the key is for.
- OpenCode 2.6.7 turns. The server start, the version and model routes and
  plugin isolation were exercised, by hand and now by the canary; prompts,
  permissions and events were not.
- Grok Build 2.0.25 and Antigravity 1.6.4 beyond the unauthenticated
  initialize handshake.
- Four ACP harness tests (Antigravity sign-in discovery and session cancel,
  Grok and Kimi Code cancel with descendant cleanup) timed out in parallel
  runs on the busy review machine, on the untouched base commit as well. They
  pass in the serial `npm run test:portable` run.
