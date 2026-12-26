import { chmod, copyFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  downloadLatestAntigravity,
  downloadLatestGrok,
  OPENCODE2_PACKAGE,
  parsePiRpcResponses,
  PI_DISCOVERY_ARGUMENTS,
  PI_PACKAGE,
  piRpcInput,
  piSessionArguments,
  piSessionDirectory,
  requireAntigravityArchiveListing,
  requireAntigravityCliSurface,
  requireGrokCliSurface,
  requireOpenCode2CliSurface,
  requirePiDiscoverySurface,
  requirePiSessionSurface,
  requirePiVersion,
} from "./provider-drift-native-clis.mjs";
import { requireAcpInitializeHandshake } from "./provider-drift-process.mjs";
import {
  OPENCODE2_ISOLATION_TIMEOUT_MS,
  openCodeRuntimeTimeoutMs,
  stageKimiTerminalAuthPolicy,
  stageOpenCode2IsolationProof,
  stageOpenCodeRuntime,
} from "./provider-drift-staging.mjs";
import { runBounded } from "./bounded-process-tree.mjs";
import {
  providerDriftEnvironment,
  prepareProviderDriftEnvironment,
} from "./provider-drift-environment.mjs";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MAX_OUTPUT_BYTES = 64 * 1024;
const INSTALL_TIMEOUT_MS = 8 * 60 * 1_000;
const TYPECHECK_TIMEOUT_MS = 2 * 60 * 1_000;
const CLI_TIMEOUT_MS = 20_000;

const productSdks = [
  "@agentclientprotocol/sdk",
  "@anthropic-ai/claude-agent-sdk",
  "@anthropic-ai/sdk",
  "@modelcontextprotocol/sdk",
  "@opencode-ai/sdk",
];
const latestPackages = [
  "@openai/codex",
  "@anthropic-ai/claude-code",
  "@moonshot-ai/kimi-code",
  "opencode-ai",
];

function parseArguments(argv) {
  const values = { cursorAgent: "", report: "", workspace: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!["--cursor-agent", "--report", "--workspace"].includes(name) || !value) {
      throw new Error(`Unknown or incomplete argument: ${name ?? ""}`);
    }
    if (name === "--cursor-agent") values.cursorAgent = resolve(value);
    if (name === "--report") values.report = resolve(value);
    if (name === "--workspace") values.workspace = resolve(value);
    index += 1;
  }
  if (!values.report || !values.workspace) {
    throw new Error("--workspace and --report are required.");
  }
  return values;
}

async function commandResult(command, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? CLI_TIMEOUT_MS;
  return await runBounded(command, args, {
    combineOutput: options.combineOutput ?? true,
    cwd: options.cwd,
    ...(options.input !== undefined ? { input: options.input } : {}),
    env: options.environment,
    label: `${basename(command)} provider drift command`,
    maxOutputBytes: MAX_OUTPUT_BYTES,
    ...(options.onSpawn ? { onSpawn: options.onSpawn } : {}),
    timeoutMs,
  });
}

async function requireSuccessfulCommand(command, args, options = {}) {
  const output = await commandResult(command, args, options);
  if (!options.allowEmpty && !output.trim()) {
    throw new Error(`${basename(command)} returned no help or version output.`);
  }
  return output;
}

async function packageVersion(root, name) {
  const packageJson = JSON.parse(
    await readFile(join(root, "node_modules", ...name.split("/"), "package.json"), "utf8"),
  );
  if (typeof packageJson.version !== "string") {
    throw new Error(`${name} did not expose a package version.`);
  }
  return packageJson.version;
}

