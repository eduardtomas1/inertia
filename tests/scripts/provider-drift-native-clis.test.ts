import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  ANTIGRAVITY_ACP_FLAGS,
  antigravityVersionFromOutput,
  GROK_AGENT_OPTIONS,
  GROK_GLOBAL_OPTIONS,
  grokUnifiedPlatform,
  parseGrokLatestVersion,
  parsePiRpcResponses,
  parseSha256File,
  PI_DISCOVERY_ARGUMENTS,
  piRpcInput,
  piSessionArguments,
  requireAntigravityArchiveListing,
  requireAntigravityCliSurface,
  requireGrokCliSurface,
  requireOpenCode2CliSurface,
  requirePiDiscoverySurface,
  requirePiSessionSurface,
  requirePiVersion,
  GROK_UNIFIED_FEEDS,
  isOfficialDownloadUrl,
  OPENCODE2_SERVE_OPTIONS,
  OFFICIAL_DOWNLOAD_ORIGINS,
} from "../../scripts/provider-drift-native-clis.mjs";
import { antigravityAcpLaunchArguments } from "../../src/server/provider/antigravity-acp-harness";
import { grokAcpLaunchArguments } from "../../src/server/provider/grok-acp-harness";
import { openCodeServerProcessInvocation } from "../../src/server/provider/opencode-owned-server";
import { piRpcArguments } from "../../src/server/provider/pi-launch";
import { piModels } from "../../src/server/provider/pi-models";
import { piSessionState } from "../../src/server/provider/pi-session";
import { PROVIDER_VERSION_FLOORS } from "../../src/server/provider/provider-version-floors";

// Output shapes captured from the official builds with an isolated HOME and
// no credentials: `agy` 1.5.x for linux/macOS, Grok Build 2.0.15 (unified)
// and Pi 1.9.0. They are trimmed to the lines Inertia depends on.
const ANTIGRAVITY_ACP_HELP = `Usage: agy acp [flags]

Start the Agent Client Protocol (ACP) stdio server

Flags:
  --add-dir                         Add a directory to the workspace (repeatable) (default [])
  --dangerously-skip-permissions    Auto-approve all tool permission requests
  -h                                Show help
  --help                            Show help
  --login                           Log in with Google interactively, then exit (ACP terminal auth)
  --process-per-session             Serve each session from an isolated worker process
  --sandbox                         Run in a sandbox with terminal restrictions enabled
  --stdio                           Use stdio JSON-RPC transport (default)
`;
const GROK_VERSION = "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]\n";
const GROK_HELP = `Grok Build TUI

Usage: grok [OPTIONS] [PROMPT]... [COMMAND]

Options:
      --always-approve
          Auto-approve all tool executions
      --permission-mode <MODE>
          Permission mode

Commands:
  about          Display version, system, and account information
  agent          Run Grok without the interactive UI
  agent-host     Run or inspect the agent-host daemon [aliases: ah]
`;
const GROK_AGENT_HELP = `Run Grok without the interactive UI

Usage: grok agent [OPTIONS] [COMMAND]

Commands:
  stdio     Run the agent over stdio
  headless  Run the agent headlessly over the Grok WebSocket relay
  serve     Run the agent as a WebSocket server

Options:
      --always-approve
          Auto-approve all tool executions
`;
const OPENCODE2_VERSION = "opencode v2.6.7\n";
const OPENCODE2_SERVE_HELP = `DESCRIPTION
  Start the v2 API and web server

USAGE
  opencode serve [flags]

FLAGS
  --hostname string    
  --port integer       
  --cors string        Additional allowed CORS origin (repeat for multiple origins)
  --service            
  --stdio              
`;
const SESSION_ROOT = "/runner/provider-drift/pi-sessions-abc123";
const SESSION_ID = "019b0a37-1f8e-7c6a-9d1e-6f3a2b1c0d9e";
const PI_SESSION_STATE = {
  model: { id: "unknown", provider: "unknown" },
  thinkingLevel: "off",
  isStreaming: false,
  isCompacting: false,
  sessionFile: `${SESSION_ROOT}/2026-12-10T21-22-11-430Z_${SESSION_ID}.jsonl`,
  sessionId: SESSION_ID,
  messageCount: 0,
  pendingMessageCount: 0,
};

