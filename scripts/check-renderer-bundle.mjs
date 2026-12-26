import { readFile, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { staticJavaScriptImports } from "./renderer-bundle-imports.mjs";

const outputDirectory = resolve("out/renderer");
const assetDirectory = resolve(outputDirectory, "assets");
const kibibyte = 1024;
// Route closures include their statically imported dependencies. Keeping the
// bootstrap and both window surfaces separate makes a detached chat regression
// visible even when Rollup moves shared modules between chunks.
const dependencyBatch20261226 = {
  virtualList: 10_330,
  highlighting: 5_662,
  sharedCore: 10_395,
};
const dialogInitialFocus = 129;
const patchedParse5 = 8_929;
const budgets = {
  // React 19.3 adds 29,322 emitted bytes on identical application source.
  // The dependency batch measures 217.3 KiB; retain 224 bytes of headroom.
  // See docs/pr-evidence/dependency-batch-v0.0.56-renderer.json.
  entryJavaScript: 217.5 * kibibyte + 180,
  mascotFirstLoadJavaScript: 6 * kibibyte + 5_418,
  mascotJavaScript: 6 * kibibyte + 5_418,
  mascotSettingsJavaScript: 6.8 * kibibyte + 841,
  // The keyboard-complete themed project selector, draft ownership guards,
  // media queue admission, deletion cleanup, native-provider route state, and
  // detachment ownership live here while their larger UI stays deferred.
  // Complete favorite profiles add validation and restore access, mode and
  // response speed across draft, split and detached chats. The workbench
  // Snapshot lease routing and compaction receipt projection bring the
  // workbench to 738.3 KiB and detached route to 565.1 KiB on macOS ARM64.
  // Keep less than 2 KiB of headroom on each.
  // Diagnostics deep links and status-only Files refresh add ~2 KiB; their
  // larger settings UI/catalog stay deferred and have separate ceilings below.
  // Project preference validation, independent appearance and chat-owned stash
  // state add ~2 KiB here; the project editor and thread menus stay deferred.
  // Against published welcome-guide main 1d5daeaa, the review adds 1,672 bytes
  // here and 1,195 bytes to detached first load. Required error/optional-storage
  // guards are the only added eager modules; optional editor UI stays deferred.
  // Measured 755.5 / 569.9 KiB; retain <0.3 KiB headroom per initial route.
  // See docs/pr-evidence/issue-356-358-renderer-bundle-welcome.json.
  // React, Zod, Lucide and TanStack dependency updates add 36,303 bytes to
  // this closure and 35,972 to detached first load. Application module bytes
  // are unchanged against merged Antigravity/file-link main 00270aa6.
  // Measured closures: 810,794 / 620,226 bytes; retain <0.3 KiB headroom.
  // Project-scope tracking adds 301 workbench bytes (811,095 total), with
  // detached first load unchanged. See workspace-383/review.md evidence.
  // Caret-aware skills, quota identity and bounded transcript navigation add
  // 1,204 / 1,125 startup bytes; shared core is essentially unchanged. Keep ~0.2 KiB
  // headroom per route. See chat-input-and-continuity/renderer-bundle.json.
  // Post-v57 reference ownership and hydration guards add 1,032 eager bytes
  // on the identical dependency graph. Preserve the previous headroom; the
  // exact before/after accounting is in post57-corrections/renderer-bundle.json.
  // Explicit workspace consent and bounded live-activity disclosure add
  // 806 / 699 bytes to the routes. Preserve headroom; see the matching-dependency
  // post57-corrections/pro-review-renderer-bundle.json measurements.
  // Reviewed production dependency batch adds exactly 1,156 emitted bytes
  // on identical application source. Preserve existing headroom; see
  // docs/pr-evidence/dependency-pr420/renderer-bundle.json.
  // The release audit's attachment refusal reasons, ambiguous queued-send
  // marking, keyboard-intent goal control and bounded missing-chat retries
  // add 1,357 / 1,023 eager bytes on the same dependency graph. Measured
  // 833,962 / 639,573 bytes on Linux x64 (macOS arm64 rounds to the same
  // KiB); allow 1,600 / 1,270 and retain ~0.25 KiB of headroom per route.
  // The plain-text attachment extension and declared-type tables in the shared
  // attachments module add 535 bytes to each first-load route (834,497 /
  // 640,108 measured on Linux x64); the import validator itself stays in main.
  // Removing unused Environment projections moves Git action helpers to their
  // actual deferred consumers. Transfer 2,900 bytes of allowance from startup
  // and core to those deferred closures; the combined ceiling does not grow.
  // See docs/pr-evidence/workspace-surfaces/renderer-bundle.json.
  // Visual replies add the turn model split, the frame height estimate and the
  // page reference validator to first load; the frame, dialog and theme bridge
  // stay in the transcript and lazy chunks. Measured 875,074 / 2,293,275 bytes
  // on Linux x64; allow 1,298 / 11,702 and retain 0.25 KiB of headroom each.
  // The frame's link token, its retry after a temporary outage and the work-log
  // title match add 750 core bytes (2,294,025 measured on macOS arm64, where
  // the previous build measures the same 2,293,275 bytes as Linux x64).
  // See docs/pr-evidence/visual-replies/renderer-bundle.json.
  // Watchers: the shell's watcher event validators (841 bytes on each route,
  // foundation) and the eager link index, dock and focus store, dock handle, dock
  // host, attach host, live-phase store, timeline divider/check model and
  // composer lock (8,439 workbench / 6,875 detached bytes). The dock (bar,
  // feed, cards) and attach dialog are deferred and capped separately below.
  // Measured 888,030 / 680,009 bytes on Linux x64; previous headroom kept.
  // The review fixes and the collapsed dock handle add 863 workbench bytes;
  // removing the composer chip saves 873 detached bytes.
  // See docs/pr-evidence/watcher/renderer-bundle.json.
  // Tools-offer integration onto main 2f470060 (#630): palette workspace
  // commands, the open-surface shortcut, Files line selection and content
  // search, task creation from chats, commit authoring, history, blame and the
  // worktree list add 19,230 bytes over main's cap (971,790 measured on Windows
  // x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Main sync onto cd0949a8 (#784 media preview polish) with Orchestrator V2 Phase 5 + Wave B Scheduled Tasks measures 1_014_344 bytes on
  // Linux x64; keep 512-byte cross-platform headroom.
  // Assistant citations: parsing the draft's quote markers, the composer chip
  // state and the citation focus request add 7,458 bytes; the selection, card,
  // highlight and comment UI stay deferred. See
  // docs/pr-evidence/assistant-citations/renderer-bundle.json.
  // The cross-window citation opener and its main-window target add 1,445
  // bytes. See docs/pr-evidence/assistant-citations/review-fixes-renderer-bundle.json.
  // v0.0.93, measured on macOS arm64 against main afb26f54e: the ERP build control's eager gate, client and policy contract (the menu loads only in ERP chats) and the surface help button add 1,657 bytes.
  mainWorkbenchFirstLoadJavaScript: 1_014_344 + 512 + 4_526 + 526 + 4_941 + 431 + 2_957 + 938 + 103 + 2_250 + 282 + 4_839 + 383 + 7_458 + 1_445 + 5_440 + 22 + 36 + 6_036 + 349 + 199 + 721 + 874 + 22_347 + 232 + 159 + 908 + 1_657 + dialogInitialFocus + 11_871,
  // Immediate prompt-history caret placement is also used in detached chats.
  // With Snapshot integration this route measures 579,589 bytes on macOS ARM64;
  // allow the new behavior 0.25 KiB while retaining only 251 bytes of headroom.
  // Global storage settings add shared command/result guards; measured 642,614 bytes.
  // The 5 KiB management UI is separately deferred and capped below.
  // Tools-offer integration onto main 2f470060 (#630): the open-surface
  // keybinding, the shared path-resolve, task and Git history contracts, and
  // the Changes, Files and terminal additions inside the workspace tools #675
  // moved into this window add 8,415 bytes over main's cap (852,183 measured on
  // Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Main sync onto cd0949a8 (#784 media preview polish) with Orchestrator V2 Phase 5 + Wave B Scheduled Tasks measures 895_907 bytes on
  // Linux x64; keep 512-byte cross-platform headroom.
  // Assistant citations add the same 7,458 composer and focus bytes here.
  // See docs/pr-evidence/assistant-citations/renderer-bundle.json.
  // The cross-window citation opener adds 481 bytes. See
  // docs/pr-evidence/assistant-citations/review-fixes-renderer-bundle.json.
  // v0.0.93, measured on macOS arm64 against main afb26f54e: the same ERP build gate and surface help button add 1,657 bytes.
  detachedChatFirstLoadJavaScript: 895_907 + 512 + 730 + 526 + 1_952 + 412 + 3_231 + 938 + 1_158 + 282 + 7_458 + 481 + 4_942 + 36 + 5_061 + 202 + 199 + 721 + 871 + 19_451 + 232 + 159 + 908 + 1_657 + dialogInitialFocus + 2_417,
  // The token pass and the plain surfaces measure 241,004 bytes on every
  // platform; keep only narrow cross-platform headroom.
  // The accent-derived selection token adds 324 bytes (242,870 measured).
  // Tools-offer integration onto main 2f470060 (#630): the Files, terminal find
  // bar, diff split view, commit, history, blame and worktree rules add 11,205
  // bytes over main's cap (254,616 measured on Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Custom agents: the composer chip and called-agent row styles add 201
  // bytes over main's cap (254,845 measured on Windows x64). See
  // docs/pr-evidence/custom-agents/renderer-bundle.json.
  entryCss: 241_004 + 256 + 576 + 171 + 25 + 182 + 25 + 128 + 155 + 24 + 324 + 351 + 190 + 11_205 + 28 + 201 + 4_383 + 15 - 848 + 1_154 + 256 + 13_157,
  // The eagerly preloaded five-theme syntax and status palette is kept
  // separate from the generated entry stylesheet and measures 8,675 bytes.
  // Its scoped LF rule keeps Windows identical; keep narrow headroom.
  colorThemesCss: 8 * kibibyte + 120 + 552 + 8_975 + 256,
  detachedChatCss: 1.5 * kibibyte + 55 + 21,
  // The Add provider menu and Grok sign-in state add 18,425 bytes (99,936 measured). Keep 256 bytes.
  // Custom agents: the settings section entry and its search rows add 843
  // bytes over main's cap (102,199 measured on Windows x64). See
  // docs/pr-evidence/custom-agents/renderer-bundle.json.
  // Main sync onto b1b41fbf (#781 + #780) with Orchestrator V2 measures 115_989 bytes on
  // Linux x64; keep 512-byte cross-platform headroom.
  settingsJavaScript: 115_989 + 512 + 3_958,
  // v0.0.93, measured on macOS arm64 against main afb26f54e: pre-filling a report from a Diagnostics incident and the draft-replace prompt add 1,559 bytes.
  deferredIssueReportJavaScript: 13 * kibibyte + 824 + 1_559,
  // Account quotas, source setup and deliberate reset confirmation load on demand.
  deferredUsageLimitsJavaScript: 19.7 * kibibyte + 1_591 + 6 + 1 + 242 + 2 + 1_623,
  // The watcher dock (bar, notices, feed, cards, receipts) and the attach
  // dialog stay lazy; their closures exclude every initial-route chunk.
  // Measured 41,091 / 18,691 bytes after the last review round, no headroom.
  deferredWatcherDockJavaScript: 31.375 * kibibyte + 5_737 + 343 + 975 + 240 + 1_017 + 183 + 58 + 410 + 58 + 25 + 480 + 47,
  deferredWatcherAttachJavaScript: 18.5 * kibibyte + 761 - 2_037 + 372 + 536 + 55 + 22 + 38 + 76 - 76 + 34 + 23 + 66 + 3_691 + 5 + 669 + 11,
  // Tools-offer integration onto main 2f470060 (#630): the Open a surface help
  // topic beside the Tasks topic add 370 bytes over main's cap (41,135 measured
  // on Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // v0.0.93, measured on macOS arm64 against main afb26f54e: the shared surface-help panel, the Report, Projects and Diagnostics demos and their Help entries add 5,835 bytes.
  deferredWelcomeGuideJavaScript: 13 * kibibyte + 2_133 + 13_691 + 192 + 6_856 + 539 + 197 + 89 + 39 + 198 + 785 + 125 + 202 + 750 + 281 + 8 + 169 + 63 + 69 + 1 + 1_066 + 370 + 697 + 5_835 + 536,
  deferredWhatsNewJavaScript: 26_978 + 512,
  deferredWorkingOrbJavaScript: 22 * kibibyte,
  // Dedicated capture setup stays off both chat routes (4.9 KiB measured).
  deferredSnapshotSettingsJavaScript: 5.2 * kibibyte + 886,
  deferredSnapshotControlJavaScript: 7.2 * kibibyte,
  // Global disk usage, quota selection and deletion confirmation load only in Archive & data.
  // v0.0.93, measured on macOS arm64 against main afb26f54e: shared Settings → Help row helpers add 66 bytes.
  deferredAttachmentStorageSettingsJavaScript: 5 * kibibyte + 172 + 128 + 84 + 66,
  // Keeping an expanded running task's moving line adds 49 bytes (19,340
  // measured). Background command cards, task titles, short control names and
  // Move to background add 1,766 bytes.
  // Grok in the shared provider lists adds 18 bytes (21,232 measured). Keep 256 bytes.
  deferredBackgroundTasksJavaScript: 18 * kibibyte + 859 + 49 + 24 + 23 + 21 + 22 + 2 + 16 + 1_766 + 18 + 256,
  // Main sync onto 29fb5e78 (v0.0.85) with Orchestrator V2 measures 47_557 bytes on
  // Linux x64; the cap keeps the branch's 512-byte cross-platform headroom.
  deferredTasksViewJavaScript: 47_557 + 512,
  // Orchestrator V2 Wave B deferred ScheduledTasksView chunk (schedules-*.js) measures 23_906 bytes on
  // Linux x64; keep 512-byte cross-platform headroom.
  deferredScheduledTasksJavaScript: 23_906 + 512,
  // Main sync onto 6d8ab80f with Orchestrator V2 measures 30_616 bytes on
  // Windows x64; the cap keeps the branch's 512-byte cross-platform headroom.
  deferredLibraryViewJavaScript: 30_616 + 512,
  // v0.0.93, measured on macOS arm64 against main afb26f54e: Report this incident and its seed builder add 1,986 bytes.
  deferredDiagnosticsJavaScript: 13 * kibibyte + 6_546 + 1_986,
  // Tools-offer integration onto main 2f470060 (#630): the worktree section in
  // Project settings add 6,387 bytes over main's cap (24,045 measured on
  // Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Subagent task visibility moves 5 bytes of a shared chunk into this closure
  // (24,050 measured on Windows x64). See
  // docs/pr-evidence/subagent-task-visibility/renderer-bundle.json.
  // Grok in the shared provider lists adds 83 bytes (24,133 measured).
  // The Agent CAD tools row adds 465 bytes (24,598 measured on Linux and macOS). Keep 256 bytes.
  deferredProjectSettingsJavaScript: 12.5 * kibibyte + 567 + 3_226 + 1_065 + 6_387 + 5 + 83 + 465 + 256 + 265,
  // Role labels for the themed marks: 40,166 deferred bytes (+5).
  // Larger unframed gallery labels and preview sizes: 40,313 bytes (+147).
  deferredCustomAgentsSettingsJavaScript: 29_962 + 8_423 + 1_353 + 423 + 5 + 147 + 43,
  deferredCliConversationImportJavaScript: 9_797 + 256,
  // "Add a watcher…" / "Open watcher" and its availability rules add 605 bytes.
  deferredThreadActionsJavaScript: 8 * kibibyte + 75 + 255 + 605 + 1 - 43 + 210 + 282,
  deferredProjectCustomizeJavaScript: 11.125 * kibibyte + 363 + 406,
  deferredProjectColorContrastJavaScript: 1.875 * kibibyte,
  deferredReviewNoteJavaScript: 1.5 * kibibyte,
  deferredDiagnosticCatalogJavaScript: 12 * kibibyte + 3_267,
  // Tools-offer integration onto main 2f470060 (#630): Files line selection and
  // content search, attachment re-attach, diff readability, commit authoring,
  // history and blame add 9,775 bytes over main's cap (127,535 measured on
  // Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Main sync onto cd0949a8 (#784 media preview polish) with Orchestrator V2; keep 512-byte cross-platform headroom.
  // The Dependabot batch for v0.0.92 (lucide-react 1.87.0, #811) adds 1,033 bytes
  // (174,509 measured on macOS arm64 and Linux x64).
  // The Dependabot batch for v0.0.95 (lucide-react 1.89.0, @tanstack/virtual-core 3.20.0, #820) adds 2,290 bytes
  // (176,799 measured on macOS arm64 and Linux x64).
  filesFirstLoadJavaScript: 169_649 + 512 + 1_982 + 1_314 + 19 + 1_033 + 2_290 + dependencyBatch20261226.virtualList,
  deferredMarkdownJavaScript: 459_962 + 2_111 + 512 + dependencyBatch20261226.highlighting + patchedParse5,
  // Assistant citations: the Cite action, selection capture, quote cards,
  // source reveal and notices add 19,684 bytes. See
  // docs/pr-evidence/assistant-citations/renderer-bundle.json.
  // v0.0.95, measured on macOS arm64 against main ad7bb27f3: #820 adds 1,886 bytes, and the code block header's truncating label 122.
  transcriptJavaScript: 726_926 + 2_072 + 512 + 1_935 + 872 + 19_684 + 1_982 + 392 + 4_150 + 807 + 9_979 + 1_210 + 10_912 + 1_886 + 122 + dependencyBatch20261226.virtualList + patchedParse5 + 656,
  deferredFailureDiagnosticsJavaScript: 8 * kibibyte,
  // Inspectable snapshot accessibility context brings the deferred preview to 12.0 KiB.
  // Pointer/keyboard image zoom and its pan arithmetic add 4,418 measured
  // bytes to the same deferred chunk. Existing headroom is unchanged, and the
  // lightbox still loads only when an attachment preview is opened.
  deferredAttachmentPreviewJavaScript: 13 * kibibyte + 4_418 + 512 + 459,
  // In-ADE workspace media lightbox, FilesPanel media viewer, video/audio
  // playback and shared image-zoom/workbook helpers stay deferred off both
  // initial chat routes. Follow-up Copy path, Reload, Retry, Copy CSV, bounded
  // CSV/TSV tokenizer + delimiter detection, and visual polish measure 38,908 bytes.
  deferredWorkspaceMediaPreviewJavaScript: 38_908 + 512,
  // Main sync onto 29fb5e78 (v0.0.85) with Orchestrator V2 measures 10_569 bytes on
  // Linux x64 (preview picker & annotation additions); retain 512-byte headroom.
  deferredPreviewJavaScript: 10_569 + 512,
  deferredBrowserEvidenceJavaScript: 5 * kibibyte,
  deferredSpreadsheetJavaScript: 510 * kibibyte,
  deferredDiscordSettingsJavaScript: 6 * kibibyte + 2_567,
  deferredCanaryRollbackJavaScript: 4 * kibibyte,
  deferredLifecycleIntegritySettingsJavaScript: 5 * kibibyte + 1_102,
  // Replaces the 6 KiB notice allowance with the stateful footer control,
  // keyboard/hover details and restart confirmation (10.5 KiB measured).
  // Entry and core ceilings are unchanged; Markdown still loads only on demand.
  deferredSidebarUpdateControlJavaScript: 10.75 * kibibyte + 4_883 + 1_971 + 10_935 + 408,
  // Provider OAuth validation and its terminal UI remain off the initial route.
  deferredProviderAuthJavaScript: 12 * kibibyte,
  deferredProviderMaintenanceJavaScript: 5 * kibibyte,
  // Orchestrator V2 Phase 5 deferred queue closure (excluding initial routes) measures 20_773 bytes on
  // Linux x64; retain 256-byte headroom.
  // Queued quotes preview as readable text: 19 bytes. See
  // docs/pr-evidence/assistant-citations/renderer-bundle.json.
  deferredComposerQueueJavaScript: 20_773 + 256 + 38 + 19,
  // Explicit recovery of pre-v55 saved prompts loads with the deferred stash menu.
  // Account only this new module here; all existing ceilings remain unchanged.
  deferredLegacyPromptStashJavaScript: 1.5 * kibibyte,
  // The terminal owns reload recovery, bounded replay, and provider-resume UI.
  // Keep that optional surface isolated from the workbench and capped here.
  // Roving terminal tabs and keyboard close add ~0.3 KiB (25.3 KiB measured).
  // Docking under the chat moves session controls into the tab row and adds
  // Hide: 494 bytes (26,456 measured).
  // Tools-offer integration onto main 2f470060 (#630): @xterm/addon-search
  // 0.16.0, @xterm/addon-web-links 0.12.0, runtime-resolved file links, the
  // find bar and Add selection to prompt add 41,322 bytes over main's cap
  // (68,551 measured on Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Main sync onto 6d8ab80f with Orchestrator V2 measures 68_564 bytes on
  // Windows x64; the cap keeps the branch's 512-byte cross-platform headroom.
  deferredTerminalJavaScript: 68_564 + 512,
  // Branch search/tracking and the Git overview load only when opened.
  deferredGitMenusJavaScript: 8.875 * kibibyte + 245 + 50,
  deferredWorkspaceHeaderActionsJavaScript: 18.75 * kibibyte + 2_850 + 32,
  deferredChatDetailsJavaScript: 32_569 + 512 + 1_311 + 524 + 1_203 + 5_077,
  deferredDelegatedAgentPaneJavaScript: 8_746 + 512 + 141 + 295 + 140,
  // Tools-offer integration onto main 2f470060 (#630): a longer minified import
  // alias from the grown shared chunks add 22 bytes over main's cap (22,149
  // measured on Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Main sync onto e37ff42b with Orchestrator V2 measures 22_225 bytes on
  // macOS arm64; the cap keeps the branch's 512-byte cross-platform headroom.
  // A detached window hands cited quotes to the main window: 278 bytes. See
  // docs/pr-evidence/assistant-citations/review-fixes-renderer-bundle.json.
  detachedChatJavaScript: 22_225 + 512 + 195 + 531 + 84 + 278 + 510 + 149,
  preMergeConfidenceJavaScript: 28 * kibibyte,
  morphiconsJavaScript: 20 * kibibyte + 205 + 47,
  deferredIconRegionJavaScript: 12_995,
  morphingIconFeedbackJavaScript: 8 * kibibyte,
  // Snapshot validation, optional setup, arrival UI and persisted compaction
  // receipts bring shared core to 1,985.9 KiB on macOS ARM64; keep <2 KiB headroom.
  // Bounded file badges, native textarea color mirroring and diagnostic links.
  // The independently capped deferred center/catalog are subtracted below.
  // Shared thread organization and project/appearance contracts add <6 KiB.
  // New optional editor/menu bytes have their own narrow caps above.
  // Update-state wiring and interactive recent attachments bring shared core
  // to 2,000.7 KiB; the footer control and Markdown notes stay deferred.
  // Limits adds 2,458 raw bytes (757 gzip) of boundary contracts/context.
  // Its complete optional closure is separately capped; first-load caps stay fixed.
  // Review corrections add 2,936 bytes over published welcome-guide main.
  // Core measures 2,025.0 KiB with no duplicated rendered modules; retain
  // <0.3 KiB headroom. Deferred guide, editor and terminal caps stay separate.
  // The same dependency batch adds 37,916 bytes to shared core. Its measured
  // 2,114,728 bytes retain 242 bytes of headroom; deferred caps stay separate.
  // Project-scope tracking adds 318 core bytes (2,115,046 total), leaving
  // 26 bytes under the revised cap. See workspace-383/review.md evidence.
  // The same guards, preview feedback and visible expansion anchors add
  // 1,186 core bytes. All pre-existing bundle headroom remains unchanged.
  // Consent, deferred card error/retry states and active-operation disclosure
  // add 2,633 measured bytes in total, including the initial route additions.
  // The lazy sidebar's focused-only aurora scheduler adds 722 bytes on the
  // same source/dependency baseline. Both first-load routes are unchanged.
  // Preserve headroom; see release-v0058/aurora-renderer-bundle.json.
  // The expandable attachment gallery adds 1,017 core bytes on the same
  // baseline; the zoomable lightbox stays in its deferred chunk above.
  // The same release-audit additions add 2,065 core bytes (2,160,000
  // measured on Linux x64); allow 2,310 and keep ~0.25 KiB of headroom.
  // The plain-text attachment tables add 571 core bytes (2,160,571 measured).
  // Storage contracts and its deferred loader bring core to 2,165,834 bytes.
  // Retain about 0.2 KiB headroom; settings UI has its own 5 KiB ceiling.
  // Watchers add 7,250 core bytes of shared contracts and validators
  // (foundation) and 5,734 bytes of eager renderer wiring, after subtracting
  // the separately capped deferred dock and attach dialog closures. The review
  // fixes add 1,078 core bytes.
  // Tools-offer integration onto main 2f470060 (#630): the tools-offer
  // contracts, validators and renderer wiring (palette, Files, terminal links,
  // task creation, diff readability, commit, history, blame and worktrees) add
  // 73,804 bytes over main's cap (2,535,368 measured on Windows x64). See
  // docs/pr-evidence/tools-offer-integration/renderer-bundle.json.
  // Main sync onto cd0949a8 (#784 media preview polish) with Orchestrator V2 Phase 5 + Wave B Scheduled Tasks measures 2_854_516 bytes on
  // Linux x64; keep 512-byte cross-platform headroom.
  // Assistant citations add 33,767 bytes across all renderer chunks. See
  // docs/pr-evidence/assistant-citations/renderer-bundle.json.
  // Citation review fixes add 1,954 bytes. See
  // docs/pr-evidence/assistant-citations/review-fixes-renderer-bundle.json.
  // v0.0.93, measured on macOS arm64 against main afb26f54e: #411, #412 and #464 add 12,721 bytes in total, most of it in deferred chunks.
  // v0.0.95, measured on macOS arm64 against main ad7bb27f3: #820 adds 2,277 bytes. The code block header's truncating label, the Usage sources chevron
  // and the commit dialog's focus return add 365.
  coreJavaScript: 2_854_516 + 512 + 12_656 + 1_189 + 1_007 + 783 + 2_743 + 4_144 + 227 + 61 + 1_075 + 1_618 + 1_516 + 175 + 1_724 + 2_973 + 406 + 6_279 + 33_767 + 1_973 + 1_954 + 15_686 + 4_668 + 8_207 + 335 + 240 + 854 + 565 + 62 + 11_538 + 2_283 + 209 + 937 + 49_745 + 223 + 329 + 159 + 3_468 + 12_721 + 2_277 + 365 + dependencyBatch20261226.sharedCore + dialogInitialFocus + patchedParse5 + 57_684,
  deferredPdfJavaScript: 500 * kibibyte,
  deferredPdfWorker: 1_350 * kibibyte,
};

function formatBytes(bytes) {
  return `${(bytes / kibibyte).toFixed(1)} KiB (${Math.floor(bytes)} bytes)`;
}

async function assetBytes(assetPath) {
  return (await stat(resolve(outputDirectory, assetPath))).size;
}

async function assetJavaScriptImports(assetName) {
  const source = await readFile(resolve(assetDirectory, assetName), "utf8");
  return staticJavaScriptImports(source);
}

async function javaScriptClosure(entryName) {
  const pending = [entryName];
  const closure = new Set();
  while (pending.length > 0) {
    const name = pending.pop();
    if (!name || closure.has(name)) continue;
    closure.add(name);
    for (const dependency of await assetJavaScriptImports(name)) {
      if (!closure.has(dependency)) pending.push(dependency);
    }
  }
  return closure;
}

async function closureBytes(closure, excluded = new Set()) {
  const sizes = await Promise.all(
    [...closure]
      .filter((name) => !excluded.has(name))
      .map(async (name) => (await stat(resolve(assetDirectory, name))).size),
  );
  return sizes.reduce((total, bytes) => total + bytes, 0);
}

const html = await readFile(resolve(outputDirectory, "index.html"), "utf8");
const entryJavaScript = html.match(
  /<script[^>]+src="\.\/([^"]+\.js)"/u,
)?.[1];
const entryCss = html.match(
  /<link[^>]+rel="stylesheet"[^>]+href="\.\/([^"]+\.css)"/u,
)?.[1];

