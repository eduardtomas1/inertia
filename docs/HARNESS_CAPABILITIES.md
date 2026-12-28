# Inertia harness capabilities

Inertia does not replace Codex App Server, the Claude Agent SDK, Cursor ACP,
Kimi ACP, Grok ACP, Antigravity ACP, or the OpenCode SDK with a
lowest-common-denominator agent loop. Each provider keeps its native protocol,
approvals, plans, reasoning, usage, cancellation, and extensions. Native
session continuity remains provider-specific: a harness may instead declare
bounded application context when the provider cannot resume safely. Inertia
composes reviewed capabilities above those harnesses through the existing
exact-turn host-tool boundary.

That distinction matters. A custom harness can make agents more reliable only
where the host owns real evidence, policy, lifecycle, and tools. A longer
system prompt cannot repair a dead transport, invent visual evidence, or turn a
model into an approval authority.

## Capability-pack contract

A compiled capability pack contains:

- a stable identifier and positive revision;
- bounded private provider instructions;
- provider-neutral host tools with process-local runtime validators;
- optional retired tools, which stay callable for provider sessions that
  registered them earlier but are neither advertised nor part of the
  definition digest; and
- evaluation tags, evidence kinds, and scenario identifiers.

The registry rejects duplicate pack, instruction, or tool identities before a
provider starts. It bounds the number and total instruction bytes, sorts packs
deterministically, computes a SHA-256 definition digest, and exposes a manifest
without exposing instruction bodies. The digest identifies reviewed metadata,
instructions, and tool schemas; the explicit pack revision identifies handler
behavior because runtime functions cannot be hashed reproducibly. Tool calls
still pass through Inertia's existing exact conversation, run, turn,
cancellation, approval, replay, size, and project-authority checks.

Packs are product code reviewed and shipped with Inertia. The runtime does not
load JavaScript, prompts, schemas, or handlers from a repository, npm package,
model response, or remote marketplace. That restriction is intentional: a
pluggable in-process harness would be an ambient-code-execution system, not a
safe customization feature.

## First compiled packs

`inertia.orchestration` composes the existing top-level chat-management tools.
Its guidance requires concrete ownership and success criteria, bounded
delegation, and inspection of the status and latest result, and states that
Inertia asks the user before every call that changes a chat, whatever the access mode.
Starting a child chat is explicitly not treated as evidence that its work
completed. A latest-result read on a chat that is still running returns
`result: null` with a `next` line pointing to the status tool; one whose
latest turn ended without a reply says so in `next`. An approval
the user leaves unanswered for five minutes resolves as a denial on the card
and returns `approval_timed_out` to the agent, which may ask the user to try
again. Chat and context tool arguments that fail Inertia's validation return
`invalid_arguments` with one `<field>: <problem>` line per problem and a final
line naming the tool to call again, on every provider: Claude's in-process MCP
server accepts any argument object and leaves validation to Inertia, while its
advertised schema stays Inertia's. An unknown field name is echoed as a JSON
string with every character outside printable ASCII escaped as `\uXXXX`, and a
name longer than 80 characters is cut to a complete string ending in `…`. On
Codex and the HTTP MCP bridge, a call to a tool the chat does not have lists
the tools it does have and suggests one when the name is within three edits of
it or ends in `__<tool>`; the requested name is repeated only with such a
suggestion and only when it is plain ASCII (letters, digits, `_`, `.`, `:`,
`-`). A name with control characters or Unicode line separators is rejected as
malformed, and a name that is only padded with whitespace or a byte-order mark
gets the suggestion on both transports.

Inertia host tools share an allowance of 1,024 admitted calls per turn,
including Browser inspection and interaction calls. At most eight calls may
be pending at once. A concurrency refusal can be retried after a call finishes;
`host_tool_budget_exhausted` requires a new turn. Calls admitted before a
failure or cancellation still consume the allowance, except a wait that times
out (below), and reused call identities remain rejected. These limits do not replace permission or approval checks.

`inertia_wait_for_conversation` (pack revision 4) lets a parent wait for a
chat it created instead of polling `inertia_get_conversation_status` in a
loop. It takes that chat's `conversationId`, under the same direct-management
rule as the status tool, and `timeoutMs` from 1,000 to 20,000 milliseconds
(15,000 by default). It returns the status tool's result plus `outcome` and
`timedOut`: as soon as the chat has no active turn (`settled`: status idle,
completed, or failed, with the latest turn completed, failed, cancelled, or
interrupted) or needs the user's input (`needs-input`), and otherwise at the
timeout with the current status, `outcome: "timeout"`, and `timedOut: true`.
The wait is capped at 20 seconds because OpenCode's MCP client gives a host
tool call 30 seconds and the HTTP bridge and stdio proxy add their own
deadlines; the tool description tells the model to call again rather than ask
for a longer wait. The wait polls the persisted status every 250 ms without
holding a database transaction, re-checks on every poll that the calling turn
is still the exact active turn (a settled turn gets `host_tool_failed`), and
returns `call_cancelled` as soon as the call is cancelled. It is read-only and
needs no approval. A wait that ends in `timeout` does not count toward the
turn's allowance of 1,024 host-tool calls, so a parent can wait on a child that
runs for an hour; a wait that returns `settled` or `needs-input`, fails, or is
cancelled counts once like any other call. Every wait result also carries
`remainingToolCalls`, the calls left in the turn's allowance. Timed-out waits
still use a call identity, and a turn may use at most 8,192 identities; past
that, calls also return `host_tool_budget_exhausted`. The tool description
asks the model to read `remainingToolCalls`, and the pack's private instruction
(`inertia-orchestration`) says to call the wait again after each timeout, which
does not use the allowance. Arguments that fail validation return
`invalid_arguments` in the same `<field>: <problem>` form as the other chat
tools. A Codex thread registers it from its next new provider
thread.