describe("Antigravity drift surface", () => {
  it("accepts the published release at or above the security floor with every launch flag", () => {
    expect(antigravityVersionFromOutput("1.5.28\n")).toBe("1.5.28");
    expect(antigravityVersionFromOutput("agy 1.5.28 (abc)\n")).toBe("1.5.28");
    expect(requireAntigravityCliSurface({
      versionOutput: "1.5.28\n", acpHelp: ANTIGRAVITY_ACP_HELP, expectedVersion: "1.5.28",
    })).toBe("1.5.28");
  });

  it("fails when the binary is not the version the manifest published", () => {
    expect(() => requireAntigravityCliSurface({
      versionOutput: "1.5.27\n", acpHelp: ANTIGRAVITY_ACP_HELP, expectedVersion: "1.5.28",
    })).toThrow("not the published 1.5.28");
    expect(() => requireAntigravityCliSurface({
      versionOutput: "Antigravity CLI\n", acpHelp: ANTIGRAVITY_ACP_HELP, expectedVersion: "1.5.28",
    })).toThrow("version none");
  });

  it("fails when the latest release is below Inertia's floor", () => {
    expect(() => requireAntigravityCliSurface({
      versionOutput: "1.5.25\n", acpHelp: ANTIGRAVITY_ACP_HELP, expectedVersion: "1.5.25",
    })).toThrow(`below Inertia's floor ${PROVIDER_VERSION_FLOORS.antigravity.minimumVersion}`);
  });

  it.each(ANTIGRAVITY_ACP_FLAGS)("fails when acp --help drops %s", (flag) => {
    const acpHelp = ANTIGRAVITY_ACP_HELP.split("\n").filter((line) => !line.trim().startsWith(`${flag} `)).join("\n");
    expect(() => requireAntigravityCliSurface({ versionOutput: "1.5.28", acpHelp, expectedVersion: "1.5.28" }))
      .toThrow(flag);
  });

  it("does not take a longer flag for a launch flag", () => {
    const acpHelp = ANTIGRAVITY_ACP_HELP.replace("  --login ", "  --login-hint ");
    expect(() => requireAntigravityCliSurface({ versionOutput: "1.5.28", acpHelp, expectedVersion: "1.5.28" }))
      .toThrow("--login");
  });

  it("fails when acp --help no longer describes an ACP server", () => {
    expect(() => requireAntigravityCliSurface({
      versionOutput: "1.5.28", acpHelp: "Usage: agy chat [flags]\n  --stdio  x\n", expectedVersion: "1.5.28",
    })).toThrow("no longer identifies the ACP server");
  });

  it("accepts only an archive of exactly one regular executable", () => {
    const valid = {
      names: "antigravity\n",
      details: "-rwxr-xr-x  0 root root 262077584 Dec  5 12:32 antigravity\n",
      executableName: "antigravity",
    };
    expect(() => requireAntigravityArchiveListing(valid)).not.toThrow();
    expect(() => requireAntigravityArchiveListing({ ...valid, names: "antigravity\nREADME\n" })).toThrow();
    expect(() => requireAntigravityArchiveListing({ ...valid, names: "bin/antigravity\n" })).toThrow();
    expect(() => requireAntigravityArchiveListing({
      ...valid, details: "lrwxrwxrwx  0 root root 0 Dec  5 12:32 antigravity -> /bin/sh\n",
    })).toThrow();
  });

  it("checks every flag Inertia launches `agy acp` with", () => {
    const launched = new Set<string>();
    for (const interactionMode of ["build", "plan"] as const) {
      for (const access of ["full", "supervised", "auto-edit"] as const) {
        for (const readOnlyProfile of [undefined, "watcher"] as const) {
          for (const arg of antigravityAcpLaunchArguments({ interactionMode, access, readOnlyProfile })) {
            launched.add(arg);
          }
        }
      }
    }
    expect([...launched].filter((arg) => arg.startsWith("--")).sort())
      .toEqual(ANTIGRAVITY_ACP_FLAGS.filter((flag) => flag !== "--login").sort());
    expect(readFileSync("src/server/provider/antigravity-acp-auth.ts", "utf8"))
      .toContain('const ANTIGRAVITY_TERMINAL_LOGIN_ARGS = ["--login"] as const;');
  });
});

