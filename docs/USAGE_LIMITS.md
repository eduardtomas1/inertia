# Provider usage limits

Open **Usage** in the sidebar and choose **Limits** to inspect subscription
quota. Usage is one popup with three tabs, Cost, Tokens and Limits; it opens on
the tab used last and on Limits the first time. The composer usage indicator
offers **All provider limits** and the Usage surface offers **All accounts**;
both open the same popup on Limits without sending a message or running an
agent. The round arrow in the popup header is **Refresh limits** and requests
new observations.

Each provider is a section with one card per reported window. A card shows the
percentage left, a pace icon, and a bar: the filled part is what is left, the
hatched end is what the next reset restores, the thin line marks an even pace
through the window (it sits at the share of the window's time still left), and
the chip at the right end counts down to the reset and shows the account's
banked resets after a ticket. Equivalent accounts share a bar, one segment per
account in a stable order, and the large number is their unweighted average.
Accounts whose plan, window length or identity cannot be proven equal keep
their own cards. While an account's weekly limit is used up (Claude's general
weekly window, or Codex's weekly slot), its session card shows 0% left with the
countdown of the reset that restores it and no pace, because the session quota
cannot be spent until then. Select a segment to inspect that account's plan,
sources, freshness and banked reset credits. Email addresses stay hidden until
you choose **Reveal**, or deliberately open a reset confirmation. Details work
with keyboard and touch; no hover is required.

The pace icon compares the share of quota used with the share of the window
elapsed: an upward arrow above five points ahead, a downward arrow below five
points under, a gauge in between. A window without a reset time or a length has
no line and no icon.

The header filters apply to the whole popup: the provider menu hides providers
on all three tabs, and on Limits a source menu (this computer, or one usage hub)
appears once a hub is configured. The tab, the period and the hidden providers
are remembered on this computer.

Limits render at once from what is already known: the snapshot the app holds,
or the runtime's cached snapshot, which includes the last reported quota of
native providers even before the first read. The refresh then runs in the
background; the runtime reads every provider at the same time and publishes
each account as it answers, and the popup re-reads the cached snapshot about
every 600 ms while the refresh is pending, so accounts update one by one.
Accounts still being read are dimmed. A skeleton appears only when nothing is
known yet.

The composer usage popover and the Usage surface draw the selected account's
quota with the same bar in a compact size, from the same code, so the three
places cannot drift. Window names come from one place and are shown once:
Session, Weekly, Weekly · Fable. When the last cached Limits reading shows
another ready account of that provider with more room than the selected
account's tightest window, the popover names it and says how old that reading
is. It reads the cache only; it never refreshes providers.

An unavailable measurement is never treated as zero. A reset countdown reaching
zero does not refill a quota bar, and it no longer shows the old percentage
either: the window shows **Reset** and **Reset due · updating** with a muted bar
until the provider reports new quota. Codex and Claude quota is read once about
five seconds after the earliest reported reset, even while a turn is running.
Between turns their quota is read every three minutes and stays current for
five. While a provider has turns running, Inertia reads its quota only when no
live update arrived recently enough to keep it current until the next check, so
a long Claude session no longer leaves the quota stale. The composer, the
Environment panel and the header meter mark it stale only after a failed read
or when no read was possible.

**Refresh usage** in the Usage panel reads only that provider's quota, without
checking the CLI installation again, and joins a read that is already running.
The button shows **Refreshing…** until the answer arrives; if the provider
does not answer, the panel says **Could not refresh. Showing cached usage.**

Failed reads retain stale observations only for the same account: a verified
account identity or the same login's private credential fingerprint. When a subscription quota endpoint answers HTTP 429,
Inertia waits for its `Retry-After` (five minutes when absent, at most fifteen)
before asking again for that login and says so in the account details. Other
failures say the provider did not answer, or refused the check for this login,
without asking you to sign in again. The Limits tab reads the providers when
it opens and at most every three minutes while visible, and reads again when it
becomes visible with a reading older than three minutes. Inertia does not read Cursor or Kimi
Code credential stores, so their usage shows as not reported. Antigravity quota
comes from `agy usage --json`, run without a shell from the home directory with
automatic updates disabled, a closed input, an eight-second deadline and a
64 KiB output limit. Its windows appear in Limits only. The command reports no
account identity, so a failed read shows a neutral error instead of keeping
earlier windows. No additional
background worker, persistent provider process or startup probe is created by
this feature.

## Usage-limited chats

A chat whose provider reported a usage limit shows **Limited** in the sidebar
instead of **Failed**, and its desktop notification says **Usage limit
reached**. Above the composer, **Usage limit reached** stays visible without a
time or actions until a reset time is known, then **Resume at reset** and
**Snooze until reset** appear. A scheduled resume checks the account at the
reset and keeps checking with a backoff of 30 seconds doubling up to five
minutes, also when the account cannot be read at that moment. The hour is the
sum of those delays, about 15 checks, not wall-clock time. If the provider has
not reported new quota by then, nothing is sent and **Resume now** waits for
you; choosing it starts a new hour of checks. A different account, or one that
cannot be confirmed without asking you, stops the resume for your attention.

**Continue with another model** in the same row opens the model chooser. It is
not offered while a resume is scheduled; cancel the resume first. Choosing a
model from another provider keeps working in the same chat: the composer notes
that the next message starts a new session on that provider with the chat's
earlier messages as context, and any reset offer from the previous provider is
retired. When that message starts, a snooze on the chat ends too, because the
chat was waiting for a provider it no longer uses; switching back before sending
keeps it. That message carries the chat's earlier visible messages as intact
items, up to 16,000 bytes (the handoff budget T3 Code uses, and less when the
new model's context window is tight). The newest request and answer and the
first request are kept first, then newer messages before older ones; whatever
does not fit is left out and counted as omitted. Pattern-matched secrets are
redacted. When the new route can call `inertia_request_context`, the block tells
the agent to read omitted turns with it, so what was left out stays one call
away instead of being re-read on every request; on any other route it says
those turns cannot be retrieved in that session. Referencing the chat with
`@this-chat` still sends up to 192 KiB. Tool output, file contents and hidden provider
state are not carried over. The timeline marks the switch with a **Context
handoff** divider showing both providers and how many earlier messages were
restored. Start a goal only after that first message, so the new provider has
the chat's history. Later fresh sessions on the same provider route keep the
messages from before the handoff. Messages the new provider itself wrote on a
different account or endpoint stay withheld, before or after the handoff, as in
any chat.

## Accounts and averages

Accounts with the same provider-issued account ID are counted once, including
accounts visible both locally and through a hub. Their details list all known
sources. Equal email addresses alone do not establish account identity.

Equivalent windows with the same reported plan show an **account average**:
each distinct, verified account contributes equally. This is an average of
remaining percentages, not an estimate of combined token capacity. Different
plans, scopes, unknown durations and unknown identities stay separate. An
unreported window does not become an empty account allowance.

Native Codex reports account and plan details through App Server. Inertia
checks the provider-owned account ID before the control process starts and again
before redemption. It binds that ID only when App Server explicitly reports
`cli_auth_credentials_store = "file"` and there is no external token override.
Keyring, auto, ephemeral, unknown and implicit-default stores still show quota,
but stay separate and cannot redeem from Inertia because App Server does not
expose their stable account ID.
Claude's SDK can report email, plan and windows but does not provide the
stable account ID needed here for pooling, so those rows stay separate.
Custom routes and providers without a supported subscription quota API explain
that limitation. API-key, cloud backend and proxy authentication may not expose
subscription quota. Reset credits are distinct from API spending credits.

## Optional CLIProxyAPI hubs

Expand **Usage sources** under Limits, enter a name, the hub's HTTPS origin and
its management key, then choose **Add hub**. HTTP is accepted only for localhost
or a literal loopback address. A URL cannot contain credentials, a query, a
fragment or a custom path. The standard `/v0/management/` API must be available.

Keys are saved through Inertia's existing encrypted credential vault. They are
not stored in the application database or sent through runtime commands. Hub
connections supply usage only and do not change agent routing. Changing a
hub's address requires removing it and adding the new address with a new key.
**Remove** removes the source and its saved key.

Up to four hubs and 32 accounts per hub are supported. Requests reject redirects,
limit each response to 1 MiB and share a 20-second refresh deadline, with at most
four account reads in flight. Codex and Claude quota APIs are supported; other
hub accounts remain visible with an unsupported status. A failed credit read
does not hide successfully read quota. Hub-local routing cooldowns remain
managed by the hub.

## Deliberate reset redemption

Choose **Use reset** in an account's details, check the displayed account and
plan, then choose **Confirm reset**. Expired confirmations offer **Renew
confirmation** before another attempt. Inspection, refresh, chat sends and startup
never redeem credits automatically.

Native Codex can select a credit server-side when it reports only an available
count. Hub redemption requires the displayed credit ID. Every attempt stores
its account identity, selected credit when available and stable idempotency key
before contacting the provider. Overlapping confirmations for one account reuse
one attempt, even when different sources expose different credit detail.

If the result is uncertain, **Retry same reset** checks the original attempt.
The attempt survives a renderer reconnect and runtime restart. **Check pending
reset** remains available even when a fresh read reports zero credits. Removing
and reconnecting a hub can rebind the attempt only to a freshly verified copy of
the same provider account; it retains the original credit and retry key. A
server-selected native attempt stays on its compatible native connection even
when a hub reports that account with a credit ID. A switched account
is rejected before redemption. `nothingToReset` and `noCredit` are shown plainly;
only the provider's `reset` or `alreadyRedeemed` response establishes success.
Quota is refreshed after an outcome instead of assuming windows were refilled.

The interface and protocol were studied from the [reference post and its three
images](https://x.com/jullerino/status/2097129757888663827),
[T3 Code usage documentation at c542b781](https://github.com/pingdotgg/t3code/blob/c542b781c6c4c766e66dcb764b2142d95600e890/docs/user/usage.md),
and the [official Codex App Server account and reset API](https://learn.chatgpt.com/docs/app-server).
The implementation uses Inertia's existing runtime, credential and provider
lifecycle boundaries. Automated tests use synthetic accounts and credits only.