if (!entryJavaScript || !entryCss) {
  throw new Error(
    "Renderer bundle check could not resolve the entry JavaScript and CSS.",
  );
}

const assetNames = await readdir(assetDirectory);
const transcriptJavaScript = assetNames.find(
  (name) => /^ResponseTimeline-.*\.js$/u.test(name),
);
const settingsJavaScript = assetNames.find(
  (name) => /^SettingsView-.*\.js$/u.test(name),
);
const filesJavaScript = assetNames.find(
  (name) => /^FilesPanel-.*\.js$/u.test(name),
);
const deferredMarkdownJavaScript = assetNames.find(
  (name) => /^ResponseMarkdown-.*\.js$/u.test(name),
);
const deferredPdfJavaScript = assetNames.find(
  (name) => /^pdf-.*\.js$/u.test(name),
);
const deferredFailureDiagnosticsJavaScript = assetNames.find(
  (name) => /^failurePanel-.*\.js$/u.test(name),
);
const deferredAttachmentPreviewJavaScript = assetNames.find(
  (name) => /^DocumentAttachmentPreview-.*\.js$/u.test(name),
);
const deferredPreviewJavaScript = assetNames.find(
  (name) => /^PreviewPanel-.*\.js$/u.test(name),
);
const deferredBrowserEvidenceJavaScript = assetNames.find(
  (name) => /^evidence-.*\.js$/u.test(name),
);
const deferredSpreadsheetJavaScript = assetNames.find(
  (name) => /^xlsx-.*\.js$/u.test(name),
);
const deferredDiscordSettingsJavaScript = assetNames.find(
  (name) => /^DiscordSettings-.*\.js$/u.test(name),
);
const deferredCanaryRollbackJavaScript = assetNames.find(
  (name) => /^CanaryRollbackSetting-.*\.js$/u.test(name),
);
const deferredLifecycleIntegritySettingsJavaScript = assetNames.find(
  (name) => /^LifecycleIntegritySettings-.*\.js$/u.test(name),
);
const deferredSidebarUpdateControlJavaScript = assetNames.find(
  (name) => /^SidebarUpdateControl-.*\.js$/u.test(name),
);
const deferredProviderAuthJavaScript = assetNames.find(
  (name) => /^ProviderAuthDialog-.*\.js$/u.test(name),
);
const deferredProviderMaintenanceJavaScript = assetNames.find(
  (name) => /^ProviderMaintenanceNotice-.*\.js$/u.test(name),
);
const deferredComposerQueueJavaScript = assetNames.find(
  (name) => /^ComposerQueuedActions-.*\.js$/u.test(name),
);
const deferredTerminalJavaScript = assetNames.find(
  (name) => /^TerminalPanel-.*\.js$/u.test(name),
);
const mainWorkbenchJavaScript = assetNames.find(
  (name) => /^App-.*\.js$/u.test(name),
);
const detachedChatJavaScript = assetNames.find(
  (name) => /^DetachedChatApp-.*\.js$/u.test(name),
);
const preMergeConfidenceJavaScript = assetNames.find(
  (name) => /^PreMergeConfidenceLauncher-.*\.js$/u.test(name),
);
const detachedChatCss = assetNames.find(
  (name) => /^DetachedChatApp-.*\.css$/u.test(name),
);
const morphiconsJavaScript = assetNames.find(
  (name) => /^morphicons-.*\.js$/u.test(name),
);
const morphingIconFeedbackJavaScript = assetNames.find(
  (name) => /^ComposerSendActions-.*\.js$/u.test(name),
);
const deferredPdfWorker = assetNames.find(
  (name) => /^pdf\.worker\.min-.*\.mjs$/u.test(name),
);
if (!transcriptJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred transcript chunk.",
  );
}
if (!settingsJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred settings shell.",
  );
}
if (!filesJavaScript || !deferredMarkdownJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred Files or Markdown chunks.",
  );
}
if (!deferredPdfJavaScript || !deferredPdfWorker) {
  throw new Error(
    "Renderer bundle check could not find the deferred PDF engine.",
  );
}
if (!deferredFailureDiagnosticsJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred failure diagnostics chunk.",
  );
}
if (!deferredAttachmentPreviewJavaScript || !deferredSpreadsheetJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred attachment preview chunks.",
  );
}
if (!deferredPreviewJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred Preview chunk.",
  );
}
if (!deferredBrowserEvidenceJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred Browser evidence chunk.",
  );
}
if (!deferredDiscordSettingsJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred Discord settings chunk.",
  );
}
if (!deferredCanaryRollbackJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred Canary rollback chunk.",
  );
}
if (!deferredLifecycleIntegritySettingsJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred lifecycle integrity settings chunk.",
  );
}
if (!deferredSidebarUpdateControlJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred sidebar update control chunk.",
  );
}
if (!deferredProviderAuthJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred provider auth chunk.",
  );
}
if (!deferredComposerQueueJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred composer queue chunk.",
  );
}
if (!deferredTerminalJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred Terminal chunk.",
  );
}
if (!mainWorkbenchJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred main workbench surface.",
  );
}
if (!detachedChatJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the detached-chat surface.",
  );
}
if (!preMergeConfidenceJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred pre-merge confidence surface.",
  );
}
if (!detachedChatCss) {
  throw new Error(
    "Renderer bundle check could not find the detached-chat stylesheet.",
  );
}
if (!morphiconsJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the isolated Morphicons chunk.",
  );
}
if (!morphingIconFeedbackJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the isolated morphing icon feedback chunk.",
  );
}