describe("Grok Build drift surface", () => {
  it("maps runners to the unified feed's platforms as install.sh does", () => {
    expect(grokUnifiedPlatform("linux", "x64")).toBe("linux-x86_64");
    expect(grokUnifiedPlatform("linux", "arm64")).toBe("linux-aarch64");
    expect(grokUnifiedPlatform("darwin", "arm64")).toBe("macos-aarch64");
    expect(grokUnifiedPlatform("darwin", "x64")).toBe("macos-x86_64");
    expect(grokUnifiedPlatform("win32", "x64")).toBeNull();
    expect(grokUnifiedPlatform("linux", "ia32")).toBeNull();
  });

  it("reads one exact latest version from the feed", () => {
    expect(parseGrokLatestVersion("2.0.15\n")).toBe("2.0.15");
    expect(parseGrokLatestVersion("\r\n2.0.15\r\n")).toBe("2.0.15");
    expect(() => parseGrokLatestVersion("v2.0.15")).toThrow();
    expect(() => parseGrokLatestVersion("2.0")).toThrow();
    expect(() => parseGrokLatestVersion("<html>")).toThrow();
  });

  it("reads the object's SHA-256 and refuses a digest for another object", () => {
    const digest = "20ffe0ce67642d8e24092ec0e63d7ae0c3108c8aaf804f929066a63f583cf7cf";
    const object = "agent-host-2.0.15-linux-x86_64";
    expect(parseSha256File(`${digest}  ${object}\n`, object)).toBe(digest);
    expect(parseSha256File(`${digest.toUpperCase()}\n`, object)).toBe(digest);
    expect(() => parseSha256File(`${digest}  agent-host-2.0.15-macos-aarch64\n`, object)).toThrow();
    expect(() => parseSha256File("not a digest\n", object)).toThrow();
    expect(() => parseSha256File(`${digest.slice(1)}  ${object}\n`, object)).toThrow();
  });

  it("accepts the unified build's version and help", () => {
    expect(requireGrokCliSurface({
      versionOutput: GROK_VERSION, help: GROK_HELP, agentHelp: GROK_AGENT_HELP, expectedVersion: "2.0.15",
    })).toBe("2.0.15");
  });

  it.each([
    ["the binary is another version", { versionOutput: "grok 2.0.14 (abc) [unified]\n" }, "not the published 2.0.15"],
    ["the version names no grok", { versionOutput: "agent-host 2.0.15\n" }, "version none"],
    ["help loses the usage line", { help: GROK_HELP.replace("Usage: grok", "Usage: agent-host") }, "usage line"],
    ["help loses the agent command", { help: GROK_HELP.replace("  agent          Run", "  agents         Run") }, "`agent` command"],
    ["help loses --permission-mode", { help: GROK_HELP.replace("--permission-mode <MODE>", "--mode <MODE>") }, "--permission-mode"],
    ["agent help loses stdio", { agentHelp: GROK_AGENT_HELP.replace("  stdio     Run", "  acp       Run") }, "`stdio` command"],
    ["agent help loses --always-approve", { agentHelp: GROK_AGENT_HELP.replace("--always-approve", "--yolo") }, "--always-approve"],
  ])("fails when %s", (_label, change, message) => {
    expect(() => requireGrokCliSurface({
      versionOutput: GROK_VERSION, help: GROK_HELP, agentHelp: GROK_AGENT_HELP, expectedVersion: "2.0.15", ...change,
    })).toThrow(message);
  });

  it("checks every option Inertia launches Grok with", () => {
    const before = new Set<string>();
    const after = new Set<string>();
    for (const interactionMode of ["build", "plan"] as const) {
      for (const access of ["full", "supervised", "auto-edit"] as const) {
        for (const readOnlyProfile of [undefined, "watcher"] as const) {
          const args = grokAcpLaunchArguments({ interactionMode, access, readOnlyProfile });
          const agent = args.indexOf("agent");
          expect(args.at(-1)).toBe("stdio");
          args.slice(0, agent).filter((arg) => arg.startsWith("--")).forEach((arg) => before.add(arg));
          args.slice(agent + 1).filter((arg) => arg.startsWith("--")).forEach((arg) => after.add(arg));
        }
      }
    }
    expect([...before].sort()).toEqual([...GROK_GLOBAL_OPTIONS].sort());
    expect([...after].sort()).toEqual([...GROK_AGENT_OPTIONS].sort());
  });
});

