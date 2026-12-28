import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { _electron as electron, expect } from "@playwright/test";

export async function desktopApp(root: string, title: "Drawing board" | "Notes") {
  const script = join(root, title + ".cjs");
  const board = title === "Drawing board";
  const html = `<!doctype html><title>${title}</title><style>
    body{margin:0;background:#f5f5f3;color:#242422;font:16px "Segoe UI",sans-serif}
    main{position:absolute;inset:9vh 14vw 9vh 14vw}h1{font-size:clamp(24px,3vw,48px);font-weight:600;letter-spacing:-.04em;margin:0}
    label{color:#62625d;font-size:14px;position:absolute;top:10vh}
    input,canvas{position:absolute;left:0;width:100%;background:white;border:1px solid #d5d6d2;border-radius:10px;box-sizing:border-box}
    input{top:12.5vh;height:6vh;font:inherit;padding:0 18px}
    canvas{top:23vh;height:45vh;background-image:radial-gradient(#d5d6d2 1px, transparent 1px);background-size:18px 18px}
    #events{position:absolute;top:70vh;color:#54564f}
  </style><main><h1>${title}</h1>
  <label for="name">${board ? "Project name" : "New note"}</label><input id="name" value="${board ? "Untitled" : ""}">
  ${board ? `<canvas width="1120" height="580"></canvas><div id="events"></div>
  <script>
    const canvas = document.querySelector("canvas");
    const context = canvas.getContext("2d");
    const events = new Set();
    function log(name) { events.add(name); document.querySelector("#events").textContent = [...events].join(" · "); }
    const point = e => [e.offsetX * canvas.width / canvas.clientWidth, e.offsetY * canvas.height / canvas.clientHeight];
    let start;
    canvas.onpointermove = () => log("Hovered");
    canvas.onpointerdown = e => { start = point(e); };
    canvas.onpointerup = e => {
      const end = point(e);
      if (!start || Math.abs(end[0] - start[0]) < 100) return;
      context.beginPath();
      context.moveTo(...start); context.lineTo(...end); context.lineWidth = 6; context.strokeStyle = "#5648ce"; context.stroke();
      for (const p of [start, end]) {
        context.beginPath(); context.arc(...p, 12, 0, Math.PI * 2); context.fillStyle = "#5648ce"; context.fill();
      }
      log("Drew line");
    };
    canvas.onwheel = e => { if (e.deltaY > 0) log("Scrolled"); };
    canvas.oncontextmenu = e => { e.preventDefault(); log("Right-clicked"); };
    canvas.ondblclick = () => {
      log("Opened dialog");
      const dialog = window.open("about:blank", "Review", "width=360,height=190");
      dialog.document.title = "Review drawing";
      dialog.document.body.textContent = "Press Escape to close";
      dialog.onkeydown = e => { if (e.key === "Escape") dialog.close(); };
    };
  </script>` : ""}</main>`;
  await writeFile(script, `
    const {app, BrowserWindow, screen} = require("electron");
    app.commandLine.appendSwitch("force-renderer-accessibility");
    app.disableHardwareAcceleration();
    app.whenReady().then(async () => {
      app.setAccessibilitySupportEnabled(true);
      const bounds = screen.getPrimaryDisplay().bounds;
      const window = new BrowserWindow({ ...bounds, show:false, frame:false, webPreferences:{sandbox:true} });
      window.webContents.setWindowOpenHandler(() => ({action:"allow", overrideBrowserWindowOptions:{
        parent:window, modal:true, autoHideMenuBar:true, webPreferences:{sandbox:true}
      }}));
      await window.loadURL(${JSON.stringify("data:text/html;charset=utf-8," + encodeURIComponent(html))});
      window.setBounds(bounds);
      window.showInactive();
    });
  `);
  const app = await electron.launch({ args: [script, "--user-data-dir=" + join(root, title + "-profile")] });
  try {
    const page = await app.firstWindow();
    await expect(page).toHaveTitle(title);
    const pid = await app.evaluate(() => process.pid);
    return { app, page, target: { pid, title } };
  } catch (error) {
    await app.close();
    throw error;
  }
}