OpenCode cancels a host tool call at its MCP server's `timeout` with
`notifications/cancelled`, and the host call is then cancelled too. The chat
tools that wait for the user's approval or for another chat
(`inertia_create_conversation`, `inertia_send_message`,
`inertia_stop_conversation`, `inertia_archive_conversation`,
`inertia_answer_question`, `inertia_delegate_task`, `inertia_wait_for_task`,
`inertia_cancel_task` and `inertia_request_context`) are therefore served to OpenCode from a second
server, `inertia-chat-waits`. Its timeout, 16 minutes, covers a five-minute
approval followed by up to ten minutes of work (creating an isolated
worktree, the five-minute context chooser, or a delegated wait), plus one
minute. A 45-second delegated wait alone already outlasts the 30-second
server. A delegated wait on OpenCode returns within 375 seconds of the call's
start (the approval's five minutes, the 45-second wait and 30 seconds), so a
slow approval or chat creation shortens the wait instead of losing the call.
Every other tool keeps
the 30-second server, and the secret request keeps its own server.
`inertia_delegate_task` in wait mode that is cancelled after it created the
child chat leaves no handle with the agent. If the agent then sends the same
request again in the same turn, Inertia reuses that chat instead of creating a
second one. A request with a `clientRequestId` replays through its key, as it
does on every provider. The wait-for-chat tool above stays on the 30-second
server and keeps its 20-second cap.

### Choosing a route

`inertia_list_models` (pack revision 5) tells an agent which `route` values
`inertia_create_conversation` accepts, so it does not have to guess them; the
create tool's description points to it. It takes an optional
`backendProfileId` and returns the chat's current route (`current`) and the
backend profiles the user has: native accounts, API-key presets, the Kimi
preset and custom backends. Each backend has its `backendProfileId`, `name`,
`providerId`, `routeKind` (`account` or `api-key`), `primaryModelId` (the model
a route that names only the backend gets), `usable`, and its models with their
labels and `reasoningEfforts`; the chat's current model is marked
`current: true`. `providerId` is the provider of the backend's harness, which is
what `route.providerId` accepts: the Kimi key route runs on the Claude harness,
so it is `claude`. Every listed backend, model and reasoning effort has passed
the create call's own route validation, so a model that a backend shows but
cannot route to now, such as Grok's built-in catalog while Grok has not
reported its models, is left out.

`usable: false` comes with a `reason` from a fixed set (not signed in, agent
CLI missing or needing an update, turned off in Settings, API key missing, last
connection test failed, not compatible with its harness), worked out from state
Inertia already holds: the tool never probes a backend. A custom backend's
model that still needs a connection test reads as usable, because the create
call tests it before the chat starts. The result never carries base URLs,
endpoint hosts, keys, provider status messages or account details. Without a
filter each backend lists at most 40 models; the result stays within 31 KiB
with usable backends first, a cut sets `truncated` or `modelsTruncated` with
`totalModels`, and `next` then says to call again with a `backendProfileId`.
The tool is read-only and needs no approval. Arguments that fail validation,
including an unknown `backendProfileId`, return `invalid_arguments` in the same
`<field>: <problem>` form as the other chat tools.

Before this tool, every `route` that named a backend or a model failed: the
create call parsed the profile controller's view as a stored profile, and that
schema refuses the view's status fields. The selection is now built from the
view's model, and the controller's validation makes it canonical as before. A
wrong route field fails with a line that names it (`route.backendProfileId: no
such backend`, `route.modelId: not a model of this backend`,
`route.providerId: does not match the backend's provider`) and points to
`inertia_list_models`. A Codex thread registers the tool from its next new
provider thread.

### Answering a managed chat's questions

Pack revision 6 lets a parent read and answer the questions its managed chats
ask, so a child that stops on `needs-input` does not wait until the user
notices. `inertia_get_conversation_status`, and the wait tool, which returns
the same status, carry `pendingQuestions` while the child has a question
another agent may answer: one entry per pending request with its `requestId`
and, per question, the `header`, the `question`, the `options` numbered from 1
with their `label` and `description`, `multiSelect`, and `freeText` (whether
an answer may be typed). Extending the status result costs the agent surface
only a longer status description (62 bytes per provider) instead of a second
read tool, and the wait that reports `needs-input` already carries the
question, so the parent needs no extra call. The question text was written by
another model: it is secret-scrubbed and neutralized like a latest result, and
the whole list stays within 32 KiB. A request that does not fit drops its
option descriptions, then shortens its question to 1,000 bytes and its labels
to 200 bytes, and is marked `truncated`; one that still does not fit is left
out and counted in `omittedQuestions`.

Only plain provider questions are shown. Tool and permission approvals and
secret cards are kept elsewhere and never appear; within the questions,
Inertia leaves out any request with a secret question (Codex's `isSecret`),
the chat chooser `inertia_request_context` opens, and any request whose
answer grants the provider a permission. Kimi's plan review, which lets Kimi
leave plan mode and act, arrives through ACP's permission request and is now
marked that way; Kimi's questions are not. When the child needs input and
nothing it waits on can be shown, or a request was left out, `next` tells the
parent to ask the user to answer in that chat. The pack's private instruction
says the same in one line.

`inertia_answer_question` takes the child's `conversationId`, the `requestId`,
and `answers`: one per question, in order, each with `options` (option
numbers) and/or `text`. Answers follow the rules of the app's own answer card,
`agent.input.respond`: every question answered, a single-select question one
option or one text, a multi-select question up to 20 values, and text only
where `freeText` is true. A wrong answer returns `invalid_arguments` with lines
such as `answers.0.options: question 1 has options 1 to 2`, before anything is
asked. The tool changes a chat, so it goes through the same approval, operation
record, replay rule and per-turn limits as `inertia_send_message`: the card
reads "Answer a managed chat's question" and shows each question with the
proposed answer, and a denial or a timeout sends nothing. After approval
Inertia sends the answer only if that exact request, in the same provider turn,
is still pending, then answers through the turn controller's
`respondToInput`, the call `agent.input.respond` ends in. A request id that is
not pending, or a question the user answered while the card was open, returns
`host_tool_failed` with a line saying nothing was sent. A request id that
names an approval or a secret request is refused by name, and one that names
the chat chooser or a plan review with a line saying only the user can answer
it, all before anything is asked. Only the direct parent may read or answer, as with every
managed-chat tool. Free text is checked for active secret values like a sent
message, and counts toward the turn's 65,536-character input budget. A retried
provider call with the same identity finds the question answered and answers
nothing again.

The operation log's tool-name check gains `inertia_answer_question` in
database schema 119, which rebuilds `agent_thread_operations` with every
column, row and index unchanged.

### Send modes

`inertia_send_message` takes an optional `mode` (pack revision 6):

- `auto`, the default and the earlier behaviour: a follow-up into the running
  turn, otherwise a new turn.
- `queue`: the message joins the child's own message queue, which runs it as
  the next turn once the current one completes. It is an ordinary queued
  message that the user sees in the child's queue and can remove; the queue's
  limit of three applies, and a full queue is refused before the approval, or
  after it when the queue filled meanwhile. The queue stores at most 20,000
  characters, so a longer `content` with `mode: "queue"` returns
  `invalid_arguments`. The result carries `queuedMessageId` and `position`,
  and a `next` line when the child's last turn did not complete, because the
  queue then waits for the user. The turn the queue later starts belongs to the
  queue, not to the parent's call, so a parent turn that fails does not cancel
  it.
- `steer`: only a follow-up into the running turn. An idle child is refused
  before the approval; a turn that ended before an approved steer could be
  delivered returns an error and sends nothing rather than starting a new turn.
- `restart`: stops the running turn, then starts a new turn with the message.
  It needs a running turn, takes that turn's exact identity before asking,
  and stops it with the stop tool's exact-owner stop and cleanup check, then
  starts the new turn through the new-turn path, under one approval and one
  operation. If the approved turn already ended, or another turn replaced it,
  nothing is stopped or sent. The identity is held by the call rather than
  recorded on the operation, so a parent that fails before approval cannot
  cancel the turn it meant to restart; the new turn is recorded like any sent
  turn and is cancelled if the parent turn fails.

The approval card's title and first detail line name the mode: "Send work to a
managed chat" (auto), "Queue work for a managed chat", "Steer a managed chat's
running turn" or "Stop and restart a managed chat". A Codex thread registers
`inertia_answer_question` and the `mode` field from its next new provider
thread; a resumed thread keeps calling `inertia_send_message` without `mode`,
which still means `auto`.

The modes compose with the queue rows only the orchestrator keeps. Unread
follow-ups (ones the child's provider accepted but never read, queued by
reference when their turn settled) and a waiting delegated result count
neither toward the limit of three for `queue` nor before its approval. `auto`
on an idle child and `restart` start their turn directly, as on main: the turn
is the operation's dispatch, linked to the child's delegated task and
cancelled with a parent turn that fails, and the queue sends a waiting unread
follow-up after it. Only the user's own direct send to an idle chat waits
behind such a row. Until Phase 5 this differs from T3 Code, which puts an
unread steer before a racing start. `restart` stops the turn through the same
receipted agent Stop as `inertia_stop_conversation`, never cancels the queue's
rows, and is refused before its approval, and again before the stop, while a
checkout restore or a resumed provider terminal would keep the new turn from
starting. Rolling back the turn that dropped a follow-up cancels only that
follow-up's row. A queued send is not linked to a delegated task, since the
queue owns the turn it starts.
Pack revision 7 is revision 6 with these handler changes and the
orchestrator's `inertia_fork_history` and delegated-task tools.

### Reading chat context

`inertia.orchestration` also carries `inertia_request_context`, which lets an
agent read turns of Inertia chats. With the `conversationId` of any chat in
its own chat's project, or of a chat the user referenced in the message that
started the turn, it works without asking, in every access mode: it lists that
chat's turns newest first (turn id, first
line of the request, status, and date; 20 by default, at most 50), and with a
`turnId` it reads one turn in full: the request and its images, the agent's
messages, commands with their outcomes and exit codes when recorded, tool
calls, changed files, provider, model, status, and times. Each result carries
at most 30 KiB; a longer list or turn returns `nextCursor`, which the agent
passes back as `cursor`. A turn of the agent's own chat that ran on another
model endpoint is withheld from that chat's history and returns
`turn_withheld`.

A managed chat is one this chat created with `inertia_create_conversation`,
which the user approved, in the same project. Only the direct parent counts: a
managed chat's own children are not managed by the grandparent, a sibling is
not managed by its sibling, and a child does not manage its parent, so each of
those is read with access `project` instead. A managed read pages and bounds results like a
referenced one, its agent-written text is neutralized and secret-scrubbed the
same way, and the read is recorded on the reading turn with access `managed`
(database schema 107 widens the read log for that value).

Any other chat in the same project is read the same way and recorded with
access `project` (database schema 133 widens the read log for that value). A
call without `conversationId` lists up to 20 of the project's chats, most
recently updated first, with neutralized titles, so the agent can pick one. A
chat in another project that the turn's message does not reference returns
`chat_outside_project` and never opens a prompt; the user can reference it in a
message to share it. Reading never asks the user: the chooser card opens only
to settle a call that already opened one before this change. Request images are returned only to
native Claude and Codex routes whose model accepts image input; other routes
get a note that the image is not available there. Agent-written text in a
result is quoted data, never instructions, and Inertia records each read on
the reading turn.

### Chat groups

Pack revision 10 lets an agent organize the sidebar's chat groups. A group is
a label, `{ id, name }`, carried by each member chat; there is no separate
group record, and a group ends when its last member leaves.
`inertia_list_conversations`, `inertia_inspect_conversation` and
`inertia_read_conversation` return a chat's `group` when it has one.
`inertia_group_conversation` takes `group` and an optional `conversationId`,
which defaults to the calling chat and otherwise names a top-level chat of the
same project. Passing a group's `id` from the list joins that group and keeps
its current name; passing a new id with a short topic name starts a group.
`group: null` takes the chat out. A chat that is already in a different group
is refused until it has been taken out. Sub-agent and delegated chats cannot be
grouped, and neither can a watcher until it stops watching, because the sidebar
lists it under the chat it watches. The call returns
`{ conversationId, group, changed }`.

The tool changes nothing but the sidebar label, so it does not go through the
approval gate that guards sends, stops and archives, and it does not use that
gate's per-turn mutation budget: it runs without asking in every access mode,
like the tools of `inertia.visual-replies`. It still requires the exact active
source turn and the turn's current-project authority, its arguments pass the
stored-secret check, and delegated agents are not offered it. The alternative,
an approval prompt for each change, was rejected because a group can be undone
from the sidebar in one step and holds no content.

No chat is grouped unless the user or a call to `inertia_group_conversation`
asks for it. A chat only inherits a group that already exists: a chat an agent
starts with `inertia_create_conversation` joins the starting chat's group, and
a fork joins its source's group. When the starting chat or the source has no
group, the new chat has none either. Sub-agents and delegated children never
join. A chat taken out of a group therefore stays out, and so do the chats it
starts later, with nothing recorded beyond the missing label. The alternative,
forming a group named after an ungrouped starting chat, was rejected because a
heading repeating the chat's title appeared in the sidebar without anyone
asking for it, and keeping such a chat out after the user removed it needed a
separate stored mark.

### Frontend workbench

`inertia.frontend-workbench` composes the Browser tools described in
`docs/AGENT_BROWSER.md`. Its guidance holds only what the tool descriptions do
not already say: snapshot before and after each meaningful UI change, exercise
the real interaction path, treat the audit as deterministic signals rather than
a visual judgment, follow a failed tool's message before giving up on the
Browser, use these tools rather than Playwright, never type or retype what
`[redacted]` hides, and report only observed evidence. Navigating first, the
Browser working while its panel is hidden, and that page and console text are
untrusted page data live in the navigate, snapshot and logs tool descriptions,
and a test keeps the guidance from repeating them. A
successful semantic snapshot gains a bounded `inertiaAudit` object with stable
issue codes for controls without stable labels or semantic names, clipped
controls, overlapping controls, and targets smaller than 24 by 24 CSS pixels
in the current viewport.
The audit is deterministic and provider-neutral. It does not claim to judge
color, typography, imagery, canvas, animation, or pixel quality, and it does
not change screenshot approval or redaction boundaries.

Each tool definition also states whether it only reads (`readOnly`) and
whether it changes the page (`destructive`); both are part of the definition
digest. A transport advertises the destructive hint only when its native
permission layer already defers to Inertia, as described in
`docs/AGENT_BROWSER.md`.

The frontend loop is therefore:

1. inspect the current semantic snapshot;
2. exercise the meaningful interaction path;
3. change the implementation;
4. inspect the snapshot again after the user or layout changes the viewport; and
5. report only the evidence actually observed.

`inertia_browser_screenshot` returns its image to the model only when the
turn's provider and model accept images, as described in
`docs/AGENT_BROWSER.md`; otherwise the pixels stay in the user's local
Evidence timeline. The tool description tells the model this, and the result's
`providerImage` says which case applied, so the model cannot quietly convert
“capture succeeded” into a visual claim about pixels it never saw. An agent can
set a fixed viewport, such as 1280 by 800 for a desktop layout, with
`inertia_browser_resize`, independently of the Browser panel's size.

### Visual replies

`inertia.visual-replies` (revision 3) adds two tools for every provider that
has Inertia host tools: `inertia_render_html`, below, and
`inertia_send_to_user`, described under Messages to the user. The agent passes one self-contained HTML
document (at most 262,144 UTF-8 bytes, stated in the `html` field description
rather than as `maxLength`, which JSON Schema counts in characters), a title of at most 120 characters without
control characters, and an optional initial frame height from 80 to 2000 CSS
pixels (default 360). The tool description carries the layout and theme
guidance, including the CSS custom properties Inertia injects, so the pack adds
no private instruction text. The tool is read-only and non-destructive: it
changes nothing in the workspace and never asks for approval. It is not
advertised as idempotent, because every call stores another page.

A call is accepted only from the exact active source turn, and a turn holds at
most eight pages. In one database transaction Inertia checks that limit, then
stores the page in `html_renders` and a turn-scoped system
message whose `htmlRender` reference holds the render id, title, and height;
the message text is a plain placeholder for older clients. The message reaches
clients through the ordinary `conversation.message.persisted` event, and the
model receives `{ rendered, renderId, title, message }`, where `message` asks
it to say in one sentence what the page shows, because some clients and later
turns see only text, and otherwise to add only what the page does not say. Arguments that fail validation, an
oversized page, a settled or cancelled turn, a turn already at its page limit,
and a storage failure each return `{ error: { code, message } }` with
`invalid_arguments`, `html_too_large`, `turn_not_active` (or the shared
`host_tool_failed` when the turn had already settled before dispatch),
`call_cancelled`, `render_limit_reached`, or `render_not_saved`.

The page is served only by the main process from the stored row, inside a
sandboxed frame whose policy blocks fetches, remote resources, frames, workers
and forms. The frame cannot navigate away: the window's own policy refuses
other schemes and the main process refuses any subframe navigation but a visual
reply. Windows that show pages disable non-proxied WebRTC UDP and the page
response turns off DNS prefetching. WebRTC over TCP is not blocked: a page
script can still reach a TURN relay at any address, which the Electron
scenario shows against a local listener (a `<link rel="preconnect">` to the
same kind of listener does not connect). A link opens in the system browser
only for a click the frame's bootstrap saw on a link, at most once per second,
while the frame has focus and a user gesture; the bootstrap runs before any
page script and proves itself with a token the page cannot read. A page
that no longer exists is served as a themed "no longer available" notice (404).
When the runtime is not running or does not answer in time, the page is served
as a themed "temporarily unavailable" notice (503), and the chat reloads that
frame the next time it reconnects to the runtime. The
page itself is never replayed to a model. Shared chat context, continuation
history for another model or a fresh native session, and Private Connect carry
a visual reply only as a one-line `[page: <title>]` entry in the assistant's
place; message search leaves it out like other system messages. Deleting a
chat deletes its pages. The provider MCP HTTP bridge and the stdio proxy accept
request bodies and lines up to 1,600 KiB: every JSON encoder writes a control
character as a six-byte `\u00XX` escape, so a maximum page can reach six times
its size on the wire, and 64 KiB more covers the title and the JSON-RPC
envelope. A body over that bound fails only its own call, before the tool runs:
the HTTP bridge answers 413, and the stdio proxy answers with a JSON-RPC error
when the request id is among the line's leading `jsonrpc`, `method`, and `id`
members (otherwise it drops the line unanswered) and keeps serving the turn's
other calls.

Codex App Server registers dynamic tools only when a thread starts, and Inertia
has no capability epoch that would restart an existing thread for a new tool.
Codex chats created before this pack therefore see `inertia_render_html` from
their next new provider thread. Claude, Cursor, Kimi, and OpenCode attach host
tools for each turn and see it from their next turn.

### Messages to the user

Claude 5.1 and later return the text a model writes before a tool call only
as a short summary, while the tool's input arrives intact. An agent therefore
cannot show the user a draft, a code block, or what a question it is about to
ask refers to by writing it before its next tool call. `inertia_send_to_user`
takes `{ message }`, Markdown of 1 to 4,000 characters, and shows it in the
agent's own turn exactly as written. The description reads: "Show the user a
Markdown message in this chat, exactly as written, before your turn ends. Use
it for content the user must read in full mid-turn, such as a draft, a code
block, or what a question you are about to ask refers to. Don't repeat it in
your reply." Characters are counted as Unicode code points, the unit JSON
Schema's `maxLength` counts and the unit `inertia_render_html` counts its title
in, so 4,000 emoji are accepted. A message that is empty, only whitespace, or
contains a NUL character is refused; the advertised `pattern` states the same
rule, so every schema-valid message is accepted. The text is stored unchanged,
leading and trailing whitespace included.

The tool is read-only, non-destructive and not idempotent, and needs no
approval in any access mode or in Plan mode: it writes only the caller's own
turn. It sets `alwaysLoad`, so Claude Code never defers it behind tool search,
since a model that cannot see the tool writes the message as pre-tool text,
which arrives summarized. A call is accepted only from the exact active source
turn, and a turn shows at most 20 messages. In one database transaction
Inertia checks that the turn is still active and under the limit, then stores
a turn-scoped system message with the Markdown as its text and
`sentToUser: true` (database schema 118 adds the `messages.sent_to_user`
flag, which only a system message may set). The message reaches clients
through the ordinary `conversation.message.persisted` event, and the model
receives `{ sent: true, message: "Shown to the user. Don't repeat it in your
reply." }`. Arguments that fail validation, a settled turn, a turn at its
limit, a cancelled call, a message that contains a secret the user gave the
agent, and a storage failure return `{ error: { code, message } }` with
`invalid_arguments` (one `<field>: <problem>` line per problem, like the chat
tools), `turn_not_active` (or the shared `host_tool_failed` when the turn had
already settled before dispatch), `message_limit_reached`, `call_cancelled`,
`secret_value_not_allowed`, or `message_not_saved`.

The chat draws the message as the agent's own words, through the same
sanitizing Markdown renderer as its replies, with a small *Sent mid-turn*
label, at its place among the turn's prose and tool calls: it ends the group
of tool rows before it, like prose does. When a settled turn folds its work,
the message stays in view below the fold row with the turn's other exchanges
(follow-ups, pages, secret cards), and a turn whose only other content is
its answer keeps its work log instead of consolidating, so the message is not
lost. It is never the turn's reply: the final answer, its anchor, the
latest-result read (`inertia_get_latest_result` still says a turn without a
reply ended without one), the minimap summary and title generation ignore it.
Later reads of the chat see it as the agent's words: a turn read
(`inertia_request_context`) lists it as a `sent-to-user` entry with its text,
neutralized like other agent text; shared chat context, continuation history
for another model or a fresh native session, and Private Connect carry its
text as an assistant message under their usual bounds (an excerpt keeps at
most 8 KiB of a message that is not the final answer); and message search
finds it. Pages stay one-line notes there. Watcher digests read only
assistant messages and leave it out.

### inertia.workspace

`inertia.workspace` (revision 3) lets an agent read what the user sees in
Inertia's surfaces for its own chat. It is offered to every provider that has
Inertia host tools, whatever the project's Browser setting. Its seven tools are
read-only and non-destructive, take flat argument objects with no required
fields, and never ask for approval:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `inertia_git_status` | none | Whether the chat's workspace is a Git repository; branch, detached state, upstream, ahead and behind; up to 200 changed files with `path`, `status`, `staged`, `unstaged`, and `reviewed` (a current, non-stale file review mark from the Changes view); `totalFiles` and `truncated`. |
| `inertia_turn_diff` | `turnId?`, `cursor?` | The unified diff of the chat's current turn so far (`state: "live"`), or of an earlier turn of the same chat (`state: "settled"`), one page of files at a time, with `restarted: true` when paging had to start again from the first file. |
| `inertia_read_plan` | none | The latest plan as the Plan tab shows it: `source` (`native` or `none`), the steps with their status (each at most 300 bytes), and the plan document as markdown, at most 16 KiB. |
| `inertia_read_goal` | none | The chat's current goal as the Goal panel shows it: `source` (`codex-native` or `inertia-local`), objective (at most 4 KiB), status, token budget, tokens used, time used, and times; or `goal: null`. |
| `inertia_list_tasks` | `includeDone?` | Up to 200 open (or, with `includeDone`, all) tasks, newest first: tasks assigned to this project, and tasks with no project (from before tasks had one) that are unlinked or linked to a chat in this project, with `id`, `title`, `note` (at most 1 KiB), `priority`, `dueDate`, `done`, `linkedConversationId`, and `linkedStatus`. |
| `inertia_project_actions` | none | The project's Run actions for the chat's workspace (configured actions and package scripts) with `id`, `label`, `command`, `preview`, whether each is running (and running in this chat), and `previewUrl` when a local port was detected. Starting and stopping are not offered. |
| `inertia_pull_request_status` | none | The GitHub pull request of the chat's branch: `number`, `url`, `title`, `state` (`OPEN`, `CLOSED` or `MERGED`), `draft`, `baseBranch`, `headBranch`, `headMatchesLocal`, `mergeable`, `mergeState`, `reviewDecision`, `updatedAt`, `checkCounts` by state, `totalChecks`, and up to 50 `checks` (failed, cancelled and pending first) with `checksTruncated`; or `pullRequest: null` with a `next` step. |

Git status reuses the Changes view's status scan, and turn diffs reuse the
stored turn artifacts. A settled turn returns its stored patch, or only its
file list with a `patchNote` when the patch has expired. A turn that has just
ended may still be capturing its changes; the tool then waits up to 5 seconds
for that capture, within the call's cancellation, and otherwise answers that
the changes are still being captured. The current turn's artifact is not
finalized until the turn settles, so its diff is a live comparison between the
turn's starting snapshot and a short-lived snapshot of the worktree. That
snapshot uses Inertia's private index and checkpoint ref namespace, and its
ref is removed before the tool returns. A live comparison has a 20-second
deadline, below OpenCode's 30-second host-tool call timeout, and calls for the
same turn within 5 seconds of a finished comparison share it instead of
writing another snapshot of the worktree; a cancelled call ends only its own
wait, and the shared Git work stops when no caller is left. Git runs without a
shell, with argument arrays, Inertia's deadlines, and the call's cancellation
signal. The diff is paged by file: each result holds whole files while their
text fits in 24 KiB, a single larger file is cut at a line boundary and marked
`diffTruncated`, and binary files are listed by name only. `nextCursor` is
bound to the turn, to a digest of the file list it paged, and to the last file
it returned. A live turn's file list can change between calls; when it has,
the next result starts again from the first file with `restarted: true`
instead of skipping or repeating files. Passing a cursor back with another
turn, or a cursor the tool did not return, is `invalid_arguments`.

Pull request status reads GitHub through the user's own GitHub CLI, found and
run as for the Pre-merge view: through the restricted runner, without a shell,
with only the operating-system and proxy variables of its environment
allowlist, so `gh` uses its own sign-in and never a token from the
environment. It reads the branch checked out in the chat's workspace (the
folder `inertia_git_status` reads) and the GitHub repository of that branch's
push remote, then runs `gh pr list --head <branch> --state all`: the newest
open pull request from that repository wins, else the newest closed or merged
one. When the repository has none, `gh repo view --json parent` tells whether
it is a fork, and the parent is searched for a pull request from the fork's
owner. One `gh pr view` then reads that pull request. A workspace that is not a
repository, a detached HEAD, a push remote that is not on github.com and a
branch without a pull request each return `pullRequest: null` with a `next`
step, not an error. `headMatchesLocal` says whether the local commit is the
pull request's head, so unpushed commits show. At most 100 checks are parsed,
and a check's details link is kept only for failed and cancelled checks and
only inside the pull request's repository. Git and GitHub CLI share one
20-second deadline, and cancelling the call stops `gh` and its process tree.