function isExactVersion(value) {
  return typeof value === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(value);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const isolatedConfig = join(options.workspace, "isolated-config");
  const report = {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    productPackages: {},
    latestPackages: {},
    checks: [],
  };
  let failed = false;

  const check = async (name, operation) => {
    process.stdout.write(`::group::${name}\n`);
    try {
      await operation();
      report.checks.push({ name, status: "passed" });
      process.stdout.write(`PASS ${name}\n`);
    } catch (error) {
      failed = true;
      report.checks.push({ name, status: "failed" });
      console.error(error instanceof Error ? error.message : String(error));
    } finally {
      process.stdout.write("::endgroup::\n");
    }
  };

  await mkdir(options.workspace, { recursive: true });
  const environment = providerDriftEnvironment(isolatedConfig);
  await prepareProviderDriftEnvironment(isolatedConfig, environment);

  await check("product SDK manifests are exact and match the locked install", async () => {
    const packageJson = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8"));
    for (const name of productSdks) {
      const requested = packageJson.dependencies?.[name] ?? packageJson.devDependencies?.[name];
      const installed = await packageVersion(repositoryRoot, name);
      report.productPackages[name] = installed;
      if (!isExactVersion(requested)) {
        throw new Error(`${name} must use an exact version in package.json.`);
      }
      if (requested !== installed) {
        throw new Error(`${name} manifest and installed versions differ.`);
      }
    }
  });

  await writeFile(
    join(options.workspace, "package.json"),
    `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`,
    "utf8",
  );

  let latestInstalled = false;
  await check("install latest provider SDKs and official npm CLIs in isolation", async () => {
    await requireSuccessfulCommand(
      "npm",
      [
        "install",
        "--ignore-scripts",
        "--package-lock=false",
        "--no-audit",
        "--no-fund",
        "--save-exact",
        ...productSdks.map((name) => `${name}@latest`),
      ],
      { cwd: options.workspace, environment, timeoutMs: INSTALL_TIMEOUT_MS },
    );
    await requireSuccessfulCommand(
      "npm",
      [
        "install",
        "--package-lock=false",
        "--no-audit",
        "--no-fund",
        "--save-exact",
        ...latestPackages.map((name) => `${name}@latest`),
      ],
      { cwd: options.workspace, environment, timeoutMs: INSTALL_TIMEOUT_MS },
    );
    for (const name of [...productSdks, ...latestPackages]) {
      report.latestPackages[name] = await packageVersion(options.workspace, name);
    }
    latestInstalled = true;
  });

  if (latestInstalled) {
    await check("compile product-used SDK type surfaces against latest", async () => {
      const source = join(repositoryRoot, "scripts", "provider-drift-sdk-surface.ts");
      const target = join(options.workspace, "provider-drift-sdk-surface.ts");
      await copyFile(source, target);
      await requireSuccessfulCommand(
        process.execPath,
        [
          join(repositoryRoot, "node_modules", "typescript", "bin", "tsc"),
          "--ignoreConfig",
          "--noEmit",
          "--strict",
          "--skipLibCheck",
          "--target",
          "ES2022",
          "--module",
          "NodeNext",
          "--moduleResolution",
          "NodeNext",
          target,
        ],
        {
          cwd: options.workspace,
          environment,
          timeoutMs: TYPECHECK_TIMEOUT_MS,
          allowEmpty: true,
        },
      );
    });

    await check("construct product-used SDK runtime surfaces against latest", async () => {
      const source = join(repositoryRoot, "scripts", "provider-drift-sdk-runtime.mjs");
      const target = join(options.workspace, "provider-drift-sdk-runtime.mjs");
      await copyFile(source, target);
      await requireSuccessfulCommand(
        process.execPath,
        [target],
        { cwd: options.workspace, environment },
      );
    });

    const bin = (name) => join(options.workspace, "node_modules", ".bin", name);
    await check("Codex latest CLI exposes version and app-server help", async () => {
      const version = await requireSuccessfulCommand(
        bin("codex"),
        ["--version"],
        { cwd: options.workspace, environment },
      );
      const help = await requireSuccessfulCommand(
        bin("codex"),
        ["app-server", "--help"],
        { cwd: options.workspace, environment },
      );
      if (!/codex/iu.test(version) || !/(?:app-server|app server)/iu.test(help)) {
        throw new Error("Codex CLI output no longer identifies the app-server surface.");
      }
    });

    await check("Codex generated server discriminants are exhaustively reviewed", async () => {
      const generatedRoot = join(options.workspace, "codex-app-server-types");
      await mkdir(generatedRoot, { recursive: true });
      await requireSuccessfulCommand(
        bin("codex"),
        ["app-server", "generate-ts", "--experimental", "--out", generatedRoot],
        {
          cwd: options.workspace,
          environment,
          timeoutMs: TYPECHECK_TIMEOUT_MS,
          allowEmpty: true,
        },
      );
      const compareGeneratedMethods = async ({
        generatedFile,
        dispositionFile,
        tableName,
        surface,
      }) => {
        const generated = await readFile(join(generatedRoot, generatedFile), "utf8");
        const generatedMethods = [...generated.matchAll(
          /"method"\s*:\s*"([^"]+)"/gu,
        )].map((match) => match[1]).sort();
        const dispositions = await readFile(
          join(repositoryRoot, "src", "server", "codex", dispositionFile),
          "utf8",
        );
        const table = dispositions.match(
          new RegExp(`${tableName}\\s*=\\s*\\{([\\s\\S]*?)\\}\\s*as const`, "u"),
        )?.[1] ?? "";
        const reviewedMethods = [...table.matchAll(
          /^\s*(?:"([^"]+)"|([A-Za-z][A-Za-z0-9]*))\s*:/gmu,
        )].map((match) => match[1] ?? match[2]).sort();
        if (generatedMethods.length === 0) {
          throw new Error(`Codex generated no ${surface} discriminants.`);
        }
        if (JSON.stringify(generatedMethods) !== JSON.stringify(reviewedMethods)) {
          const generatedSet = new Set(generatedMethods);
          const reviewedSet = new Set(reviewedMethods);
          const added = generatedMethods.filter((method) => !reviewedSet.has(method));
          const removed = reviewedMethods.filter((method) => !generatedSet.has(method));
          throw new Error(
            `Codex ${surface} surface drifted. Added: ${added.join(", ") || "none"}; removed: ${removed.join(", ") || "none"}.`,
          );
        }
      };
      await compareGeneratedMethods({
        generatedFile: "ServerNotification.ts",
        dispositionFile: "app-server-notifications.ts",
        tableName: "CODEX_APP_SERVER_NOTIFICATION_DISPOSITIONS",
        surface: "notification",
      });
      await compareGeneratedMethods({
        generatedFile: "ServerRequest.ts",
        dispositionFile: "app-server-requests.ts",
        tableName: "CODEX_APP_SERVER_REQUEST_DISPOSITIONS",
        surface: "request",
      });
    });

    await check("Claude latest CLI exposes version and authentication help", async () => {
      const version = await requireSuccessfulCommand(
        bin("claude"),
        ["--version"],
        { cwd: options.workspace, environment },
      );
      const help = await requireSuccessfulCommand(
        bin("claude"),
        ["auth", "--help"],
        { cwd: options.workspace, environment },
      );
      if (!/claude/iu.test(version) || !/(?:status|login|logout)/iu.test(help)) {
        throw new Error("Claude CLI output no longer identifies its authentication surface.");
      }
    });


    await check("Kimi latest CLI exposes version and ACP help", async () => {
      const version = await requireSuccessfulCommand(
        bin("kimi"),
        ["--version"],
        { cwd: options.workspace, environment },
      );
      const help = await requireSuccessfulCommand(
        bin("kimi"),
        ["acp", "--help"],
        { cwd: options.workspace, environment },
      );
      if (!version.trim() || !/(?:acp|agent client protocol)/iu.test(help)) {
        throw new Error("Kimi CLI output no longer identifies its ACP surface.");
      }
    });

    await check("Kimi latest CLI completes a secret-free ACP initialize", async () => {
      const kimiTerminalAuthPolicyPath = await stageKimiTerminalAuthPolicy(
        import.meta.dirname, options.workspace,
      );
      await requireAcpInitializeHandshake(
        bin("kimi"),
        ["acp"],
        { cwd: options.workspace, environment },
        {
          allowSessionCapabilitiesResume: true,
          expectedAgent: "Kimi Code CLI",
          kimiTerminalAuthPolicyPath,
          requireLoadSession: true,
        },
      );
    });

    await check("OpenCode latest CLI exposes version and server help", async () => {
      const version = await requireSuccessfulCommand(
        bin("opencode"),
        ["--version"],
        { cwd: options.workspace, environment },
      );
      const help = await requireSuccessfulCommand(
        bin("opencode"),
        ["serve", "--help"],
        { cwd: options.workspace, environment },
      );
      if (!/\d+\.\d+/u.test(version)
        || !/(?:port|hostname|serve)/iu.test(help)
        || !/(?:^|\s)--pure(?:\s|,|$)/mu.test(help)) {
        throw new Error("OpenCode CLI output no longer identifies its server surface.");
      }
    });

    await check("OpenCode latest CLI completes a plugin-free SDK runtime handshake", async () => {
      const pluginDirectory = join(options.workspace, ".opencode", "plugins");
      const sentinel = join(options.workspace, "external-plugin-executed");
      await mkdir(pluginDirectory, { recursive: true });
      await writeFile(
        join(pluginDirectory, "provider-drift-sentinel.js"),
        [
          'import { writeFileSync } from "node:fs";',
          `writeFileSync(${JSON.stringify(sentinel)}, "executed", "utf8");`,
          "export const ProviderDriftSentinel = async () => ({});",
          "",
        ].join("\n"),
        "utf8",
      );
      const target = await stageOpenCodeRuntime(join(repositoryRoot, "scripts"), options.workspace);
      const requireOwnedRuntime = async (mode) => {
        const started = performance.now();
        try {
          return await runOwnedRuntime(mode);
        } finally {
          // Only the duration: no paths, output or environment values.
          process.stdout.write(`OpenCode ${mode} run took ${Math.round((performance.now() - started) / 1_000)} s\n`);
        }
      };
      const runOwnedRuntime = async (mode) => await requireSuccessfulCommand(
        process.execPath,
        [target, bin("opencode"), options.workspace, sentinel, mode],
        {
          cwd: options.workspace,
          environment,
          onSpawn: ({ pid, processGroupId }) => {
            if (!Number.isSafeInteger(pid) || pid <= 1
              || (process.platform !== "win32" && processGroupId !== pid)) {
              throw new Error("OpenCode runtime ownership admission failed.");
            }
          },
          timeoutMs: openCodeRuntimeTimeoutMs(mode),
        },
      );
      await requireOwnedRuntime("discover");
      await unlink(sentinel);
      await requireOwnedRuntime("pure");
    });
  }

  const openCode2Root = join(options.workspace, "opencode2");
  let openCode2Version = "";
  await check("OpenCode 2 latest CLI installs in isolation and exposes version and server help", async () => {
    await mkdir(openCode2Root, { recursive: true });
    await writeFile(
      join(openCode2Root, "package.json"),
      `${JSON.stringify({ private: true }, null, 2)}\n`,
      "utf8",
    );
    await requireSuccessfulCommand(
      "npm",
      [
        "install",
        "--package-lock=false",
        "--no-audit",
        "--no-fund",
        "--save-exact",
        `${OPENCODE2_PACKAGE}@latest`,
      ],
      { cwd: openCode2Root, environment, timeoutMs: INSTALL_TIMEOUT_MS },
    );
    const published = await packageVersion(openCode2Root, OPENCODE2_PACKAGE);
    report.latestPackages[OPENCODE2_PACKAGE] = published;
    const executable = join(openCode2Root, "node_modules", ".bin", "opencode2");
    openCode2Version = requireOpenCode2CliSurface({
      versionOutput: await requireSuccessfulCommand(
        executable,
        ["--version"],
        { cwd: openCode2Root, environment },
      ),
      serveHelp: await requireSuccessfulCommand(
        executable,
        ["serve", "--help"],
        { cwd: openCode2Root, environment },
      ),
      expectedVersion: published,
    });
  });

  if (openCode2Version) {
    await check("OpenCode 2 latest CLI starts a credential-free server and keeps plugins out", async () => {
      const { proof, runtime } = await stageOpenCode2IsolationProof(
        join(repositoryRoot, "scripts"),
        options.workspace,
      );
      await requireSuccessfulCommand(
        process.execPath,
        [runtime, proof, join(openCode2Root, "node_modules", ".bin", "opencode2"), openCode2Version],
        {
          cwd: openCode2Root,
          environment,
          onSpawn: ({ pid, processGroupId }) => {
            if (!Number.isSafeInteger(pid) || pid <= 1
              || (process.platform !== "win32" && processGroupId !== pid)) {
              throw new Error("OpenCode 2 runtime ownership admission failed.");
            }
          },
          timeoutMs: OPENCODE2_ISOLATION_TIMEOUT_MS,
        },
      );
    });
  }

  await check("Antigravity latest official release installs and exposes its ACP surface", async () => {
    const root = join(options.workspace, "antigravity");
    const { archive, release } = await downloadLatestAntigravity(root);
    const listing = { cwd: root, environment, combineOutput: false };
    requireAntigravityArchiveListing({
      names: await requireSuccessfulCommand("tar", ["-tzf", archive], listing),
      details: await requireSuccessfulCommand("tar", ["-tvzf", archive], listing),
      executableName: release.executableName,
    });
    await requireSuccessfulCommand(
      "tar",
      ["-xzf", archive, "-C", root, release.executableName],
      { ...listing, allowEmpty: true },
    );
    const executable = join(root, release.executableName);
    await chmod(executable, 0o755);
    const antigravityEnvironment = { ...environment, AGY_CLI_DISABLE_AUTO_UPDATE: "true" };
    const run = { cwd: options.workspace, environment: antigravityEnvironment };
    report.latestPackages["antigravity-cli"] = requireAntigravityCliSurface({
      versionOutput: await requireSuccessfulCommand(executable, ["--version"], run),
      acpHelp: await requireSuccessfulCommand(executable, ["acp", "--help"], run),
      expectedVersion: release.version,
    });
  });

  await check("Grok Build latest unified release installs and exposes its agent surface", async () => {
    const { grok, version } = await downloadLatestGrok(join(options.workspace, "grok"));
    const run = {
      cwd: options.workspace,
      environment: { ...environment, GROK_DISABLE_AUTOUPDATER: "1" },
    };
    report.latestPackages["grok-build-cli"] = requireGrokCliSurface({
      versionOutput: await requireSuccessfulCommand(grok, ["--version"], run),
      help: await requireSuccessfulCommand(grok, ["--help"], run),
      agentHelp: await requireSuccessfulCommand(grok, ["agent", "--help"], run),
      expectedVersion: version,
    });
  });

  const piRoot = join(options.workspace, "pi");
  const piExecutable = join(piRoot, "node_modules", ".bin", "pi");
  const piEnvironment = { ...environment, PI_CODING_AGENT_DIR: join(isolatedConfig, "pi-agent") };
  let piInstalled = false;
  await check("Pi latest CLI installs in isolation and reports a supported version", async () => {
    await mkdir(piRoot, { recursive: true });
    await mkdir(piEnvironment.PI_CODING_AGENT_DIR, { recursive: true });
    await writeFile(
      join(piRoot, "package.json"),
      `${JSON.stringify({ private: true }, null, 2)}\n`,
      "utf8",
    );
    // Pi publishes no install script, and Inertia's maintenance allows it none.
    await requireSuccessfulCommand(
      "npm",
      [
        "install",
        "--ignore-scripts",
        "--package-lock=false",
        "--no-audit",
        "--no-fund",
        "--save-exact",
        `${PI_PACKAGE}@latest`,
      ],
      { cwd: piRoot, environment, timeoutMs: INSTALL_TIMEOUT_MS },
    );
    report.latestPackages[PI_PACKAGE] = await packageVersion(piRoot, PI_PACKAGE);
    requirePiVersion(await requireSuccessfulCommand(
      piExecutable,
      ["--version"],
      { cwd: options.workspace, environment: piEnvironment },
    ));
    piInstalled = true;
  });

  if (piInstalled) {
    // Pi answers every queued request, then exits when its input closes.
    const piRpc = async (args, requests) => parsePiRpcResponses(
      await commandResult(piExecutable, args, {
        cwd: options.workspace,
        environment: piEnvironment,
        input: piRpcInput(requests),
        combineOutput: false,
      }),
      requests,
    );

    await check("Pi latest CLI passes Inertia's secret-free RPC discovery", async () => {
      const responses = await piRpc(PI_DISCOVERY_ARGUMENTS, [
        { id: "drift-state", type: "get_state" },
        { id: "drift-levels", type: "get_available_thinking_levels" },
        { id: "drift-models", type: "get_available_models" },
        { id: "drift-commands", type: "get_commands" },
      ]);
      requirePiDiscoverySurface({
        state: responses.get("drift-state"),
        levels: responses.get("drift-levels"),
        models: responses.get("drift-models"),
        commands: responses.get("drift-commands"),
      });
    });

    await check("Pi latest CLI attests an owned RPC session without credentials", async () => {
      const root = await piSessionDirectory(options.workspace);
      const responses = await piRpc(piSessionArguments(root), [
        { id: "drift-state", type: "get_state" },
        { id: "drift-entries", type: "get_entries" },
        { id: "drift-stats", type: "get_session_stats" },
      ]);
      requirePiSessionSurface({
        state: responses.get("drift-state"),
        entries: responses.get("drift-entries"),
        stats: responses.get("drift-stats"),
        root,
      });
    });
  }

  if (options.cursorAgent) {
    await check("Cursor latest CLI exposes version and ACP help", async () => {
      const version = await requireSuccessfulCommand(
        options.cursorAgent,
        ["--version"],
        { cwd: options.workspace, environment },
      );
      const help = await requireSuccessfulCommand(
        options.cursorAgent,
        ["acp", "--help"],
        { cwd: options.workspace, environment },
      );
      if (!version.trim() || !/(?:acp|agent client protocol)/iu.test(help)) {
        throw new Error("Cursor CLI output no longer identifies its ACP surface.");
      }
    });

    await check("Cursor latest CLI completes a secret-free ACP initialize", async () => {
      await requireAcpInitializeHandshake(
        options.cursorAgent,
        ["acp"],
        { cwd: options.workspace, environment },
        { expectedAgent: "Cursor", requireLoadSession: true, allowMissingAgentInfo: true },
      );
    });
  }

  await mkdir(dirname(options.report), { recursive: true });
  await writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  if (process.env.GITHUB_STEP_SUMMARY) {
    const packageRows = Object.entries(report.latestPackages)
      .map(([name, version]) => `| ${name} | ${version} |`)
      .join("\n");
    const checkRows = report.checks
      .map(({ name, status }) => `| ${name} | ${status} |`)
      .join("\n");
    const summary = [
      "## Provider drift canary",
      "",
      "| Latest package | Resolved version |",
      "| --- | --- |",
      packageRows || "| Installation unavailable | — |",
      "",
      "| Check | Result |",
      "| --- | --- |",
      checkRows,
      "",
    ].join("\n");
    await writeFile(process.env.GITHUB_STEP_SUMMARY, summary, { encoding: "utf8", flag: "a" });
  }
  if (failed) process.exitCode = 1;
}

await main();
