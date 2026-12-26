export const GROK_UNIFIED_FEEDS: readonly string[];
export const PI_PACKAGE: string;
export const OFFICIAL_DOWNLOAD_ORIGINS: readonly string[];
export function isOfficialDownloadUrl(value: string): boolean;
export const ANTIGRAVITY_ACP_FLAGS: readonly string[];
export const GROK_GLOBAL_OPTIONS: readonly string[];
export const GROK_AGENT_OPTIONS: readonly string[];
export const PI_DISCOVERY_ARGUMENTS: readonly string[];

export function antigravityVersionFromOutput(output: string): string | undefined;
export function requireAntigravityCliSurface(options: {
  versionOutput: string;
  acpHelp: string;
  expectedVersion: string;
}): string;
export function requireAntigravityArchiveListing(options: {
  names: string;
  details: string;
  executableName: string;
}): void;

export function grokUnifiedPlatform(platform: NodeJS.Platform, arch: string): string | null;
export function parseGrokLatestVersion(text: string): string;
export function parseSha256File(text: string, objectName: string): string;
export function requireGrokCliSurface(options: {
  versionOutput: string;
  help: string;
  agentHelp: string;
  expectedVersion: string;
}): string;

export interface PiRpcRequest {
  id: string;
  type: string;
}
export const OPENCODE2_PACKAGE: string;
export const OPENCODE2_SERVE_OPTIONS: readonly string[];
export function requireOpenCode2CliSurface(options: {
  versionOutput: string;
  serveHelp: string;
  expectedVersion: string;
}): string;

export function requirePiVersion(output: string): string;
export function piSessionArguments(sessionDirectory: string): string[];
export function piRpcInput(requests: readonly PiRpcRequest[]): string;
export function parsePiRpcResponses(stdout: string, requests: readonly PiRpcRequest[]): Map<string, unknown>;
export function requirePiDiscoverySurface(options: {
  state: unknown;
  levels: unknown;
  models: unknown;
  commands: unknown;
}): void;
export function requirePiSessionSurface(options: {
  state: unknown;
  entries: unknown;
  stats: unknown;
  root: string;
}): string;

export function downloadVerified(options: {
  url: string;
  destination: string;
  algorithm: "sha256" | "sha512";
  expectedDigest: string;
  maxBytes: number;
  gunzip?: boolean;
}): Promise<void>;
export function downloadLatestAntigravity(
  root: string,
  platform?: NodeJS.Platform,
  arch?: string,
): Promise<{
  archive: string;
  release: { version: string; url: string; sha512: string; executableName: string; format: "tar.gz" | "executable" };
}>;
export function downloadLatestGrok(
  root: string,
  platform?: NodeJS.Platform,
  arch?: string,
): Promise<{ grok: string; version: string }>;
export function piSessionDirectory(parent: string): Promise<string>;
