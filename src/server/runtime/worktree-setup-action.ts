import { createHash } from "node:crypto";
import { realpath, realpathSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";

import { isInsideOrEqual } from "../../node/path-containment";
import type { Project } from "../../shared/contracts";
import type { ProjectPreferences } from "../../shared/project-preferences";
import type { WorktreeSetupApproval } from "../../shared/worktree-setup";
import { environmentValue, executableCandidates, MULTIPLEXING_SHIMS, providerEnvironment } from "../environment";
import { RuntimeRequestError } from "../runtime-errors";

type SavedAction = ProjectPreferences["actions"][number];
const nativePath = promisify(realpath.native);

export interface SetupInvocation {
  approval: WorktreeSetupApproval;
  environment: NodeJS.ProcessEnv;
}

function allowedPath(path: string, excluded: readonly string[]): boolean {
  return isAbsolute(path)
    && (process.platform !== "win32" || /^[a-z]:[\\/]/iu.test(path))
    && !path.includes(delimiter) && !/[\0\r\n]/u.test(path)
    && !excluded.some((root) => isInsideOrEqual(root, path));
}

function invalidExecutable(): RuntimeRequestError {
  return new RuntimeRequestError("Choose an installed executable outside the repository and Inertia’s data folder.");
}

async function excludedRoots(roots: string[]): Promise<string[]> {
  if (!roots.every(isAbsolute)) throw invalidExecutable();
  try {
    const canonical = await Promise.all(roots.map((root) => nativePath(root)));
    return [...new Set([...roots, ...canonical])];
  } catch {
    throw new RuntimeRequestError("Inertia could not verify the repository, Git directory and data folder for setup.");
  }
}

export function setupDigest(
  project: Project,
  action: SavedAction,
  executable: string,
  includeAgents: boolean,
): string {
  const file = statSync(executable, { bigint: true });
  if (!file.isFile() || relative(realpathSync.native(executable), executable) !== "") throw invalidExecutable();
  return createHash("sha256").update(JSON.stringify([
    "worktree-setup-v1", project.id, project.repositoryIdentity, project.repositoryRoot, project.normalizedPath,
    action.id, action.name, action.executable, action.args, includeAgents, executable,
    file.dev.toString(), file.ino.toString(), file.ctimeNs.toString(), file.mtimeNs.toString(), file.size.toString(),
  ])).digest("hex");
}

export async function resolveSetupAction(
  project: Project,
  dataDirectory: string,
  actionId: string,
  includeAgents: boolean,
): Promise<SetupInvocation> {
  const action = project.preferences?.actions.find(({ id }) => id === actionId);
  if (!action || project.workspaceKind === "scratch" || !project.repositoryRoot
    || !project.repositoryIdentity?.startsWith("git:") || project.status !== "ready") {
    throw new RuntimeRequestError("Select an existing project action in a Git project.");
  }
  if (Buffer.byteLength(JSON.stringify([action.executable, ...action.args])) > 24 * 1024) {
    throw new RuntimeRequestError("The setup command exceeds the 24 KB limit.");
  }
  const excluded = await excludedRoots([project.repositoryRoot, project.repositoryIdentity.slice(4), dataDirectory]);
  if (isAbsolute(action.executable)
    ? !allowedPath(resolve(action.executable), excluded)
    : !/^[a-z0-9_][a-z0-9_.+-]*$/iu.test(action.executable)) {
    throw invalidExecutable();
  }
  const source = await providerEnvironment();
  const directories = [...new Set(source.pathEntries.filter((path) => allowedPath(path, excluded)))];
  const canonical = await Promise.all(directories.slice(0, 256).map((path) => nativePath(path).catch(() => "")));
  const pathEntries = [...new Set(canonical.filter((path) => allowedPath(path, excluded)))];
  const environment: NodeJS.ProcessEnv = { PATH: pathEntries.join(delimiter) };
  for (const key of ["APPDATA", "HOME", "LANG", "LOCALAPPDATA", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR",
    "USERPROFILE", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
    const value = environmentValue(source.env, key);
    if (value) environment[key] = value;
  }
  if (process.platform === "win32") environment.PATHEXT = ".COM;.EXE;.CMD;.BAT";
  const [candidate] = await executableCandidates(action.executable, { pathEntries, env: environment });
  if (!candidate) throw new RuntimeRequestError("The setup executable was not found. Check the saved action’s path.");
  const executable = await nativePath(candidate).catch(() => "");
  if (!allowedPath(executable, excluded) || executable.length > 4_096) throw invalidExecutable();
  if (relative(candidate, executable) !== "") {
    if (MULTIPLEXING_SHIMS.has(basename(executable).replace(/\.exe$/iu, "").toLowerCase())) {
      throw new RuntimeRequestError("Setup cannot verify a Snap or Volta shim. Save the direct path to the installed executable.");
    }
    throw invalidExecutable();
  }
  if (process.platform === "win32" && /\.(cmd|bat)$/iu.test(executable)
    && (/[%!^"&|<>]/u.test(executable) || action.args.some((arg) => !/^[\w./:=@,+\\-]+$/u.test(arg)))) {
    throw new RuntimeRequestError("Use a native executable for arguments that need shell quoting on Windows.");
  }
  if (!pathEntries.length) environment.PATH = dirname(executable);
  const digest = setupDigest(project, action, executable, includeAgents);
  return { environment, approval: { actionId, executable, digest, includeAgents } };
}
