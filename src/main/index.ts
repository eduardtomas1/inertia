import { registerLinuxDesktopIcon } from "./linux-desktop-integration.js";
import { registerChatAttachmentIpc } from "./chat-attachment-ipc.js";
import { EditorLauncher } from "./editor-launcher.js";
import {
  registerEditorIpc,
  registerProjectLinkIpc,
  resolveContextMenuEditorState,
} from "./editor-ipc.js";
import { MascotMain } from "./mascot-main.js";
import { MascotFeedMemory } from "./mascot-feed-memory.js";
import { DeferredWindowCreation } from "./deferred-window-creation.js";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  net,
  nativeTheme,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  utilityProcess,
  type IpcMainInvokeEvent,
} from "electron";
import {
  builtInKimiClaudeBackendProfile,
  KIMI_CLAUDE_BUILTIN_PROFILE_ID,
} from "../shared/claude-backend-profiles.js";
import { previewAnnotationImportDocument } from "./preview-picker.js";
import { inertiaWindowInForeground } from "./desktop-notification-gate.js";
import { registerSnapshotIpc } from "./snapshot-ipc.js";
import { registerDictationIpc, type DictationService } from "./dictation-ipc.js";
import { DictationError } from "./dictation-models.js";
import { verifyDictationEngine } from "./dictation-runner.js";
import { DesktopSession } from "./desktop/session.js";
import type { SnapshotService } from "./snapshot-service.js";
import { cleanupWithSnapshots } from "./snapshot-shutdown.js";
import { attachmentImportRunner } from "./attachment-import-desktop-runner.js";
import { createAttachmentStorageSession } from "./attachment-registry.js";
import { TemporaryAttachmentStorage } from "./temporary-attachment-storage.js";
import { conversationAttachmentStoreRunner } from "./conversation-attachment-store-desktop-runner.js";
import { documentPreparationRunner } from "./document-preparation-desktop-runner.js";
import {
  closeConversationAttachmentAccess,
  conversationAttachmentStoreAuthority,
  type ConversationAttachmentAccess,
  openConversationAttachments,
} from "./conversation-attachment-access.js";
import { AppUpdateService } from "./app-update.js";
import { MainWindowCreation } from "./main-window-creation.js";
import { createRendererCrashRecovery } from "./renderer-crash-recovery.js";
import { registerEditContextMenu } from "./edit-context-menu.js";
import { installApplicationMenu } from "./application-menu.js";
import { validateDesktopAppUpdateCandidate } from "./app-update-candidate-viability.js";
import { AppUpdateRuntimeReadiness } from "./app-update-runtime-readiness.js";
import { startApplicationWithUpdateHandoff } from "./app-update-startup.js";
import { AppHealthCollector, databaseFileBytes, InertiaHealthRegistry } from "./app-health.js";
import { registerInertiaReleaseIpc } from "./inertia-release-ipc.js";
import { resolveAppUpdateCapability } from "./app-update-capability.js";
import {
  AppUpdateInstallCoordinator,
  appUpdateInstallRuntimeContext,
} from "./app-update-install.js";
import { CanaryRollbackManager } from "./canary-rollback.js";
import { registerAppUpdateIpc } from "./app-update-ipc.js";
import { registerReleaseHighlightsIpc } from "./release-highlights-ipc.js";
import { initializeReleaseUpdates } from "./release-updates.js";
import { resolveRuntimeIconPath } from "./runtime-assets.js";
import {
  CredentialVault,
  ElectronSafeStorageBackend,
  FileCredentialVaultPersistence,
  backendSecretReferenceForProfile,
} from "./credential-vault.js";
import type { RuntimeDiagnostics } from "./runtime-diagnostics.js";
import { openRuntimeDiagnostics, registerDiagnosticsMainIpc } from "./diagnostics-main-ipc.js";
import type { MainFailureCode } from "./runtime-diagnostic-events.js";
import { attachRuntimeStderr, RuntimeStderrJournal } from "./runtime-stderr-journal.js";
import { setDiagnosticsReportSource } from "./diagnostic-export.js";
import { registerCompletionSoundIpc } from "./completion-sound-main.js";
import { registerCustomAgentFileIpc } from "./custom-agent-file-main.js";
import { DESKTOP_IPC as IPC } from "../shared/desktop-ipc.js";
import { PreviewBroker, hardenDesktopSession } from "./preview-broker.js";
import { registerPreviewIpc } from "./preview-ipc.js";
import { confirmPreviewPageUnload } from "./preview-unload-confirm.js";
import { showBrowserEvidenceImageWindow } from "./browser-evidence-image-inspector.js";
import { RuntimeSupervisor } from "./runtime-supervisor.js";
import type { RuntimeSupervisorSnapshot } from "./runtime-supervisor.js";
import { registerRuntimeConnectionIpc } from "./runtime-connection-request.js";
import { RuntimeSystemSuspendDelivery } from "./runtime-system-suspend-delivery.js";
import { RuntimeSystemSuspendTracker } from "./runtime-system-suspend-tracker.js";
import * as runtimeBootstrap from "./runtime-bootstrap-safety.js";
import { agentSecretDataPath } from "./agent-secret-data-path.js";
import { prepareRuntimeBootstrapRecovery } from "./runtime-bootstrap-recovery.js";
import { RuntimeLiveDarwinRecoveryCoordinator } from "./runtime-live-darwin-recovery.js";
import { resolveDesktopRuntimeProcessSafetyAssets } from "./runtime-windows-job-bootstrap.js";
import {
  disposeWindowsRuntimeJobExecutableLock,
  prepareWindowsRuntimeJobExecutableLock,
} from "./windows-runtime-job.js";
import { finishPrivilegedExit, RetryablePrivilegedCleanup } from "./privileged-shutdown.js";
import { registerClipboardIpc } from "./clipboard-ipc.js";
import { registerContextMenuIpc } from "./context-menu-ipc.js";
import { registerCredentialVaultIpc } from "./credential-vault-ipc.js";
import { registerAgentSecretIpc } from "./agent-secret-ipc.js";
import { registerNativePickerIpc } from "./native-picker-ipc.js";
import { registerRecoveryDataIpc } from "./recovery-data-ipc.js";
import { registerThreadNotificationIpc } from "./thread-notification-ipc.js";
import { runtimeCredentialBroker } from "./runtime-credential-broker.js";
import { issueInstallKind, runtimeIssueEvidenceBroker } from "./runtime-issue-evidence-broker.js";
import { createDetachedChatMain, type DetachedChatMain } from "./detached-chat-bootstrap.js";
import { mainWindowTargetHandlers } from "./main-window-targets.js";
import * as detachedChatClose from "./detached-chat-close-coordinator.js";
import { PrivateConnectHost } from "./private-connect/host.js";
import { SecureFileBroker } from "./secure-file-broker.js";
import { initialPackageSmokeEnvironment, writePackageSmokeStage } from "./package-smoke-environment.js";
import { waitForRequestedPackageSmokeResults } from "./package-smoke-results.js";
import { APP_HOST, createAppProtocolRegistrar } from "./app-protocol.js";
import { guardFramedPages } from "./frame-navigation-policy.js";
import {
  initializeInertiaReleaseChannel,
  releaseRuntimeOverride,
  temporaryAttachmentRoot,
} from "./release-channel.js";
import {
  activateThreadNotification,
  waitForThreadNotificationWindowLoad,
} from "./thread-notification-activation.js";
import {
  WINDOW_APPEARANCE_FILENAME,
  applyWindowTheme,
  isWindowThemePreference,
  windowChromeOptions,
} from "./window-appearance.js";
import { WindowThemeController } from "./window-theme-controller.js";
import { readMainWindowState, writeMainWindowState } from "./main-window-state.js";
import { isSameRendererLocation, rendererEntryUrl } from "./renderer-location.js";
import { handleStartupFailure } from "./startup-failure.js";
import { createLifecycleNotices } from "./shutdown-notice.js";
import {
  testCleanupOwners,
  createTestPrivilegedCleanupController,
} from "./test-privileged-cleanup-controller.js";
import { installTestRuntimeControl } from "./test-runtime-control.js";
import { installedUpdateTestFixture } from "./test-installed-update.js";
import { disableShutdownBlockingProfileFeatures } from "./chromium-profile-features.js";
import {
  DETACHED_LAUNCH_ENVIRONMENT,
  detachedRelaunchPlan,
  LaunchRequestQueue,
  newChatLaunchRequest,
  relaunchDetached,
} from "./launch-request.js";
import { isatty } from "node:tty";

