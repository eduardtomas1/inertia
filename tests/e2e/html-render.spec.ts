// @inertia-e2e-resource isolated
import { createServer, type AddressInfo, type Server } from "node:net";

import { expect, test, type Frame, type Page, type TestInfo } from "@playwright/test";
import { createAppFixture, type AppFixture } from "./support/app-fixture";
import {
  HOSTILE_PAGE_LINK,
  HOSTILE_PAGE_TITLE,
  HTML_RENDER_ANSWER,
  HTML_RENDER_HEADING,
  HTML_RENDER_LINK,
  HTML_RENDER_TABLE_TITLE,
  HTML_RENDER_TITLE,
  seedHostileHtmlRenderConversation,
  seedHtmlRenderConversation,
} from "./support/html-render-fixture";
import { openSettingsCategory } from "./support/settings-navigation";

const INLINE_FRAME = `[data-testid="html-render-frame"][title="${HTML_RENDER_TITLE}"]`;

async function inlineFrame(page: Page, selector = INLINE_FRAME): Promise<Frame> {
  const handle = await page.locator(selector).elementHandle();
  const frame = await handle?.contentFrame();
  await handle?.dispose();
  if (!frame) throw new Error("The visual reply frame has no document.");
  return frame;
}

async function recordFrameGeometry(page: Page): Promise<void> {
  await page.evaluate(() => {
    const samples: Record<string, unknown>[] = [];
    Reflect.set(window, "__inertiaE2eFrameGeometry", samples);
    let last = "";
    const sample = (): void => {
      const embedded = document.querySelector<HTMLIFrameElement>('[data-testid="html-render-frame"]');
      const scroller = document.querySelector('[aria-label="Thread transcript"]');
      const rect = embedded?.getBoundingClientRect();
      const geometry = {
        top: rect?.top ?? null, left: rect?.left ?? null, height: rect?.height ?? null,
        opacity: embedded ? getComputedStyle(embedded).opacity : null,
        state: embedded?.closest("figure")?.getAttribute("data-html-render-state") ?? null,
        scrollTop: scroller?.scrollTop ?? null, scrollHeight: scroller?.scrollHeight ?? null,
      };
      const key = JSON.stringify(geometry);
      if (key !== last) {
        samples.push({ at: Math.round(performance.timeOrigin + performance.now()), ...geometry });
        last = key;
      }
      if (!Reflect.get(window, "__inertiaE2eFrameGeometryDone")) requestAnimationFrame(sample);
    };
    sample();
  });
}

async function stopFrameGeometry(page: Page): Promise<void> {
  await page.evaluate(() => Reflect.set(window, "__inertiaE2eFrameGeometryDone", true));
}

async function markFrameGeometry(page: Page, mark: string): Promise<void> {
  await page.evaluate((label) => {
    (Reflect.get(window, "__inertiaE2eFrameGeometry") as Record<string, unknown>[])
      .push({ at: Math.round(performance.timeOrigin + performance.now()), mark: label });
  }, mark);
}

async function recordFramePresses(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const presses: Record<string, unknown>[] = [];
    Reflect.set(window, "__inertiaE2eFramePresses", presses);
    for (const type of ["pointerdown", "mousedown", "pointerup", "click"]) {
      window.addEventListener(type, (event) => {
        const pointer = event as MouseEvent;
        presses.push({ at: Math.round(performance.timeOrigin + performance.now()), type, trusted: event.isTrusted,
          target: event.target instanceof Element ? event.target.tagName : null, x: pointer.clientX, y: pointer.clientY });
      }, true);
    }
  });
}

/** The chat canvas color as the browser resolves it, in the same rgb() form as a computed background. */
async function canvasColor(page: Page): Promise<string> {
  return await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--bg)";
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
}

async function frameAppearance(frame: Frame): Promise<{ background: string; colorScheme: string }> {
  return await frame.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    return { background: styles.backgroundColor, colorScheme: styles.colorScheme };
  });
}

