export const MAX_PULL_REQUEST_BODY_BYTES = 64 * 1024;
export const MAX_PULL_REQUEST_TEMPLATE_BYTES = 16 * 1024;
export const MAX_EVIDENCE_ITEMS = 8;
export const MAX_EVIDENCE_URL_LENGTH = 2_048;
export const PULL_REQUEST_HEAD_MISMATCH =
  "The pushed branch does not match the local commit. Synchronize the branch and check the revision again.";
export const PULL_REQUEST_SOURCE_CHANGED =
  "The pull request source changed. Check the revision and review your evidence before creating.";
export const CAPTURE_KINDS = ["Screenshot", "GIF", "Recording"] as const;
export const TEMPLATE_PATHS = [".github/", "", "docs/"].flatMap((prefix) =>
  [".md", ".txt", ""].flatMap((extension) =>
    ["PULL_REQUEST_TEMPLATE", "pull_request_template"].map((name) => prefix + name + extension)));

export interface PullRequestSource {
  repository: string;
  repositoryId: string;
  remote: string;
  branch: string;
  head: string;
  baseBranch: string;
  baseHead: string;
}

export interface PullRequestDraft {
  source: PullRequestSource;
  template: { path: string; body: string } | null;
  templateUnavailable: boolean;
}

export interface PullRequestLink {
  kind: (typeof CAPTURE_KINDS)[number];
  revision: "Before" | "After";
  url: string;
}

export interface PullRequestMeasurement {
  name: string;
  before: string;
  after: string;
  unit: string;
}

export interface PullRequestEvidence {
  source: PullRequestSource;
  reviewedSource?: PullRequestSource;
  links: PullRequestLink[];
  measurements: PullRequestMeasurement[];
}

export function samePullRequestTarget(left: PullRequestSource, right: PullRequestSource): boolean {
  return left.repository === right.repository
    && left.repositoryId === right.repositoryId
    && left.remote === right.remote
    && left.branch === right.branch
    && left.baseBranch === right.baseBranch;
}

export function samePullRequestSource(left: PullRequestSource, right: PullRequestSource): boolean {
  return samePullRequestTarget(left, right) && left.head === right.head && left.baseHead === right.baseHead;
}

const encoder = new TextEncoder();

export function pullRequestBodyFits(body: string): boolean {
  return body.length <= MAX_PULL_REQUEST_BODY_BYTES && encoder.encode(body).byteLength <= MAX_PULL_REQUEST_BODY_BYTES;
}

export function validTemplateBody(body: string): boolean {
  return body.length <= MAX_PULL_REQUEST_TEMPLATE_BYTES
    && body.trim().length > 0
    && !/[\p{Cc}\p{Cs}\uFFFD]/u.test(body.replace(/[\r\n\t]/gu, ""))
    && encoder.encode(body).byteLength <= MAX_PULL_REQUEST_TEMPLATE_BYTES;
}

