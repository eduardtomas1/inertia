import WebSocket from "ws";

export interface NativePageSession {
  evaluate<T>(read: () => T): Promise<T>;
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  close(): void;
}

interface PageTarget { type: string; url: string; webSocketDebuggerUrl?: string }
interface CommandReply { id?: number; result?: unknown; error?: { message: string } }
interface EvaluateReply { result: { value?: unknown }; exceptionDetails?: { text: string } }

/**
 * Attaches to a native Electron process's page, once its file has loaded,
 * without Playwright.
 * Playwright emulates page focus on every page it attaches to, and since 1.66
 * `noDefaults` no longer turns that off, so the page could never report a real
 * blur or hide.
 */
export async function attachNativePage(browserEndpoint: string, timeoutMs = 10_000): Promise<NativePageSession> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const list = new URL("/json/list", browserEndpoint);
  list.protocol = "http:";
  let pageUrl: string | undefined;
  while (!pageUrl) {
    const targets = await (await fetch(list, { signal: deadline })).json() as PageTarget[];
    pageUrl = targets.find(({ type, url }) => type === "page" && url.startsWith("file:"))?.webSocketDebuggerUrl;
    if (!pageUrl) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const socket = new WebSocket(pageUrl, { handshakeTimeout: timeoutMs });
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const failPending = (error: Error): void => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  socket.on("error", failPending);
  socket.on("close", () => failPending(new Error("The native page session closed.")));
  socket.on("message", (data) => {
    const reply = JSON.parse(data.toString()) as CommandReply;
    const command = reply.id === undefined ? undefined : pending.get(reply.id);
    if (!command) return;
    pending.delete(reply.id!);
    if (reply.error) command.reject(new Error(reply.error.message));
    else command.resolve(reply.result);
  });
  let nextId = 0;
  const send = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error("The native page session closed."));
        return;
      }
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return {
    send,
    async evaluate<T>(read: () => T): Promise<T> {
      const reply = await send("Runtime.evaluate", { expression: `(${read.toString()})()`, returnByValue: true }) as EvaluateReply;
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text);
      return reply.result.value as T;
    },
    close: () => socket.close(),
  };
}
