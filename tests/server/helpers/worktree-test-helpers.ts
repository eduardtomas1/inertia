import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { GitError } from "../../../src/server/git";

function canonicalWorktreePath(path: string): string {
  const absolute = resolve(path);
  let cursor = absolute;
  const suffix: string[] = [];
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    suffix.unshift(cursor.slice(parent.length).replace(/^[/\\]+/u, ""));
    cursor = parent;
  }
  const normalized = existsSync(cursor)
    ? join(realpathSync.native(cursor), ...suffix)
    : absolute;
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export async function createTestWorktree(
  root: string,
  worktreePath: string,
  options: { branch?: string; createBranch?: boolean; startPoint?: string } = {},
): Promise<void> {
  const args = ["worktree", "add"];
  if (options.createBranch && options.branch) args.push("-b", options.branch);
  args.push("--", worktreePath);
  if (options.startPoint) args.push(options.startPoint);
  else if (options.branch && !options.createBranch) args.push(options.branch);
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
  });
}

export async function inspectTestWorktreeOwnership(
  root: string,
  worktreePath: string,
  expectedBranch: string,
): Promise<{ branch: string; head: string; path: string }> {
  const canonicalTarget = canonicalWorktreePath(worktreePath);
  const output = execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  for (const block of output.split(/\r?\n\r?\n/u)) {
    let path = "";
    let head = "";
    let branch = "";
    for (const line of block.split(/\r?\n/u)) {
      if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length);
      else if (line.startsWith("branch refs/heads/")) branch = line.slice("branch refs/heads/".length);
    }
    if (!path) continue;
    const canonicalEntry = canonicalWorktreePath(path);
    if (canonicalEntry === canonicalTarget) {
      if (branch !== expectedBranch) {
        throw new GitError("conflict", "The registered worktree does not match the launch-owned branch identity.");
      }
      return { branch, head, path };
    }
  }
  throw new GitError("not-found", "The requested worktree is not registered with this repository.");
}