disableShutdownBlockingProfileFeatures(app.commandLine);
const installedUpdateFixture = installedUpdateTestFixture();
const { configuration: releaseChannel, packageSmokeRoot } = initializeInertiaReleaseChannel(app, process.env);
protocol.registerSchemesAsPrivileged([
  {
    scheme: releaseChannel.protocolScheme,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let mascotMain: MascotMain | null = null;
const mascotFeed = new MascotFeedMemory();
const mainWindowCreation = new MainWindowCreation();
let runtimeSupervisor: RuntimeSupervisor | null = null;
let systemSuspendDelivery: RuntimeSystemSuspendDelivery | null = null;
let privateConnectHost: PrivateConnectHost | null = null;
let privateConnectShutdownOwner: PrivateConnectHost | null = null;
let runtimeDiagnostics: RuntimeDiagnostics | null = null;
let appUpdateService: AppUpdateService | null = null;
let appUpdateInstallCoordinator: AppUpdateInstallCoordinator | null = null;
let canaryRollbackManager: CanaryRollbackManager | null = null;
let credentialVault: CredentialVault | null = null;
let detachedChatMain: DetachedChatMain | null = null;
let snapshotService: SnapshotService | null = null;
let dictationService: DictationService | null = null;
let conversationAttachments: ConversationAttachmentAccess | null = null;
let runtimeDataDirectory: string | null = null;
let trustedRendererUrl = "";
let privilegedCleanup: Promise<boolean> | null = null;
let privilegedCleanupOwners: RetryablePrivilegedCleanup | null = null;
let packageSmokeFilePath: string | null = null;
let packageSmokeOwnerToken: string | null = null;

const lifecycleNotices = createLifecycleNotices(
  app,
  dialog,
  focusMainWindow,
  () => mainWindow !== null && !mainWindow.isDestroyed(),
);
const appHealthRegistry = new InertiaHealthRegistry();
const appUpdateRuntimeReadiness = new AppUpdateRuntimeReadiness();
appHealthRegistry.registerProcess("main", () => process.pid);
appHealthRegistry.registerProcess(
  "runtime",
  () => runtimeSupervisor?.snapshot().pid ?? null,
);
const temporaryAttachments = new TemporaryAttachmentStorage({
  validationRunner: attachmentImportRunner,
  validationDelayMs: testDelayMs("INERTIA_TEST_ATTACHMENT_IMPORT_DELAY_MS"),
  commitResponseDelayMs: testDelayMs("INERTIA_TEST_ATTACHMENT_COMMIT_DELAY_MS"),
});
const previewBroker = new PreviewBroker({
  getWindow: () => mainWindow,
  openExternal: async (url) => shell.openExternal(url),
  stateChannel: IPC.previewState,
  registerHealthRenderer: (contents) => (
    appHealthRegistry.registerRenderer(contents)
  ),
  recordOperationFailure: (failure) => runtimeDiagnostics?.record("browser.operation-failure", { ...failure }),
  confirmPageUnload: confirmPreviewPageUnload,
  partitionPrefix: releaseChannel.channel === "canary" ? "inertia-canary-preview" : "inertia-preview",
  annotations: {
    window: () => mainWindow,
    document: () => previewAnnotationImportDocument(mainWindow),
    registry: temporaryAttachments.registry,
    imports: temporaryAttachments.imports,
    channel: IPC.previewAnnotationReady,
  },
});
const windowTheme = new WindowThemeController({
  nativeTheme,
  preferencePath: windowAppearancePath,
  apply: (theme) => {
    if (mainWindow) applyWindowTheme(mainWindow, process.platform, theme);
    detachedChatMain?.setTheme(theme);
  },
});
const registerRendererProtocol = createAppProtocolRegistrar({
  scheme: releaseChannel.protocolScheme,
  attachmentRegistry: () => temporaryAttachments.currentRegistry(),
  conversationAttachments: () => conversationAttachments,
  extractDocument: attachmentImportRunner.extract,
  runtimeSupervisor: () => runtimeSupervisor,
  mascotSprite: (id, name) => mascotMain?.sprite(id, name) ?? null,
});
const appHealthCollector = new AppHealthCollector({
  registry: appHealthRegistry,
  getProcessMetrics: () => app.getAppMetrics(),
  getRuntimePhase: () => runtimeSupervisor?.snapshot().phase ?? "idle",
  readDatabaseBytes: async () => runtimeDataDirectory
    ? await databaseFileBytes(runtimeDataDirectory)
    : 0,
  readTemporaryAttachmentBytes: () => temporaryAttachments.usedBytes(),
});

function testDelayMs(name: string): number {
  return process.env.NODE_ENV === "test" ? Number(process.env[name] ?? 0) : 0;
}

function windowStatePath(): string {
  return join(app.getPath("userData"), "window-state.json");
}

function windowAppearancePath(): string {
  return join(app.getPath("userData"), WINDOW_APPEARANCE_FILENAME);
}

function configuredRuntimeDataDirectory(): string {
  const configured = releaseRuntimeOverride({
    configuration: releaseChannel,
    isPackaged: app.isPackaged,
    packageSmokeRoot,
    configuredPath: process.env.INERTIA_DATA_DIR,
    smokeDirectoryName: "data",
  });
  return runtimeBootstrap.runtimeDataPath(configured, app.getPath("userData"));
}

function saveWindowState(window: BrowserWindow): void {
  writeMainWindowState(windowStatePath(), window);
}

function isTrustedRendererLocation(candidate: string): boolean {
  return isSameRendererLocation(candidate, trustedRendererUrl);
}

function trustedWindows(): DetachedChatMain {
  if (!detachedChatMain) throw new Error("Rejected untrusted renderer request");
  return detachedChatMain;
}

function assertTrustedIpc(event: IpcMainInvokeEvent, argumentCount: number, expectedArguments = 0): void {
  trustedWindows().assertMainIpc(event, argumentCount, expectedArguments);
}

function assertTrustedChatIpc(event: IpcMainInvokeEvent, argumentCount: number, expectedArguments = 0) {
  return trustedWindows().assertTrustedChatIpc(event, argumentCount, expectedArguments);
}

function trustedChatWindow(event: IpcMainInvokeEvent, argumentCount: number, expectedArguments: number) {
  return trustedWindows().windowForTrustedChatIpc(event, argumentCount, expectedArguments);
}

function diagnostics(): RuntimeDiagnostics {
  return runtimeDiagnostics ??= openRuntimeDiagnostics(app.getPath("userData"));
}

function reportMainFailure(code: MainFailureCode, message: string, error: unknown): void {
  console.error(message, error);
  runtimeDiagnostics?.record("main.failure", { code });
}

async function openChat(conversationId: string): Promise<void> {
  if (detachedChatMain?.focusForNotification(conversationId)) return;
  await activateThreadNotification(conversationId, {
    channel: IPC.threadNotificationActivated,
    currentWindow: () => mainWindow,
    createWindow,
  });
}

function registerIpcHandlers(): void {
  registerDiagnosticsMainIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    diagnostics,
    userDataDirectory: app.getPath("userData"),
    documentsDirectory: () => app.getPath("documents"),
    mainWindow: () => mainWindow,
    revealChannel: IPC.revealRuntimeLogs,
    supportReportChannel: IPC.copyRuntimeDiagnosticReport,
    supportReportInput: () => ({
      version: app.getVersion(),
      channel: releaseChannel.channel,
      platform: process.platform,
      architecture: process.arch,
      runtime: runtimeSupervisor?.snapshot() ?? null,
      appUpdateStatus: appUpdateService?.current() ?? null,
      dataDirectory: configuredRuntimeDataDirectory(),
      writeClipboard: (text) => clipboard.writeText(text),
    }),
    writeClipboard: (text) => clipboard.writeText(text),
    openPath: async (path) => await shell.openPath(path),
    showSaveDialog: async (window, options) => await dialog.showSaveDialog(window, options),
    revealsHostFolder: process.env.NODE_ENV !== "test",
  });
  registerCompletionSoundIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    window: () => mainWindow,
    dialog,
    directory: join(app.getPath("userData"), "completion-sounds"),
    defaultPath: () => app.getPath("music"),
  });
  registerCustomAgentFileIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    window: () => mainWindow,
    dialog,
    defaultPath: () => app.getPath("documents"),
  });
  registerPreviewIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    broker: previewBroker,
    ownerWindow: (event) => BrowserWindow.fromWebContents(event.sender) ?? mainWindow,
    dialog,
    showEvidenceImage: showBrowserEvidenceImageWindow,
  });
  registerRuntimeConnectionIpc({
    ipcMain,
    assertTrusted: assertTrustedChatIpc,
    runtime: () => runtimeSupervisor,
  });
  ipcMain.handle(IPC.takeLaunchRequests, (event, ...args) => {
    assertTrustedIpc(event, args.length);
    return launchRequests.take();
  });

  registerNativePickerIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    window: () => mainWindow,
    dialog,
    homeDirectory: () => app.getPath("home"),
    platform: process.platform,
  });
  registerRecoveryDataIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    window: () => mainWindow,
    runtime: () => runtimeSupervisor,
    dialog,
    documentsDirectory: () => app.getPath("documents"),
  });
  registerInertiaReleaseIpc(
    ipcMain,
    net.fetch as typeof globalThis.fetch,
    () => credentialVault,
    assertTrustedIpc,
    (incident) => runtimeDiagnostics?.recordIncident(incident),
  );

  const editorLauncher = new EditorLauncher();
  registerEditorIpc({
    channel: IPC.getAvailableEditors,
    assertTrusted: assertTrustedChatIpc,
    launcher: editorLauncher,
  });
  registerClipboardIpc(IPC.copyText, assertTrustedChatIpc);
  dictationService = registerDictationIpc(app.getPath("userData"), trustedChatWindow);
  registerContextMenuIpc({
    channel: IPC.showContextMenu,
    assertTrusted: assertTrustedChatIpc,
    isPackaged: () => app.isPackaged,
    editorMenu: () => resolveContextMenuEditorState(editorLauncher, runtimeSupervisor),
    windowFor: trustedChatWindow,
  });

  registerAppUpdateIpc({
    ipcMain,
    currentVersion: () => app.getVersion(),
    service: () => appUpdateService,
    installCoordinator: () => appUpdateInstallCoordinator,
    rollbackManager: () => canaryRollbackManager,
    assertTrustedIpc,
  });
  registerReleaseHighlightsIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    channel: releaseChannel.channel,
    currentVersion: app.getVersion(),
    directory: app.getPath("userData"),
    earlierSessionMarker: windowStatePath(),
  });

  snapshotService = registerSnapshotIpc({
    owner: (event, count) => trustedChatWindow(event, count, 1),
    assertTrusted: assertTrustedChatIpc,
    mainWindow: () => mainWindow,
    focusMainWindow,
    registry: temporaryAttachments.registry,
    imports: temporaryAttachments.imports,
    onFailure: (diagnostic) => runtimeDiagnostics?.record("snapshot.failure", { ...diagnostic }),
  });

  registerChatAttachmentIpc({
    owner: (event, count) => trustedChatWindow(event, count, 1),
    assertTrusted: assertTrustedChatIpc,
    registry: temporaryAttachments.registry,
    imports: temporaryAttachments.imports,
    conversationAttachments: () => conversationAttachments,
    supervisor: () => runtimeSupervisor,
  });

  registerProjectLinkIpc({
    assertTrusted: assertTrustedChatIpc,
    launcher: editorLauncher,
    runtime: () => runtimeSupervisor,
    shell,
  });
  registerThreadNotificationIpc({
    ipcMain,
    assertTrusted: assertTrustedIpc,
    notificationsSupported: () => Notification.isSupported(),
    createNotification: (content) => new Notification(content),
    chatFocused: (conversationId) => detachedChatMain?.isFocusedForNotification(conversationId) === true,
    appInForeground: () => inertiaWindowInForeground(BrowserWindow.getAllWindows()),
    openChat,
  });

  ipcMain.handle(IPC.getAppHealth, async (event, ...args) => {
    assertTrustedIpc(event, args.length);
    return await appHealthCollector.collect();
  });
  ipcMain.handle(IPC.clearAppCache, async (event, ...args) => {
    assertTrustedIpc(event, args.length);
    return await appHealthCollector.clearCache();
  });
  ipcMain.handle(IPC.syncThemePreference, (event, ...args) => {
    assertTrustedIpc(event, args.length, 1);
    const [preference] = args;
    if (!isWindowThemePreference(preference)) throw new Error("Invalid theme preference");
    windowTheme.set(preference);
  });

  registerCredentialVaultIpc(
    ipcMain,
    () => credentialVault,
    assertTrustedIpc,
    (incident) => runtimeDiagnostics?.recordIncident(incident),
  );
  registerAgentSecretIpc({
    ipcMain,
    assertTrusted: assertTrustedChatIpc,
    vault: () => credentialVault,
    runtime: () => runtimeSupervisor,
  });
}