if (!deferredProviderMaintenanceJavaScript) {
  throw new Error(
    "Renderer bundle check could not find the deferred provider maintenance notice chunk.",
  );
}

const entryCssBytes = await assetBytes(entryCss);
const colorThemesCssBytes = await assetBytes("color-themes.css");
const detachedChatCssBytes = await assetBytes(`assets/${detachedChatCss}`);
const entryJavaScriptName = entryJavaScript.replace(/^assets\//u, "");
const entryJavaScriptClosure = await javaScriptClosure(entryJavaScriptName);
const mainWorkbenchJavaScriptClosure = await javaScriptClosure(
  mainWorkbenchJavaScript,
);
const detachedChatJavaScriptClosure = await javaScriptClosure(
  detachedChatJavaScript,
);
const preMergeConfidenceJavaScriptClosure = await javaScriptClosure(
  preMergeConfidenceJavaScript,
);
if (mainWorkbenchJavaScriptClosure.has(detachedChatJavaScript)) {
  throw new Error(
    "Renderer bundle check found the detached-chat surface in the main workbench route.",
  );
}
if (detachedChatJavaScriptClosure.has(mainWorkbenchJavaScript)) {
  throw new Error(
    "Renderer bundle check found the main workbench surface in the detached-chat route.",
  );
}
if (mainWorkbenchJavaScriptClosure.has(preMergeConfidenceJavaScript)) {
  throw new Error(
    "Renderer bundle check found the pre-merge confidence surface in the main workbench route.",
  );
}
const filesJavaScriptClosure = await javaScriptClosure(filesJavaScript);
const markdownJavaScriptClosure = await javaScriptClosure(
  deferredMarkdownJavaScript,
);
const transcriptJavaScriptClosure = await javaScriptClosure(
  transcriptJavaScript,
);
const entryJavaScriptBytes = await closureBytes(entryJavaScriptClosure);
const mainWorkbenchFirstLoadJavaScriptBytes = await closureBytes(
  mainWorkbenchJavaScriptClosure,
);
const detachedChatFirstLoadJavaScriptBytes = await closureBytes(
  detachedChatJavaScriptClosure,
);
const filesFirstLoadJavaScriptBytes = await closureBytes(
  filesJavaScriptClosure,
  mainWorkbenchJavaScriptClosure,
);
const deferredMarkdownJavaScriptBytes = await closureBytes(
  markdownJavaScriptClosure,
  mainWorkbenchJavaScriptClosure,
);
const transcriptJavaScriptBytes = await closureBytes(
  transcriptJavaScriptClosure,
  mainWorkbenchJavaScriptClosure,
);
const settingsJavaScriptBytes = await assetBytes(
  `assets/${settingsJavaScript}`,
);
const deferredPdfJavaScriptBytes = await assetBytes(
  `assets/${deferredPdfJavaScript}`,
);
const deferredPdfWorkerBytes = await assetBytes(
  `assets/${deferredPdfWorker}`,
);
const deferredFailureDiagnosticsJavaScriptBytes = await assetBytes(
  `assets/${deferredFailureDiagnosticsJavaScript}`,
);
const deferredAttachmentPreviewJavaScriptBytes = await assetBytes(
  `assets/${deferredAttachmentPreviewJavaScript}`,
);
const deferredPreviewJavaScriptBytes = await assetBytes(
  `assets/${deferredPreviewJavaScript}`,
);
const deferredBrowserEvidenceJavaScriptBytes = await assetBytes(
  `assets/${deferredBrowserEvidenceJavaScript}`,
);
const deferredSpreadsheetJavaScriptBytes = await assetBytes(
  `assets/${deferredSpreadsheetJavaScript}`,
);
const deferredDiscordSettingsJavaScriptBytes = await assetBytes(
  `assets/${deferredDiscordSettingsJavaScript}`,
);
const deferredCanaryRollbackJavaScriptBytes = await assetBytes(
  `assets/${deferredCanaryRollbackJavaScript}`,
);
const deferredLifecycleIntegritySettingsJavaScriptBytes = await assetBytes(
  `assets/${deferredLifecycleIntegritySettingsJavaScript}`,
);
const deferredSidebarUpdateControlJavaScriptBytes = await assetBytes(
  `assets/${deferredSidebarUpdateControlJavaScript}`,
);
const deferredProviderAuthJavaScriptBytes = await assetBytes(
  `assets/${deferredProviderAuthJavaScript}`,
);
const deferredProviderMaintenanceJavaScriptBytes = await assetBytes(
  `assets/${deferredProviderMaintenanceJavaScript}`,
);
if (
  entryJavaScriptClosure.has(deferredComposerQueueJavaScript)
  || mainWorkbenchJavaScriptClosure.has(deferredComposerQueueJavaScript)
  || detachedChatJavaScriptClosure.has(deferredComposerQueueJavaScript)
) {
  throw new Error(
    "Renderer bundle check found the deferred composer queue surface in an initial chat route.",
  );
}
const deferredComposerQueueJavaScriptBytes = await closureBytes(
  await javaScriptClosure(deferredComposerQueueJavaScript),
  new Set([
    ...entryJavaScriptClosure,
    ...mainWorkbenchJavaScriptClosure,
    ...detachedChatJavaScriptClosure,
  ]),
);
const deferredTerminalJavaScriptBytes = await assetBytes(
  `assets/${deferredTerminalJavaScript}`,
);
const detachedChatJavaScriptBytes = await closureBytes(
  detachedChatJavaScriptClosure,
  mainWorkbenchJavaScriptClosure,
);
const preMergeConfidenceJavaScriptBytes = await closureBytes(
  preMergeConfidenceJavaScriptClosure,
  mainWorkbenchJavaScriptClosure,
);
const morphiconsJavaScriptBytes = await assetBytes(
  `assets/${morphiconsJavaScript}`,
);
const morphingIconFeedbackJavaScriptClosure = await javaScriptClosure(
  morphingIconFeedbackJavaScript,
);
const morphingIconFeedbackJavaScriptBytes = await closureBytes(
  morphingIconFeedbackJavaScriptClosure,
  new Set([
    ...entryJavaScriptClosure,
    ...mainWorkbenchJavaScriptClosure,
    ...detachedChatJavaScriptClosure,
    morphiconsJavaScript,
  ]),
);
const javaScriptSizes = await Promise.all(
  assetNames
    .filter((name) => name.endsWith(".js"))
    .map(async (name) => (await stat(resolve(assetDirectory, name))).size),
);
const totalJavaScriptBytes = javaScriptSizes.reduce(
  (total, bytes) => total + bytes,
  0,
);
// The optional mascot is a separate document with no workbench imports. Give
// its unique bytes their own strict ceiling; shared bootstrap stays in core.
const mascotHtml = await readFile(resolve(outputDirectory, "mascot.html"), "utf8");
const mascotEntry = mascotHtml.match(/<script[^>]+src="\.\/assets\/([^" ]+\.js)"/u)?.[1];
const mascotSettingsEntry = assetNames.find((name) => /^MascotSettings-.*\.js$/u.test(name));
if (!mascotEntry || !mascotSettingsEntry) throw new Error("Missing optional mascot surface");
const mascotClosure = await javaScriptClosure(mascotEntry);
const mascotSettingsClosure = await javaScriptClosure(mascotSettingsEntry);
const mascotJavaScriptBytes = await closureBytes(mascotClosure, entryJavaScriptClosure);
const mascotSettingsJavaScriptBytes = await closureBytes(mascotSettingsClosure, new Set([
  ...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...mascotClosure,
]));
const headerActionsEntry = assetNames.find((name) => /^WorkspaceHeaderActions-.*\.js$/u.test(name));
if (!headerActionsEntry) throw new Error("Missing deferred workspace header actions");
if (mainWorkbenchJavaScriptClosure.has(headerActionsEntry) || detachedChatJavaScriptClosure.has(headerActionsEntry)) {
  throw new Error("Workspace header actions must remain deferred from the initial routes");
}
const headerActionsJavaScriptClosure = await javaScriptClosure(headerActionsEntry);
const deferredWorkspaceHeaderActionsJavaScriptBytes = await closureBytes(
  headerActionsJavaScriptClosure,
  new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure]),
);
const chatDetailsEntries = ["ChatDetails", "ChatDetailsCard", "DelegatedLineageSection"].flatMap((prefix) => {
  const entries = assetNames.filter((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (entries.length === 0) throw new Error(`Missing deferred chat details chunk: ${prefix}`);
  if (entries.some((entry) => mainWorkbenchJavaScriptClosure.has(entry) || detachedChatJavaScriptClosure.has(entry))) {
    throw new Error(`Chat details must remain deferred from the initial routes: ${prefix}`);
  }
  return entries;
});
const chatDetailsJavaScriptClosure = new Set((await Promise.all(chatDetailsEntries.map(javaScriptClosure))).flatMap((closure) => [...closure]));
const chatDetailsSharedJavaScript = new Set();
for (const name of assetNames.filter((asset) => asset.endsWith(".js") && !chatDetailsJavaScriptClosure.has(asset))) {
  for (const dependency of await assetJavaScriptImports(name)) {
    if (chatDetailsJavaScriptClosure.has(dependency)) chatDetailsSharedJavaScript.add(dependency);
  }
}
const deferredChatDetailsJavaScriptBytes = await closureBytes(
  chatDetailsJavaScriptClosure,
  new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure, ...chatDetailsSharedJavaScript]),
);
const delegatedAgentPaneEntry = assetNames.find((name) => name.startsWith("DelegatedAgentPane-") && name.endsWith(".js"));
if (!delegatedAgentPaneEntry) throw new Error("Missing deferred delegated agent pane chunk.");
if (mainWorkbenchJavaScriptClosure.has(delegatedAgentPaneEntry) || detachedChatJavaScriptClosure.has(delegatedAgentPaneEntry)) {
  throw new Error("The delegated agent pane must remain deferred from the initial routes.");
}
const delegatedAgentPaneJavaScriptClosure = await javaScriptClosure(delegatedAgentPaneEntry);
const delegatedAgentPaneSharedJavaScript = new Set();
for (const name of assetNames.filter((asset) => asset.endsWith(".js") && !delegatedAgentPaneJavaScriptClosure.has(asset))) {
  for (const dependency of await assetJavaScriptImports(name)) {
    if (delegatedAgentPaneJavaScriptClosure.has(dependency)) delegatedAgentPaneSharedJavaScript.add(dependency);
  }
}
const deferredDelegatedAgentPaneJavaScriptBytes = await closureBytes(
  delegatedAgentPaneJavaScriptClosure,
  new Set([
    ...entryJavaScriptClosure,
    ...mainWorkbenchJavaScriptClosure,
    ...detachedChatJavaScriptClosure,
    ...delegatedAgentPaneSharedJavaScript,
  ]),
);
const gitMenuEntries = ["WorkspaceBranchMenu", "WorkspaceGitActionMenu"].map((prefix) => {
  const entry = assetNames.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (!entry) throw new Error(`Missing deferred Git menu: ${prefix}`);
  if (mainWorkbenchJavaScriptClosure.has(entry)) throw new Error(`Git menu is eagerly loaded: ${prefix}`);
  return entry;
});
const gitMenuClosures = await Promise.all(gitMenuEntries.map(javaScriptClosure));
const deferredGitMenusJavaScriptBytes = await closureBytes(
  new Set(gitMenuClosures.flatMap((closure) => [...closure])),
  new Set([
    ...entryJavaScriptClosure,
    ...mainWorkbenchJavaScriptClosure,
    ...detachedChatJavaScriptClosure,
    ...headerActionsJavaScriptClosure,
  ]),
);
const issueReportEntry = assetNames.find((name) => /^IssueReportSettings-.*\.js$/u.test(name));
if (!issueReportEntry) throw new Error("Missing deferred issue report surface");
if (mainWorkbenchJavaScriptClosure.has(issueReportEntry)) throw new Error("Issue reporting must remain deferred");
const deferredIssueReportJavaScriptBytes = await assetBytes(`assets/${issueReportEntry}`);
const diagnosticEntries = ["DiagnosticsSettings", "application-diagnostics"].map((prefix) => {
  const entry = assetNames.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (!entry) throw new Error(`Missing deferred diagnostics surface: ${prefix}`);
  if (mainWorkbenchJavaScriptClosure.has(entry) || detachedChatJavaScriptClosure.has(entry)) {
    throw new Error(`Diagnostics must stay off the initial workbench: ${prefix}`);
  }
  return entry;
});
const deferredDiagnosticsJavaScriptBytes = await assetBytes(`assets/${diagnosticEntries[0]}`);
const deferredDiagnosticCatalogJavaScriptBytes = await assetBytes(`assets/${diagnosticEntries[1]}`);
const projectFeatureEntries = ["ProjectSettings", "ConversationActionsMenu", "ReviewNoteDialog", "CliConversationImportDialog"].map((prefix) => {
  const entry = assetNames.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (!entry) throw new Error(`Missing deferred project/thread surface: ${prefix}`);
  if (mainWorkbenchJavaScriptClosure.has(entry) || detachedChatJavaScriptClosure.has(entry)) {
    throw new Error(`Project/thread settings must remain deferred: ${prefix}`);
  }
  return entry;
});
const deferredCliConversationImportJavaScriptBytes = await assetBytes(`assets/${projectFeatureEntries[3]}`);
const deferredProjectSettingsJavaScriptBytes = await assetBytes(`assets/${projectFeatureEntries[0]}`);
const deferredThreadActionsJavaScriptBytes = await assetBytes(`assets/${projectFeatureEntries[1]}`);
const deferredReviewNoteJavaScriptBytes = await assetBytes(`assets/${projectFeatureEntries[2]}`);
const customAgentsSettingsEntry = assetNames.find((name) => /^CustomAgentsSettings-.*\.js$/u.test(name));
if (!customAgentsSettingsEntry) throw new Error("Missing deferred Custom agents settings");
if (entryJavaScriptClosure.has(customAgentsSettingsEntry) || mainWorkbenchJavaScriptClosure.has(customAgentsSettingsEntry) || detachedChatJavaScriptClosure.has(customAgentsSettingsEntry)) {
  throw new Error("Custom agents settings must stay deferred from the initial chat routes");
}
const deferredCustomAgentsSettingsJavaScriptBytes = await assetBytes(`assets/${customAgentsSettingsEntry}`);
const [projectCustomizeEntry, projectColorContrastEntry] = ["ProjectCustomizePanel", "project-color-contrast"].map((prefix) => {
  const entry = assetNames.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (!entry) throw new Error(`Missing deferred project appearance surface: ${prefix}`);
  if (entryJavaScriptClosure.has(entry) || mainWorkbenchJavaScriptClosure.has(entry) || detachedChatJavaScriptClosure.has(entry)) {
    throw new Error(`Project appearance customisation must stay off the initial chat routes: ${prefix}`);
  }
  return entry;
});
const deferredProjectCustomizeJavaScriptBytes = await closureBytes(
  await javaScriptClosure(projectCustomizeEntry),
  new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure]),
);
const deferredProjectColorContrastJavaScriptBytes = await assetBytes(`assets/${projectColorContrastEntry}`);
const legacyPromptStashEntry = assetNames.find((name) => /^LegacyPromptStash-.*\.js$/u.test(name));
if (!legacyPromptStashEntry) throw new Error("Missing deferred legacy prompt recovery");
if (mainWorkbenchJavaScriptClosure.has(legacyPromptStashEntry) || detachedChatJavaScriptClosure.has(legacyPromptStashEntry)) {
  throw new Error("Legacy prompt recovery must stay off the initial workbench");
}
const deferredLegacyPromptStashJavaScriptBytes = await assetBytes(`assets/${legacyPromptStashEntry}`);
const usageLimitsEntry = assetNames.find((name) => /^UsageLimitsPanel-.*\.js$/u.test(name));
if (!usageLimitsEntry) throw new Error("Missing deferred provider Limits surface");
if (mainWorkbenchJavaScriptClosure.has(usageLimitsEntry) || detachedChatJavaScriptClosure.has(usageLimitsEntry)) {
  throw new Error("Provider Limits must remain deferred from the initial workbench");
}
const deferredUsageLimitsJavaScriptBytes = await closureBytes(await javaScriptClosure(usageLimitsEntry), new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure]));
// The watcher dock and attach dialog load only when a watcher exists or is
// being added. Charge each deferred closure once: the dialog excludes chunks
// it shares with the dock, and neither may join an initial route.
const [watcherDockEntry, watcherAttachEntry] = ["WatcherDock", "WatcherAttachDialog"].map((prefix) => {
  const entry = assetNames.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (!entry) throw new Error(`Missing deferred watcher surface: ${prefix}`);
  if (entryJavaScriptClosure.has(entry) || mainWorkbenchJavaScriptClosure.has(entry) || detachedChatJavaScriptClosure.has(entry)) {
    throw new Error(`The watcher surface must stay off the initial chat routes: ${prefix}`);
  }
  return entry;
});
const initialRouteJavaScriptClosure = new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure]);
const watcherDockJavaScriptClosure = await javaScriptClosure(watcherDockEntry);
const deferredWatcherDockJavaScriptBytes = await closureBytes(watcherDockJavaScriptClosure, initialRouteJavaScriptClosure);
const deferredWatcherAttachJavaScriptBytes = await closureBytes(
  await javaScriptClosure(watcherAttachEntry),
  new Set([...initialRouteJavaScriptClosure, ...watcherDockJavaScriptClosure]),
);
const welcomeGuideEntry = assetNames.find((name) => /^WelcomeGuide-.*\.js$/u.test(name));
if (!welcomeGuideEntry) throw new Error("Missing deferred welcome guide");
if (mainWorkbenchJavaScriptClosure.has(welcomeGuideEntry) || detachedChatJavaScriptClosure.has(welcomeGuideEntry)) {
  throw new Error("The welcome guide must remain deferred from the initial workbench");
}
const deferredWelcomeGuideJavaScriptBytes = await closureBytes(await javaScriptClosure(welcomeGuideEntry), new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure]));
const whatsNewEntry = assetNames.find((name) => /^WhatsNew-.*\.js$/u.test(name));
if (!whatsNewEntry) throw new Error("Missing deferred release showcase");
if (initialRouteJavaScriptClosure.has(whatsNewEntry)) {
  throw new Error("The release showcase must remain deferred from the initial routes");
}
const deferredWhatsNewJavaScriptBytes = await closureBytes(await javaScriptClosure(whatsNewEntry), initialRouteJavaScriptClosure);
const workingOrbEntry = assetNames.find((name) => /^OrbCanvas-.*\.js$/u.test(name));
if (!workingOrbEntry) throw new Error("Missing deferred working indicator orb renderer");
if (entryJavaScriptClosure.has(workingOrbEntry) || mainWorkbenchJavaScriptClosure.has(workingOrbEntry) || detachedChatJavaScriptClosure.has(workingOrbEntry)) {
  throw new Error("The working indicator orb renderer must stay off the initial chat routes");
}
const deferredWorkingOrbJavaScriptBytes = await closureBytes(await javaScriptClosure(workingOrbEntry), new Set([...entryJavaScriptClosure, ...mainWorkbenchJavaScriptClosure, ...detachedChatJavaScriptClosure]));
const snapshotSettingsEntry = assetNames.find((name) => /^SnapshotSettings-.*\.js$/u.test(name));
if (!snapshotSettingsEntry) throw new Error("Missing deferred Snapshots settings");
if (entryJavaScriptClosure.has(snapshotSettingsEntry) || mainWorkbenchJavaScriptClosure.has(snapshotSettingsEntry) || detachedChatJavaScriptClosure.has(snapshotSettingsEntry)) {
  throw new Error("Snapshots settings must remain deferred from the initial chat routes");
}
// Charge only this feature's new module separately. Shared helpers stay in core.
const deferredSnapshotSettingsJavaScriptBytes = await assetBytes(`assets/${snapshotSettingsEntry}`);
const snapshotControlEntry = assetNames.find((name) => /^SnapshotControl-.*\.js$/u.test(name));
if (!snapshotControlEntry) throw new Error("Missing deferred screenshot review");
if (entryJavaScriptClosure.has(snapshotControlEntry) || mainWorkbenchJavaScriptClosure.has(snapshotControlEntry) || detachedChatJavaScriptClosure.has(snapshotControlEntry)) {
  throw new Error("Screenshot review must remain deferred from the initial chat routes");
}
const deferredSnapshotControlJavaScriptBytes = await assetBytes(`assets/${snapshotControlEntry}`);
const attachmentStorageSettingsEntry = assetNames.find((name) => /^AttachmentStorageSettings-.*\.js$/u.test(name));
if (!attachmentStorageSettingsEntry) throw new Error("Missing deferred attachment storage settings");
if (entryJavaScriptClosure.has(attachmentStorageSettingsEntry) || mainWorkbenchJavaScriptClosure.has(attachmentStorageSettingsEntry) || detachedChatJavaScriptClosure.has(attachmentStorageSettingsEntry)) {
  throw new Error("Attachment storage settings must remain deferred from the initial chat routes");
}
const deferredAttachmentStorageSettingsJavaScriptBytes = await assetBytes(`assets/${attachmentStorageSettingsEntry}`);
const backgroundTasksEntry = assetNames.find((name) => /^tasks-.*\.js$/u.test(name));
if (!backgroundTasksEntry) throw new Error("Missing deferred Background tasks surface");
if (entryJavaScriptClosure.has(backgroundTasksEntry) || mainWorkbenchJavaScriptClosure.has(backgroundTasksEntry) || detachedChatJavaScriptClosure.has(backgroundTasksEntry)) {
  throw new Error("Background tasks must remain deferred from the initial chat routes");
}
const deferredBackgroundTasksJavaScriptBytes = await assetBytes(`assets/${backgroundTasksEntry}`);
const tasksViewEntry = assetNames.find((name) => /^todo-.*\.js$/u.test(name));
if (!tasksViewEntry) throw new Error("Missing deferred Tasks view");
if (entryJavaScriptClosure.has(tasksViewEntry) || mainWorkbenchJavaScriptClosure.has(tasksViewEntry) || detachedChatJavaScriptClosure.has(tasksViewEntry)) {
  throw new Error("The Tasks view must remain deferred from the initial chat routes");
}
const deferredTasksViewJavaScriptBytes = await assetBytes(`assets/${tasksViewEntry}`);
const scheduledTasksViewEntry = assetNames.find((name) => /^schedules-.*\.js$/u.test(name));
if (!scheduledTasksViewEntry) throw new Error("Missing deferred Scheduled tasks view");
if (entryJavaScriptClosure.has(scheduledTasksViewEntry) || mainWorkbenchJavaScriptClosure.has(scheduledTasksViewEntry) || detachedChatJavaScriptClosure.has(scheduledTasksViewEntry)) {
  throw new Error("The Scheduled tasks view must remain deferred from the initial chat routes");
}
const deferredScheduledTasksJavaScriptBytes = await assetBytes(`assets/${scheduledTasksViewEntry}`);
const libraryEntries = [/^library-(?!menu-).*\.js$/u, /^library-menu-.*\.js$/u].map((pattern) => {
  const entry = assetNames.find((name) => pattern.test(name));
  if (!entry) throw new Error(`Missing deferred Library surface: ${pattern}`);
  if (entryJavaScriptClosure.has(entry) || mainWorkbenchJavaScriptClosure.has(entry) || detachedChatJavaScriptClosure.has(entry)) {
    throw new Error("The Library view and save menu must remain deferred from the initial chat routes");
  }
  return entry;
});
const deferredLibraryViewJavaScriptBytes = (await Promise.all(libraryEntries.map((entry) => assetBytes(`assets/${entry}`))))
  .reduce((total, bytes) => total + bytes, 0);
