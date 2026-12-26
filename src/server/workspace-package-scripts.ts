import { lstat } from "node:fs/promises";
import { resolve } from "node:path";

import {
  readSecureFile,
  WorkspaceError,
  workspaceRoot,
} from "./workspace";

const PACKAGE_JSON_BYTES = 256 * 1024;

type PackageManager = "npm" | "pnpm" | "yarn" | "bun" | "unknown";

interface PackageScript {
  name: string;
  command: string;
}

interface PackageScripts {
  packageJsonPath: string;
  packageManager: PackageManager;
  scripts: PackageScript[];
  scriptMap: Readonly<Record<string, string>>;
}

interface PreviewScript extends PackageScript {
  confidence: "high" | "medium" | "low";
  reason: string;
}

async function detectPackageManager(root: string): Promise<PackageManager> {
  const candidates: Array<[string, PackageManager]> = [
    ["bun.lock", "bun"],
    ["bun.lockb", "bun"],
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["package-lock.json", "npm"],
    ["npm-shrinkwrap.json", "npm"],
  ];
  for (const [file, manager] of candidates) {
    try {
      const info = await lstat(resolve(root, file));
      if (info.isFile() && !info.isSymbolicLink()) return manager;
    } catch {
      // A missing lockfile simply means this package manager is not detected.
    }
  }
  return "unknown";
}

function scriptRecord(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const scripts: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [name, command] of Object.entries(value).slice(0, 200)) {
    if (
      typeof command === "string" &&
      name.length > 0 &&
      name.length <= 200 &&
      command.length > 0 &&
      command.length <= 20_000 &&
      !/[\0\r\n]/u.test(name)
    ) {
      scripts[name] = command;
    }
  }
  return scripts;
}

export async function discoverPackageScripts(workspacePath: string): Promise<PackageScripts> {
  const root = await workspaceRoot(workspacePath);
  let file: Awaited<ReturnType<typeof readSecureFile>>;
  try {
    file = await readSecureFile(root, "package.json", PACKAGE_JSON_BYTES);
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === "not-found") {
      throw new WorkspaceError("not-found", "No package.json was found at the workspace root.");
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(file.content) as unknown;
  } catch {
    throw new WorkspaceError("invalid-package", "The workspace package.json is not valid JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new WorkspaceError("invalid-package", "The workspace package.json must contain a JSON object.");
  }
  const scripts = scriptRecord((value as { scripts?: unknown }).scripts);
  return {
    packageJsonPath: file.path,
    packageManager: await detectPackageManager(root),
    scripts: Object.entries(scripts).map(([name, command]) => ({ name, command })),
    scriptMap: Object.freeze({ ...scripts }),
  };
}

function previewScore(script: PackageScript): { score: number; reason: string } | null {
  const name = script.name.toLocaleLowerCase();
  const command = script.command.toLocaleLowerCase();
  if (/^(pre|post)(dev|start|serve|preview)$/u.test(name)) return null;
  if (/(^|:)(test|lint|typecheck|check|build|format|deploy|release|e2e)(:|$)/u.test(name)) return null;

  const commandLooksLikePreview =
    /(^|\s)(vite|next dev|next start|astro dev|astro preview|nuxt dev|nuxt preview|react-scripts start|webpack serve|parcel|remix dev|gatsby develop|ng serve|http-server|live-server|serve)(\s|$)/u.test(
      command,
    );
  if (name === "dev") return { score: commandLooksLikePreview ? 100 : 85, reason: "The conventional local development script." };
  if (name === "preview") return { score: commandLooksLikePreview ? 95 : 80, reason: "The conventional local preview script." };
  if (name === "start") return { score: commandLooksLikePreview ? 90 : 65, reason: "A conventional application start script." };
  if (name === "serve") return { score: commandLooksLikePreview ? 88 : 60, reason: "A conventional local serving script." };
  if (/^(dev|preview|serve|start)(:|-)/u.test(name)) {
    return { score: commandLooksLikePreview ? 82 : 55, reason: "A named development or preview variant." };
  }
  if (commandLooksLikePreview) return { score: 70, reason: "The command invokes a recognized local web server." };
  return null;
}

export function identifyPreviewScripts(
  scripts: Readonly<Record<string, string>> | readonly PackageScript[],
): PreviewScript[] {
  const entries: PackageScript[] = [];
  if (Array.isArray(scripts)) {
    entries.push(...scripts.slice(0, 200));
  } else {
    const scriptRecord = scripts as Readonly<Record<string, string>>;
    for (const name in scriptRecord) {
      if (entries.length >= 200) break;
      if (Object.hasOwn(scriptRecord, name)) entries.push({ name, command: scriptRecord[name] });
    }
  }
  return entries
    .filter(
      (script) =>
        typeof script.name === "string" &&
        typeof script.command === "string" &&
        script.name.length > 0 &&
        script.name.length <= 200 &&
        script.command.length > 0 &&
        script.command.length <= 20_000 &&
        !/[\0\r\n]/u.test(script.name),
    )
    .map((script) => ({ script, match: previewScore(script) }))
    .filter((item): item is { script: PackageScript; match: { score: number; reason: string } } => item.match !== null)
    .sort((left, right) => right.match.score - left.match.score || left.script.name.localeCompare(right.script.name, "en"))
    .slice(0, 12)
    .map(({ script, match }) => ({
      ...script,
      confidence: match.score >= 85 ? "high" : match.score >= 65 ? "medium" : "low",
      reason: match.reason,
    }));
}