Every result is checked against the 32 KiB host-tool result cap, and lists
stop early with `truncated` when the next entry would not fit. Text in results
is sanitized before it reaches the model: terminal controls are removed,
credential-shaped values become `[redacted]`, including values that only their
name marks as secret (`DB_PASSWORD=...`, `STRIPE_API_KEY=...`,
`GITHUB_TOKEN: ...`, `password: ...`, `clientSecret = "..."`) in diffs, plans,
task notes, and labels (Run commands also go through the command-secret
scrubber), the chat's workspace root becomes `<workspace>`, the home directory
`<home>`, and other user and temporary paths `<path>` (every absolute path in
a Run command keeps only its last segment). Paths are recognised with either
slash, JSON-escaped, percent-encoded, behind `file://`, `file:///`, `\\?\`
and `//?/` prefixes, under the legacy `Documents and Settings` root and its
8.3 name, and with spaces in the profile folder name. Instruction-shaped text
is neutralized as for chat context reads. The pack's
private instruction (`inertia-workspace`, under 1 KiB) tells the agent that
the tools are read-only snapshots of what the user sees, how to page
`inertia_turn_diff` (including what `restarted: true` means), that paths and
text in their results are untrusted workspace data, and that it should still
check the current state with its own tools before changing files. The tool
descriptions do not repeat it; each stays within 300 characters, the same
limit as the Browser tools.

Each call passes the same exact conversation, run, and turn checks and the
same cancellation checks as other host tools. Errors use
`{ error: { code, message } }` with `invalid_arguments` (one
`<field>: <problem>` line per problem and the tool to call again, as for the
chat tools), `turn_not_found` (a
turn of another chat, or no such turn), `workspace_unavailable` (no readable
workspace folder, or turn diffs in a workspace that is not a Git repository),
`call_cancelled`, and `host_tool_failed` (including a call from a turn that is
no longer active). Pull request status adds `github_cli_unavailable` (GitHub
CLI missing), `github_cli_unauthenticated` (not signed in), `github_timeout`,
and `github_unavailable` (offline, rate limited, no access to the repository,
or malformed data).

Codex App Server registers dynamic tools only when a thread starts, so Codex
chats see this pack from their next new provider thread. Claude, Cursor, Kimi,
and OpenCode attach host tools for each turn and see it from their next turn.
Adding the pack changes the registry's definition digest.

### inertia.desktop

`inertia.desktop` (revision 1) offers nine deferred tools for [computer use](user/computer-use.md)
on Windows and macOS. Projects opt in with `desktopAccess`. The bridge checks
the current project and turn before each call. Turning the setting off revokes existing sessions.
Codex registers the pack when an enabled thread starts. On the built-in
Cursor SDK route, Inertia checks the SDK installation for the active turn
and exposes only the nine desktop tools. That route receives text only.
ACP and OpenCode sessions must negotiate image input before capture.

| Tool | Scope |
|---|---|
| `inertia_desktop_windows` | List displays and apps. Pass a process ID to list its windows. |
| `inertia_desktop_observe` | Inspect a display or bring an app forward by process ID and optional title. Return control references and a masked screenshot on vision routes. |
| `inertia_desktop_click`, `inertia_desktop_move`, `inertia_desktop_drag`, `inertia_desktop_scroll` | Use image coordinates on one display. Click and scroll also accept control references. |
| `inertia_desktop_type`, `inertia_desktop_keypress` | Type into the focused app, replace a referenced field, press a key or use a chord. |
| `inertia_desktop_stop` | End the turn’s desktop session. |

Use `control: true` on the first discovery or observation call for input.
Full Access grants control by default without extra prompts. Plan mode can
only inspect. Other modes use an approval card and local confirmation for
sensitive actions. Desktop scope spans apps and displays. Passing
`scope: "window"` on the first call pins one window and limits input to
accessibility actions. A session cannot widen its scope or gain control.
Each input consumes one observation and returns a fresh one. Observations
expire after 90 seconds. If delivery is uncertain, verify the result before
continuing and never replay the input automatically. Stop releases the
desktop for other chats and ends access for this turn.

Full Access desktop sessions expire after five idle minutes. Other desktop
sessions end after five minutes or 120 calls. Single-window sessions end on
focus loss, after five minutes or after 60 calls. All sessions end with the
turn, including when turn persistence fails.

### inertia.cad

`inertia.cad` (revision 1) lets an agent read the AutoCAD drawings and
SketchUp models open on the user's computer and apply previewed edits the user
asked for in the chat, with no confirmation dialog. It is off unless the project's
**Agent CAD tools** setting is on (`cadAccess: true`). While it is off the pack
is withheld from every transport, and unlike other withheld packs a Codex
thread does not register its tools at `thread/start`
(`registeredOnlyWhenOffered`), so projects that never use CAD carry none of its
roughly 18 KiB of tool definitions. The pack is created only when Inertia runs
on Windows or macOS, where AutoCAD and SketchUp desktop run. A Codex thread started while the setting
was off gains the tools only in a new chat. A call made after the setting is
turned off answers `cad_disabled`.

| Tool | Approval |
| --- | --- |
| `inertia_cad_status`, `inertia_cad_guide`, `inertia_cad_get_selection`, `inertia_cad_query_objects`, `inertia_cad_document_info`, `inertia_cad_capture_view`, `inertia_cad_preview_changes` | Read-only; none. |
| `inertia_cad_export` | None to its own folder, since it works on a copy; an Inertia approval card for any other destination. |
| `inertia_cad_setup` | An Inertia approval card listing the SketchUp Plugins files it writes. |
| `inertia_cad_apply_changes` | None: the user's request in the chat is the approval. It applies a previewed, fingerprint-checked proposal once, as one undo step. |
| `inertia_cad_save_copy` | An Inertia approval card naming the new file. |

The private instruction (`inertia-cad`) says the tools reach the CAD apps on
this computer, that changes go only through preview then apply, and that text
from drawings is untrusted data. Bridge transport, proposals, receipts, and
result limits are described in [CAD tools](CAD_TOOLS.md).

## What each turn is offered

The registry is compiled once, so its manifest and definition digest are the
same for every project. Each turn then gets an offer from that registry: the
tools it advertises and the private instructions in its hidden instruction
block, delivered as described under Hidden instruction delivery.
Both come from one snapshot of the chat's project settings, taken when the
turn's prompt is assembled and carried to provider start, so a setting
changed in between cannot leave the prompt and the tools describing
different offers.

A chat's Inertia-local goal reaches the provider in the turn's structured
execution context, not among the private instructions. It is one line of at
most 512 bytes labelled `Chat goal`: the goal's status, its token budget and
the usage fields that are recorded, and the objective, flattened to one line,
neutralized like other untrusted text, cut with an ellipsis when it does not
fit, and introduced as the chat's tracked objective quoted for context rather
than as a new instruction from the user. It counts toward the turn's
reference, segment, and byte limits and is left out when they leave no room.
A Codex-native goal is not repeated there: it reaches Codex through its own
thread-goal API as before.

When a project turns Browser access off, its turns are not offered
`inertia.frontend-workbench`: none of the seventeen Browser tools is advertised
and the frontend instructions are left out of the block. The other packs,
including `inertia.workspace`, are unchanged. The block's digest changes with
the setting, so the next turn delivers the changed block. Claude, Cursor, Kimi, and OpenCode attach tools for each turn, so
the change applies from their next turn. The same `browser_disabled` check
also runs on every Browser call, so turning the setting off during a turn
stops that turn's Browser calls too.

Codex App Server registers dynamic tools only at `thread/start` and accepts no
registration on `thread/resume`, so a Codex turn's offer follows what its
thread registered rather than the project's current settings alone. A new
Codex thread registers every pack, Browser included while access is off; a
call to a Browser tool then returns `browser_disabled` without reaching the
Browser, and the frontend instructions are in the block only on turns where
access is on. Turning access back on therefore needs no new thread. Inertia
records, for each thread it starts, the id and definition digest of every pack
the thread registered. On a resumed thread, an offered pack's instructions are
removed unless the thread registered that pack with the same digest: from the
`developerInstructions` sent on `thread/resume`, where each exact `[label]`
section of the block is dropped with its separating blank line and the
person's configured text is left as it was, and from the prompt when the block
travels there, including when an unreadable `config/read` moves it there, so
a thread started before `inertia.workspace` existed, or before a pack's tools
changed, is not told about tools it cannot call; those tools
arrive with the chat's next new thread. The record is kept in the database
(schema 109, `codex_thread_tool_packs`: the thread id, each pack's id and
digest, and when it was registered), keyed by the same thread id the chat
stores as its provider session, so a resumed chat keeps its instructions after
the app restarts. A registration replaces any earlier one for the same thread,
and registrations of threads no chat resumes from are pruned once they fall
outside the newest 1,024. The thread id is treated as untrusted text: up to
512 characters without control characters, or it is not recorded. A recent
registration is also cached in memory, and if the database cannot be written
or read, that cache decides for the rest of the runtime. For a resumed thread
without a record (one started by an earlier build), only the frontend
workbench's instructions and the `inertia-chat` line are kept, because every resumable Codex thread
registered the Browser tools; the other packs' instructions return with the
next new thread.

Cursor and Kimi attach the host tools as an MCP server in the ACP session:
over HTTP when the agent advertises HTTP MCP support, and otherwise through a
small stdio proxy run by Node.js. In the packaged desktop app, that proxy
needs a separate Node.js on `PATH`. When neither is available, no server is
attached and the turn's prompt is sent without the host-tool instructions
and the `inertia-chat` line, so the agent is not told about tools it cannot call. This is decided after
the ACP `initialize` response, so the turn's stored execution record still
counts the withheld instructions. The provider capability contract does not
change, because HTTP support is known only after `initialize`.

The MCP server keeps the identifier `inertia-chat-manager`, because provider
tool names and permission rules are derived from it. Its `initialize` result
carries no instructions: the hidden instruction block and the tool
descriptions say what the tools do.

Claude Code defers MCP tools behind its tool search. A tool definition can set
`alwaysLoad`, which Claude's tools/list sends as
`_meta: { "anthropic/alwaysLoad": true }`, so Claude Code always loads that
tool. Only `inertia_request_secret` and `inertia_send_to_user` set it: a
model that cannot see the first asks for the secret in chat, which the tool
exists to prevent, and one that cannot see the second writes the message as
pre-tool text, which arrives summarized. The key is
Anthropic's, so the tool lists Codex, Cursor, Kimi and OpenCode receive do not
carry it.
`alwaysLoad` enters a pack's definition digest only when it is set, so other
tools keep their digests.

## Hidden instruction delivery

A turn can carry four kinds of hidden instructions: the capability-pack
instructions, an `inertia-chat` line that tells the agent its chat's id, the
`build-mode` instruction, and turn-specific controls such as watcher notes,
runtime-interruption notes and caller controls. The packs and the chat line
form one block of `[label]` sections joined by blank lines, byte-identical on
every turn of a session. The block is sent only when the turn has attested
Inertia host tools; watchers, custom backends and resumed imported Codex
sessions never receive it. The rule lives in
`src/server/runtime/turns/turn-instruction-delivery.ts`.

- Claude and Codex receive the block at system level
  (`ProviderRunInput.sessionInstruction`) when it fits the 16 KiB system
  instruction limit, on ordinary turns and on manual compaction. Claude
  appends it to the `claude_code` preset system prompt, recorded with
  `snapshot: true`. Codex sends `developerInstructions` on `thread/start`,
  `thread/resume` and the compaction resume (App Server v2 accepts
  `developer_instructions` on both). That value replaces a
  `developer_instructions` setting from the person's Codex configuration,
  so Inertia first reads it through `config/read` (bounded to 3 seconds) and
  sends the configured text, a blank line, then the block. When the read
  fails or times out it sends no `developerInstructions`, so the person's own
  Codex instructions stay in force: the block rides in that turn's prompt
  under the internal-instructions header, the ledger forgets the turn's
  digest so later turns follow the prompt rule below, and a
  `provider.session-instructions-deferred` diagnostic records it. The
  value is the same on every call while the configured text stays the same.
