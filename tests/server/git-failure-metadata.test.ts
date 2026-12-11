import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CheckpointError, deleteCheckpointRefs } from "../../src/server/checkpoint-refs";
import { gitFailureMetadata } from "../../src/server/git/failure-metadata";
import { GitError } from "../../src/server/git/types";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "", HOME: cwd },
  }).trim();
}

describe("gitFailureMetadata", () => {
  it("records only a bounded Git exit status, from the error or its direct cause", () => {
    const failure = new GitError("operation-failed", "fatal: /Users/private/repo is locked", 128);
    expect(gitFailureMetadata(failure)).toEqual({ exitCode: 128 });
    expect(JSON.stringify(gitFailureMetadata(failure))).not.toContain("private");
    expect(gitFailureMetadata(new CheckpointError("Git could not create the checkpoint.", { cause: failure })))
      .toEqual({ exitCode: 128 });
    // Structural: a Git error from another module copy is still recognized.
    expect(gitFailureMetadata(Object.assign(new Error("x"), { name: "GitError", exitCode: -1 })))
      .toEqual({ exitCode: -1 });
  });

  it("leaves metadata empty when no usable exit status was established", () => {
    const nested = new Error("outer", { cause: new Error("middle", { cause: new GitError("operation-failed", "x", 1) }) });
    for (const error of [
      new GitError("timeout", "timed out", null),
      new GitError("operation-failed", "x", 4_096),
      Object.assign(new Error("x"), { name: "GitError", exitCode: 1.5 }),
      Object.assign(new Error("x"), { exitCode: 1 }),
      new CheckpointError("Checkpoint operation timed out."),
      nested,
      { name: "GitError", exitCode: 1 },
      "exit 1",
      null,
      undefined,
    ]) {
      expect(gitFailureMetadata(error)).toEqual({});
    }
  });

  it("keeps the exit status of a real Git failure behind a checkpoint error", async () => {
    const repository = mkdtempSync(join(tmpdir(), "inertia-git-failure-"));
    roots.push(repository);
    git(repository, ["init", "--quiet"]);
    git(repository, ["-c", "user.name=Inertia", "-c", "user.email=inertia@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "initial"]);
    const ref = `refs/inertia/checkpoints/${randomUUID()}/${randomUUID()}`;
    git(repository, ["update-ref", ref, "HEAD"]);
    // A held ref lock makes `git update-ref` fail without touching the ref.
    writeFileSync(join(repository, ".git", `${ref}.lock`), "");

    const failure = await deleteCheckpointRefs(repository, [ref]).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(CheckpointError);
    expect((failure as Error).message).toBe("Git could not create the checkpoint.");
    expect(gitFailureMetadata(failure)).toEqual({ exitCode: 128 });
    expect(git(repository, ["rev-parse", "--verify", ref])).toMatch(/^[0-9a-f]{40,64}$/u);
  });
});