describe("OpenCode 2 drift surface", () => {
  it("accepts the published OpenCode 2 release with its server options", () => {
    expect(requireOpenCode2CliSurface({
      versionOutput: OPENCODE2_VERSION, serveHelp: OPENCODE2_SERVE_HELP, expectedVersion: "2.6.7",
    })).toBe("2.6.7");
  });

  it.each([
    ["the binary is another version", { expectedVersion: "2.6.8" }, "not the published 2.6.8"],
    ["the version names no opencode", { versionOutput: "v2.6.7\n" }, "version none"],
    ["the release is not OpenCode 2", { versionOutput: "opencode v3.0.0\n", expectedVersion: "3.0.0" }, "speaks to OpenCode 2"],
    ["serve help loses --hostname", { serveHelp: OPENCODE2_SERVE_HELP.replace("--hostname string", "--host string") }, "--hostname"],
    ["serve help loses --port", { serveHelp: OPENCODE2_SERVE_HELP.replace("--port integer", "--listen integer") }, "--port"],
  ])("fails when %s", (_label, change, message) => {
    expect(() => requireOpenCode2CliSurface({
      versionOutput: OPENCODE2_VERSION, serveHelp: OPENCODE2_SERVE_HELP, expectedVersion: "2.6.7", ...change,
    })).toThrow(message);
  });

  it("checks every option Inertia starts the OpenCode 2 server with", () => {
    const { args } = openCodeServerProcessInvocation("opencode", {}, "linux", false);
    expect(args[0]).toBe("serve");
    expect(args.slice(1).map((argument) => argument.split("=")[0])).toEqual([...OPENCODE2_SERVE_OPTIONS]);
  });
});