const iconRegionEntry = assetNames.find((name) => /^iconRegion-.*\.js$/u.test(name));
if (!iconRegionEntry) throw new Error("Missing deferred Morphicons filled-icon region chunk");
if (entryJavaScriptClosure.has(iconRegionEntry) || mainWorkbenchJavaScriptClosure.has(iconRegionEntry) || detachedChatJavaScriptClosure.has(iconRegionEntry)) {
  throw new Error("The Morphicons filled-icon region code must load only when a filled icon morphs");
}
const deferredIconRegionJavaScriptBytes = await assetBytes(`assets/${iconRegionEntry}`);
const workspaceMediaEntries = [
  "WorkspaceMediaPreviewDialog",
  "FilesPanelMediaPreview",
  "WorkspaceMediaViewer",
].map((prefix) => {
  const entry = assetNames.find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".js"));
  if (!entry) throw new Error(`Missing deferred workspace media surface: ${prefix}`);
  if (
    entryJavaScriptClosure.has(entry)
    || mainWorkbenchJavaScriptClosure.has(entry)
    || detachedChatJavaScriptClosure.has(entry)
  ) {
    throw new Error(`Workspace media viewer must remain deferred from the initial routes: ${prefix}`);
  }
  return entry;
});
const workspaceMediaClosures = await Promise.all(workspaceMediaEntries.map(javaScriptClosure));
const deferredWorkspaceMediaPreviewJavaScriptBytes = await closureBytes(
  new Set(workspaceMediaClosures.flatMap((closure) => [...closure])),
  new Set([
    ...entryJavaScriptClosure,
    ...mainWorkbenchJavaScriptClosure,
    ...detachedChatJavaScriptClosure,
    deferredAttachmentPreviewJavaScript,
  ]),
);
const coreJavaScriptBytes =
  totalJavaScriptBytes
  - deferredLegacyPromptStashJavaScriptBytes
  - deferredUsageLimitsJavaScriptBytes
  - deferredWatcherDockJavaScriptBytes
  - deferredWatcherAttachJavaScriptBytes
  - deferredWelcomeGuideJavaScriptBytes
  - deferredWhatsNewJavaScriptBytes
  - deferredWorkingOrbJavaScriptBytes
  - deferredSnapshotSettingsJavaScriptBytes
  - deferredSnapshotControlJavaScriptBytes
  - deferredAttachmentStorageSettingsJavaScriptBytes
  - deferredCliConversationImportJavaScriptBytes
  - deferredBackgroundTasksJavaScriptBytes
  - deferredTasksViewJavaScriptBytes
  - deferredScheduledTasksJavaScriptBytes
  - deferredLibraryViewJavaScriptBytes
  - deferredIconRegionJavaScriptBytes
  - deferredProjectSettingsJavaScriptBytes
  - deferredCustomAgentsSettingsJavaScriptBytes
  - deferredReviewNoteJavaScriptBytes
  - deferredThreadActionsJavaScriptBytes
  - deferredProjectCustomizeJavaScriptBytes
  - deferredProjectColorContrastJavaScriptBytes
  - deferredDiagnosticsJavaScriptBytes
  - deferredDiagnosticCatalogJavaScriptBytes
  - deferredIssueReportJavaScriptBytes
  - mascotJavaScriptBytes
  - mascotSettingsJavaScriptBytes
  - deferredPdfJavaScriptBytes
  - deferredFailureDiagnosticsJavaScriptBytes
  - deferredAttachmentPreviewJavaScriptBytes
  - deferredWorkspaceMediaPreviewJavaScriptBytes
  - deferredPreviewJavaScriptBytes
  - deferredBrowserEvidenceJavaScriptBytes
  - deferredSpreadsheetJavaScriptBytes
  - deferredDiscordSettingsJavaScriptBytes
  - deferredCanaryRollbackJavaScriptBytes
  - deferredLifecycleIntegritySettingsJavaScriptBytes
  - deferredSidebarUpdateControlJavaScriptBytes
  - deferredProviderAuthJavaScriptBytes
  - deferredProviderMaintenanceJavaScriptBytes
  - deferredComposerQueueJavaScriptBytes
  - deferredTerminalJavaScriptBytes
  - deferredGitMenusJavaScriptBytes
  - deferredWorkspaceHeaderActionsJavaScriptBytes
  - deferredChatDetailsJavaScriptBytes
  - deferredDelegatedAgentPaneJavaScriptBytes
  - detachedChatJavaScriptBytes
  - preMergeConfidenceJavaScriptBytes
  // The dependency and feature adapter each have strict ceilings above, so do
  // not charge the same isolated bytes to multiple independent budgets.
  - morphiconsJavaScriptBytes
  - morphingIconFeedbackJavaScriptBytes;