async function createMainWindow(): Promise<void> {
  trustedRendererUrl = rendererEntryUrl({
    isPackaged: app.isPackaged,
    developmentUrl: process.env.ELECTRON_RENDERER_URL,
    applicationUrl: `${releaseChannel.protocolScheme}://${APP_HOST}/index.html`,
  });

  const iconPath = resolveRuntimeIconPath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
  });
  if (!existsSync(iconPath)) throw new Error(`The required Inertia window icon is missing: ${iconPath}`);
  await registerLinuxDesktopIcon(app, releaseChannel, iconPath);
  // Cleanup may begin while an already-admitted creation is awaiting setup.
  if (!mainWindowCreation.allowsCreation()) return;
  const theme = windowTheme.restore();
  detachedChatMain ??= createDetachedChatMain({
    mainWindow: () => mainWindow,
    rendererUrl: trustedRendererUrl,
    userDataDirectory: app.getPath("userData"),
    iconPath,
    theme,
    productName: releaseChannel.productName,
    applicationScheme: releaseChannel.protocolScheme,
    sessionPartitionPrefix: releaseChannel.channel === "canary" ? "inertia-canary" : "inertia",
    registerRendererProtocol: (session, conversationId) =>
      registerRendererProtocol(session.protocol, conversationId),
    registerHealthRenderer: (contents) => (
      appHealthRegistry.registerRenderer(contents)
    ),
    onDraftStoreDiagnostic: (diagnostic) => runtimeDiagnostics?.record(
      "detached-draft.recovery",
      { ...diagnostic },
    ),
    ...mainWindowTargetHandlers({ currentWindow: () => mainWindow, createWindow }),
  });
  const savedWindow = readMainWindowState(windowStatePath(), screen.getAllDisplays());
  const window = new BrowserWindow({
    title: releaseChannel.productName,
    width: savedWindow.width,
    height: savedWindow.height,
    ...(savedWindow.x !== undefined && savedWindow.y !== undefined ? { x: savedWindow.x, y: savedWindow.y } : {}),
    minWidth: 760,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    icon: iconPath,
    ...windowChromeOptions(process.platform, theme),
    webPreferences: {
      preload: fileURLToPath(new URL("../preload/index.cjs", import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      ...(releaseChannel.sessionPartition ? { partition: releaseChannel.sessionPartition } : {}),
    },
  });

  mainWindow = window;
  registerEditContextMenu(window, isTrustedRendererLocation);
  const firstMascot = !mascotMain;
  mascotMain ??= new MascotMain({
    mainWindow: () => mainWindow,
    rendererUrl: trustedRendererUrl,
    userDataDirectory: app.getPath("userData"),
    registerProtocol: (session) => registerRendererProtocol(session.protocol),
    registerHealthRenderer: (contents) => appHealthRegistry.registerRenderer(contents),
    openChat,
    spriteOrigin: `${releaseChannel.protocolScheme}://${APP_HOST}/`,
    focusChat: (conversationId, request) => runtimeSupervisor?.focusMascotChat(conversationId, request),
    feedRejected: () => runtimeDiagnostics?.record("mascot.feed-rejected"),
  });
  mascotMain.attach();
  if (firstMascot) mascotFeed.replay(mascotMain);
  const unregisterHealthRenderer = appHealthRegistry.registerRenderer(
    window.webContents,
  );
  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(releaseChannel.productName);
  });
  detachedChatMain.registerIpc();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedRendererLocation(url)) {
      event.preventDefault();
    }
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (!isTrustedRendererLocation(url)) {
      event.preventDefault();
    }
  });
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  guardFramedPages(window.webContents, releaseChannel.protocolScheme);
  window.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) previewBroker.releaseSurfaces();
  });
  const recoverRenderer = createRendererCrashRecovery({
    canReload: () => !window.isDestroyed() && mainWindowCreation.allowsCreation(),
    reload: () => window.webContents.reload(),
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    previewBroker.releaseSurfaces();
    runtimeDiagnostics?.record("renderer.crash", { reason: details.reason, exitCode: details.exitCode });
    recoverRenderer(details);
  });
  hardenDesktopSession(window.webContents.session);

  window.once("ready-to-show", () => window.show());
  detachedChatClose.coordinateMainWindowClose(window, detachedChatMain, saveWindowState);
  window.on("closed", () => {
    mascotMain?.mainWindowClosed();
    unregisterHealthRenderer();
    previewBroker.close();
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  if (savedWindow.maximized) window.maximize();

  await window.loadURL(trustedRendererUrl);
}

function createWindow(): Promise<void> {
  const pending = mainWindowCreation.current();
  if (pending) return pending;
  if (mainWindow && !mainWindow.isDestroyed()) {
    return waitForThreadNotificationWindowLoad(mainWindow);
  }
  return mainWindowCreation.run(createMainWindow);
}

function focusMainWindow(): void {
  if (!app.isReady()) return;
  void createWindow().then(() => {
    const window = mainWindow;
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }).catch((error: unknown) => {
    console.error("Failed to focus the Inertia window", error);
  });
}

function recordPackageSmokeStage(stage: string): void {
  writePackageSmokeStage({
    marker: packageSmokeFilePath,
    ownerToken: packageSmokeOwnerToken,
    stage,
  });
}

function finishQuitAfterCleanup(): void {
  finishPrivilegedExit({
    takeWindow: () => {
      const window = mainWindow;
      mainWindow = null;
      return window;
    },
    flushDiagnostics: () => runtimeDiagnostics?.flushIncidents(),
    recordExit: () => recordPackageSmokeStage("app-exit"),
    exit: () => process.exit(0),
  });
}

function recordUnconfirmedQuit(): void {
  runtimeDiagnostics?.record("runtime.failure", {
    phase: "stopping",
    message: runtimeSupervisor?.snapshot().lastError
      ?? "Inertia closed before process cleanup was confirmed.",
  });
}

function createPrivilegedCleanupOwners(): RetryablePrivilegedCleanup {
  systemSuspendDelivery?.close();
  systemSuspendDelivery = null;
  if (mainWindow) saveWindowState(mainWindow);
  const supervisorToStop = runtimeSupervisor;
  const privateConnectHostToStop = privateConnectHost;
  privateConnectShutdownOwner = privateConnectHostToStop;
  const retainedAttachments = conversationAttachments;
  return new RetryablePrivilegedCleanup({
    runtime: supervisorToStop && {
      stop: () => testCleanupOwners.observe("runtime", () => supervisorToStop.stop()),
    },
    privateConnect: privateConnectHostToStop && {
      shutdown: () => testCleanupOwners.observe(
        "privateConnect",
        () => privateConnectHostToStop.shutdown(),
      ),
    },
    onRuntimeStopped: () => {
      if (runtimeSupervisor === supervisorToStop) runtimeSupervisor = null;
    },
    onRuntimeError: (error) => {
      runtimeDiagnostics?.record("runtime.failure", {
        phase: "stopping",
        message: error instanceof Error ? error.message : "The local runtime could not stop cleanly.",
      });
      console.error("Failed to stop the local runtime", error);
    },
    onPrivateConnectStopped: () => {
      if (privateConnectHost === privateConnectHostToStop) privateConnectHost = null;
    },
    onPrivateConnectError: (error) => reportMainFailure(
      "private-connect-stop-failed",
      "Failed to stop Private Connect cleanly",
      error,
    ),
    disposeTemporaryAttachments: () => testCleanupOwners.observe(
      "temporaryAttachments",
      () => temporaryAttachments.dispose(),
    ),
    onTemporaryAttachmentError: (error) => reportMainFailure(
      "temporary-attachment-cleanup-failed",
      "Failed to remove temporary attachments",
      error,
    ),
    onUnconfirmedRuntimeExit: () => console.warn(
      "Retaining temporary attachments because runtime process exit was not confirmed; startup cleanup will remove them.",
    ),
    closeDurableAttachments: async () => await testCleanupOwners.observe(
      "durableAttachments",
      () => closeConversationAttachmentAccess(retainedAttachments),
    ),
    onDurableAttachmentsClosed: () => {
      if (conversationAttachments === retainedAttachments) conversationAttachments = null;
    },
  });
}

function runPrivilegedCleanup(): Promise<boolean> {
  mainWindowCreation.beginShutdown();
  if (privilegedCleanup) return privilegedCleanup;
  const stoppingDictation = dictationService?.shutdown();
  privilegedCleanupOwners ??= createPrivilegedCleanupOwners();
  const owners = privilegedCleanupOwners;
  const cleanup = cleanupWithSnapshots(snapshotService, async () => {
    await Promise.all([stoppingDictation, detachedChatClose.closeDetachedChatsForShutdown(detachedChatMain)]);
    previewBroker.close();
    runtimeDiagnostics?.record("app.stop");
    const confirmed = await owners.cleanup();
    if (confirmed) await disposeWindowsRuntimeJobExecutableLock();
    return confirmed;
  });
  const tracked = cleanup.then((confirmed) => {
    if (!confirmed && privilegedCleanup === tracked) privilegedCleanup = null;
    return confirmed;
  }, (error: unknown) => {
    if (privilegedCleanup === tracked) privilegedCleanup = null;
    throw error;
  });
  privilegedCleanup = tracked;
  return tracked;
}

async function bootstrap(safetyAssets: ReturnType<typeof resolveDesktopRuntimeProcessSafetyAssets>): Promise<void> {
  installApplicationMenu();
  runtimeDiagnostics = openRuntimeDiagnostics(app.getPath("userData"));
  setDiagnosticsReportSource(() => runtimeDiagnostics);
  setImmediate(() => runtimeDiagnostics?.record("app.start"));
  const systemSuspends = new RuntimeSystemSuspendTracker({
    statePath: join(app.getPath("userData"), "runtime-system-suspends.json"),
    recoveredAt: new Date().toISOString(),
    onDiagnostic: (error) => console.error(
      "Unable to retain system suspend accounting.",
      error,
    ),
  });
  const suspendDelivery = new RuntimeSystemSuspendDelivery({
    tracker: systemSuspends,
    runtime: () => runtimeSupervisor,
  });
  systemSuspendDelivery = suspendDelivery;
  const testUpdateVersion = runtimeBootstrap.runtimeUpdateVersion(app.getVersion());
  const appUpdateCapability = process.env.NODE_ENV === "test"
    ? { delivery: "manual" as const, reason: "development-build" as const }
    : resolveAppUpdateCapability({
        isPackaged: app.isPackaged,
        platform: process.platform,
        appPath: app.getAppPath(),
        appImagePath: process.env.APPIMAGE,
      });
  const releaseUpdates = initializeReleaseUpdates({
    configuration: releaseChannel,
    currentVersion: app.getVersion(),
    capability: appUpdateCapability,
    fetch: net.fetch as typeof globalThis.fetch,
    ...(process.env.NODE_ENV === "test" ? { testUpdateVersion } : {}),
    userDataDirectory: app.getPath("userData"),
    platform: process.platform,
    architecture: process.arch,
    activeAppImagePath: process.env.APPIMAGE,
    openPath: async (path) => await shell.openPath(path),
    revealPath: (path) => shell.showItemInFolder(path),
  });
  appUpdateService = installedUpdateFixture?.service ?? releaseUpdates.service;
  canaryRollbackManager = releaseUpdates.rollbackManager;
  appUpdateService.subscribe((status) => {
    const window = mainWindow;
    if (window && !window.isDestroyed()) window.webContents.send(IPC.appUpdateStatus, status);
  });
  appUpdateInstallCoordinator = new AppUpdateInstallCoordinator({
    platform: process.platform,
    service: appUpdateService,
    runtime: () => runtimeSupervisor,
    privateConnect: () => privateConnectHost,
    cleanup: runPrivilegedCleanup,
    handoffContext: () => appUpdateInstallRuntimeContext(
      runtimeSupervisor?.updateHandoffIdentity(),
      runtimeDataDirectory,
      app.getPath("userData"),
    ),
    finishNormalShutdown: finishQuitAfterCleanup,
    recordUnconfirmedExit: recordUnconfirmedQuit,
    onUnconfirmedShutdown: lifecycleNotices.reportUnconfirmedShutdown,
    reportError: (error) => reportMainFailure(
      "app-update-preparation-failed",
      "Failed to prepare the application update",
      error,
    ),
  });
  nativeTheme.on("updated", () => windowTheme.systemThemeChanged());
  const dataDirectory = configuredRuntimeDataDirectory();
  runtimeDataDirectory = dataDirectory;
  const { runtimeProcessGuardianPath, windowsRuntimeJobAssembly } = safetyAssets;
  // Prime the verified launch broker before the short recovery deadline.
  if (windowsRuntimeJobAssembly) await prepareWindowsRuntimeJobExecutableLock(windowsRuntimeJobAssembly);
  const {
    bootstrapSafety,
    modernDarwinRecoveryAuthority,
    runtimeRecoveryBlocked,
  } = await prepareRuntimeBootstrapRecovery(dataDirectory, runtimeProcessGuardianPath);
  conversationAttachments = openConversationAttachments(
    dataDirectory,
    conversationAttachmentStoreRunner,
  );
  const retainedConversationAttachments = conversationAttachments;
  const configuredWorkspaceDirectory = releaseRuntimeOverride({
    configuration: releaseChannel,
    isPackaged: app.isPackaged,
    packageSmokeRoot,
    configuredPath: process.env.INERTIA_WORKSPACE_DIR,
    smokeDirectoryName: "workspace",
  });
  const defaultWorkspacePath = runtimeBootstrap.runtimeWorkspacePath(
    configuredWorkspaceDirectory,
    app.getPath("home"),
    releaseChannel.workspaceDirectoryName,
  );
  credentialVault = new CredentialVault(
    new ElectronSafeStorageBackend(safeStorage),
    new FileCredentialVaultPersistence(
      join(app.getPath("userData"), "backend-credentials.vault.json"),
    ),
  );

  registerRendererProtocol(
    releaseChannel.sessionPartition
      ? session.fromPartition(releaseChannel.sessionPartition).protocol
      : undefined,
  );
  mainWindowCreation.admit();
  const windowCreation = new DeferredWindowCreation(createWindow);
  const [, , attachmentStorage, conversationAttachmentStore] = await Promise.all([
    mkdir(dataDirectory, { recursive: true, mode: 0o700 }),
    mkdir(defaultWorkspacePath, { recursive: true }),
    createAttachmentStorageSession(
      temporaryAttachmentRoot((name) => app.getPath(name), releaseChannel),
      { preserveExisting: bootstrapSafety.preserveAttachments },
    ),
    retainedConversationAttachments,
  ]);
  temporaryAttachments.adopt(attachmentStorage);

  const packageSmoke = initialPackageSmokeEnvironment;
  packageSmokeFilePath = packageSmoke.marker;
  packageSmokeOwnerToken = packageSmoke.ownerToken;
  const {
    codexExecutable: packageSmokeCodexExecutable,
    pdfInput: packageSmokePdfInput,
    pdfResult: packageSmokePdfResult,
    imageInput: packageSmokeImageInput,
    imageResult: packageSmokeImageResult,
  } = packageSmoke;
  let packageSmokeScheduled = false;
  const finishPackageSmoke = (snapshot: RuntimeSupervisorSnapshot): void => {
    const ready = snapshotService!.verifyBindings().then(() => Date.now());
    void Promise.all([ready, verifyDictationEngine()]).then(([timestampMs]) => writeFile(
      packageSmokeFilePath!,
      JSON.stringify({
        mainPid: process.pid,
        runtimePid: snapshot.pid,
        generation: snapshot.generation,
        websocketUrl: snapshot.websocketUrl,
        timestampMs,
        ownerToken: packageSmokeOwnerToken,
        appImageFileDescriptorIdentity: packageSmoke.appImageFileDescriptorIdentity,
      }),
      { encoding: "utf8", mode: 0o600, flag: "wx" },
    )).then(async () => {
      await Promise.all([
        new Promise<void>((resolveWait) => setTimeout(
          resolveWait,
          packageSmokeCodexExecutable ? 10_000 : 100,
        )),
        waitForRequestedPackageSmokeResults({
          pdf: packageSmokePdfResult,
          image: packageSmokeImageResult,
        }),
      ]);
    }).catch((error: unknown) => {
      console.error(error instanceof DictationError
        ? "Packaged local dictation engine failed verification."
        : "Packaged runtime or native binding verification failed.");
    }).finally(() => app.quit());
  };
  const liveDarwinRecovery = new RuntimeLiveDarwinRecoveryCoordinator({
    dataDirectory,
    systemBootId: bootstrapSafety.systemBootId,
    guardianPath: runtimeProcessGuardianPath,
    getWindow: () => mainWindow,
  });
  runtimeSupervisor = new RuntimeSupervisor({
    platform: process.platform,
    requestExplicitRecovery: () => runtimeSupervisor !== null && liveDarwinRecovery.request(runtimeSupervisor),
    ...(windowsRuntimeJobAssembly ? { windowsRuntimeJobAssembly } : {}),
    agentBrowserBroker: previewBroker,
    desktopSession: (end) => new DesktopSession(end),
    issueEvidenceBroker: runtimeIssueEvidenceBroker({
      channel: releaseChannel.channel,
      install: issueInstallKind({
        packaged: app.isPackaged,
        platform: process.platform,
        appImage: process.env.APPIMAGE,
      }),
    }),
    getProcessMetrics: () => app.getAppMetrics(),
    systemBootId: bootstrapSafety.systemBootId,
    onSystemSuspendResult: (id, generation, recorded) =>
      suspendDelivery.result(id, generation, recorded),
    runtimeRecoveryBlocked,
    conversationAttachmentStoreRunner,
    documentPreparationRunner,
    conversationAttachmentSourceRoot: temporaryAttachments.directory(),
    conversationAttachmentStoreAuthority:
      await conversationAttachmentStoreAuthority(conversationAttachmentStore),
    attachmentBroker: {
      resolve: (attachmentId, handoffId, signal) =>
        temporaryAttachments.registry().resolveForRuntime(
          attachmentId,
          handoffId,
          signal,
        ),
      release: (attachmentId) =>
        temporaryAttachments.registry().release(attachmentId),
    },
    credentialBroker: runtimeCredentialBroker(() => credentialVault!),
    secureFileBroker: new SecureFileBroker({
      retryUnconfirmedShutdown: true,
      spawn: (parent) => utilityProcess.fork(
        fileURLToPath(new URL("./secure-file-worker.js", import.meta.url)),
        [],
        {
          cwd: parent,
          env: {},
          stdio: "ignore",
          serviceName: "Inertia Secure File",
        },
      ),
    }),
    workerOptions: {
      dataDirectory,
      defaultWorkspacePath,
      attachmentRoot: temporaryAttachments.directory(),
      agentSecretDirectory: agentSecretDataPath({
        platform: process.platform,
        dataDirectory,
        userDataPath: app.getPath("userData"),
      }),
      enableProviders: process.env.NODE_ENV !== "test" || Boolean(packageSmokeCodexExecutable),
      ...(modernDarwinRecoveryAuthority
        ? { manualModernDarwinRecovery: modernDarwinRecoveryAuthority }
        : {}),
      ...(runtimeProcessGuardianPath ? { runtimeProcessGuardianPath } : {}),
      ...(windowsRuntimeJobAssembly
        ? {
            windowsTerminalAuthority: {
              path: windowsRuntimeJobAssembly.path,
              sha256: windowsRuntimeJobAssembly.sha256,
            },
          }
        : {}),
      ...(packageSmokeCodexExecutable ? { codexBinaryPath: packageSmokeCodexExecutable } : {}),
      ...(packageSmokePdfInput && packageSmokePdfResult
        ? {
            packageSmokePdf: {
              inputPath: packageSmokePdfInput,
              resultPath: packageSmokePdfResult,
            },
          }
        : {}),
      ...(packageSmokeImageInput && packageSmokeImageResult
        ? {
            packageSmokeImage: {
              inputPath: packageSmokeImageInput,
              resultPath: packageSmokeImageResult,
            },
          }
        : {}),
      kimiClaudeProfiles: [
        builtInKimiClaudeBackendProfile(
          backendSecretReferenceForProfile(KIMI_CLAUDE_BUILTIN_PROFILE_ID),
        ),
      ],
    },
    spawn: () => {
      const child = utilityProcess.fork(
        fileURLToPath(new URL("./runtime-worker.js", import.meta.url)),
        [],
        {
          cwd: app.getPath("home"),
          env: runtimeBootstrap.runtimeProcessEnvironment(),
          stdio: ["ignore", "ignore", "pipe"],
          serviceName: "Inertia Runtime",
        },
      );
      attachRuntimeStderr(child.stderr, new RuntimeStderrJournal({
        record: (code, count) => runtimeDiagnostics?.record("runtime.stderr", { code, count }),
      }));
      return child;
    },
    onMascotStatus: (feed) => {
      mascotFeed.status(feed);
      return feed ? mascotMain?.observe(feed) : mascotMain?.reject();
    },
    onIncident: (incident) => runtimeDiagnostics?.recordIncident(incident),
    onRestartRequested: (event, generation) => runtimeDiagnostics?.recordRestartRequested(event, generation),
    onStateChange: (snapshot) => {
      mascotFeed.runtimePhase(snapshot.phase);
      mascotMain?.runtimePhase(snapshot.phase);
      appUpdateRuntimeReadiness.observe(snapshot);
      suspendDelivery.runtimeState(snapshot.phase, snapshot.generation);
      runtimeDiagnostics?.recordState(snapshot);
      runtimeDiagnostics?.setIncidentRuntimeReady(snapshot.phase === "ready", snapshot.runtimeGenerationHash);
      if (snapshot.phase === "ready") {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.runtimeReady);
        detachedChatMain?.sendToDetached(IPC.runtimeReady);
      }
      if (snapshot.phase === "restarting" && snapshot.lastError) {
        console.error("The local runtime stopped; restart scheduled", snapshot.lastError);
      }
      if (snapshot.phase === "stopped") recordPackageSmokeStage("runtime-stopped");
      liveDarwinRecovery.observe(snapshot, runtimeSupervisor);
      if (snapshot.phase === "ready" && appUpdateInstallCoordinator) {
        installedUpdateFixture?.ready(snapshot, appUpdateInstallCoordinator);
      }
      if (
        !installedUpdateFixture
        && snapshot.phase === "ready"
        && snapshot.pid
        && snapshot.websocketUrl
        && packageSmokeFilePath
        && packageSmokeOwnerToken
        && !packageSmokeScheduled
      ) {
        packageSmokeScheduled = true;
        finishPackageSmoke(snapshot);
      }
    },
  });
  privateConnectHost = PrivateConnectHost.create({
    userDataDirectory: app.getPath("userData"),
    staticRoot: join(app.getAppPath(), "out", "private-connect"),
    buildVersion: app.getVersion(),
    runtime: runtimeSupervisor,
    window: () => mainWindow,
    assertTrusted: assertTrustedIpc,
  });
  registerIpcHandlers();
  powerMonitor.on("suspend", () => systemSuspends.suspend());
  powerMonitor.on("resume", () => {
    systemSuspends.resume();
    suspendDelivery.sendIfReady();
  });
  runtimeSupervisor.start();
  if (process.env.NODE_ENV === "test") {
    installTestRuntimeControl({
      runtime: () => runtimeSupervisor,
      previewBroker,
      privilegedCleanup: createTestPrivilegedCleanupController({
        runtimePid: () => runtimeSupervisor?.snapshot().pid ?? null,
        owners: testCleanupOwners.snapshot,
        privateConnectStep: () => (privateConnectShutdownOwner ?? privateConnectHost)?.shutdownStep(),
        cleanup: runPrivilegedCleanup,
        unconfirmedMessage: () => runtimeSupervisor?.snapshot().lastError ?? null,
        exit: finishQuitAfterCleanup,
      }),
      quit: () => app.quit(),
    });
  }
  await windowCreation.start();
  liveDarwinRecovery.observe(runtimeSupervisor.snapshot(), runtimeSupervisor);
}