describe("Pi drift surface", () => {
  it("accepts only Pi 1.x, as discovery does", () => {
    expect(requirePiVersion("1.9.0\n")).toBe("1.9.0");
    expect(() => requirePiVersion("2.0.0\n")).toThrow("Inertia supports Pi 1.x");
    expect(() => requirePiVersion("")).toThrow();
  });

  it("probes with exactly the arguments discovery and a fresh run use", () => {
    expect(readFileSync("src/server/provider/pi-discovery.ts", "utf8"))
      .toContain(`args: ${JSON.stringify([...PI_DISCOVERY_ARGUMENTS]).replaceAll(",", ", ")},`);
    expect(piSessionArguments(SESSION_ROOT)).toEqual(
      piRpcArguments({ executable: "pi", args: [], sessionDirectory: SESSION_ROOT }, {}),
    );
  });

  it("writes one JSON request per line", () => {
    expect(piRpcInput([{ id: "a", type: "get_state" }, { id: "b", type: "get_commands" }]))
      .toBe('{"id":"a","type":"get_state"}\n{"id":"b","type":"get_commands"}\n');
  });

  const requests = [{ id: "s", type: "get_state" }, { id: "m", type: "get_available_models" }];
  const response = (id: string, command: string, data: unknown, success = true) =>
    JSON.stringify({ id, type: "response", command, success, data });

  it("correlates responses by id and command and ignores events", () => {
    const stdout = [
      JSON.stringify({ type: "agent_start" }),
      response("m", "get_available_models", { models: [] }),
      response("s", "get_state", PI_SESSION_STATE),
      "",
    ].join("\n");
    const responses = parsePiRpcResponses(stdout, requests);
    expect(responses.get("s")).toEqual(PI_SESSION_STATE);
    expect(responses.get("m")).toEqual({ models: [] });
  });

  it.each([
    ["a line is not JSON", "Warning: No models available.\n", "malformed JSON"],
    ["a record has no type", `${JSON.stringify({ id: "s" })}\n`, "malformed RPC record"],
    ["a response names another command", `${response("s", "get_commands", {})}\n`, "uncorrelated"],
    ["a response repeats", `${response("s", "get_state", {})}\n${response("s", "get_state", {})}\n`, "uncorrelated"],
    ["a request fails", `${response("s", "get_state", {}, false)}\n`, "Pi rejected get_state"],
    ["a request is unanswered", `${response("s", "get_state", {})}\n`, "did not answer get_available_models"],
  ])("fails when %s", (_label, stdout, message) => {
    expect(() => parsePiRpcResponses(stdout, requests)).toThrow(message);
  });

  const discovery = {
    state: { isStreaming: false, isCompacting: false },
    levels: { levels: ["off"] },
    models: { models: [] },
    commands: { commands: [] },
  };

  it("accepts what secret-free discovery reads", () => {
    expect(() => requirePiDiscoverySurface(discovery)).not.toThrow();
  });

  it.each([
    ["Pi is streaming", { state: { isStreaming: true, isCompacting: false } }],
    ["levels are missing", { levels: {} }],
    ["models are not a list", { models: { models: {} } }],
    ["commands are missing", { commands: null }],
  ])("fails when %s", (_label, change) => {
    expect(() => requirePiDiscoverySurface({ ...discovery, ...change })).toThrow();
  });

  it("agrees with the product model catalog on its list shape", () => {
    for (const models of [{ models: [] }, { models: {} }, {}, { models: Array.from({ length: 2_001 }) }]) {
      const product = (() => {
        try { piModels(models); return true; } catch { return false; }
      })();
      const canary = (() => {
        try { requirePiDiscoverySurface({ ...discovery, models }); return true; } catch { return false; }
      })();
      expect(canary, JSON.stringify(models).slice(0, 40)).toBe(product);
    }
  });

  const session = {
    state: PI_SESSION_STATE,
    entries: { entries: [{ type: "thinking_level_change", id: "35b6ac57", parentId: null }], leafId: "35b6ac57" },
    stats: { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    root: SESSION_ROOT,
  };

  it("accepts a fresh session that Pi attests in the session directory", () => {
    expect(requirePiSessionSurface(session)).toBe(SESSION_ID);
    expect(requirePiSessionSurface({ ...session, entries: { entries: [], leafId: null } })).toBe(SESSION_ID);
  });

  it.each([
    ["entries are missing", { entries: { leafId: null } }],
    ["the leaf is not an id", { entries: { entries: [], leafId: 4 } }],
    ["usage has no tokens", { stats: { cost: 0 } }],
  ])("fails when %s", (_label, change) => {
    expect(() => requirePiSessionSurface({ ...session, ...change })).toThrow();
  });

  it.each([
    ["the attested session", PI_SESSION_STATE],
    ["a file outside the session directory", { ...PI_SESSION_STATE, sessionFile: `/elsewhere/x_${SESSION_ID}.jsonl` }],
    ["a relative file", { ...PI_SESSION_STATE, sessionFile: `x_${SESSION_ID}.jsonl` }],
    ["a file for another session", { ...PI_SESSION_STATE, sessionFile: `${SESSION_ROOT}/x_other.jsonl` }],
    ["an unsafe session id", { ...PI_SESSION_STATE, sessionId: "../x", sessionFile: `${SESSION_ROOT}/x_../x.jsonl` }],
    ["no streaming flag", { ...PI_SESSION_STATE, isStreaming: undefined }],
    ["a negative queue", { ...PI_SESSION_STATE, pendingMessageCount: -1 }],
    ["a fractional queue", { ...PI_SESSION_STATE, pendingMessageCount: 0.5 }],
  ])("agrees with the product's session attestation for %s", (_label, state) => {
    const product = (() => {
      try { piSessionState(state, SESSION_ROOT); return true; } catch { return false; }
    })();
    const canary = (() => {
      try { requirePiSessionSurface({ ...session, state }); return true; } catch { return false; }
    })();
    expect(canary).toBe(product);
  });
});

describe("mirrored discovery checks", () => {
  // Discovery keeps these private, so the canary mirrors them; a change here
  // must change scripts/provider-drift-native-clis.mjs too.
  const discovery = readFileSync("src/server/provider/discovery.ts", "utf8");
  const canary = readFileSync("scripts/provider-drift-native-clis.mjs", "utf8");

  it.each([
    "/^(?:(?:agy|antigravity)\\s+)?(v?\\d+\\.\\d+(?:\\.\\d+)?(?:[-+][0-9A-Za-z.-]+)?)(?:\\s.*)?$/mu",
    "/(?:agent client protocol|\\bacp\\b)/iu",
    "/^Usage:\\s+grok\\b/imu",
    "/^[ \\t]+agent[ \\t]{2,}\\S/mu",
  ])("discovery and the canary both use %s", (literal) => {
    expect(discovery).toContain(literal);
    expect(canary).toContain(literal);
  });
});

describe("canary download origins", () => {
  it("accepts only the official feeds, release storage and manifest service", () => {
    expect(isOfficialDownloadUrl("https://x.ai/cli/unified/latest")).toBe(true);
    expect(isOfficialDownloadUrl(
      "https://storage.googleapis.com/grok-build-public-artifacts/cli/unified/latest",
    )).toBe(true);
    expect(isOfficialDownloadUrl(
      "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.28-linux-x64.tar.gz",
    )).toBe(true);
    expect(isOfficialDownloadUrl(
      "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/x.json",
    )).toBe(true);
    for (const refused of [
      "http://x.ai/cli/unified/latest",
      "https://x.ai.example.com/cli/unified/latest",
      "https://evil.example/storage.googleapis.com/a",
      "https://storage.googleapis.com:8443/a",
      "https://storage.googleapis.com/someone-elses-bucket/agent-host-2.0.15-linux-x86_64.gz",
      "https://storage.googleapis.com/antigravity-public-evil/cli.tar.gz",
      "https://storage.googleapis.com/",
      "https://user@evil.example/a",
      "not a url",
      "",
    ]) {
      expect(isOfficialDownloadUrl(refused), refused).toBe(false);
    }
  });

  it("covers every Grok feed and the product's Antigravity hosts", () => {
    for (const feed of GROK_UNIFIED_FEEDS) expect(isOfficialDownloadUrl(`${feed}/latest`)).toBe(true);
    const release = readFileSync("src/server/provider/antigravity-cli-release.ts", "utf8");
    const hosts = [...release.matchAll(/"(https:\/\/[^"/]+)\//gu)].map((match) => match[1]);
    expect(hosts.length).toBeGreaterThan(0);
    for (const host of hosts) expect(OFFICIAL_DOWNLOAD_ORIGINS).toContain(host);
  });
});