const measurements = {
  deferredLegacyPromptStashJavaScript: deferredLegacyPromptStashJavaScriptBytes,
  deferredUsageLimitsJavaScript: deferredUsageLimitsJavaScriptBytes,
  deferredWatcherDockJavaScript: deferredWatcherDockJavaScriptBytes,
  deferredWatcherAttachJavaScript: deferredWatcherAttachJavaScriptBytes,
  deferredWelcomeGuideJavaScript: deferredWelcomeGuideJavaScriptBytes,
  deferredWhatsNewJavaScript: deferredWhatsNewJavaScriptBytes,
  deferredWorkingOrbJavaScript: deferredWorkingOrbJavaScriptBytes,
  deferredSnapshotSettingsJavaScript: deferredSnapshotSettingsJavaScriptBytes,
  deferredSnapshotControlJavaScript: deferredSnapshotControlJavaScriptBytes,
  deferredAttachmentStorageSettingsJavaScript: deferredAttachmentStorageSettingsJavaScriptBytes,
  deferredBackgroundTasksJavaScript: deferredBackgroundTasksJavaScriptBytes,
  deferredTasksViewJavaScript: deferredTasksViewJavaScriptBytes,
  deferredScheduledTasksJavaScript: deferredScheduledTasksJavaScriptBytes,
  deferredLibraryViewJavaScript: deferredLibraryViewJavaScriptBytes,
  deferredIconRegionJavaScript: deferredIconRegionJavaScriptBytes,
  deferredProjectSettingsJavaScript: deferredProjectSettingsJavaScriptBytes,
  deferredCustomAgentsSettingsJavaScript: deferredCustomAgentsSettingsJavaScriptBytes,
  deferredCliConversationImportJavaScript: deferredCliConversationImportJavaScriptBytes,
  deferredReviewNoteJavaScript: deferredReviewNoteJavaScriptBytes,
  deferredThreadActionsJavaScript: deferredThreadActionsJavaScriptBytes,
  deferredProjectCustomizeJavaScript: deferredProjectCustomizeJavaScriptBytes,
  deferredProjectColorContrastJavaScript: deferredProjectColorContrastJavaScriptBytes,
  deferredDiagnosticsJavaScript: deferredDiagnosticsJavaScriptBytes,
  deferredDiagnosticCatalogJavaScript: deferredDiagnosticCatalogJavaScriptBytes,
  deferredIssueReportJavaScript: deferredIssueReportJavaScriptBytes,
  mascotFirstLoadJavaScript: await closureBytes(mascotClosure),
  mascotJavaScript: mascotJavaScriptBytes,
  mascotSettingsJavaScript: mascotSettingsJavaScriptBytes,
  entryJavaScript: entryJavaScriptBytes,
  mainWorkbenchFirstLoadJavaScript: mainWorkbenchFirstLoadJavaScriptBytes,
  detachedChatFirstLoadJavaScript: detachedChatFirstLoadJavaScriptBytes,
  entryCss: entryCssBytes,
  colorThemesCss: colorThemesCssBytes,
  detachedChatCss: detachedChatCssBytes,
  settingsJavaScript: settingsJavaScriptBytes,
  filesFirstLoadJavaScript: filesFirstLoadJavaScriptBytes,
  deferredMarkdownJavaScript: deferredMarkdownJavaScriptBytes,
  transcriptJavaScript: transcriptJavaScriptBytes,
  deferredFailureDiagnosticsJavaScript:
    deferredFailureDiagnosticsJavaScriptBytes,
  deferredAttachmentPreviewJavaScript:
    deferredAttachmentPreviewJavaScriptBytes,
  deferredWorkspaceMediaPreviewJavaScript:
    deferredWorkspaceMediaPreviewJavaScriptBytes,
  deferredPreviewJavaScript: deferredPreviewJavaScriptBytes,
  deferredBrowserEvidenceJavaScript: deferredBrowserEvidenceJavaScriptBytes,
  deferredSpreadsheetJavaScript: deferredSpreadsheetJavaScriptBytes,
  deferredDiscordSettingsJavaScript: deferredDiscordSettingsJavaScriptBytes,
  deferredCanaryRollbackJavaScript: deferredCanaryRollbackJavaScriptBytes,
  deferredLifecycleIntegritySettingsJavaScript:
    deferredLifecycleIntegritySettingsJavaScriptBytes,
  deferredSidebarUpdateControlJavaScript: deferredSidebarUpdateControlJavaScriptBytes,
  deferredProviderAuthJavaScript: deferredProviderAuthJavaScriptBytes,
  deferredProviderMaintenanceJavaScript: deferredProviderMaintenanceJavaScriptBytes,
  deferredComposerQueueJavaScript: deferredComposerQueueJavaScriptBytes,
  deferredTerminalJavaScript: deferredTerminalJavaScriptBytes,
  deferredGitMenusJavaScript: deferredGitMenusJavaScriptBytes,
  deferredWorkspaceHeaderActionsJavaScript: deferredWorkspaceHeaderActionsJavaScriptBytes,
  deferredChatDetailsJavaScript: deferredChatDetailsJavaScriptBytes,
  deferredDelegatedAgentPaneJavaScript: deferredDelegatedAgentPaneJavaScriptBytes,
  detachedChatJavaScript: detachedChatJavaScriptBytes,
  preMergeConfidenceJavaScript: preMergeConfidenceJavaScriptBytes,
  morphiconsJavaScript: morphiconsJavaScriptBytes,
  morphingIconFeedbackJavaScript: morphingIconFeedbackJavaScriptBytes,
  coreJavaScript: coreJavaScriptBytes,
  deferredPdfJavaScript: deferredPdfJavaScriptBytes,
  deferredPdfWorker: deferredPdfWorkerBytes,
};
console.log(
  [
    "Renderer bundle measurements:",
    ...Object.entries(measurements).map(
      ([name, bytes]) =>
        `  ${name}: ${formatBytes(bytes)} / ${formatBytes(budgets[name])}`,
    ),
  ].join("\n"),
);

const failures = Object.entries(measurements)
  .filter(([name, bytes]) => bytes > budgets[name])
  .map(
    ([name, bytes]) =>
      `${name}: ${formatBytes(bytes)} exceeds ${formatBytes(budgets[name])}`,
  );

if (failures.length > 0) {
  throw new Error(`Renderer bundle budgets failed:\n${failures.join("\n")}`);
}

console.log("Renderer bundle budgets passed.");
