interface RendererEntryOptions {
  isPackaged: boolean;
  developmentUrl: string | undefined;
  applicationUrl: string;
}

export function rendererEntryUrl(options: RendererEntryOptions): string {
  const developmentUrl = options.isPackaged ? undefined : options.developmentUrl;
  if (!developmentUrl) return new URL(options.applicationUrl).href;
  let parsed: URL;
  try {
    parsed = new URL(developmentUrl);
  } catch {
    throw new Error("Development renderer must use a valid loopback HTTP origin");
  }
  const isLoopback = parsed.hostname === "localhost"
    || parsed.hostname === "127.0.0.1"
    || parsed.hostname === "[::1]";
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !isLoopback) {
    throw new Error("Development renderer must use a loopback HTTP origin");
  }
  return parsed.href;
}

export function isSameRendererLocation(candidate: string, trusted: string): boolean {
  try {
    const actual = new URL(candidate);
    const expected = new URL(trusted);

    return (
      actual.protocol === expected.protocol &&
      actual.hostname === expected.hostname &&
      actual.port === expected.port &&
      actual.pathname === expected.pathname &&
      actual.search === expected.search &&
      actual.hash === expected.hash
    );
  } catch {
    return false;
  }
}