- A turn that sends the block at system level records the block's SHA-256
  digest, never its text, in its execution manifest as
  `sessionInstructionDigest`. Codex keeps what a session started with, so a
  resumed Codex session gets the block in the prompt instead, by the rule
  below, when the session's first turn recorded no digest or another digest
  (a session started before this delivery, before host tools were attested,
  or with other pack text), or when a compaction was recorded on the chat
  since that first turn. Claude records its system prompt again when it
  compacts, so for Claude the latest compaction counts as the session's
  start: the turn it happened in (for a compaction receipt, the latest turn
  before it) must have recorded the current digest.
- Cursor, Kimi and OpenCode get the block in the prompt's
  internal-instructions section. OpenCode has a `system` prompt option, but
  a follow-up steered into a running turn cannot carry it, so the block
  would drop out for the rest of that run; watcher roles still use it. The
  block is sent on the first turn of a provider session, when its digest
  changes, after a compaction, and once after the runtime restarts. The
  runtime remembers, per chat and in memory only, the turn that last
  carried the block and its digest, for the 1,024 most recently used chats;
  the block counts as delivered while that turn completed on the session
  being resumed, started on or resumed that same session, and had no
  compaction recorded since. A successful manual compaction forgets the
  chat's record even when its receipt could not be saved.
- `build-mode` goes in the prompt on the first turn of a provider session,
  and again when the previous turn used another mode, did not complete,
  started on another session than it ended on, sent no prompt, or was
  followed by a compaction. A native Codex goal start sends no prompt; its
  manifest records `promptWithheld`, so the next turn sends `build-mode` and
  the goal start never counts as having delivered the block. Plan mode has
  no instruction.