export function normalizedEvidenceUrl(value: string): string | null {
  if (value.length > MAX_EVIDENCE_URL_LENGTH) return null;
  const raw = value.endsWith("?raw=true");
  const address = raw ? value.slice(0, -"?raw=true".length) : value;
  if (!/^https:\/\/[a-z0-9.-]+\/[a-z0-9._~%/-]+$/iu.test(address)) return null;
  try {
    const url = new URL(address);
    const host = url.hostname;
    const path = decodeURIComponent(url.pathname);
    if (host.length > 253
      || !host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))
      || !/\.[a-z]{2,63}$/u.test(host)
      || /\.(?:localhost|local|localdomain|lan|internal|home|arpa|invalid|onion|test)$/u.test(host)
      || /(?:^|\.)(?:nip\.io|sslip\.io|localtest\.me|lvh\.me)$/u.test(host)
      || /(?:^|\.)(?:objects\.githubusercontent\.com|pipelines\.actions\.githubusercontent\.com)$/u.test(host)
      || /^\/[^/]+\/[^/]+\/actions\/(?:runs|artifacts)\//iu.test(path)
      || /%2f/iu.test(url.pathname) || url.pathname !== address.slice(address.indexOf("/", 8))
      || path.length <= 1 || /[\p{Cc}\p{Cf}<>\\?#%]/u.test(path)) return null;
    if (host === "github.com") {
      const blob = /^\/([a-z0-9_-]+\/[a-z0-9_.-]+)\/blob\/([0-9a-f]{40})\/(.+)$/iu.exec(url.pathname);
      if (blob) return `https://raw.githubusercontent.com/${blob[1].toLowerCase()}/${blob[2].toLowerCase()}/${blob[3]}`;
      if (/^\/[^/]+\/[^/]+\/(?:blob|raw)\//iu.test(path)) return null;
    }
    if (host === "raw.githubusercontent.com") {
      const file = /^\/([a-z0-9_-]+\/[a-z0-9_.-]+\/[0-9a-f]{40})\/(.+)$/iu.exec(url.pathname);
      return file && !raw ? `https://raw.githubusercontent.com/${file[1].toLowerCase()}/${file[2]}` : null;
    }
    return raw ? null : url.href;
  } catch {
    return null;
  }
}

function measuredValue(value: string): boolean {
  return value.length <= 32 && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(value);
}

export function evidenceError({ links, measurements }: PullRequestEvidence): string | null {
  if (links.length > MAX_EVIDENCE_ITEMS || measurements.length > MAX_EVIDENCE_ITEMS) {
    return "Include up to eight links and eight measurements.";
  }
  const urls = new Set<string>();
  for (const { url } of links) {
    const canonical = normalizedEvidenceUrl(url);
    if (!canonical) {
      return "Use a permanent public HTTPS link without credentials, query parameters or fragments.";
    }
    if (urls.has(canonical)) return "Each capture link can appear only once.";
    urls.add(canonical);
  }
  const names = new Set<string>();
  for (const { name, unit, before, after } of measurements) {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ()._+/-]{0,79}$/u.test(name.trim())) {
      return "Give each measurement a short, plain-text name.";
    }
    if (!measuredValue(before) || !measuredValue(after)) {
      return "Enter measured numbers for both revisions, using a decimal point if needed.";
    }
    if (!/^[\p{L}%°][\p{L}\p{N} %°./-]{0,23}$/u.test(unit.trim())) {
      return "Include the unit you measured, such as ms, bytes or %.";
    }
    const key = name.trim().toLowerCase();
    if (names.has(key)) return "Give each measurement a distinct name.";
    names.add(key);
  }
  return null;
}

export function pullRequestBody(body: string, evidence?: PullRequestEvidence): string {
  if (!evidence || !(evidence.links.length || evidence.measurements.length)) return body;
  const { source, reviewedSource, links, measurements } = evidence;
  const lines = [`Before \`${source.baseHead}\` · After \`${source.head}\``];
  if (reviewedSource) {
    lines.push("", `Earlier evidence. The current base is \`${reviewedSource.baseHead}\` and the current head is \`${reviewedSource.head}\`.`);
  }
  if (links.length) {
    lines.push("", ...links.map(({ revision, kind, url }) => `- ${revision} ${kind} · <${normalizedEvidenceUrl(url) ?? ""}>`));
  }
  if (measurements.length) {
    lines.push("", "| Measurement | Before | After | Unit |", "| --- | ---: | ---: | --- |",
      ...measurements.map(({ name, before, after, unit }) =>
        "| " + [name.trim(), before, after, unit.trim()].join(" | ") + " |"));
  }
  const block = lines.join("\n");
  if (body.includes(block)) return body;
  const separator = !body || body.endsWith("\n\n") ? "" : body.endsWith("\n") ? "\n" : "\n\n";
  const heading = /(?:^|\n)## Evidence\s*$/iu.test(body) ? "" : "## Evidence\n\n";
  return body + separator + heading + block;
}