const detachedRelaunch = detachedRelaunchPlan({
  platform: process.platform,
  isPackaged: app.isPackaged,
  attachedToTerminal: isatty(0) || isatty(1) || isatty(2),
  argv: process.argv,
  execPath: process.execPath,
  environment: process.env,
});
delete process.env[DETACHED_LAUNCH_ENVIRONMENT];
const launchRequests = new LaunchRequestQueue(() => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.launchRequestAvailable);
});
launchRequests.add(newChatLaunchRequest(process.argv, process.cwd()));
void (detachedRelaunch ? relaunchDetached(detachedRelaunch, process.env, process.cwd()) : Promise.resolve(false))
  .then((detached) => detached ? null : resolveDesktopRuntimeProcessSafetyAssets())
  .then((safetyAssets) => !safetyAssets ? app.exit(0) : startApplicationWithUpdateHandoff({
    application: app,
    platform: process.platform,
    environment: process.env,
    channel: releaseChannel.channel,
    version: app.getVersion(),
    executablePath: process.execPath,
    dataDirectory: configuredRuntimeDataDirectory(),
    profileDirectory: app.getPath("userData"),
    focusMainWindow,
    onSecondInstance: (argv, workingDirectory) => launchRequests.add(newChatLaunchRequest(argv, workingDirectory)),
    runtimeProcessGuardianPath: safetyAssets.runtimeProcessGuardianPath,
    updateInstallCoordinator: () => appUpdateInstallCoordinator,
    recordBeforeQuit: () => recordPackageSmokeStage("before-quit"),
    cleanupBeforeQuit: runPrivilegedCleanup,
    finishNormalShutdown: finishQuitAfterCleanup,
    onUnconfirmedShutdown: recordUnconfirmedQuit,
    reportShutdownInProgress: lifecycleNotices.reportShutdownInProgress,
    reportSingletonContention: lifecycleNotices.reportSingletonContention,
    reportCleanupFailure: (error) => reportMainFailure(
      "privileged-shutdown-failed",
      "Failed to finish privileged shutdown",
      error,
    ),
    validateCandidateBootstrap: async (operationId, expectedActiveRuntimeOwner) =>
      await validateDesktopAppUpdateCandidate({
        operationId,
        dataDirectory: configuredRuntimeDataDirectory(),
        expectedActiveRuntimeOwner,
      }),
    bootstrap: async () => await bootstrap(safetyAssets),
    awaitCandidateReadiness: async () => await appUpdateRuntimeReadiness.wait(),
    cleanupFailedCandidate: runPrivilegedCleanup,
    reportCandidateFailure: (message, error) => reportMainFailure("app-update-candidate-failed", message, error),
  }))
  .catch((error: unknown) => handleStartupFailure(error, {
    environment: process.env,
    recordDiagnostic: (message) => runtimeDiagnostics?.record("runtime.failure", {
      phase: "starting",
      message,
    }),
    logFailure: (failure) => console.error("Failed to start Inertia", failure),
    showErrorBox: (title, content) => dialog.showErrorBox(title, content),
    quit: () => app.quit(),
  }));
