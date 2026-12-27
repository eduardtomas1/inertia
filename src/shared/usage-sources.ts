export const USAGE_RESET_CONFIRMATION_EXPIRED = "This reset confirmation expired. Renew the confirmation before retrying.";

export const usageSourceProfileId = (id: string): string => `usage-source:${id}`;

/** An explicit origin, never an arbitrary management path or URL with credentials. */
export function usageSourceOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    return url.protocol === "https:" || (url.protocol === "http:" && loopback) ? url.origin : null;
  } catch { return null; }
}