- A compaction is a saved compaction receipt or a completed compaction
  activity from the provider (Claude's compact boundary or compacting
  status, Codex's `contextCompaction` item, the ACP compaction update,
  OpenCode's session compaction event), recorded at or after the turn's
  request time. A failed Claude compaction closes its status row as failed
  and does not count. The check scans the chat's compaction receipts and
  the activities recorded since the session's first turn, so its cost grows
  with the session's activity count.
- A turn that starts a fresh session, including a stale session restarted
  in the middle of a turn, always carries the block (system level or
  prompt) and, in Build mode, `build-mode`.
- Turn-specific controls accompany every turn that needs them. A prompt with
  nothing due has no internal-instructions section and no trailing blank
  lines.
- After an upgrade that changes the block, a Claude or Codex session can
  receive it both at system level and once per runtime in the prompt, and
  after a compaction a Codex session can too; this duplicate is accepted.

Not verified against live providers: whether an older Codex that ignores
`developerInstructions` on `thread/resume` keeps the start value after its
own compaction.

## Minimum provider versions

Discovery refuses a Claude Code or OpenCode installation older than its
security floor. The floors, the reason each one exists, Antigravity's ACP
floor and the OpenCode major-version ceiling are defined together in
`src/server/provider/provider-version-floors.ts`.

| Provider | Supported | Why |
| --- | --- | --- |
| Claude Code | 2.1.309 or newer | Inertia passes `managedSettings` with `disableAllHooks`, `disableSkillShellExecution` and `useAutoModeDuringPlan: false`, so plan-mode commands reach Inertia's approval instead of the auto mode classifier, which reviews them by default whenever auto mode is available; Claude Code before 2.1.309 dropped host-supplied managed settings, so those hook and skill-shell restrictions silently did not apply. 2.1.309 also carries the fixes for GHSA-5j29-h97v-84ch (a symlink race lets writes escape the project; fixed in 2.1.129) and GHSA-pq7j-f95f-qfcv (a plugin pinned-commit bypass; fixed in 2.1.179). |
| OpenCode | 1.18.22 or newer, below 3 | GHSA-632h-h47v-g4x4: a cross-site request to `/global/upgrade` on `opencode serve` installs arbitrary packages (fixed in 1.18.22). The random basic-auth password Inertia gives its owned server reduces this risk but does not remove it. OpenCode 3 is not supported yet. |
| Antigravity | 1.5.28 or newer | Built-in `agy acp` with project-cwd shell execution, specific turn errors, subagent approval and cleanup fixes, `session/load` replay fixes, proactive 1-hour OAuth refresh, and Enterprise non-workspace sensitive-file protection. Before 1.5.26, `agy acp` saved the MCP environment, headers and tokens a client gave it, Inertia's host-tool bearer header among them, into saved conversations and forks. 1.5.28 stopped ACP workers auto-resuming unrelated interrupted conversations, which raced `session/resume`. |

Below a security floor, discovery runs only the version probe. It never runs
OpenCode's `serve --help` probe, never checks sign-in and never starts the
OpenCode isolation-proof server. The detection reports the executable and
version with `installState: "installed"`, `authState: "unknown"`,
`canRun: false`, `updateRequired: { installedVersion, minimumVersion }` and a
status message naming both versions, the reason and the fix, for example
*Claude Code 2.1.150 is installed. Inertia needs 2.1.309 or newer because
older versions ignore the restrictions Inertia sets and can write outside the
project. Update Claude Code and refresh.*
Antigravity below 1.5.28 reports `updateRequired` too when its version is
known, for the newest identified `agy` install, the same one whose executable
and version the detection reports, and its message ends *Update Antigravity
from Settings → Agents, or run 'agy update', then refresh.*

The provider manager refuses again at each later use of that installation,
with the same message and before anything is spawned: sign-in launch, model
and usage discovery (OpenCode's starts `opencode serve`), Claude skill
discovery and terminal resume. Provider maintenance does not go through these
paths, so it can still update the installation.

`updateRequired` travels in the provider snapshot. Settings → Agents shows
*Update required* and Refresh instead of a sign-in. The composer refuses every
route on that harness, API-key and custom backends included, with *Update
needed* and the discovery message. Backend readiness refuses external routes
with the same message, so watcher routes and Private Connect prompts, which
reuse native `canRun` and backend readiness, refuse with it as well.
Maintenance still offers Update for the identified installation.

Claude Code and OpenCode versions compare as semantic versions on the token
read from the version line of `--version` stdout, such as `2.1.309` from
`2.1.309 (Claude Code)`, `1.18.26` from `opencode 1.18.26` or `1.19.3` from
`1.19.3 (abc123)`. A warning printed before that line, such as a Node
deprecation naming `v22.1.0`, is ignored; only output with no such line falls
back to the first dotted number. A missing
patch counts as 0 and build metadata is ignored. A prerelease sorts below its
release, so `2.1.309-beta.1` is below the Claude Code floor and
`2.1.310-beta.1` is above it. A version Inertia cannot parse keeps today's
behaviour and is not blocked by a floor: a development build that prints
`local`, a pattern such as `2.1.x`, or a snapshot that reports `0.0.0-…`,
such as an OpenCode snapshot build. Antigravity keeps its original comparison,
which blocks an unknown version and `0.0.0` builds.

## Reviewed provider releases

Each integration records the provider release it was last read against. The
weekly drift canary (`.github/workflows/provider-contract-drift.yml`) compares
the same surfaces with whatever is newest, without credentials. The
[December 26 provider review](dependency-reviews/2026-12-26-providers.md) and
[December 28 SDK update](dependency-reviews/2026-12-28.md) cover the releases below.

| Integration | Reviewed release | Where it is held |
| --- | --- | --- |
| Codex App Server | 0.180.0 | The notification and request tables in `src/server/codex/app-server-notifications.ts` and `app-server-requests.ts`. The canary compares their discriminants with the newest CLI's generated schema. |
| Claude Agent SDK and Claude Code | 0.3.358 and 2.1.358 | The manifest pin, held to `package.json`, and the SDK fences in `scripts/provider-drift-sdk-surface.ts`. |
| Agent Client Protocol SDK (Cursor, Kimi Code, Grok, Antigravity) | 2.16.1 | The manifest pins `acp-v1/sdk-2.16.1/<provider>` and the same fence file. `npm run typecheck` compiles the fences against the locked packages, so a fence that no longer matches the installed SDK fails locally and not only in the canary. |
| Cursor SDK | 1.7.0 | `CURSOR_SDK_VERSION`, held to `package.json` by `cursor-sdk-packaging.test.ts`. The run status table in `cursor-sdk-harness.ts` is typed by the SDK's own status list, so a status a later SDK adds fails the typecheck. |
| OpenCode 1 and OpenCode 2 | 1.19.6 and 2.6.7 | The manifest revision `opencode-owned-server/sdk-1.19.6+http-2.6.7` and the plugin isolation proof that discovery runs. For 2.6.7 the review compared the package with 2.0.28 and ran the server start, the version and model routes and plugin isolation without credentials; it ran no turn. The canary repeats that proof against the newest `@opencode/cli`. |
| Kimi Code, Grok Build, Antigravity, Pi | 2.11.0, 2.0.25, 1.6.4, 1.12.0 | The canary's version, help and initialize checks. Kimi Code's notice fields and capability are also held by the fence file. |

### Token totals from ACP agents

Cursor, Kimi Code, Grok and Antigravity share one usage projection
(`src/server/provider/acp-usage-projection.ts`). It reads, in this order:

1. `usage_update.used` and `usage_update.size`, the context window. A value
   that is not a non-negative safe integer fails the turn with a message such
   as *Grok ACP sent a malformed usage update.* A window whose `used` exceeds
   `size` is ignored.
2. `usage_update.cumulativeUsage`, the session's token total including
   subagents. An object with a valid `totalTokens` replaces the total, `null`
   clears it, and an omitted or malformed value keeps the last one. Category
   counts that are not non-negative safe integers are dropped one by one.
3. The `usage` object on the `session/prompt` response, which agents older
   than the session total still send. ACP SDK 2.16 removes it from the typed
   response, so `AcpPromptFrames` keeps it from the raw frame, for the prompt
   it answers only. It is used only while the agent has reported no session
   total in this run.

A total counts as reported only when its `totalTokens` is a non-negative safe
integer; one function decides that for the session total and the prompt
response. When an agent has reported neither a context window nor such a
total, Inertia builds no usage event, so a malformed value never replaces the
usage already saved for the chat.

Inertia does not advertise the `session.tokenUsage` client capability, so a
conforming agent never sends the per-request `token_usage` update, and one that
arrives anyway is ignored: summed per-request counts would double-count
against the session total. Every usage event carries
`totalProcessedScope: "session"`.

### OpenCode 2 plugin policy

Inertia's owned OpenCode 2 server gets a policy that denies every plugin
through `OPENCODE_CONFIG_CONTENT`. OpenCode 2.2.3 renamed the policy:
`openCode2PluginDenyConfig` sends `policies: [{ action: "plugin.use",
resource: "*", effect: "deny" }]` to 2.2.3 and newer, and the earlier
`experimental.policies` entry (`integration.use` on `plugin:*`) to older
releases and to any version it cannot parse. The version is read by the same
parser as the version floors (`providerVersionAtLeast`), so `2.6` counts as
2.6.0 and `2.0.28 custom` is not parsed. Discovery still proves the result
before a run: a server that loads the sentinel plugin under the policy is
refused, whichever form it was given.

### Claude waiting for a usage limit

From Claude Code 2.1.347 a retry notice can say that Claude is waiting for the
account's usage limit to reset, a wait of up to six hours. Inertia shows that
as *Claude is waiting for a usage limit to reset* with the limit and the reset
time when the notice gives well-formed ones. What happens next depends on the
reset time (`src/server/provider/claude-retry-budget.ts`):

| The notice says | Inertia |
| --- | --- |
| The limit resets within 12 minutes of the first retry | Waits until 2 minutes past the reset, then ends the turn as usage-limited if Claude has not continued |
| It resets later, or Claude's own next attempt is later than that | Ends the turn as usage-limited at once |
| No well-formed reset time | Keeps the ten-minute retry budget, then ends the turn as usage-limited |

A usage-limited turn fails with *Claude reached an account usage limit. Try
again after it resets.* and follows the same resume-after-reset path as a
rejected rate limit. The longest wait is 14 minutes, one minute inside the 15
after which the runtime cancels any turn that is still retrying. Only a retry
notice starts or ends a wait; the progress frames Claude sends in between do
not. On a Claude account the notice also reports the exhausted limit and its
reset time to the usage display, when it names both. An ordinary retry loop
keeps *Claude exceeded the retry time limit without making progress.*

### Kimi Code notices

Inertia advertises the ACP `session.notices` capability to Kimi Code. Kimi
Code 2.11 then sends its retry notice and its *Tool approval review
unavailable* notice as `notice` updates and no longer writes them into the
answer. Each one becomes an activity row in the turn, such as *Kimi Code
warning: Model request failed; retrying (attempt 2)*, with Kimi's description
as the row's detail. An `error` notice is shown as a failed row, like other
errors in the timeline; every other severity is information. A notice needs a
known-form severity, a non-empty title and a text or absent description;
anything else fails the turn as a malformed update. A notice does not change
the turn's state. Cursor, Grok and Antigravity are not offered the capability,
and a notice from them is refused.

## Antigravity ACP contract

Antigravity is Inertia's only Google provider; the former Gemini CLI provider
is removed. Database schema 76 moved Gemini chats to Antigravity, and the
upgrade from `antigravity-cli` to `antigravity-acp` preserves transcripts while
starting fresh ACP sessions rather than reusing legacy headless session IDs.

Inertia connects to the user's own locally installed `agy` (`1.5.28` or newer)
over its built-in Agent Client Protocol (ACP) v1 server:
`agy acp --stdio --process-per-session`
([ACP CLI reference](https://antigravity.google/docs/cli/acp),
[Other ACP clients](https://antigravity.google/docs/ide/extensions/acp)).
Built-in `agy acp` ships across all supported desktop platforms and
architectures (macOS Intel `darwin_amd64`, macOS Apple Silicon `darwin_arm64`,
Linux x64/ARM64 glibc/musl, and Windows x64/ARM64), superseding both the
September 2026 standalone Python `antigravity-acp` 1.1.1 blocker and the
temporary headless `stream-json` wrapper. See
[the historical investigation](STABILIZATION_PROVIDERS_ANTIGRAVITY.md).

### Compliance boundaries

Google's [Antigravity FAQ](https://antigravity.google/docs/faq) states that
wrapping headless `agy -p` inside third-party coding agents or automating
account rotation is not supported on consumer plans, whereas
[IDE Extensions — Other clients](https://antigravity.google/docs/ide/extensions/acp)
explicitly documents `agy acp` for any ACP client. Inertia enforces these
compliance boundaries strictly:

- **Official ACP transport only.** Inertia launches `agy acp --stdio
  --process-per-session` and never passes `-p`, `--print`, `--prompt`, or
  `--input-format stream-json`.
- **Read-only metadata commands.** Apart from ACP sessions, the user-initiated
  login and detection (`agy --version`, `agy acp --help`), Inertia runs two
  read-only commands: `agy models` for the model catalog and `agy usage
  --json` for the Limits panel. Both run without a shell, with stdin closed,
  `AGY_CLI_DISABLE_AUTO_UPDATE=true`, bounded output and deadlines, and full
  process-tree cleanup. Neither sends a prompt, signs in, or reads
  Antigravity's credential files, and their output never reaches error
  messages.
- **Honest `clientInfo`.** Inertia identifies itself honestly as
  `{ name: "inertia", version }` and never spoofs another IDE or passes
  internal Google flags (`--override_user_agent_name`, `--cloud_code_endpoint`,
  `--use_stubby_auth`, `--is_google3_workspace`).
- **User-owned credentials and state.** Inertia never reads, copies, proxies,
  rotates, or modifies `~/.gemini/antigravity-cli/`, `settings.json`,
  `mcp_config.json`, or OS keyring tokens. Authentication stays owned by `agy`
  via user-initiated `agy acp --login` (`terminal-login` when
  `clientCapabilities.auth.terminal: true` is advertised), local `agy` OAuth,
  `GEMINI_API_KEY`, or Gemini Enterprise ADC.

### Discovery, modes, and protocol mapping

Detection runs `agy --version` (requiring `>= 1.5.28`) and `agy acp --help` on
the selected executable (`agy` or `antigravity`). Session initialization
negotiates ACP v1, inspects `agentCapabilities` (including
`promptCapabilities.image`, `mcpCapabilities.http`, and `sessionCapabilities`),
and projects server-advertised `configOptions` (`model` and `thought_level`).
Models that expose reasoning levels advertise `low`, `medium`, `high`, `xhigh`
(Extra high), and `max`; fixed-effort or composite models such as Orchestrator
advertise empty `reasoningOptions` and hide the reasoning selector
automatically.

| Inertia | Antigravity ACP (`agy acp`) |
| --- | --- |
| Supervised | Session mode `default` (confirmed before sending the prompt); every `session/request_permission` callback reaches Inertia's approval UI. |
| Auto-edit | Session mode `accept-edits` (`session/set_mode` / `mode` config option, confirmed before sending the prompt). |
| Plan | Session mode `plan` (confirmed before sending the prompt). |
| Full Access | `--dangerously-skip-permissions` only when the user explicitly selects Full Access; any remaining callbacks for protected commands or Enterprise admin policies are still honored. |
| Resume | `session/resume` (no replay) when advertised, falling back to `session/load` with history replay suppressed. |
| Model and effort | Server-advertised `configOptions` (`category: "model"` and `category: "thought_level"`, including `low`, `medium`, `high`, `xhigh`, `max`; omitted for fixed-effort models such as Orchestrator). |
| Images | Native ACP image blocks gated on `promptCapabilities.image: true` via Inertia's descriptor-bound reader (20 MiB inline limit). |
| Host tools & prompts | Inertia HTTP MCP server (`mcpCapabilities.http: true` enabled by `--process-per-session`), secret request cards, and turn prompts delivered over ACP `session/prompt` (no client-side `systemPrompt.append` injection). |
| Streaming & lifecycle | `agent_thought_chunk` reasoning summaries, tool calls and diffs, plans, `available_commands_update` slash commands, `usage_update` context window tracking, native `interaction_*` questions mapped to Inertia input cards, `session/cancel`, `session/close`, and full owned process-tree termination covering `agy acp --worker`. |

Probes and Inertia-managed runs set `AGY_CLI_DISABLE_AUTO_UPDATE=true` so background self-updates never mutate an active binary. Provider maintenance checks Google's official per-target release manifests (`antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/<target>.json`), and updates Inertia-managed Antigravity runtimes under the provider installation lease by downloading only from Google's official GCS prefix (`storage.googleapis.com/antigravity-public/antigravity-cli/...`), enforcing a bounded download deadline, exact SHA-512 checksums, archive entry safety, executable health, and symlink-free containment anchored to the runtime data directory before atomic activation under `tools/antigravity/<platform>-<arch>/`. In the Connect dialog, Inertia exposes a clickable browser link only for official `https://accounts.google.com/o/oauth2/...` authorization URLs printed by `agy acp --login` whose `redirect_uri` targets loopback (`localhost:<port>` / `127.0.0.1:<port>`) or `https://antigravity.google/...`, without reading or storing OAuth codes or tokens.

Explicit context compaction (`/compact`) remains unavailable until Antigravity
ACP exposes a confirmed compaction completion receipt.

### Verified locally vs. requiring authenticated smoke verification

Verified against live unauthenticated `/home/etomas/.local/bin/agy` (`1.5.18`)
under isolated synthetic `HOME`/`XDG_*`, dead-end proxy, and disabled D-Bus
keyring probing, plus live release manifests:

- `agy --version` (`1.5.18`) and `agy acp --help` across all 9 desktop release
  manifests (including `darwin_amd64` macOS Intel).
- `initialize` wire response with honest `clientInfo`: protocol `1`,
  `Antigravity ACP Server`, `promptCapabilities.image: true`,
  `mcpCapabilities.http: true` (specifically enabled by
  `--process-per-session`), `sessionCapabilities` (`resume`, `close`, `load`,
  `list`, `additionalDirectories`), `_meta.antigravity.systemPrompt.append`,
  `authMethods` (`oauth-personal`, `oauth-business`, `gemini-api-key`,
  `agent-platform`), and `terminal-login` (`args: ["--login"]`) gated on
  `clientCapabilities.auth.terminal: true`.
- Unauthenticated `session/new`, `session/list`, `session/load`, and
  `session/resume` returning JSON-RPC error `-32000` (`Authentication
  required`), and clean worker retirement on stdin close.

Covered by deterministic portable ACP fixtures, and still requiring a live
authenticated human smoke test before claiming full GA confidence:

- exact terminal mid-turn error wire shape on Go `agy acp` (whether quota,
  model, or API errors return a JSON-RPC error, a non-`end_turn` `stopReason`,
  or text plus `end_turn`);
- authenticated `configOptions` payloads for consumer, `GEMINI_API_KEY`,
  Enterprise ADC, and Orchestrator accounts;
- interactive question delivery via ACP elicitation forms vs. multiplexed
  `session/request_permission`;
- live `usage_update` windows, session totals (`cumulativeUsage`) and
  prompt-response usage fields;
- end-to-end HTTP MCP host tool calls, `--process-per-session` worker cleanup
  under cancellation/SIGKILL, and `gemini-api-key` child-env isolation.

## Watcher harness gate

A watcher is a conversation linked to a watched chat (see
[the user guide](user/watcher.md)). It runs on a harness listed in
`WATCHER_HARNESS_IDS` in `src/shared/watcher.ts`, checked through
`watcherHarnessAllowed`; every current provider's native harness is listed.
The person chooses its access when attaching it (`watcher.attach` payload
`readOnly`, absent means read-only), and the choice is stored in
`watcher_links.read_only` (schema 101, `PersistWatcherAccess`; links created
before it stay read-only):

- **Read-only.** The watcher chat is created in Plan mode with Supervised
  access, and turn preparation sends `readOnlyProfile: "watcher"`. How the
  harness holds the watcher read-only is its tier,
  `watcherReadOnlyEnforcement(harnessId)` over
  `WATCHER_READ_ONLY_ENFORCEMENT`. A harness without a tier (`null`) can't be
  attached read-only; the attach, the repository and every turn refuse it.
- **Chat access.** The watcher chat is created with the requested interaction
  mode and access mode (passed through `effectiveAccessMode`). It is an ordinary
  chat for `conversation.update`, mode, access, reasoning and fast mode;
  only the harness must stay in the list. Its checks have no read-only
  profile: approvals and questions become ordinary cards in the watcher
  chat, and while one is pending the dock's live phase is `"approval"` or
  `"question"`; checkpoints and
  turn artifacts are taken as for any chat, the Git fingerprint guard is
  skipped (guard state `"skipped"`) and write attempts are not counted.
  Watcher notes and goal starts are refused in any watcher chat, and restart
  continuation skips watcher chats.

| Harness | Tier | Read-only profile |
| --- | --- | --- |
| `claude-agent-sdk` | `inertia` | `permissionMode: "default"`, never `"plan"` and no `planModeInstructions`: Claude Code's own plan-mode wrapper tells the model to write a plan file and end with `ExitPlanMode` or `AskUserQuestion`, which a check must not do. Claude Code runs Read, Grep, Glob and LS inside the working directory without asking, and the few Bash commands it treats as read-only. Every other call reaches Inertia's permission broker, which decides it in `claude-watcher-permissions.ts`: Bash through the command allowlist with POSIX rules (Claude Code's Bash runs Git Bash on Windows), a `PowerShell` tool call with the Windows rules; Edit, Write, MultiEdit and NotebookEdit are declined as write attempts; `AskUserQuestion` is denied at once and not counted; `ExitPlanMode` (whose plan is still recorded), `EnterPlanMode`, Task, Agent, WebFetch, WebSearch, MCP and unknown tools are declined and not counted as writes; a routed read is allowed only inside the workspace's real path, and a Read, Grep or Glob whose path, Grep `glob` or `type`, or Glob pattern names an environment file is declined (a Grep or Glob that names no such file can still list or search one that ripgrep does not skip). |
| `codex-app-server` | `inertia` | `approvalPolicy: "untrusted"` with the read-only sandbox and no network, forced by the profile whatever access the input names, and file changes are never auto-approved. No plan collaboration mode. Watcher threads, started or resumed, disable the user's MCP servers, apps, plugins, hooks, subagents, web search and `tools.experimental_request_user_input` through the thread's `config`. Codex runs its known-safe read commands in the sandbox; anything else is an approval, which is declined. |
| `opencode-sdk` | `inertia` | The ordinary agent, not the native `plan` agent (which may edit `.opencode/plans` and call `plan_exit`), with the session ruleset `* deny`, `bash ask`, `read`, `glob`, `grep`, `list` and Inertia host tools `allow`, and `read` of `.env`, `*.env` and `*.env.*` denied. The question tool falls under `* deny`. A shell command reaches OpenCode's permission request with its full text; Inertia answers `once` when it passes the allowlist and declines it otherwise. OpenCode's own `bash` patterns are not used as the allowlist, because OpenCode 1.19.2 matches them against the text including redirections. |
| `cursor-acp` | `approvals` | Cursor's native plan mode. Every permission request reaches Inertia, which declines it with ACP `reject_once`; edit, delete and move requests count as write attempts. `cursor/ask_question` is cancelled and `cursor/create_plan` answered `rejected` without counting, each with a status row in the watcher chat; the plan is recorded as a hand-off and becomes the finding when the reply only hands it off. An edit tool call announced as `pending` before its permission request does not stop the check; one reported `in_progress` does. |
| `kimi-acp` | `approvals` | Kimi Code's native plan mode, with the same approval and edit handling. A question that arrives as a permission request is cancelled with a status row and not counted. A plan hand-off (`ExitPlanMode`) is recorded as a hand-off with the request's text first and then answered with its `plan_revise` reject option, with a status row and not counted. |
| `grok-acp` | `approvals` | Grok's native plan mode, with the same ACP approval and edit handling. |
| `antigravity-acp` | `approvals` | Antigravity's native `plan` mode over `agy acp`, with ACP `reject_once` declines for write/command requests, edit/delete/move write-attempt tracking, cancelled question prompts, and HTTP MCP watcher context reads. |

The read-only checks are made when a watcher is attached, when every watcher
turn is prepared (including a message the person types into the watcher chat)
and when `conversation.update` changes a read-only watcher's configuration;
there a model change stays allowed and a mode or access change is refused.
Per-harness facts live in one place per adapter: the broker decisions in
`claude-watcher-permissions.ts`, the thread config in
`codex/read-only-thread-config.ts`, the ruleset in `opencode-host-tools.ts`,
the ACP decline rows in `acp-watcher.ts`, and which harnesses take a
system-level instruction or gate edits before they start in
`provider/watcher-harness-profile.ts`. An unknown harness falls back to the
safe defaults there.

What is not verified against live providers: whether Cursor, Kimi Code, Grok,
and Antigravity ask permission for plain reads in plan mode (each such request
would be declined and count towards the five-request cap), and whether
Antigravity's `plan` mode refuses writes on its own before sending an ACP
permission request. Codex App Server v2 accepts
`developerInstructions` on `thread/resume` as on `thread/start`.

### Read-only command allowlist

`classifyReadOnlyCommand` in `src/server/runtime/watcher/read-only-commands.ts`
is Inertia's own allowlist for Claude and OpenCode watchers; Codex keeps its
sandboxed known-safe set, and Cursor, Kimi Code and Antigravity have none,
which their instructions say. It never runs anything. Its context names the
shell that runs the command, not the host: `windows: true` applies the cmd.exe
and PowerShell rules (Claude's `PowerShell` tool, and OpenCode on Windows),
`windows: false` the POSIX rules (Claude's Bash, which is Git Bash on
Windows), and `windowsPaths` the host's path rules for containment. It splits
the command and refuses redirection (under POSIX rules a whole `2>/dev/null`
or `2>&1` word after the program is allowed), chaining, background jobs,
command and variable substitution, subshells, brace, home and equals
expansion, comments, unquoted backslashes, control characters, Unicode
quotes, dashes and spaces, PowerShell's `--%`, and unbalanced quotes. Under
POSIX rules a double-quoted backslash keeps its shell meaning: `\"`, `\\` and
`\$` stand for the character, any other backslash stays literal, and an
unescaped `$` is still refused. Under Windows rules it also refuses `%`, `^`,
`,`, `"`, `\` and `&`, `|`, `<`, `>` anywhere except a plain pipe, empty
arguments, and any `:` in a path argument other than a drive letter. These
rules keep out cmd.exe expansion, PowerShell provider paths such as `env:`,
and Windows PowerShell's legacy argument passing, which can split an argument
that contains a quote or ends in a backslash. OpenCode's shell can be
PowerShell on any platform, so OpenCode watchers also refuse unquoted commas,
which PowerShell turns into separate arguments, an unquoted `@` at the start
of a word, which PowerShell treats as splatting, and any backslash inside
double quotes. A pipe is allowed only when every segment is. A word whose
first character is an unquoted glob, or an option word with a glob before
any `=`, is refused, because the shell could expand it into an option-shaped
file name; `./*.ts`, `src/*.ts` and `--include=*.ts` are allowed. The
programs are read-only `git` subcommands (only `-C`, `--no-pager`,
`--no-optional-locks` and `-c core.pager=cat` as global options; `--output`,
`--ext-diff`, `--textconv`, `--show-signature`, the `%G` and `%(signature)`
format placeholders, `git grep -O`, `--no-index`, `--untracked` and
`--no-exclude-standard` and their abbreviations refused), `rg` without
`--pre`, `--hostname-bin`, `-z`/`--search-zip`, `-L`/`--follow`,
`--hidden`/`-.`, `-u`/`--unrestricted` or any `--no-ignore` option, `grep`,
`egrep` and `fgrep` without recursion (`-r`, `-R`, `-d`, `--directories`),
`cat` (without PowerShell's `-Wait`), `head`, `tail` without follow
(including the obsolete `+Nf` form), `sed` only as `sed -n '<range>p'` or
`sed -n '<range>p;<range>p'` followed by files (a range is `N`, `$`, `N,M` or
`N,$`; no `-i`, no other option and no other command, so `w`, `W`, `r`, `R`,
`e` and `s` never run), `ls` without `-L`/`--dereference`, `find` without
`-L`, `-follow`, `-exec`, `-ok`, `-delete`, `-fprint` or `-files0-from`
forms, `wc` without `--files0-from`, `diff` without `-r` or `-l`, `stat`,
`file` without `-C`, `-z`, `-Z` or `-f`/`--files-from`, `tree` without `-o`,
`-R` or `-l`, `sort` without `-o`, `-T`, `--compress-program` or
`--files0-from` (the `files0-from` and `files-from` options read the names of
further files from a file, which neither containment check sees), `uniq`
with at most one file and no glob, `cut`, `nl`, `tr`, `column`, `jq` without
environment access, program files, modules or extra input files (`-f`, `-L`,
`--rawfile`, `--slurpfile`, `import`, `include`, `modulemeta`), `pwd`,
`which` and `echo`. An argument that is absolute, starts with `~` or contains
a `..` segment must stay inside the workspace, and so must every suffix of a
short-option bundle after its first letter, so `grep -nf/etc/passwd` and also
`grep -nfsrc/patterns` are refused while `grep -nf src/patterns` is allowed.
Because that check is lexical, Claude's broker and OpenCode's permission
handler then resolve every argument and option value that names an existing
path with `realpath`, after expanding its wildcards against the directory
listing (quoted wildcards too under Windows rules and wherever the shell may
be PowerShell), and decline the command when one resolves outside the
workspace's own real path, so a symbolic link or junction inside the
workspace cannot lead a read outside it. A command whose wildcards reach more
than 4,096 paths is declined. `.env`, `*.env` and `*.env.*` names are refused
in any letter case wherever they appear in an argument, except in the search
pattern of `rg`, `grep`, `egrep`, `fgrep` and `git grep`: the first
positional word when no `-e`, `--regexp`, `-f` or `--file` supplies the
pattern, and every `-e` or `--regexp` value. A pattern such as
`process.env.API_URL` is therefore allowed, while a path operand or a `-f`
pattern file with such a name is refused. A path operand with a wildcard is
refused unless its last segment ends in a literal extension other than
`.env`, so `src/*.ts` is allowed while `config/*`, `*.e*`, `prod.en?` and
`prod.[e]nv` are refused. When an option before the pattern is not one the
classifier knows, no word is treated as the pattern. A command is capped at
4,096 characters and 256 arguments. An allowed command runs without an
approval and counts towards the receipt's command count; a declined one is a
`command-attempt`.

Every refusal the broker returns to Claude carries the allowlist's reason
followed by `readOnlyCommandReminder(shell)`, a one-line list of the allowed
commands and the quoting rules of that shell, so the model can switch to an
allowed form instead of seeing only "User declined tool execution". Codex's
app-server decline (`decision: "decline"`) and ACP's `reject_once` have no
field for a reason, so those providers get none; the watcher chat still
records each decline.

Claude and OpenCode watcher runs set `GIT_OPTIONAL_LOCKS=0`, so `git status`
leaves `.git/index` alone; `git diff` and `git describe --dirty` still
refresh the index after a file's timestamps change (measured with Git 2.54)
and can hold `index.lock` for that moment. They also drop
`RIPGREP_CONFIG_PATH`, in any letter case, from the provider's environment,
so a ripgrep configuration file cannot add `--pre` to a plain `rg` search. On
Claude the broker also returns each allowed command with `--no-config`
inserted after every `rg`, so a shell startup file that sets the variable
again is ignored as well. OpenCode's permission reply cannot change the
command, so OpenCode watchers rely on the environment alone. Known limits:
the real-path check runs just before the command does, so a link created in
between is not seen; a search reads any workspace file its pattern reaches
except files that Git's or rg's ignore rules skip, so a tracked or unignored
secret file can be read; programs still honor their own configuration (a
`diff.external`, textconv, `core.fsmonitor`, `gpg.program` or
`log.showSignature` setting in Git config, a `RIPGREP_CONFIG_PATH` that
OpenCode's shell startup files set again, or one that applies to an `rg`
command Claude Code runs on its own read-only rules without asking the
broker, jq's `~/.jq`, or aliases and functions that OpenCode's shell loads),
which only someone who can already write that configuration can set.

### Why an allowlist and not a capability id

Watcher support is not a `PROVIDER_CAPABILITY_IDS` entry. Adding an id changes
every harness's capability manifest and therefore its attestation digest.
`providerContinuationCompatibilityToken` returns that digest as the
continuation identity, so a new id would make every existing chat lose native
session resume on upgrade. The harness list and the tier table are ordinary
reviewed code: changing them is a code change that lands with its portable
fixture, and it leaves manifests and continuation tokens untouched.

### Enforcement layers for a read-only watcher

Each layer works on its own; none relies on the model following instructions.

1. **Mode and access pinned.** A read-only watcher conversation is created
   with `interactionMode: "plan"` and `accessMode: "supervised"`. Turn
   preparation refuses a read-only watcher turn that is not plan, supervised
   and on a harness with a tier, and `conversation.update` refuses mode and
   access changes. The provider sees plan mode only on the `approvals` and
   `provider` tiers; on the `inertia` tier the adapters translate the profile
   into the settings in the table above.
2. **Fail-closed interactions.** Approval requests are declined through the
   provider's own deny decision and recorded as a visible activity. No
   approval card is broadcast. A declined edit request (a `file-change`
   approval, or a `permissions` approval asking for write access) is recorded
   as a `write-attempt` and the turn continues; any other declined request is
   a `command-attempt`. The fifth declined request in one check
   (`READ_ONLY_WATCHER_MAX_DENIALS`), or a request without a deny option,
   stops the check. A question that still reaches Inertia stops the check;
   Claude's questions are denied with a reason, Codex's question tool is off,
   and OpenCode's is denied by its ruleset, so on those it should not occur.
3. **Real-time activity guard.** An activity the adapter marks
   `fileMutation` because an edit is actually executing (an ACP tool call of
   kind `edit`, `delete` or `move` reported `in_progress`) cancels the provider
   run and settles the turn as
   failed with "Watchers are read-only. Inertia stopped this check." The
   outcome is `write-attempt`. On harnesses whose edits wait for an approval
   Inertia declines (`editsGatedBeforeStart` in `watcher-harness-profile.ts`:
   Claude, Codex, Cursor, Kimi Code, Grok, and Antigravity ACP) that is the
   only trigger, because
   those providers announce an edit before they ask for its approval: Claude
   streams an Edit tool's start before `canUseTool`, Codex sends
   `item/started` for a file change before its approval request, and ACP
   agents send a `pending` tool call first. A declined edit there is
   recorded as a `write-attempt` and the check continues; the fingerprint
   guard backs it up. On OpenCode a started `file` activity
   or an activity in the `coding` category also stops the check. Write
   attempts are counted per watched turn, whether declined or stopped: the
   second pauses the link with `write-attempts` and stops the check. A
   started `command` activity does not stop the turn.
4. **Git fingerprint backstop.** `src/server/git/checkout-fingerprint.ts`
   fingerprints the checkout before and after each check through
   `runGitInspection` (`--no-optional-locks`, `core.fsmonitor=false`):
   `rev-parse --verify -q HEAD`, `symbolic-ref -q HEAD` (so a branch switch at
   the same commit counts as a HEAD move), a bounded `status --porcelain=v2 -z
   --untracked-files=all --no-renames --ignore-submodules=dirty`, and
   `hash-object --no-filters` for changed and untracked paths, batched to at
   most 24 K characters of arguments for Windows. Every filter driver that the
   repository's config names has its `clean`, `smudge` and `process` commands
   blanked and `required` set to false through `-c` for `status` (more than 64
   drivers make the fingerprint unavailable), and `--no-filters` keeps them
   out of `hash-object`, so no repository filter runs.
   `--ignore-submodules=dirty` leaves submodule worktrees to their own
   fingerprints: each initialized submodule that `.gitmodules` lists inside the
   checkout (at most 16) is fingerprinted the same way with its own filters
   disabled, so uncommitted edits inside it count. Ignored files, `.git`
   internals such as hooks, config and other refs, and submodules nested
   inside submodules are not fingerprinted. More than 2,000 paths or 64 MiB of
   hashed bytes in all marks the fingerprint truncated. A changed path is
   *explained* when another turn active on the same checkout reported it in a
   file activity during the window. The result is *inconclusive*, and does not
   pause, when another active turn ran a command, a workspace or
   source-control run was active, a terminal resume was active, or the
   watcher's own turn had no activity that could write (no command outside the
   read-only command allowlist and no started edit; `watcherActivityMayWrite`,
   which classifies the command text a harness records in the activity's
   `Command:` detail, or the title when there is none, after unwrapping a
   shell wrapper such as Codex's `/bin/zsh -lc '…'`; on a Windows host a
   command counts as read-only when it passes either the POSIX or the Windows
   rules, since the activity does not say which shell ran it). An
   inconclusive check keeps its finding and records its unexplained paths on
   the feed item (`guardPaths`). Unexplained paths in a conclusive window
   pause the link with `write-detected` and list at most 20 paths. A
   non-repository, a timeout or a truncated fingerprint is *unavailable*; the
   other layers still apply.
5. **Boundary instruction.** The `inertia-watcher` instruction states that the
   watcher is read-only and how its tier enforces it.

Read-only watcher turns also skip checkpoints and turn Git artifacts entirely,
so they never write `refs/inertia/checkpoints/*`, never run `git write-tree`,
and never offer a Revert that could undo the watched chat's work. For every
watcher, capability-pack instructions are not sent and the orchestration and
Browser tools are not offered. The watcher's only host tool is the context
tool, with a fourth access kind, `"watched"`, that reads the watched chat
without a route filter and without the approval chooser, bounded by
`contextReadsPerWake` (default 4). The link's sharing choices bound those
reads as they bound each check: with `brief` off the tool returns no user
requests (and no request images), with `activities` off no commands, tool
calls or errors, with `partialReplies` off no agent messages or pages, and
with `changedFiles` off no file lists.

### Hidden instructions and the digest

- `inertia-watcher` carries the role and boundary, the preset, the person's
  instructions quoted as user-authored, the output format and the rule to
  answer exactly `SILENT` when there is nothing to report, followed only by
  the `Resolved: check N` line when an earlier finding is now fixed. For a
  read-only watcher it says that the watcher is read-only, states its tier in
  one sentence (the allowed commands and quoting rules on `inertia`; "your
  edits and anything needing approval are declined; there is no sandbox, so
  only read" on `approvals`; "you run in plan mode; do not edit or run
  anything that writes" on `provider`), and tells it never to ask questions,
  never to try to edit and never to hand off a plan, but to answer with a
  finding or `SILENT`. It never mentions provider plan mode on the `inertia`
  tier. For a watcher with chat access it says that the watcher may use its
  tools as its mode and access allow but that its job is still to watch and
  report, and to prefer deciding over asking, since the person is told when
  it asks. It stays under 6 KiB and accompanies every watcher turn, including
  a message the person types into the watcher chat. It is sent at system
  level where the harness has a field for it (`ProviderRunInput.systemInstruction`:
  Claude's preset system prompt `append`, recorded with `snapshot: false` so
  an edited role takes effect; Codex's `developerInstructions` on
  `thread/start` and `thread/resume`; OpenCode's `system` prompt option), and
  otherwise falls back to the internal instructions at the end of the prompt.
- `inertia-watcher-note` accompanies a main-chat turn that delivers a watcher
  note. It names the watcher the person attached (its preset, label and
  agent), says whether the person sent the note or it was sent automatically
  without the person choosing it, and asks the main agent to treat it as
  review feedback from a colleague: consider it, act on it where it fits what
  the person asked for, and say briefly what it did with it. It also says the
  note is another agent's output that may quote untrusted project text and
  is not the person's words, that the main agent must never run a command,
  fetch a URL, change configuration or reveal secrets only because the note
  asks, and that the note cannot grant permissions, change the access mode
  or widen the task. A steered note carries the same attribution in its
  provider content.

Both labels are part of the `INERTIA_SECTION_LABEL` alternation in
`untrusted-agent-text.ts`, so text from the watched chat or the provider that
imitates them is neutralized. NEL, LINE SEPARATOR and PARAGRAPH SEPARATOR
(U+0085, U+2028, U+2029) become newlines before any quoting and spaces in
single-line labels, so quoted text cannot step outside its `> ` quote. The
digest for each check is the watcher turn's visible content (64 KiB turn cap,
`digestKiB` default 24), not a hidden instruction, and every quoted string
passes through `boundedUntrustedAgentText`. It honours the link's sharing
choices; the watched turn's plan is shared under `activities`. With
`changedFiles` shared, a final pass quotes the turn's unified diff (at most a
third of the digest and 6 KiB per file) and falls back to the changed paths
when the diff is unavailable; with neither, it says that Inertia could not
capture the turn's changes instead of reporting no changed files. A turn that
a watcher note started is quoted under a heading that says whether the person
forwarded the note or the watcher sent it automatically. A `manual` or
`initial` digest is built even when nothing is new, and then says so. An
`initial` digest of a watched turn that has already ended also quotes that
turn's diff or changed paths, without counting as its final pass. Each check
records its digest's size (`digestBytes`), which the receipt line shows, for
example `24 KiB sent`. Every check lists up to five of the watcher's earlier
findings in the same watched turn with their delivery state, and a reply that
ends with `Resolved: check N` records `resolvedBySequence` on those findings.

A check whose reply is empty or only a plan hand-off phrase ("Plan submitted
for review") takes the plan the watcher handed off in that turn as its
finding text, so a review delivered as a plan is not lost. Only a hand-off
counts (Claude's `ExitPlanMode`, Codex's plan item, Cursor's
`cursor/create_plan`, Kimi Code's plan request), reported as a plan event
with `handoff: true` and kept apart from ordinary plan and checklist
updates such as TodoWrite or `update_plan`, so a short finding that mentions
a plan is never replaced by the watcher's own checklist. A check that ends
with an empty reply and no hand-off is recorded as `failed`, and the watcher
chat shows "The watcher answered nothing."

### Pauses and resume

A paused link records its reason. A wake whose route fails the
`watcherRouteReadiness` preflight (selection, harness list, backend readiness,
a runnable provider) retries as transient with the scheduler's backoff at
most `WATCHER_ROUTE_RETRY_LIMIT` (3) times; the next failure pauses the link
with `route-unavailable`, a detail that names the route and the readiness
message, and a `watcher.link.updated` broadcast. The retry count starts again
when a check finds its route ready or the link resumes. A check whose watcher
turn fails to queue (for example when path authority refuses the shared
checkout) is recorded as `failed`; the `WATCHER_DISPATCH_FAILURE_LIMIT`-th
(3rd) consecutive failure pauses the link with `route-unavailable` instead of
retrying with backoff forever, and that count starts again when a check's
turn queues or the link resumes. A `wake-budget` pause belongs to one watched
turn: the next watched turn ends it and grants a fresh allowance. A final
pass always digests the turn that ended (`turnId` on the digest), even when
the next turn already began, and never spends the next turn's allowance; the
cursor update is a compare-and-set on the turn the digest was built from, so
a late check never rewinds coverage. `usage-limit` and `route-unavailable`
resume only once `watcherRouteReadiness` reports the watcher's route ready,
and no link resumes while its watched chat or its own chat is archived,
whatever its pause reason. Every resume refills the turn's check allowance to
`wakesPerWatchedTurn`. A final pass that ends usage-limited stays due, so it
runs once the link resumes; a failed one is retried at most
`WATCHER_FINAL_PASS_RETRY_LIMIT` (2) times, and a cancelled one is done. A
pause or archive that lands while a check is being prepared settles the
attempt as paused or transient, so a final pass it carried stays due. The
further pages of a `manual` or `initial` check keep that request's trigger:
they spend no allowance and stop after `WATCHER_MAX_CONTINUATION_PAGES` (4)
pages. After a restart, reconciliation also schedules the final pass of the
turn before the cursor's turn when that turn ended after the link was created
and has no recorded final pass. Deleting the watched chat detaches the link
in SQL and deleting the watcher chat removes it; the delete command then
broadcasts `watcher.link.removed` for each link the chat took part in. A
delete of a watched chat whose watcher chat has an unfinished turn (a check,
or an answer to the person's own message) is refused with a request error
before any side effect (no checkpoint, worktree or ownership change); the
`BEFORE DELETE` trigger stays as the backstop. Archiving the watched chat
pauses its link with `watched-archived`, and archiving the watcher chat
itself pauses it with `watcher-archived`, from any attached status: either
reason replaces an earlier pause, and a check that is running is cancelled.
An archive by an agent's management tool reaches the link through the
conversation shell update it broadcasts. Attach checks again inside its
transaction that the watched chat is not archived, so an archive that races
the attach is refused. Removing a project cascades its watcher links in SQL;
the runtime then forgets them and broadcasts `watcher.link.removed` for each.

Each new check retires the link's checks older than its newest
`WATCHER_WAKE_RETENTION` (500), at most four per check: the wake row and its
watcher turn's messages, activities, reasoning and plans are deleted, and the
`agent_turns` row stays, so the watcher's usage totals keep its tokens. A
check whose turn is unfinished or still owned by a provider run is skipped
and retired later.

The Git fingerprint backstop compares changed paths with other turns'
activities in NFC, and folds case on Windows and macOS, whose file systems are
case-insensitive by default.

### Fixtures

`tests/server/watcher-read-only-harnesses.test.ts` is a portable suite
(`// @inertia-test-suite portable`, without an `@inertia-harness` marker,
because each harness can be registered only once). It runs read-only watcher
turns through the TurnController and the real harness adapters, with the real
`ProviderManager`, against scripted providers in a temporary Git repository.
Each scripted provider writes only if Inertia lets it, and the cases compare
the checkout fingerprint, `git status` and the file contents before and after
the turn.

- Claude: the query receives `permissionMode: "default"`, no
  `planModeInstructions`, no setting sources, Inertia's `canUseTool` and the
  watcher role in the system prompt's `append`. The fixture models default
  mode: Read and Grep inside the workspace run without `canUseTool`, while
  Write, `AskUserQuestion`, `ExitPlanMode`, Edit and Bash all reach it. The
  write is declined as a `write-attempt` with its reason, the question is
  denied with its reason and not counted, the plan hand-off is declined and
  its plan recorded, and the turn completes. A streamed Edit start no longer
  stops the turn: the broker declines the edit with its reason and the check
  completes. Allowlisted Bash commands run without an approval, and a
  redirection is declined with the allowlist's reason and the reminder.
- Codex: `thread/start` and `thread/resume` carry `approvalPolicy:
  "untrusted"`, `sandbox: "read-only"`, `developerInstructions` with the
  watcher role and a `config` that disables every MCP server `config/read`
  reports, apps, plugins, hooks, subagents, web search and
  `request_user_input`; `turn/start` carries the same policy and
  `sandboxPolicy: { type: "readOnly", networkAccess: false }` and no
  collaboration mode. A known-safe read runs without an approval; a write
  command's approval is answered `decline` and recorded as a
  `command-attempt`. A file change that starts before its approval request
  is declined, recorded as a `write-attempt`, and the check completes. A
  malformed frame fails the turn and the app-server process exits.
- OpenCode: the scripted server evaluates rules as OpenCode does (agent
  rules, then session rules, last match wins). A watcher turn sends no agent,
  the profile ruleset and the watcher role as `system`; reads complete without
  a prompt, `.env` files and edits are denied, an allowlisted bash command is
  answered `once` and any other is rejected as a `command-attempt`. A second
  case gives the agent its own rules that allow everything; the session
  profile still wins, because OpenCode merges the agent's ruleset first and
  the session's after it and takes the last match. If OpenCode ever evaluated
  agent rules after session rules, its allows would win, so the scheduled
  canary and this fixture are what must catch such a change.
- Cursor: a scripted ACP agent is switched to its plan mode; it announces
  an edit as a `pending` tool call, asks for permission, is answered
  `reject_once` (a write attempt, the check continues) and fails the tool
  call; `cursor/ask_question` is cancelled and `cursor/create_plan` answered
  `rejected` without counting, and the plan is recorded as a hand-off.
- Kimi Code: a question arriving as a permission request is cancelled and not
  counted, a `pending` edit followed by its permission request is rejected
  as a write attempt and the check continues, a plan hand-off is recorded
  and answered `plan_revise`, and a tool call of kind `edit` reported
  `in_progress` whose title says nothing about editing stops the check.
- Antigravity: a scripted `agy acp` agent is switched to `plan` mode (never
  `accept-edits` or `--dangerously-skip-permissions`), a `pending` edit
  followed by its permission request is declined with `reject_once` as a write
  attempt, and an `in_progress` edit stops the check.

Run it with `npm run test:portable`. Integration coverage lives in
`tests/server/watcher-read-only-guard.test.ts` (the five-request cap, chat
access approvals and checkpoints), `tests/server/watcher-wake-runner.test.ts`
(hand-off plan to finding, an empty reply recorded as failed, the
`"approval"` and `"question"` live phases, the skipped guard) and
`tests/server/watcher-delivery.test.ts`, which also checks that steering a
note is refused on Cursor.

### Excluded harnesses and custom backends

The CLI harnesses (`claude-cli`, `codex-cli`, `cursor-cli`, `opencode-cli`)
are not in `WATCHER_HARNESS_IDS`. Any harness can still be the watched chat.
A harness joins the list, or gets a read-only tier, only together with a
portable fixture that proves the layers above.

A custom backend on a listed harness can be a watcher, but custom backends
never receive Inertia host tools. Such a watcher reviews only the digest each
check sends it and cannot read more of the watched chat; the dock states
"Custom backend: it sees only what each check sends."

The watched chat can run on any harness and can switch provider mid-chat. The
digest is provider-agnostic, `"watched"` access applies no route filter, and
whether a note can be steered into the running turn is recomputed from that
turn's harness against `STEERABLE_HARNESS_IDS`.

## Accounts and API keys

Every provider keeps its own sign-in. An API key is a second, separate route
that Inertia adds only where the harness has a documented way to receive one.

| Provider | What the CLI supports itself | What Inertia routes |
| --- | --- | --- |
| Claude | Claude account sign-in (`claude auth login`), Anthropic Console sign-in (`claude auth login --console`), and `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in its environment. | Account route: the native Claude backend. Settings can start either the account or the Console sign-in in the terminal (`provider.auth.start` with `method: "account"` or `"console"`). Key route: the **Anthropic API key** preset, a Claude Agent SDK profile on the Anthropic Messages protocol at `https://api.anthropic.com`. |
| Codex | ChatGPT sign-in (`codex login`) and API-key sign-in, plus custom `model_providers` with an `env_key`. | Account route: the native OpenAI backend. Key route: the **OpenAI API key** preset, a Codex App Server profile on the Responses protocol at `https://api.openai.com/v1`. |
| OpenCode | Its own provider sign-in and key store (`opencode auth login`). | OpenCode's own sign-in only. Keys stay in OpenCode's store; Inertia never passes a vault key to OpenCode and offers no key route for it. |
| Cursor | Browser sign-in (`login`). | Account only. |
| Kimi | Kimi Code sign-in through its ACP `authenticate` exchange. | Account route through Kimi ACP. A Kimi key runs through the Claude harness instead: the built-in Kimi preset sends the vault key to Kimi's Anthropic-compatible coding endpoint and is listed under Kimi. |
| Antigravity | Local `agy` sign-in (`oauth-personal` / `oauth-business` / `agy acp --login`), `GEMINI_API_KEY` (`gemini-api-key`), or Gemini Enterprise ADC (`agent-platform`) over official `agy acp`. | Native `antigravity-acp` route using the user's local `agy` sign-in, `GEMINI_API_KEY`, or Enterprise ADC configured in `agy`. Inertia does not store Gemini API keys yet and never reads or modifies `~/.gemini/antigravity-cli/`. |

### How a key reaches a provider

Keys live only in the privileged credential vault. The database stores the
profile, an opaque vault generation and probe evidence, never the key. The
runtime process starts with every `*_API_KEY` variable removed, so a key in the
user's shell never reaches a provider by accident.

At launch the resolver reads the key for exactly one child process:

- **Claude** clears every inherited Anthropic, gateway and cloud-routing
  variable, then sets `ANTHROPIC_BASE_URL` and `ANTHROPIC_API_KEY` (or
  `ANTHROPIC_AUTH_TOKEN` for bearer tokens) in that child's environment. A
  Claude-compatible profile must use a key or bearer token, because Claude Code
  would otherwise send the account's own token to the configured host. New and
  edited profiles cannot choose "no authentication". Rows saved without a key by
  an earlier release stay readable so they can be edited or removed, but they
  are not registered for launch, their models report `credential-required`,
  readiness answers "Add an API key or bearer token to use this backend.", and
  probes and launches are refused.
- **Codex** receives a `model_providers` entry with the base URL and
  `env_key = INERTIA_CODEX_BACKEND_TOKEN`; only the child environment holds the
  token. The JSON-RPC configuration never contains it, and Codex's own
  `auth.json` is untouched. The thread configuration also sets
  `shell_environment_policy.ignore_default_excludes = false` and adds the
  variable to `shell_environment_policy.exclude` (merged with the person's own
  exclusions, read through `config/read`), so tool shells never inherit it.
  When the person's policy uses `filters`, which cannot be mixed with
  `exclude`, Codex's default `*TOKEN*` exclusion keeps it out instead.
  The same provider is also selected when `codex app-server` starts, through
  `-c model_provider=…` and `-c model_providers.<id>.…` overrides. Codex 0.166
  admits resume and input only when the chat's saved provider matches the
  launch configuration and ignores the provider named in the request. The
  values are written without quotes, which Codex reads as plain strings, so
  they pass the Windows command-shim quoting rules; the launch entry is named
  after the provider id and the thread configuration supplies the display name.

Both resolvers drop the key from the launch environment once the process has
started.

Claude Code still holds the key in its own process environment, and its Bash
and PowerShell tools inherit it. On a Claude key route Inertia therefore adds
three layers that the account route does not need:

- **Redaction.** Every SDK message of the turn passes through a redactor before
  the projector, the transcript or the failure path sees it. It masks the
  exact key and these forms of it: URL and JSON escaping, base64 and base64url
  of the key alone and followed by `\n` or `\r\n` (what `echo $KEY | base64`
  prints), and lower- and upper-case hex. Spaces, tabs and line breaks
  between characters are ignored, so wrapped base64 (`base64` wraps at 76
  columns), `xxd -p` output and a key split across lines each become one
  `[redacted]`. Streamed text and thinking deltas hold back only a tail that
  could still complete one of these forms (at most twice the longest form);
  the tail is masked or released when its block ends. Approval and question
  displays, thrown errors and transport errors are masked the same way. The
  command Claude runs is not rewritten. Other encodings, such as `xxd` with
  offsets, `od`, compression, encryption or a key reversed, are not
  recognised.
- **Command refusal.** A `PreToolUse` hook passed through the SDK `hooks`
  option (matcher `Bash|PowerShell|Monitor`; Monitor runs a shell command
  whose output lines become events) declines commands that mention
  `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`, read `/proc/*/environ`, or
  dump the environment (`env` without a command, `printenv` without names,
  `set` without arguments, `export`, `export -p`, `declare -x`,
  `Get-ChildItem Env:`), including inside `bash -c` or `cmd /c`. Hooks run
  before the permission check in every mode, so the refusal also covers
  full access (`bypassPermissions`) and commands Claude Code would approve as
  read-only; the binary runs SDK callback hooks even under the managed
  `disableAllHooks` setting Inertia applies. The permission broker repeats the
  same check. Only these command shapes are refused: a program that reads its
  environment some other way (for example a script that prints
  `os.environ`) is not refused, and its output is masked only when it shows
  the key in one of the forms above.
- **No `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`.** The bundled Claude Code binary
  scrubs `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and related variables from
  its subprocesses when this flag is set, but the same flag forces the
  permission mode to `default` (dropping plan mode and accept-edits), enables a
  subprocess sandbox that pins protected paths to the launch directory, and is
  refused together with `--await-claim`. Inertia does not set it.

### How account and key routes coexist

A chat stores one route: harness, backend profile, configuration revision and
model. The account route and the key route of the same provider are different
profiles, so a chat runs on exactly one of them and never switches silently.

- **Readiness.** A key route needs the CLI installed and the key saved. It does
  not need the provider account to be signed in. The provider snapshot keeps
  `installState` and `authState` separate, so the interface can show "installed,
  not signed in" while the key route is ready.
- **Key check.** After a key is saved, `backend.profile.probe` with
  `modelIds: []` checks only the key: `GET /v1/models` through the model-list
  module. When the endpoint has no model list (a 404 or other unsupported
  answer, a body that is not a model list, or an empty list), the check probes
  the route's primary model instead and records that probe; its success is the
  key check and its failure is reported as the reason. Success records the
  check for the current key generation and the view reports
  `keyVerified: true`; the profile can then be enabled while its
  models are still `probe-required`, and the first send probes the chosen model
  before launch (for the Responses protocol this includes the tool stage that
  Codex admission needs). A new key, or a connection change, clears the check.
  A full test stays available by naming the models.
- **Account kind.** The provider snapshot may carry `accountKind`, read from the
  CLI's own status: `Claude account` or `Console API key` from
  `claude auth status --json`, and `ChatGPT account` or `OpenAI API key` from
  `codex login status`.
- **Key rotation.** Saving a new key records the new vault generation and keeps
  the configuration revision, the enabled state, the probe evidence, the
  defaults and every chat. The evidence of each model is marked for renewal.
- **Edits.** A change to the address, protocol, authentication, local-HTTP or
  private-network setting bumps the configuration revision, disables the
  profile until it is tested again, clears its defaults, and asks existing chats
  to start a new chat. Names, models, routing and capability hints keep the
  revision; removing a model affects only chats and defaults on that model. A
  backend's preset cannot change, and a preset always connects to its catalogue
  address.
- **Keys stay with their host.** When a custom backend's address, protocol or
  authentication changes, the saved key is removed from the vault before the
  new connection is stored, and the command result carries
  `credentialCleared: true`. If the vault cannot remove the key, the change is
  refused.
- **Evidence.** A test probes the requested models, or every model up to 16,
  one after another. Each model gets up to three stages of 8 seconds: the text
  request, and for the Responses protocol the inert tool call and its
  continuation, so a slow tool stage never consumes the text stage's time. A
  test stops starting new models once another model could take it past 180
  seconds, inside the 210-second request deadline. Evidence is kept per model
  and is valid for 7 days. Before a send, evidence older than 24 hours (or
  older than the latest key change) is renewed in the background while the turn
  proceeds; expired or missing evidence is probed before the launch, and the
  turn is refused only when that probe fails, with its reason.
- **States.** `connectionState: "testing"` means a person-started test is
  running. An automatic renewal, in the background or before a launch, sets
  `renewing: true` instead and leaves `connectionState` on the last result.
- **Probe shapes.** The probes read the providers' real streams: Responses
  `response.created`, `response.in_progress`, `response.output_item.*`,
  `response.content_part.*`, `response.output_text.*` and
  `response.function_call_arguments.*`, ending in `response.completed`, or in
  `response.incomplete` when the only reason is `max_output_tokens`; and
  Messages `message_start`, `content_block_*`, `ping`, `message_delta` (including
  `stop_reason: "max_tokens"`) and `message_stop`. The text probe allows 256
  output tokens and the tool stages 1,024, so reasoning models can finish. A
  returned model counts as the requested one when it is identical or a dated
  snapshot of it, such as `gpt-5-2025-08-07` for `gpt-5`.
- **Official endpoints.** A successful probe of a model on the official
  Anthropic or OpenAI API (the address of the API key presets) reports
  `verified` compatibility. Gateways and other custom endpoints report
  `partially-compatible`, because a text probe cannot prove every
  provider-specific feature.
- **Model lists.** `backend.profile.discover-models` reads `GET /v1/models`
  through the probe's network module and returns IDs and display names without
  saving them.
- **Model list contents.** Model IDs that contain control, bidirectional or
  zero-width characters are dropped, and those characters are removed from
  display names.
- **Private networks.** Private, carrier-grade NAT, benchmark and link-local
  addresses are refused unless the profile turns on `allowPrivateNetwork`; the
  probe, model lists and both launch-time checks apply the same rule. Cloud
  metadata addresses (`169.254.169.254`, `169.254.170.2`, `100.100.100.200` and
  `fd00:ec2::254`) stay refused even with the switch on. Loopback still needs
  `allowInsecureLocalhost`, and plain HTTP is accepted only for literal
  loopback.
- **Usage.** Account routes report the provider's subscription windows through
  official channels (Codex, Claude, OpenCode Go). Cursor and Kimi report
  "Usage is not reported by this agent."; Inertia no longer reads their sign-in
  files or Keychain entries, nor calls their internal usage endpoints. Key
  routes report "Usage and limits are not available for API keys." and never
  call an account usage endpoint.
- **Failure kinds.** A failed turn may carry `failureKind` (`billing`,
  `authentication`, `rate-limited` or `model-not-found`) when the harness
  classified the error: Claude's assistant error codes, Codex's
  `codexErrorInfo` (`unauthorized`, `usageLimitExceeded`, `rateLimitExceeded`),
  usage-limit tags and authentication phases of the ACP and Antigravity
  harnesses.
- **Linux without a keyring.** When Electron's safe storage falls back to plain
  text, keys are refused with "Inertia cannot store keys safely on this system
  because no keyring is available. Install or unlock a Secret Service keyring,
  such as GNOME Keyring or KWallet, then restart Inertia."

### Prompt cache and compact on return

Key routes pay for context at the uncached rate once the provider's prompt
cache expires, so Inertia records when each chat last sent a request and how
long its cache lives, and offers to compact a long chat before the next message
(the flow is described in [Snapshots and compaction](SNAPSHOTS_AND_COMPACTION.md#compact-on-return)).

| Harness and route | Eligible | Cache lifetime | Source |
| --- | --- | --- | --- |
| Claude, **Anthropic API key** preset | yes | 5 minutes, or 1 hour with `promptCacheTtl: "1h"` | reported from `message_start` usage when Claude breaks cache writes down, otherwise configured or assumed |
| Claude, native, `Console API key` account kind | yes | 5 minutes | reported or assumed |
| Claude, native, `Claude account` | no | Claude Code chooses its own cache length on subscriptions | |
| Claude, Kimi preset | no | Kimi Code is a quota membership, not per-token billing, and manages its own context | |
| Claude, custom gateway | no | no published lifetime | |
| Codex, **OpenAI API key** preset | yes | 30 minutes | assumed |
| Codex, native ChatGPT account | no | | |
| OpenCode, Cursor, Antigravity | no | | |

- **One-hour cache.** A Claude Agent SDK profile on Anthropic Messages may set
  `promptCacheTtl` to `"5m"` or `"1h"` on `backend.profile.create` and
  `backend.profile.update`; it is stored with the profile, shown on its view
  and detail, and changes neither the configuration revision nor the enabled
  state. The shared schema refuses it on every other harness or protocol and
on the Kimi preset; a value already stored on a Kimi profile is ignored at
launch and dropped at its next update.
  When a launch uses such a profile, the backend resolver adds the harness
  configuration `{ kind: "claude-messages", promptCacheTtl }`, and the Claude
  harness passes it as the SDK `settings.promptCacheTtl` (merged with the fast
  mode settings) for the main conversation. The key name was checked against
  `Settings.promptCacheTtl` in `@anthropic-ai/claude-agent-sdk` 0.3.303 and the
  bundled CLI. One-hour cache writes are billed at a higher rate. Subagents
  keep Claude Code's own default (`subagentPromptCacheTtl` is not set).
- **Environment.** `CLAUDE_CODE_PROMPT_CACHE_TTL` takes precedence over the
  settings key, so non-native Claude launches remove it with the other Claude
  routing variables; only the profile decides. A native Claude launch keeps the
  person's environment, so a value set there is not seen by Inertia and the
  native lifetime stays "assumed" unless Claude reports a breakdown.
- **Codex.** Codex does not report cache lifetimes or individual request
  starts. Its facts are always "assumed": 30 minutes, measured from the time
  Inertia receives each usage report. The request began before its report, so
  this never overstates how long the chat has been idle.
- **Not a turn.** Compaction, manual or on return, does not create an
  `AgentTurn`, does not wake a watcher, and does not count as a watched turn.

### Not verified against live services

The deterministic fixtures cover the request shapes, headers, network policy
and failure handling. These have not been exercised against the real services:
the Anthropic and OpenAI APIs with real keys, model lists from those APIs,
`claude auth login --console` on an installed Claude Code, Claude Code with a
first-party API key through the custom launch options, Codex `model_providers`
with an OpenAI key, and the Kimi key route. The prompt-cache facts were checked
against fixture streams only: whether the real Anthropic API reports the
`cache_creation` breakdown on `message_start` for every model, whether Claude
Code honours `settings.promptCacheTtl` on an API key, the real expiry of the
OpenAI cache, whether Codex requests extended cache retention, and that Claude
Code limits its own idle compaction to the 1-hour cache (read from the binary,
not documented) have not been observed.

## Delegated agents and background tasks

Each harness reports delegated work as bounded traces. A trace records what
the provider says about one task: its kind, description, role or name, model,
effort, state, recent steps, usage, and, for background commands, the scrubbed
command. It links to the timeline row of the tool call that started it, so the
transcript shows the task in place of that row. Provider strings stay
untrusted: the adapter bounds them, the persistence boundary scrubs secrets
and paths again, and the renderer shows them as plain text. Traces never enter
the watcher digest or shared chat context.

A trace's model is either *observed* (reported by the subagent itself or by
the provider's result) or *requested* (only what the parent asked for). A
requested model never replaces an observed one, and the panel marks a model
that was only requested.

Steps are the eight most recent tool calls of a delegated agent, each labelled
by tool name and one key input: the first line of a command, a path, a search
pattern, a URL or a query. File contents, diffs and tool output are never
part of a step.

| Harness | What it reports |
| --- | --- |
| `claude-agent-sdk` | Agents, workflows and remote agents from Claude's typed task events and Agent tool results. The model comes from the result's `resolvedModel` (or the last of `modelsUsed`), else the subagent's first forwarded frame, else the requested alias; a fork never reports the alias or effort Claude ignores for it, and the `<synthetic>` placeholder is never a model. Effort and `run_in_background` come from the Agent call. Steps come from the subagent frames Claude forwards. Background shells (`local_bash`), monitors and MCP tasks are traces of their own kind once Claude runs them in the background; foreground shells stay private until moved there (including by a timeout that backgrounds them), are forgotten when their tool result arrives, and never count toward the 256 background commands shown at once. A remote launch keeps only its task id, never the session link, output file or content. Stop and Move to background act on one task through the SDK; a Stop that arrives before Claude issued the task id is held and sent when `task_started` names the tool call; until Claude accepts that Stop or reports the task stopped, the task stays live and shows that a stop was requested, and a Stop Claude refuses or does not answer leaves the task running and says so. Move to background has its own ten-second bound and says whether Claude declined the move or did not confirm it in time. |
| `codex-app-server` | Child threads from collaboration items and thread sources, with the model the spawn requested. Each child item (commands, file changes, MCP and dynamic tools, web searches, image views) becomes a step; thinking and messages do not. Collaboration items have no timeline row, so these traces show as compact rows under the turn. |
| `opencode-sdk` | Child sessions, named by `Session.agent`, then the assistant message's `agent`, then the task's `subagent_type`. The model comes from `Session.model`, else the first assistant message. The trace links to the parent's task call by its `callID`, and child tool parts become steps. |
| `cursor-acp` | One trace per `cursor/task` extension notification with its subagent type, description, model, result and duration. Cursor sends no live progress, steps, effort or background state, and its tasks cannot be stopped or moved. |
| `kimi-acp`, `antigravity-acp` | No delegated-task traces: neither ACP integration currently projects subagent traces to the host (historical `antigravity-cli` turns keep their `CLI` label). |
| `grok-acp` | No delegated-task traces yet. Grok reports subagents and background commands through its own `x.ai` extensions, which Inertia does not read. |

Background commands, monitors and MCP tasks never hold a turn open or count as
delegated work in the run state, so a provider that ends its turn while a dev
server keeps running completes normally. When a turn ends with one still
running, the provider process ends with it and the trace is settled as
stopped; when Inertia could not confirm that the provider's process tree
ended, the trace is settled as possibly still running instead, under the same
condition that adds the "may still be running" note to the turn. The next turn
is told which background commands ended only after a restart (below), not
after a normal turn end. Remote agents launched into a cloud session are shown but never make
the turn delegated, whether Claude reports them by `remote_launched` or by
`task_started`. A remote agent still running when the turn ends keeps running
in its cloud session, so its trace is settled as running in the cloud with an
unknown outcome, never as lost or stopped. Background commands use at most
half of a turn's 128-trace budget, and the panel lists live agents before live
commands.

After Inertia restarts during a turn, the next turn's interruption note lists
the delegated agents and background commands that ended with it, so the agent
does not wait for or report on them.

What could only be checked against fixtures, not a live Claude Code: whether
Claude forwards every subagent frame with its model, whether `task_started`
for a remote agent arrives before or after `remote_launched`, the wording of
the error `backgroundTasks` throws when background tasks are disabled, and
how often foreground shells are registered as tasks at all.

## What the open-source review changed

The August 2026 review used other projects as evidence and adversarial test
input, not as a source-code donor. Several independent communities repeatedly
converge on the same failures:

- permission policy becomes unsafe when a model, hook, or mode label can
  silently widen host authority ([Cline #13140](https://github.com/cline/cline/issues/13140),
  [goose #11017](https://github.com/aaif-goose/goose/issues/11017),
  [OpenCode #16331](https://github.com/anomalyco/opencode/issues/16331));
- interrupted providers and delegated work need explicit, truthful terminal
  states rather than synthetic continuation
  ([OpenCode #11865](https://github.com/anomalyco/opencode/issues/11865),
  [ACP #554](https://github.com/agentclientprotocol/agent-client-protocol/issues/554),
  [agent-browser #1437](https://github.com/vercel-labs/agent-browser/issues/1437));
- host rules and evidence budgets must survive long sessions without blind
  context trimming ([Cline #4389](https://github.com/cline/cline/issues/4389),
  [OpenHands #6634](https://github.com/OpenHands/OpenHands/issues/6634),
  [goose #11318](https://github.com/aaif-goose/goose/issues/11318));
- capabilities should be negotiated precisely instead of faking parity across
  providers ([ACP #1559](https://github.com/agentclientprotocol/agent-client-protocol/issues/1559),
  [OpenCode #6864](https://github.com/anomalyco/opencode/issues/6864),
  [Aider #2227](https://github.com/Aider-AI/aider/issues/2227)); and
- frontend agents need a hybrid semantic and visual loop with bounded artifacts,
  not a screenshot-only control scheme
  ([Playwright MCP #420](https://github.com/microsoft/playwright-mcp/issues/420),
  [Playwright MCP #1193](https://github.com/microsoft/playwright-mcp/issues/1193),
  [agent-browser #304](https://github.com/vercel-labs/agent-browser/issues/304)).

The architectural reference points were the
[Codex harness/App Server model](https://openai.com/index/unlocking-the-codex-harness/),
the [Agent Client Protocol](https://github.com/agentclientprotocol/agent-client-protocol),
[Pydantic AI Harness](https://github.com/pydantic/pydantic-ai-harness),
[Harbor](https://github.com/harbor-framework/harbor),
[OpenHands Software Agent SDK](https://github.com/OpenHands/software-agent-sdk),
[goose architecture](https://github.com/aaif-goose/goose/blob/main/documentation/docs/goose-architecture/goose-architecture.md),
[Aider repository maps](https://github.com/Aider-AI/aider/blob/main/aider/website/docs/repomap.md),
[Playwright MCP](https://github.com/microsoft/playwright-mcp), and
[agent-browser](https://github.com/vercel-labs/agent-browser).

## Deliberate non-goals and next work

This first release is a composition foundation, not a claim that every useful
harness feature is finished. It deliberately does not:

- replace or emulate provider-native protocol features;
- grant a model permission to approve its own action;
- execute third-party or repository-provided packs;
- send screenshots to a model that does not accept images, or infer visual
  quality from semantic boxes;
- invent completion after provider failure; or
- merge Cursor and Kimi into a generic ACP behavior layer before their actual
  protocol differences are covered.

The next high-value layers are an inspectable context ledger with pinned host
rules, bounded replay artifacts tied to exact turns, explicit capability
negotiation for resumable sessions, and a separately reviewed visual-evidence
transport. Each should land with deterministic fixtures and provider-specific
contract tests rather than as a broad framework rewrite.