async function expectThemedLike(page: Page, scheme: "light" | "dark"): Promise<string> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
  const canvas = await canvasColor(page);
  const frame = await inlineFrame(page);
  await expect.poll(() => frameAppearance(frame)).toEqual({ background: canvas, colorScheme: scheme });
  await expect(page.locator(INLINE_FRAME)).toHaveCSS("color-scheme", scheme);
  return canvas;
}

async function capture(page: Page, info: TestInfo, name: string, label: string): Promise<void> {
  const path = info.outputPath(name);
  await page.screenshot({ path, animations: "disabled" });
  await info.attach(label, { path, contentType: "image/png" });
}

async function chooseTheme(page: Page, label: "Light" | "Dark" | "System"): Promise<void> {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await openSettingsCategory(page, "Appearance");
  await page.getByRole("radio", { name: label, exact: true }).click();
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
}

test("shows a sandboxed, themed visual reply above the answer and keeps it across reloads", async ({ browserName: _browserName }, info) => {
  test.setTimeout(180_000);
  const app = await createAppFixture({
    name: "html-render",
    initialState: "conversation",
    beforeLaunch: seedHtmlRenderConversation,
  });
  const { page } = app;
  try {
    await app.resizeWindow(1280, 960);
    await app.electronApp.evaluate(({ shell }) => {
      const opened: string[] = [];
      Reflect.set(globalThis, "__inertiaHtmlRenderOpened", opened);
      Reflect.set(shell, "openExternal", async (url: string) => { opened.push(url); });
    });

    // Both renders stack in message order above the final answer of their turn.
    const layer = page.locator('.turn-html-renders[data-turn-layer="html-renders"]');
    await expect(layer).toBeVisible();
    const figure = layer.getByRole("figure", { name: HTML_RENDER_TITLE, exact: true });
    const table = layer.getByRole("figure", { name: HTML_RENDER_TABLE_TITLE, exact: true });
    await expect(layer.getByTestId("html-render")).toHaveCount(2);
    await expect(layer.getByTestId("html-render").first()).toHaveAccessibleName(HTML_RENDER_TITLE);
    // "ready" here is reached through the frame's size message, which the
    // renderer accepts only from that frame's window with origin "null".
    await expect(figure).toHaveAttribute("data-html-render-state", "ready");
    await expect(table).toHaveAttribute("data-html-render-state", "ready");
    const answer = page.getByText(HTML_RENDER_ANSWER);
    await expect(answer).toBeVisible();
    const [tableBox, answerBox] = await Promise.all([table.boundingBox(), answer.boundingBox()]);
    expect(tableBox!.y + tableBox!.height).toBeLessThanOrEqual(answerBox!.y);

    const frameElement = page.locator(INLINE_FRAME);
    await expect(frameElement).toHaveAttribute("sandbox", "allow-scripts");
    await expect(frameElement).toHaveAttribute("referrerpolicy", "no-referrer");
    const content = page.frameLocator(INLINE_FRAME);
    await expect(content.getByRole("heading", { name: HTML_RENDER_HEADING })).toBeVisible();

    // The frame fits the page's own height instead of the seeded 320 px.
    const frame = await inlineFrame(page);
    const contentHeight = await frame.evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
    await expect.poll(async () => Math.round((await frameElement.boundingBox())!.height)).toBe(contentHeight);
    expect(contentHeight).toBeGreaterThanOrEqual(80);
    expect(contentHeight).toBeLessThanOrEqual(2_000);
    expect(contentHeight).not.toBe(320);
    const grownHeight = await frame.evaluate(() => {
      const before = document.documentElement.getBoundingClientRect().height;
      document.body.style.paddingBottom = `${4 + Math.floor(before) + 40.25 - before}px`;
      return document.documentElement.getBoundingClientRect().height;
    });
    expect(grownHeight % 1).toBe(0.25);
    await expect.poll(async () => Math.round((await frameElement.boundingBox())!.height)).toBe(Math.ceil(grownHeight));
    await frame.evaluate(() => { document.body.style.paddingBottom = ""; });
    await expect.poll(async () => Math.round((await frameElement.boundingBox())!.height)).toBe(contentHeight);

    const darkCanvas = await expectThemedLike(page, "dark");
    await page.mouse.move(0, 0);
    await capture(page, info, "inline-dark.png", "Visual reply inline · dark");

    // A link click goes to the desktop browser; the frame itself never navigates.
    const frameUrl = frame.url();
    expect(frameUrl).toMatch(/^[a-z-]+:\/\/render\/[0-9a-f-]{36}$/u);
    await content.getByRole("link", { name: "Row guidelines" }).click();
    await expect.poll(() => app.electronApp.evaluate(() =>
      Reflect.get(globalThis, "__inertiaHtmlRenderOpened") as string[])).toEqual([HTML_RENDER_LINK]);
    expect(frame.url()).toBe(frameUrl);
    await expect(content.getByRole("heading", { name: HTML_RENDER_HEADING })).toBeVisible();

    // Full size: a modal second frame of the same page; Escape returns focus.
    const openButton = figure.getByRole("button", { name: `Open ${HTML_RENDER_TITLE} full size`, exact: true });
    await openButton.click();
    const dialog = page.getByRole("dialog", { name: HTML_RENDER_TITLE, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toHaveAttribute("data-testid", "html-render-dialog");
    await expect(dialog.getByTestId("html-render-dialog-frame")).toHaveAttribute("sandbox", "allow-scripts");
    await expect(page.frameLocator('[data-testid="html-render-dialog-frame"]')
      .getByRole("heading", { name: HTML_RENDER_HEADING })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    // The dialog shrink-wraps the page (plus the frame's 16 px vertical padding) instead of filling the window.
    const dialogFrameElement = dialog.getByTestId("html-render-dialog-frame");
    const dialogFrame = await (await dialogFrameElement.elementHandle())?.contentFrame();
    const dialogContentHeight = await dialogFrame!.evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
    await expect.poll(async () => Math.round((await dialogFrameElement.boundingBox())!.height))
      .toBe(Math.max(240, dialogContentHeight + 32));
    expect((await dialog.boundingBox())!.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight * 0.9));
    await capture(page, info, "full-size-dialog-dark.png", "Visual reply full size · dark");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(openButton).toBeFocused();

    // Settings replaces the chat, so the page remounts there and is themed by
    // its URL fragment. Following the OS appearance then flips the theme while
    // the page stays mounted: it must arrive by message, without a reload.
    await page.emulateMedia({ colorScheme: "dark" });
    await chooseTheme(page, "System");
    await expectThemedLike(page, "dark");
    const liveFrame = await inlineFrame(page);
    await liveFrame.evaluate(() => Reflect.set(window, "__inertiaE2eMarker", "kept"));
    await page.emulateMedia({ colorScheme: "light" });
    const lightCanvas = await expectThemedLike(page, "light");
    expect(lightCanvas).not.toBe(darkCanvas);
    expect(await liveFrame.evaluate(() => Reflect.get(window, "__inertiaE2eMarker"))).toBe("kept");
    expect(await (await inlineFrame(page)).evaluate(() => Reflect.get(window, "__inertiaE2eMarker"))).toBe("kept");
    expect(liveFrame.url()).toBe(frameUrl);
    await expect(content.getByRole("heading", { name: HTML_RENDER_HEADING })).toBeVisible();
    await page.mouse.move(0, 0);
    await capture(page, info, "inline-light.png", "Visual reply inline · light");
    expect(app.rendererErrors).toEqual([]);

    // The page is stored, not held in memory: it returns after a reload.
    await page.reload();
    await page.locator('.app-shell[data-connection-status="online"]').waitFor();
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    await expect(figure).toHaveAttribute("data-html-render-state", "ready");
    await expect(content.getByRole("heading", { name: HTML_RENDER_HEADING })).toBeVisible();
    await expectThemedLike(page, "light");

    // Probes from inside the page: an opaque origin with no app bridge, no
    // network or app-scheme reads, no popups and no referrer.
    const probe = await (await inlineFrame(page)).evaluate(async () => {
      let parentDocument = "readable";
      try {
        void window.parent.document.title;
      } catch {
        parentDocument = "blocked";
      }
      const scheme = location.protocol;
      const fetched = await fetch(`${scheme}//bundle/index.html`).then(() => "resolved", () => "rejected");
      const image = (src: string): Promise<string> => new Promise((resolve) => {
        const element = new Image();
        element.onload = () => resolve("load");
        element.onerror = () => resolve("error");
        element.src = src;
        setTimeout(() => resolve("timeout"), 5_000);
      });
      return {
        framed: window.parent !== window,
        parentDocument,
        bridge: typeof (window as unknown as { inertia?: unknown }).inertia,
        fetched,
        appImage: await image(`${scheme}//bundle/attachment-preview/00000000-0000-4000-8000-000000000000`),
        dataImage: await image("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
        popup: window.open("https://example.com") === null ? "blocked" : "opened",
        referrer: document.referrer,
        // location.origin serializes the URL; self.origin is the document's own, opaque origin.
        origin: self.origin,
        url: location.origin,
        storage: (() => {
          try {
            void window.localStorage;
            return "available";
          } catch {
            return "blocked";
          }
        })(),
      };
    });
    expect(probe).toEqual({
      framed: true,
      parentDocument: "blocked",
      bridge: "undefined",
      fetched: "rejected",
      appImage: "error",
      dataImage: "load",
      popup: "blocked",
      referrer: "",
      origin: "null",
      url: expect.stringMatching(/^[a-z-]+:\/\/render$/u),
      storage: "blocked",
    });

    // The parent sees the page's messages from an opaque origin and applies them.
    await page.evaluate(() => {
      const origins: string[] = [];
      Reflect.set(window, "__inertiaE2eFrameOrigins", origins);
      window.addEventListener("message", (event) => origins.push(event.origin));
    });
    const reloadedFrame = await inlineFrame(page);
    const naturalHeight = await reloadedFrame.evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
    await reloadedFrame.evaluate((height) => window.parent.postMessage({ type: "inertia-html-render:size", height }, "*"), naturalHeight + 40);
    await expect.poll(async () => Math.round((await page.locator(INLINE_FRAME).boundingBox())!.height)).toBe(naturalHeight + 40);
    expect(await page.evaluate(() => Reflect.get(window, "__inertiaE2eFrameOrigins"))).toEqual(["null"]);
    await reloadedFrame.evaluate((height) => window.parent.postMessage({ type: "inertia-html-render:size", height }, "*"), naturalHeight);
    await expect.poll(async () => Math.round((await page.locator(INLINE_FRAME).boundingBox())!.height)).toBe(naturalHeight);
    expect(await app.electronApp.evaluate(() =>
      Reflect.get(globalThis, "__inertiaHtmlRenderOpened") as string[])).toEqual([HTML_RENDER_LINK]);
  } finally {
    await app.close();
  }
});

async function captureOpenedLinks(app: AppFixture): Promise<() => Promise<string[]>> {
  await app.electronApp.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(globalThis, "__inertiaHtmlRenderOpened", opened);
    Reflect.set(shell, "openExternal", async (url: string) => { opened.push(url); });
  });
  return async () => await app.electronApp.evaluate(() =>
    [...Reflect.get(globalThis, "__inertiaHtmlRenderOpened") as string[]]);
}

async function captureFrameNavigations(app: AppFixture): Promise<() => Promise<string[]>> {
  await app.electronApp.evaluate(({ BrowserWindow }) => {
    const attempts: string[] = [];
    Reflect.set(globalThis, "__inertiaFrameNavigations", attempts);
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.on("will-frame-navigate", (details) => {
        if (!details.isMainFrame) attempts.push(details.url);
      });
    }
  });
  return async () => await app.electronApp.evaluate(() =>
    [...Reflect.get(globalThis, "__inertiaFrameNavigations") as string[]]);
}

