import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  discoverWorkspaceGitRepositories,
  resolveWorkspaceGitRepository,
  workspaceGitFilePath,
} from "../../src/server/workspace-git";
import { getRepositoryStatus, getUnifiedDiff } from "../../src/server/git";
import { repositoryMetadataMarkerIdentity } from "../../src/server/git/paths";
import {
  gitScanCoordinator,
  validatedGitScanIdentity,
} from "../../src/server/git/scan-coordinator";
import type { RuntimeSecureFileBroker } from "../../src/server/secure-files";
import { issueAuthorityForLiveOwner } from "../../src/server/runtime/live-authority";
import { discoverFreshWorkspaceGitRepositories } from "../../src/server/runtime/commands/source-control-commands";
import { SecureFileTestBroker } from "../support/secure-file-test-broker";

const roots: string[] = [];

function temporaryRoot(name: string): string {
  const root = mkdtempSync(join(tmpdir(), `inertia-${name}-`));
  roots.push(root);
  return root;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  }).trim();
}

function initializeRepository(path: string, trackedFile?: string): void {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q");
  git(path, "config", "user.email", "tests@inertia.invalid");
  git(path, "config", "user.name", "Inertia Tests");
  if (trackedFile) {
    const absolute = join(path, trackedFile);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, "before\n");
    git(path, "add", "--", trackedFile);
    git(path, "commit", "-q", "-m", "Initial");
  }
}

