import { readFile, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { enforceRendererBundleBudgets, parseBudgetArguments } from "./renderer-bundle-budgets.mjs";
import { staticJavaScriptImports } from "./renderer-bundle-imports.mjs";

const options = parseBudgetArguments(process.argv.slice(2));

const outputDirectory = resolve("out/renderer");
const assetDirectory = resolve(outputDirectory, "assets");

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
for (const name of new Set([
  ...entryJavaScriptClosure,
  ...mainWorkbenchJavaScriptClosure,
  ...detachedChatJavaScriptClosure,
  ...transcriptJavaScriptClosure,
  ...filesJavaScriptClosure,
])) {
  if ((await readFile(resolve(assetDirectory, name), "utf8")).includes("_zod")) {
    throw new Error(
      `Renderer bundle check found the runtime validation library in the first load, the transcript or Files (${name}).`,
    );
  }
}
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
const pullRequestDialog = assetNames.find((name) => /^PullRequestDialog-.*\.js$/u.test(name));
if (!pullRequestDialog) throw new Error("Missing deferred pull request form");
const beforePullRequest = new Set([
  ...entryJavaScriptClosure,
  ...mainWorkbenchJavaScriptClosure,
  ...detachedChatJavaScriptClosure,
  ...preMergeConfidenceJavaScriptClosure,
]);
if (beforePullRequest.has(pullRequestDialog)) {
  throw new Error("The pull request form must remain deferred from chat and confidence views");
}
const pullRequestClosure = await javaScriptClosure(pullRequestDialog);
const deferredPullRequestJavaScriptBytes = await closureBytes(pullRequestClosure, beforePullRequest);
const reviewTeamDialog = assetNames.find((name) => /^ReviewTeamDialog-.*\.js$/u.test(name));
if (!reviewTeamDialog || beforePullRequest.has(reviewTeamDialog) || pullRequestClosure.has(reviewTeamDialog)) {
  throw new Error("Review teams must remain deferred from chat, confidence and pull request views");
}
const deferredReviewTeamJavaScriptBytes = await assetBytes(`assets/${reviewTeamDialog}`);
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
  - deferredPullRequestJavaScriptBytes
  - deferredReviewTeamJavaScriptBytes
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
  deferredPullRequestJavaScript: deferredPullRequestJavaScriptBytes,
  deferredReviewTeamJavaScript: deferredReviewTeamJavaScriptBytes,
  morphiconsJavaScript: morphiconsJavaScriptBytes,
  morphingIconFeedbackJavaScript: morphingIconFeedbackJavaScriptBytes,
  coreJavaScript: coreJavaScriptBytes,
  deferredPdfJavaScript: deferredPdfJavaScriptBytes,
  deferredPdfWorker: deferredPdfWorkerBytes,
};

process.exitCode = (await enforceRendererBundleBudgets({
  measurements,
  options,
  ceilingsPath: fileURLToPath(new URL("./renderer-bundle-budgets.json", import.meta.url)),
  summaryPath: process.env.GITHUB_STEP_SUMMARY,
  print: console.log,
  printError: console.error,
})) ? 0 : 1;
