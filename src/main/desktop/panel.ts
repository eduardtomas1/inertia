import { BrowserWindow, globalShortcut, nativeTheme, screen } from "electron";
import type { DesktopStart } from "../../node/desktop-protocol.js";
import { hardenDesktopSession } from "../preview-session.js";
import type { DesktopPanelState } from "./worker-protocol.js";

const acceptKey = "Control+Shift+Y";
const stopUrl = "https://inertia.invalid/stop";
const acceptUrl = "https://inertia.invalid/share/";

function escape(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim()
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function markup(state: DesktopPanelState, grant: DesktopStart, shortcut: boolean): string {
  const choosing = state.kind === "choose";
  const confirming = state.kind === "confirm";
  const app = escape(state.app);
  const target = escape(state.title) || app || "Untitled window";
  const name = target === app ? "" : app;
  const title = state.kind === "ready" ? "Finding an app window" : confirming ? "Allow this action?"
    : choosing ? state.token ? "Share this window?" : "Choose a window" : "Sharing " + (app || "one window");
  const detail = state.kind === "ready" ? "The agent can select a window for this turn."
    : confirming ? escape(state.label) || "Activate an unlabeled control"
    : choosing && !state.token ? "Bring the window you want to share to the front." : target;
  const context = confirming ? [target, name] : choosing && state.token ? [name, "Switch windows to pick another"] : [];
  const mode = !grant.control ? "View only" : grant.fullAccess ? "Full Access" : "View and control";
  const provider = grant.provider === "opencode" ? "OpenCode" : grant.provider[0]!.toUpperCase() + grant.provider.slice(1);
  const keyboard = process.platform === "darwin" ? "⌃⇧" : "Ctrl+Shift+";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Inertia · Computer use</title><style>
    :root{color-scheme:${nativeTheme.shouldUseDarkColors ? "dark" : "light"};--surface:light-dark(#fff,#111);--text:light-dark(#212126,#eee);--muted:light-dark(#5c5b63,#a3a3ad);
      --accent:light-dark(#4e30c5,#6d5de7);--accent-hover:light-dark(#431ab4,#6251d9);--danger:light-dark(#993f40,#fb8482);
      --danger-soft:light-dark(#f5dad8,#3d2322);--waiting:light-dark(#5650ad,#a1a1fa);--approval:light-dark(#7c540f,#e29d24);
      --live:light-dark(#11694a,#2ac990)}
    *{box-sizing:border-box}
    body{margin:0;height:100vh;padding:14px 15px;display:flex;flex-direction:column;overflow:hidden;user-select:none;cursor:default;
      background:var(--surface);color:var(--text);border:1px solid color-mix(in srgb,var(--text) 16%,var(--surface));
      font:13px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    header{display:flex;align-items:center;gap:8px;margin-bottom:12px;font-size:12px;line-height:16px;white-space:nowrap;color:var(--muted);app-region:drag}
    header b{font-weight:500;margin-right:auto}header strong{font-weight:500;color:var(--text)}
    i{flex:none;width:8px;height:8px;border-radius:50%;forced-color-adjust:none;
      background:var(${confirming ? "--approval" : choosing ? "--waiting" : "--live"})}
    h1{margin:0 0 4px;font-size:16px;line-height:20px;font-weight:600;letter-spacing:-.01em;
      overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    p{margin:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
    .context{display:flex;gap:5px;margin-top:4px;font-size:12px;line-height:16px;white-space:nowrap;color:var(--muted)}
    .context bdi{min-width:0;overflow:hidden;text-overflow:ellipsis}.context span+bdi{flex:none;max-width:50%}
    footer{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:center}
    footer span{padding-left:4px;font-size:12px;line-height:16px;color:var(--muted)}
    a{display:flex;align-items:center;justify-content:center;gap:8px;height:32px;padding:0 9px;border:1px solid transparent;border-radius:8px;
      font-weight:500;white-space:nowrap;text-decoration:none;cursor:pointer;-webkit-user-drag:none;
      transition:background 120ms cubic-bezier(.32,.72,0,1),transform 120ms cubic-bezier(.32,.72,0,1)}
    a:active{transform:scale(.97)}
    .cancel{color:var(--text);border-color:color-mix(in srgb,var(--text) 14%,transparent);background:color-mix(in srgb,var(--text) 3%,transparent)}
    .cancel:hover{background:color-mix(in srgb,var(--text) 8%,transparent)}
    .stop{color:var(--danger);background:var(--danger-soft)}.stop:hover{background:color-mix(in srgb,var(--danger) 6%,var(--danger-soft))}
    .yes{color:#f9faff;background:var(--accent);box-shadow:inset 0 1px 0 rgb(255 255 255/.16)}.yes:hover{background:var(--accent-hover)}
    kbd{padding:0 4px;border-radius:4px;font:500 12px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      background:color-mix(in srgb,currentColor 7%,transparent)}
    .cancel kbd{color:var(--muted)}.stop kbd{background:color-mix(in srgb,var(--surface) 40%,transparent)}.yes kbd{background:rgb(0 0 0/.18)}
    @media (prefers-reduced-motion:reduce){a{transition:none}a:active{transform:none}}
    </style></head><body>
    <header><i></i><b>Computer use</b><span>${provider} · <strong>${mode}</strong></span></header>
    <h1 title="${title}"><bdi>${title}</bdi></h1><p role="status" title="${detail}"><bdi>${detail}</bdi></p>
    ${context.length ? `<div class="context" title="${context.filter(Boolean).join(" · ")}">${context.filter(Boolean).map((part) => `<bdi>${part}</bdi>`).join("<span>·</span>")}</div>` : ""}
    <footer><a class="${choosing ? "cancel" : "stop"}" href="${stopUrl}">${choosing ? "Cancel" : "Stop sharing"}<kbd>${keyboard}U</kbd></a>
    ${state.token ? `<a class="yes" href="${acceptUrl + state.token}">${confirming ? "Allow once" : "Share window"}${shortcut ? `<kbd>${keyboard}Y</kbd>` : ""}</a>`
      : choosing || state.kind === "ready" ? "" : "<span>Ends if you switch windows or this turn finishes.</span>"}
    </footer></body></html>`;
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
      width, height: 184, x: area.x + area.width - width - 16, y: area.y + 16, show: false, frame: false,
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
  }

  private allow(): void {
    const token = this.token;
    if (!token) return;
    this.token = null;
    this.releaseShortcut();
    this.accept(token);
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
      this.window.showInactive();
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
