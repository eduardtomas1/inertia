import { randomUUID } from "node:crypto";
import type { Session, WebContents } from "electron";

const hardenedSessions = new WeakSet<Session>();
const microphoneGrants = new WeakMap<WebContents, { url: string; expires: number }>();

export function grantDictationMicrophone(contents: WebContents): () => void {
  const url = contents.isDestroyed() ? null : contents.mainFrame?.url;
  if (!url) throw new Error("Chat frame unavailable.");
  const grant = { url, expires: Date.now() + 30_000 };
  microphoneGrants.set(contents, grant);
  return () => {
    if (microphoneGrants.get(contents) === grant) microphoneGrants.delete(contents);
  };
}

function canRecord(contents: WebContents | null, details: { isMainFrame: boolean; requestingUrl?: string }): boolean {
  if (!contents || !details.isMainFrame || contents.isDestroyed()) return false;
  const grant = microphoneGrants.get(contents);
  return Boolean(grant && grant.expires >= Date.now()
    && contents.mainFrame?.url === grant.url && details.requestingUrl === grant.url);
}

export function createPreviewPartition(prefix = "inertia-preview"): string {
  if (!/^[a-z0-9-]{1,64}$/u.test(prefix)) {
    throw new Error("Invalid preview session partition prefix.");
  }
  return `${prefix}-${randomUUID()}`;
}

export function hardenDesktopSession(session: Session): void {
  if (hardenedSessions.has(session)) return;
  hardenedSessions.add(session);
  session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === "media" && details.mediaType === "audio" && canRecord(contents, details));
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const allowed = permission === "media" && "mediaTypes" in details
      && details.mediaTypes?.length === 1 && details.mediaTypes[0] === "audio" && canRecord(contents, details);
    if (allowed) microphoneGrants.delete(contents);
    callback(allowed);
  });
  session.on("will-download", (event, item) => {
    event.preventDefault();
    item.cancel();
  });
}