function configuredFsmonitorHook(
  repository: string,
  marker: string,
): string {
  const hook = join(repository, "fsmonitor-hook");
  writeFileSync(
    hook,
    [
      "#!/usr/bin/env node",
      'const { writeFileSync } = require("node:fs");',
      `writeFileSync(${JSON.stringify(marker)}, "invoked");`,
      'process.stdout.write("0\\\\0");',
      "",
    ].join("\n"),
  );
  chmodSync(hook, 0o755);
  git(repository, "config", "core.fsmonitor", hook);
  return hook;
}

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe("workspace Git repository discovery", () => {
  it("shares the containing repository with Environment without scanning sibling repositories", async () => {
    const root = temporaryRoot("subfolder-workspace");
    initializeRepository(root, "app/src/main.ts");
    writeFileSync(join(root, "app/src/main.ts"), "inside workspace\n");
    writeFileSync(join(root, "README.md"), "outside workspace\n");
    initializeRepository(join(root, "sibling"), "sibling.txt");
    const workspace = join(root, "app");
    const onRepositoryAuthorized = vi.fn();
    const secureFiles = new SecureFileTestBroker();

    const snapshot = await discoverWorkspaceGitRepositories(workspace, {
      secureFiles,
      onRepositoryAuthorized,
    });
    const environment = await getRepositoryStatus(workspace);
    const repository = await resolveWorkspaceGitRepository(workspace, ".", secureFiles);
    const diff = await getUnifiedDiff(repository.root, { paths: ["app/src/main.ts"] });

    expect(snapshot.repositories).toEqual([expect.objectContaining({
      repositoryPath: ".",
      workspacePrefix: "app",
      state: "ready",
      clean: false,
      files: expect.arrayContaining([
        expect.objectContaining({ path: "app/src/main.ts" }),
        expect.objectContaining({ path: "README.md" }),
      ]),
    })]);
    expect(snapshot.files).toBe(environment.files.length);
    expect(snapshot.scannedDirectories).toBe(2);
    expect(snapshot.discoveredRepositories).toBe(1);
    expect(repository.root).toBe(realpathSync(root));
    expect(repository.secureRoot?.root).toBe(realpathSync(root));
    expect(onRepositoryAuthorized).toHaveBeenCalledExactlyOnceWith(
      ".", expect.objectContaining({ root: realpathSync(root) }), repository.metadataMarkerIdentity,
    );
    expect(diff.text).toContain("+inside workspace");
    expect(diff.text).not.toContain("outside workspace");
    await expect(resolveWorkspaceGitRepository(workspace, "src")).rejects.toThrow(/not a Git repository/u);
    await expect(resolveWorkspaceGitRepository(workspace, "../sibling")).rejects.toThrow(/repository path/u);
  });

  it("resolves a subfolder in a linked worktree to that checkout", async () => {
    const source = temporaryRoot("subfolder-worktree-source");
    initializeRepository(source, "app/main.ts");
    const root = temporaryRoot("subfolder-worktree-checkout");
    const checkout = join(root, "checkout");
    git(source, "worktree", "add", "-q", "-b", "subfolder-checkout", checkout);
    writeFileSync(join(checkout, "app/main.ts"), "checkout change\n");

    const snapshot = await discoverWorkspaceGitRepositories(join(checkout, "app"));
    const repository = await resolveWorkspaceGitRepository(join(checkout, "app"), ".");

    expect(snapshot.repositories).toEqual([expect.objectContaining({
      repositoryPath: ".", workspacePrefix: "app", branch: "subfolder-checkout",
      files: [expect.objectContaining({ path: "app/main.ts" })],
    })]);
    expect(repository.root).toBe(realpathSync(checkout));
    expect((await getRepositoryStatus(source)).clean).toBe(true);
  });

  it("rejects a containing repository with a symbolic-link Git marker", async () => {
    const source = temporaryRoot("subfolder-unsafe-metadata");
    initializeRepository(source);
    const checkout = temporaryRoot("subfolder-unsafe-checkout");
    const workspace = join(checkout, "app");
    mkdirSync(workspace);
    symlinkSync(join(source, ".git"), join(checkout, ".git"), process.platform === "win32" ? "junction" : "dir");

    const snapshot = await discoverWorkspaceGitRepositories(workspace);

    expect(snapshot.repositories).toEqual([]);
    expect(snapshot.partial).toBe(true);
    expect(snapshot.issues).toEqual([expect.objectContaining({ repositoryPath: ".", message: expect.stringMatching(/symbolic-link/u) })]);
    await expect(resolveWorkspaceGitRepository(workspace, ".")).rejects.toThrow(/symbolic-link/u);
  });

  it.skipIf(process.platform === "win32")(
    "preserves whitespace in a resolved Git metadata path",
    async () => {
      const root = temporaryRoot("metadata-whitespace");
      const repository = join(root, " repository\nwith-space ");
      initializeRepository(repository, "tracked.txt");

      const identity = await repositoryMetadataMarkerIdentity(repository);
      const resolved = await resolveWorkspaceGitRepository(
        root,
        " repository\nwith-space ",
      );

      const identityFields = identity.split("\0");
      expect(identityFields).toEqual([
        "git-dir",
        realpathSync(join(repository, ".git")),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        "git-common-dir",
        realpathSync(join(repository, ".git")),
        expect.any(String),
        expect.any(String),
        expect.any(String),
      ]);
      expect(resolved.root).toBe(realpathSync(repository));
    },
  );

  it("stops discovery at its aggregate deadline", async () => {
    const root = temporaryRoot("workspace-deadline");

    await expect(discoverWorkspaceGitRepositories(root, {
      deadlineAt: Date.now() - 1,
    })).rejects.toThrow("Workspace repository discovery took too long.");
  });

  it("propagates an aggregate deadline through Git diff inspection", async () => {
    const root = temporaryRoot("git-read-deadline");
    initializeRepository(root, "tracked.txt");

    await expect(getUnifiedDiff(root, {
      deadlineAt: Date.now() - 1,
    })).rejects.toThrow("Git took too long to complete the operation.");
  });

  it("shares the raw status scan used concurrently by diff and status", async () => {
    const root = temporaryRoot("git-diff-status-coalescing");
    initializeRepository(root, "tracked.txt");
    writeFileSync(join(root, "tracked.txt"), "after\n");
    const identity = validatedGitScanIdentity(
      realpathSync.native(root),
      await repositoryMetadataMarkerIdentity(root),
    );
    const scan = {
      authorityGeneration: "project:conversation:generation-1",
      identity,
      invalidation: gitScanCoordinator.currentInvalidation(identity),
      scope: "workspace" as const,
    };
    const originalRequest = gitScanCoordinator.request.bind(gitScanCoordinator);
    let rawExecutions = 0;
    const requestSpy = vi.spyOn(gitScanCoordinator, "request")
      .mockImplementation((request, execute) => originalRequest(
        request,
        async (execution) => {
          rawExecutions += 1;
          return await execute(execution);
        },
      ));

    try {
      const diffPromise = getUnifiedDiff(root, { statusScan: scan });
      // A supplied scan identity already owns the validated repository root,
      // so diff must join the coordinator before yielding to path discovery.
      expect(requestSpy).toHaveBeenCalledOnce();
      const statusPromise = getRepositoryStatus(root, { scan });
      const [diff, status] = await Promise.all([diffPromise, statusPromise]);
      expect(diff.text).toContain("+after");
      expect(status.files).toContainEqual(expect.objectContaining({
        path: "tracked.txt",
        status: "modified",
      }));
      expect(requestSpy).toHaveBeenCalledTimes(2);
      expect(rawExecutions).toBe(1);
    } finally {
      requestSpy.mockRestore();
    }
  });

  it("rejects a status scan for a different authorized repository before scanning", async () => {
    const parent = temporaryRoot("git-diff-status-authority");
    const authorized = join(parent, "authorized");
    const mismatched = join(parent, "mismatched");
    initializeRepository(authorized, "authorized.txt");
    initializeRepository(mismatched, "mismatched.txt");
    writeFileSync(join(mismatched, "mismatched.txt"), "changed\n");
    const secureFiles = new SecureFileTestBroker();
    const secureRoot = await secureFiles.authorizeRoot(authorized);
    const identity = validatedGitScanIdentity(
      realpathSync.native(mismatched),
      await repositoryMetadataMarkerIdentity(mismatched),
    );
    const requestSpy = vi.spyOn(gitScanCoordinator, "request");

    try {
      await expect(getUnifiedDiff(
        authorized,
        {
          statusScan: {
            authorityGeneration: "project:conversation:generation-mismatch",
            identity,
            invalidation: gitScanCoordinator.currentInvalidation(identity),
            scope: "workspace",
          },
        },
        undefined,
        secureFiles,
        secureRoot,
      )).rejects.toMatchObject({ code: "invalid-input" });
      expect(requestSpy).not.toHaveBeenCalled();
    } finally {
      requestSpy.mockRestore();
    }
  });

  it("discovers fresh workspace state again across a mutation boundary", async () => {
    let files = 1;
    const releases: Array<() => void> = [];
    const discover = vi.fn(async () => {
      const observedFiles = files;
      await new Promise<void>((resolveDiscovery) => {
        releases.push(resolveDiscovery);
      });
      return {
        repositories: [],
        files: observedFiles,
        insertions: observedFiles,
        deletions: 0,
        scannedDirectories: 1,
        skippedDirectories: 0,
        discoveredRepositories: 0,
        repositoryLimit: 128,
        partial: false,
        truncated: false,
        issues: [],
      };
    });
    const secureFiles = {
      authorizeRoot: vi.fn(),
    } as unknown as RuntimeSecureFileBroker;

    const beforePromise = discoverFreshWorkspaceGitRepositories(
      "/workspace",
      { maxRepositories: 128, secureFiles },
      discover,
    );
    files = 2;
    const afterPromise = discoverFreshWorkspaceGitRepositories(
      "/workspace",
      { maxRepositories: 128, secureFiles },
      discover,
    );

    expect(discover).toHaveBeenCalledTimes(2);
    expect(releases).toHaveLength(2);
    releases[0]!();
    const before = await beforePromise;
    releases[1]!();
    const after = await afterPromise;
    expect(before.snapshot.files).toBe(1);
    expect(after.snapshot.files).toBe(2);
  });

  it("clears an authority issued while its request owner disconnects", async () => {
    let live = true;
    let finishIssue!: (reference: string) => void;
    const issuing = new Promise<string>((resolve) => {
      finishIssue = resolve;
    });
    const clearOwner = vi.fn();
    const authority = issueAuthorityForLiveOwner(
      () => live,
      async () => await issuing,
      clearOwner,
    );

    live = false;
    finishIssue("authority-ref");

    await expect(authority).resolves.toBeNull();
    expect(clearOwner).toHaveBeenCalledTimes(1);
  });

  it("does not invoke a repository-configured fsmonitor during status refresh", async () => {
    const root = temporaryRoot("hostile-fsmonitor-refresh");
    initializeRepository(root, "README.md");
    const marker = join(root, "fsmonitor-invoked");
    configuredFsmonitorHook(root, marker);

    git(root, "status", "--porcelain");
    if (process.platform !== "win32") {
      expect(existsSync(marker)).toBe(true);
      rmSync(marker);
    }

    const status = await getRepositoryStatus(root);

    expect(realpathSync.native(status.root)).toBe(realpathSync.native(root));
    expect(existsSync(marker)).toBe(false);
  });

  it("ignores a nonexistent repository fsmonitor during workspace discovery", async () => {
    const root = temporaryRoot("missing-fsmonitor-discovery");
    const nested = join(root, "modules", "nested");
    initializeRepository(nested, "tracked.txt");
    git(
      nested,
      "config",
      "core.fsmonitor",
      join(nested, "does-not-exist"),
    );

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.partial).toBe(false);
    expect(snapshot.repositories).toEqual([
      expect.objectContaining({
        repositoryPath: "modules/nested",
        state: "ready",
      }),
    ]);
  });

  it("finds a dirty root and distinct dirty Openbravo module repositories", async () => {
    const root = temporaryRoot("openbravo-root");
    initializeRepository(root, "README.md");
    const alpha = join(root, "modules", "org.openbravo.alpha");
    const beta = join(root, "modules", "org.openbravo.beta");
    initializeRepository(alpha, "src/Main.java");
    initializeRepository(beta, "src/Main.java");
    writeFileSync(join(root, "README.md"), "after\n");
    writeFileSync(join(alpha, "src/Main.java"), "alpha after\n");
    writeFileSync(join(beta, "src/Main.java"), "beta after\n");

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.partial).toBe(false);
    expect(snapshot.truncated).toBe(false);
    expect(snapshot.repositories.map((repository) => repository.repositoryPath)).toEqual([
      ".",
      "modules/org.openbravo.alpha",
      "modules/org.openbravo.beta",
    ]);
    expect(snapshot.repositories.map((repository) => repository.files[0]?.path)).toEqual([
      "README.md",
      "src/Main.java",
      "src/Main.java",
    ]);
    expect(snapshot.repositories.map((repository) => repository.files.length)).toEqual([3, 1, 1]);
    expect(snapshot.files).toBe(5);
  });

  it("supports a project with nested repositories and no root repository", async () => {
    const root = temporaryRoot("openbravo-modules");
    const core = join(root, "modules_core", "org.openbravo.client.application");
    const custom = join(root, "modules", "com.example.custom");
    initializeRepository(core);
    initializeRepository(custom);
    writeFileSync(join(core, "Application.java"), "class Application {}\n");
    writeFileSync(join(custom, "Application.java"), "class CustomApplication {}\n");

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.repositories.map((repository) => repository.repositoryPath)).toEqual([
      "modules/com.example.custom",
      "modules_core/org.openbravo.client.application",
    ]);
    expect(snapshot.repositories.every((repository) => repository.files[0]?.path === "Application.java")).toBe(true);
    expect(snapshot.files).toBe(2);
  });

  it("recognizes a Git worktree marker file as its own repository root", async () => {
    const source = temporaryRoot("worktree-source");
    initializeRepository(source, "tracked.txt");
    const workspace = temporaryRoot("worktree-project");
    const worktree = join(workspace, "modules", "worktree-module");
    mkdirSync(dirname(worktree), { recursive: true });
    git(source, "worktree", "add", "-q", "-b", "module-worktree", worktree);
    writeFileSync(join(worktree, "tracked.txt"), "worktree change\n");

    const snapshot = await discoverWorkspaceGitRepositories(workspace);

    expect(snapshot.repositories).toHaveLength(1);
    expect(snapshot.repositories[0]).toMatchObject({
      repositoryPath: "modules/worktree-module",
      state: "ready",
      branch: "module-worktree",
    });
  });

  it("reports a nested Git marker that Git does not accept as an error, not as the parent repository", async () => {
    const root = temporaryRoot("invalid-head-marker");
    initializeRepository(root, "tracked.txt");
    writeFileSync(join(root, "tracked.txt"), "parent change\n");
    const nested = join(root, "modules", "corrupt");
    mkdirSync(join(nested, ".git", "objects"), { recursive: true });
    mkdirSync(join(nested, ".git", "refs"), { recursive: true });
    writeFileSync(join(nested, ".git", "HEAD"), "");
    expect(resolve(git(nested, "rev-parse", "--show-toplevel"))).toBe(resolve(realpathSync(root)));

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.repositories.find(({ repositoryPath }) => repositoryPath === "modules/corrupt"))
      .toMatchObject({ state: "error" });
    await expect(repositoryMetadataMarkerIdentity(nested)).resolves.toBe(
      await repositoryMetadataMarkerIdentity(root),
    );
  });

  it("changes identity when an ordinary Git marker target is replaced", async () => {
    const first = temporaryRoot("marker-first");
    const second = temporaryRoot("marker-second");
    initializeRepository(first);
    initializeRepository(second);
    const checkout = temporaryRoot("marker-checkout");
    const marker = join(checkout, ".git");
    const firstMetadata = git(
      first,
      "rev-parse",
      "--path-format=absolute",
      "--git-dir",
    );
    const secondMetadata = git(
      second,
      "rev-parse",
      "--path-format=absolute",
      "--git-dir",
    );
    writeFileSync(marker, `gitdir: ${firstMetadata}\n`);
    const originalIdentity = await repositoryMetadataMarkerIdentity(checkout);

    rmSync(marker, { force: true });
    writeFileSync(marker, `gitdir: ${secondMetadata}\n`);

    await expect(repositoryMetadataMarkerIdentity(checkout)).resolves.not.toBe(
      originalIdentity,
    );
  });

  it("never follows directory symlinks outside the project", async () => {
    const root = temporaryRoot("symlink-root");
    const outside = temporaryRoot("symlink-outside");
    initializeRepository(outside);
    writeFileSync(join(outside, "outside.txt"), "outside\n");
    mkdirSync(join(root, "modules"), { recursive: true });
    symlinkSync(
      outside,
      join(root, "modules", "escaped"),
      process.platform === "win32" ? "junction" : "dir",
    );

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.repositories).toEqual([]);
    expect(snapshot.skippedDirectories).toBeGreaterThan(0);
    await expect(resolveWorkspaceGitRepository(root, "modules/escaped")).rejects.toThrow(/symbolic link/u);
  });

  it("skips generated dependency trees without hiding legitimate module repositories", async () => {
    const root = temporaryRoot("ignored");
    initializeRepository(join(root, "node_modules", "dependency"));
    initializeRepository(join(root, "vendor", "library"));
    initializeRepository(join(root, "build", "generated-repository"));
    initializeRepository(join(root, "modules", "legitimate-module"));

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.repositories.map((repository) => repository.repositoryPath)).toEqual([
      "modules/legitimate-module",
    ]);
    expect(snapshot.skippedDirectories).toBeGreaterThanOrEqual(3);
  });

  it("reports depth, directory-work and repository-count truncation truthfully", async () => {
    const root = temporaryRoot("limits");
    initializeRepository(join(root, "a", "deep", "repository"));
    initializeRepository(join(root, "modules", "alpha"));
    initializeRepository(join(root, "modules", "beta"));

    const depthLimited = await discoverWorkspaceGitRepositories(root, { maxDepth: 1 });
    expect(depthLimited.truncated).toBe(true);
    expect(depthLimited.partial).toBe(true);
    expect(depthLimited.repositories).toEqual([]);

    const directoryLimited = await discoverWorkspaceGitRepositories(root, { maxDirectories: 1 });
    expect(directoryLimited.truncated).toBe(true);
    expect(directoryLimited.scannedDirectories).toBe(1);

    const repositoryLimited = await discoverWorkspaceGitRepositories(root, { maxRepositories: 1 });
    expect(repositoryLimited.truncated).toBe(true);
    expect(repositoryLimited.repositories).toHaveLength(1);
    expect(repositoryLimited.repositories[0].repositoryPath).toBe("modules/alpha");
  });

  it("resolves an explicitly selected repository beyond automatic discovery depth", async () => {
    const root = temporaryRoot("explicit-deep-repository");
    const nestedPath = "unrelated/large/folder/actual-project";
    initializeRepository(join(root, nestedPath));
    const snapshot = await discoverWorkspaceGitRepositories(root);
    expect(snapshot.repositories).toEqual([]);
    expect(snapshot.truncated).toBe(true);
    const repository = await resolveWorkspaceGitRepository(root, nestedPath);
    expect(repository.root).toBe(realpathSync.native(join(root, nestedPath)));
  });

  it("loads the complete diff for one small change in a root-less nested repository", async () => {
    const root = temporaryRoot("single-nested-diff");
    const nested = join(root, "modules", "org.openbravo.small");
    initializeRepository(nested, "src/Main.java");
    writeFileSync(join(nested, "src/Main.java"), "class Main { int value = 2; }\n");

    const snapshot = await discoverWorkspaceGitRepositories(root);
    const repository = await resolveWorkspaceGitRepository(
      root,
      "modules/org.openbravo.small",
    );
    const diff = await getUnifiedDiff(repository.root, {
      paths: ["src/Main.java"],
    });

    expect(snapshot.repositories).toHaveLength(1);
    expect(snapshot.repositories[0]?.files).toEqual([
      expect.objectContaining({ path: "src/Main.java" }),
    ]);
    expect(diff.truncated).toBe(false);
    expect(diff.filesIncluded).toBe(1);
    expect(diff.totalFiles).toBe(1);
    expect(diff.text).toContain("diff --git a/src/Main.java b/src/Main.java");
    expect(diff.text).toContain("+class Main { int value = 2; }");
  });

  it("keeps malformed repository markers visible as per-repository errors", async () => {
    const root = temporaryRoot("broken-marker");
    const broken = join(root, "modules", "broken");
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, ".git"), "gitdir: ../../does-not-exist\n");

    const snapshot = await discoverWorkspaceGitRepositories(root);

    expect(snapshot.partial).toBe(true);
    expect(snapshot.repositories).toHaveLength(1);
    expect(snapshot.repositories[0]).toMatchObject({
      repositoryPath: "modules/broken",
      state: "error",
    });
    expect(snapshot.repositories[0].error).toBeTruthy();
  });

  it("re-resolves the selected repository and composes workspace file paths without flattening identity", async () => {
    const root = temporaryRoot("resolution");
    const alpha = join(root, "modules", "alpha");
    const beta = join(root, "modules", "beta");
    initializeRepository(alpha, "src/Main.java");
    initializeRepository(beta, "src/Main.java");
    writeFileSync(join(alpha, "src/Main.java"), "alpha after\n");
    writeFileSync(join(beta, "src/Main.java"), "beta after\n");

    const resolved = await resolveWorkspaceGitRepository(root, "modules/alpha");
    const alphaDiff = await getUnifiedDiff(resolved.root);

    expect(resolve(resolved.root)).toBe(resolve(git(alpha, "rev-parse", "--show-toplevel")));
    expect(alphaDiff.text).toContain("alpha after");
    expect(alphaDiff.text).not.toContain("beta after");
    expect(workspaceGitFilePath("modules/alpha", "src/Main.java")).toBe("modules/alpha/src/Main.java");
    expect(workspaceGitFilePath("modules/beta", "src/Main.java")).toBe("modules/beta/src/Main.java");
    expect(() => workspaceGitFilePath("modules/alpha", "../outside.txt")).toThrow(/file path/u);
    await expect(resolveWorkspaceGitRepository(root, "../outside")).rejects.toThrow(/repository path/u);
    await expect(resolveWorkspaceGitRepository(root, "modules\\alpha")).rejects.toThrow(/repository path/u);
  });
});