async function listener(): Promise<{ server: Server; port: number; connections: () => number }> {
  let connections = 0;
  const server = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as AddressInfo).port, connections: () => connections };
}

async function finishedAt(work: Promise<unknown>): Promise<number> {
  await work;
  return Date.now();
}

test("keeps a hostile page inside its frame", async ({ browserName: _browserName }) => {
  test.setTimeout(180_000);
  const app = await createAppFixture({
    name: "html-render-hostile",
    initialState: "conversation",
    beforeLaunch: seedHostileHtmlRenderConversation,
  });
  const { page } = app;
  await recordFrameGeometry(page);
  const preconnect = await listener();
  const turn = await listener();
  const navigation = await listener();
  try {
    const opened = await captureOpenedLinks(app);
    const navigations = await captureFrameNavigations(app);
    const selector = `[data-testid="html-render-frame"][title="${HOSTILE_PAGE_TITLE}"]`;
    await expect(page.getByRole("figure", { name: HOSTILE_PAGE_TITLE, exact: true }))
      .toHaveAttribute("data-html-render-state", "ready");
    await expect(page.locator(selector)).toHaveCSS("opacity", "1");
    const content = page.frameLocator(selector);
    await expect(content.getByRole("heading", { name: HOSTILE_PAGE_TITLE })).toBeVisible();
    const frame = await inlineFrame(page, selector);
    const frameUrl = frame.url();
    await recordFramePresses(frame);
    await page.evaluate(() => {
      const links: { url: unknown; focused: boolean; activated: boolean }[] = [];
      Reflect.set(window, "__inertiaE2eFrameLinks", links);
      window.addEventListener("message", (event) => {
        const data = event.data as { type?: unknown; url?: unknown } | null;
        if (data?.type !== "inertia-html-render:open-link") return;
        links.push({ url: data.url, focused: document.activeElement?.tagName === "IFRAME", activated: navigator.userActivation.isActive });
      });
      const presses: Record<string, unknown>[] = [];
      Reflect.set(window, "__inertiaE2eParentPresses", presses);
      window.addEventListener("pointerdown", (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const embedded = document.querySelector('[data-testid="html-render-frame"]')?.getBoundingClientRect();
        const scroller = document.querySelector('[aria-label="Thread transcript"]');
        presses.push({ at: Math.round(performance.timeOrigin + performance.now()), target: target?.tagName ?? null, className: target?.getAttribute("class") ?? null,
          x: event.clientX, y: event.clientY, frameTop: embedded?.top ?? null, frameHeight: embedded?.height ?? null,
          scrollTop: scroller?.scrollTop ?? null, scrollHeight: scroller?.scrollHeight ?? null, clientHeight: scroller?.clientHeight ?? null });
      }, true);
    });

    await markFrameGeometry(page, "click Not a link");
    await content.getByRole("button", { name: "Not a link" }).click();
    await content.getByRole("textbox", { name: "Access token" }).fill("secret-token");
    await content.getByRole("textbox", { name: "Access token" }).press("Enter");
    await markFrameGeometry(page, "click Real link");
    await content.getByRole("link", { name: "Real link" }).click();
    try {
      await expect.poll(() => page.evaluate(() => Reflect.get(window, "__inertiaE2eFrameLinks")))
        .toContainEqual({ url: HOSTILE_PAGE_LINK, focused: true, activated: true });
    } catch (error) {
      await test.info().attach("parent-pointer-presses", { contentType: "application/json",
        body: JSON.stringify(await page.evaluate(() => Reflect.get(window, "__inertiaE2eParentPresses")), null, 2) });
      await test.info().attach("frame-pointer-presses", { contentType: "application/json",
        body: JSON.stringify(await frame.evaluate(() => Reflect.get(window, "__inertiaE2eFramePresses")).catch((reason: unknown) => String(reason)), null, 2) });
      await test.info().attach("frame-geometry", { contentType: "application/json",
        body: JSON.stringify(await page.evaluate(() => Reflect.get(window, "__inertiaE2eFrameGeometry")), null, 2) });
      throw error;
    }
    await stopFrameGeometry(page);
    await expect.poll(opened).toContain(HOSTILE_PAGE_LINK);
    expect(await opened()).toEqual([HOSTILE_PAGE_LINK]);
    expect(await frame.evaluate(() => Reflect.get(window, "parent") === window.top)).toBe(false);
    expect(await frame.evaluate(() => Reflect.get(window, "__inertiaE2eIntercepted"))).toEqual([]);

    const scheme = new URL(frameUrl).protocol;
    await frame.evaluate((url) => { window.location.href = url; }, `${scheme}//bundle/index.html`);
    await expect.poll(navigations).toContain(`${scheme}//bundle/index.html`);
    await page.waitForTimeout(500);
    expect(frame.url()).toBe(frameUrl);
    expect(await frame.evaluate(() => Reflect.get(window, "__inertiaE2eMarker"))).toBe("kept");

    const peer = await frame.evaluate(async ([preconnectPort, turnPort]) => {
      const link = document.createElement("link");
      link.rel = "preconnect";
      link.href = `http://127.0.0.1:${preconnectPort}/`;
      document.head.append(link);
      if (typeof RTCPeerConnection !== "function") return "unavailable";
      const connection = new RTCPeerConnection({
        iceServers: [{ urls: `turn:127.0.0.1:${turnPort}?transport=tcp`, username: "probe", credential: "probe" }],
      });
      connection.createDataChannel("probe");
      await connection.setLocalDescription(await connection.createOffer());
      Reflect.set(window, "__inertiaE2ePeer", connection);
      return "created";
    }, [preconnect.port, turn.port] as const);
    expect(peer).toBe("created");
    await expect.poll(() => turn.connections()).toBeGreaterThan(0);
    expect(preconnect.connections()).toBe(0);

    await frame.evaluate(() => {
      setTimeout(() => {
        const until = Date.now() + 4_000;
        while (Date.now() < until) Math.random();
        Reflect.set(window, "__inertiaE2eBusyEndedAt", Date.now());
      }, 0);
    });
    const busyRequestedAt = Date.now();
    const [frameAnsweredAt, appAnsweredAt, typedAt] = await Promise.all([
      finishedAt(frame.evaluate(() => 1)),
      finishedAt(page.evaluate(() => 1)),
      finishedAt(page.getByRole("textbox", { name: "Message" }).fill("Typed while the page is busy")),
    ]);
    const busyEndedAt = await frame.evaluate(() => Reflect.get(window, "__inertiaE2eBusyEndedAt") as unknown);
    expect(typeof busyEndedAt).toBe("number");
    expect(frameAnsweredAt - busyRequestedAt).toBeGreaterThanOrEqual(3_000);
    expect(appAnsweredAt).toBeLessThan(busyEndedAt as number);
    expect(typedAt).toBeLessThan(busyEndedAt as number);
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Typed while the page is busy");

    for (const [how, path] of [["refresh", "refreshed"], ["location", "navigated"]] as const) {
      const target = `http://127.0.0.1:${navigation.port}/${path}?data=secret`;
      const current = await inlineFrame(page, selector);
      expect(current.url()).toBe(frameUrl);
      await expect(content.getByRole("heading", { name: HOSTILE_PAGE_TITLE })).toBeVisible();
      await current.evaluate(([kind, url]) => {
        if (kind === "location") {
          window.location.href = url;
          return;
        }
        const meta = document.createElement("meta");
        meta.httpEquiv = "refresh";
        meta.content = `0;url=${url}`;
        document.head.append(meta);
      }, [how, target] as const);
      // The blocked navigation lands on an error page, so a fresh frame takes its place.
      await expect.poll(async () => {
        try {
          return (await inlineFrame(page, selector)) !== current;
        } catch {
          return false;
        }
      }).toBe(true);
      await expect(content.getByRole("heading", { name: HOSTILE_PAGE_TITLE })).toBeVisible();
      expect((await inlineFrame(page, selector)).url()).toBe(frameUrl);
    }
    expect(navigation.connections()).toBe(0);
    const blockedFraming = `Framing 'http://127.0.0.1:${navigation.port}/' violates the following Content Security Policy directive`;
    expect(app.rendererErrors.length).toBeGreaterThan(0);
    expect(app.rendererErrors.filter((error) => !error.startsWith(blockedFraming))).toEqual([]);
  } finally {
    preconnect.server.close();
    turn.server.close();
    navigation.server.close();
    await app.close();
  }
});
