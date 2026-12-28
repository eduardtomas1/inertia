import { BrowserWindow, globalShortcut, nativeTheme, screen } from "electron";
import { desktopProviderName, type DesktopStart } from "../../node/desktop-protocol.js";
import { hardenDesktopSession } from "../preview-session.js";
import type { DesktopPanelState } from "./worker-protocol.js";

const acceptKey = "Control+Shift+Y";
const stopUrl = "https://inertia.invalid/stop";
const acceptUrl = "https://inertia.invalid/share/";

function activeHeight(width: number): number {
  return width <= 388 ? 108 : 88;
}

function escape(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim()
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function markup(state: DesktopPanelState, grant: DesktopStart, shortcut: boolean): string {
  const choosing = state.kind === "choose";
  const desktop = grant.scope === "desktop";
  const waiting = choosing || (!desktop && state.kind === "ready");
  const confirming = state.kind === "confirm";
  const text = confirming ? state.text : undefined;
  const app = escape(state.app);
  const target = escape(state.title) || app || "Untitled window";
  const name = target === app ? "" : app;
  const provider = desktopProviderName(grant.provider);
  const compact = desktop && (state.kind === "sharing" || state.kind === "ready");
  const title = text !== undefined && confirming ? provider + " wants to " + escape(state.label).toLowerCase()
    : confirming ? (desktop ? provider + " wants to" : "Allow " + provider + " to activate this control?")
    : compact ? provider + (grant.control ? " is using your desktop" : " is viewing your desktop")
    : state.kind === "sharing" ? "Sharing with " + provider
    : state.token ? "Share this window with " + provider + "?" : "No window shared yet";
  const detail = state.kind === "ready" ? (desktop ? "All apps and displays" : provider + " can choose a window")
    : state.kind === "sharing" && state.hidden ? "Protected window hidden from " + provider
    : confirming ? escape(state.label) || "Unlabeled control"
    : choosing && !state.token ? "Bring a window to the front" : target;
  const context = confirming ? [target, name] : choosing && state.token ? [name, "Switch windows to pick another"] : [];
  const mode = !grant.control ? "View only" : grant.fullAccess ? "Full access" : "View and control";
  const keyboard = process.platform === "darwin" ? "⌃⇧" : "Ctrl+Shift+";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Inertia · Computer use</title><style>
    :root{color-scheme:${nativeTheme.shouldUseDarkColors ? "dark" : "light"};--surface:light-dark(#fff,#111);--text:light-dark(#212126,#eee);--muted:light-dark(#5c5b63,#a3a3ad);
      --accent:light-dark(#4e30c5,#6d5de7);--accent-hover:light-dark(#431ab4,#6251d9);--danger:light-dark(#993f40,#fb8482);
      --waiting:light-dark(#5650ad,#a1a1fa);--approval:light-dark(#7c540f,#e29d24);
      --live:light-dark(#11694a,#2ac990)}
    *{box-sizing:border-box}
    body{margin:0;height:100vh;padding:14px 15px;display:flex;flex-direction:column;overflow:hidden;user-select:none;cursor:default;
      background:var(--surface);color:var(--text);border:1px solid color-mix(in srgb,var(--text) 16%,var(--surface));
      font:13px/18px -apple-system,BlinkMacSystemFont,"Inter Variable","Segoe UI Variable","Segoe UI",system-ui,sans-serif;
      font-synthesis:none;text-rendering:optimizeLegibility}
    header{display:flex;align-items:center;gap:8px;margin-bottom:10px;font-size:12px;line-height:16px;white-space:nowrap;color:var(--muted);app-region:drag}
    header b{font-weight:500;color:var(--text)}header span:last-child{margin-left:auto}
    i{flex:none;width:8px;height:8px;border-radius:50%;forced-color-adjust:none;
      background:var(${confirming ? "--approval" : waiting ? "--waiting" : "--live"})}
    h1{flex:none;margin:0 0 2px;color:var(--muted);font:inherit;font-weight:500;
      overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    p{margin:0;font-size:16px;line-height:20px;font-weight:600;letter-spacing:-.01em;display:-webkit-box;
      -webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;overflow-wrap:anywhere}
    @media(min-height:180px){p{-webkit-line-clamp:2}}
    p.typed{display:block;overflow:auto;white-space:pre-wrap;user-select:text;font:14px/20px ui-monospace,monospace;letter-spacing:0}
    .context{flex:none;display:flex;gap:5px;margin-top:4px;font-size:12px;line-height:16px;white-space:nowrap;color:var(--muted)}
    .context bdi{min-width:0;overflow:hidden;text-overflow:ellipsis}.context span+bdi{flex:none;max-width:${choosing ? "70%" : "50%"}}
    footer{flex:none;margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:center}
    footer span{padding-left:4px;font-size:12px;line-height:16px;color:var(--muted)}
    a{display:flex;align-items:center;justify-content:center;gap:8px;height:32px;padding:0 9px;border:1px solid transparent;border-radius:8px;
      font-weight:500;white-space:nowrap;text-decoration:none;cursor:pointer;-webkit-user-drag:none;
      transition:background 120ms cubic-bezier(.32,.72,0,1),transform 120ms cubic-bezier(.32,.72,0,1)}
    a:active{transform:scale(.97)}
    .cancel,.stop{color:var(--text);border-color:color-mix(in srgb,var(--text) 14%,transparent);background:color-mix(in srgb,var(--text) 3%,transparent)}
    .cancel:hover,.stop:hover{background:color-mix(in srgb,var(--text) 8%,transparent)}
    .stop{color:var(--danger)}
    .yes{color:#f9faff;background:var(--accent);box-shadow:inset 0 1px 0 rgb(255 255 255/.16)}.yes:hover{background:var(--accent-hover)}
    kbd{font-family:inherit;font-size:12px;font-weight:400}
    .cancel kbd,.stop kbd{color:var(--muted)}
    .compact{padding-block:12px}
    .compact header{margin-bottom:8px}
    .compact main{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;flex:1}
    .compact h1{color:var(--text);font-weight:600}
    .compact p{display:block;color:var(--muted);font-size:12px;line-height:16px;font-weight:400;
      white-space:nowrap;letter-spacing:normal;text-overflow:ellipsis}
    .compact a{min-width:110px}
    @media(max-width:388px){body{padding:12px 13px}header{margin-bottom:8px}a{flex-direction:column;gap:0;height:38px;line-height:16px}kbd{line-height:15px}
      .compact h1{white-space:normal}.compact a{min-width:78px}}
    @media (prefers-reduced-motion:reduce){a{transition:none}a:active{transform:none}}
    </style></head><body${compact ? ' class="compact"' : ""}>
    <header><i></i><span><b>Inertia</b> · Computer use</span><span>${mode}</span></header>
    ${compact ? `<main><div><h1>${title}</h1>
      <p role="status" title="${detail}"><bdi>${detail}</bdi>${name && !detail.toLowerCase().includes(name.toLowerCase()) ? ` · <bdi>${name}</bdi>` : ""}</p></div>
      <a class="stop" href="${stopUrl}">Stop<kbd>${keyboard}U</kbd></a></main>` : `
    <h1>${title}${state.kind === "sharing" && name ? ` · <bdi>${name}</bdi>` : ""}</h1>
    ${text === undefined ? `<p role="status" title="${detail}"><bdi>${detail}</bdi></p>`
      : `<p role="status" class="typed"><bdi>${escape(JSON.stringify(text).replace(/\p{Cf}/gu, (c) => "\\u{" + c.codePointAt(0)!.toString(16) + "}"))}</bdi></p>`}
    ${context.length ? `<div class="context" title="${context.filter(Boolean).join(" · ")}">${context.filter(Boolean).map((part) => `<bdi>${part}</bdi>`).join("<span>·</span>")}</div>` : ""}
    <footer><a class="${waiting ? "cancel" : "stop"}" href="${stopUrl}">${waiting ? "Cancel" : "Stop sharing"}<kbd>${keyboard}U</kbd></a>
    ${state.token ? `<a class="yes" href="${acceptUrl + state.token}">${confirming ? "Allow once" : "Share window"}${shortcut ? `<kbd>${keyboard}Y</kbd>` : ""}</a>`
      : waiting ? "" : "<span>Or switch windows.</span>"}
    </footer>`}</body></html>`;
}

export class DesktopPanel {
  private readonly window: BrowserWindow;
  private revision = 0;
  private token: string | null = null;
  private shortcut = false;

  constructor(private readonly grant: DesktopStart, private readonly accept: (token: string) => void, private readonly stop: () => void) {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(408, area.width - 32);
    this.window = new BrowserWindow({
      width, height: grant.scope === "desktop" ? activeHeight(width) : 140, x: area.x + area.width - width - 16, y: area.y + 48, show: false, frame: false,
      focusable: false, alwaysOnTop: true, skipTaskbar: true, resizable: false, acceptFirstMouse: true,
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#111111" : "#ffffff",
      webPreferences: {
        partition: "inertia-desktop", sandbox: true, contextIsolation: true,
        webSecurity: true, webviewTag: false, nodeIntegration: false, javascript: false, devTools: false,
      },
    });
    const contents = this.window.webContents;
    hardenDesktopSession(contents.session);
    contents.session.webRequest.onBeforeRequest((request, respond) => respond({ cancel: !request.url.startsWith("data:") }));
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (url === stopUrl) stop();
      if (this.token && url === acceptUrl + this.token) this.allow();
    });
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("context-menu", (event) => event.preventDefault());
    contents.once("render-process-gone", stop);
    this.window.once("closed", stop);
    this.window.setContentProtection(true);
    if (process.platform === "darwin") {
      this.window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    }
  }

  private allow(): void {
    const token = this.token;
    if (!token) return;
    this.token = null;
    this.releaseShortcut();
    this.accept(token);
  }

  move(side: "left" | "right"): void {
    const bounds = this.window.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    this.window.setBounds({ ...bounds, x: area.x + (side === "left" ? 16 : area.width - bounds.width - 16) });
  }

  private releaseShortcut(): void {
    if (!this.shortcut) return;
    globalShortcut.unregister(acceptKey);
    this.shortcut = false;
  }

  async show(state: DesktopPanelState): Promise<void> {
    const revision = ++this.revision;
    this.token = null;
    if (state.token && !this.shortcut) this.shortcut = globalShortcut.register(acceptKey, () => this.allow());
    if (!state.token) this.releaseShortcut();
    const html = markup(state, this.grant, this.shortcut);
    try {
      await this.window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
      if (revision !== this.revision) return;
      const bounds = this.window.getBounds();
      const length = state.kind === "confirm" ? state.label.length : state.title.length;
      const height = state.kind === "confirm" && state.text ? Math.min(300, 160 + 20 * Math.floor(state.text.length / 20))
        : this.grant.scope === "desktop" && !state.token ? activeHeight(bounds.width)
        : !state.token ? 140 : length > 24 ? 180 : 160;
      if (bounds.height !== height) {
        const area = screen.getDisplayMatching(bounds).workArea;
        const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - bounds.width));
        const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height));
        this.window.setBounds({ ...bounds, x, y, height });
      }
      if (!this.window.isVisible()) this.window.showInactive();
      this.token = state.token;
    } catch {
      if (revision === this.revision) this.stop();
    }
  }

  close(): void {
    ++this.revision;
    this.token = null;
    this.releaseShortcut();
    this.window.removeListener("closed", this.stop);
    if (!this.window.isDestroyed()) this.window.destroy();
  }
}
