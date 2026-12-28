import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createGitHubPullRequest } from "../../src/server/git/github-pull-request";
import { readPullRequestDraft } from "../../src/server/git/github-pull-request-draft";
import { RestrictedCliError, type runRestrictedCli } from "../../src/server/restricted-cli-runner";
import { handlePullRequestDraftCommand } from "../../src/server/runtime/commands/pull-request-draft-command";
import {
  MAX_PULL_REQUEST_TEMPLATE_BYTES, TEMPLATE_PATHS, pullRequestBody,
  type PullRequestEvidence, type PullRequestSource,
} from "../../src/shared/pull-request-draft";

const exec = promisify(execFile);
const template = "## Summary\r\n\r\n## Verification\r\n";
const oid = "3".repeat(40);
const file = { path: TEMPLATE_PATHS[0], type: "blob", mode: 0o100644, size: Buffer.byteLength(template), oid };
const blob = { oid, text: template, byteSize: file.size, isBinary: false, isTruncated: false };
const gh = { executable: "/mock/gh", environment: {} };
const url = "https://github.com/sample/docs/pull/42";
const branch = "feature/docs";
let root: string;
let source: PullRequestSource;

async function git(...args: string[]) {
  return (await exec("git", args, { cwd: root, timeout: 10_000 })).stdout.trim();
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "inertia-draft-"));
  await git("init", "-q", "--initial-branch", branch);
  await git("-c", "user.name=Inertia", "-c", "user.email=fixture@example.com",
    "commit", "--allow-empty", "-qm", "Initial commit");
  await git("remote", "add", "origin", "git@github.com:sample/docs.git");
  await writeFile(join(root, "PULL_REQUEST_TEMPLATE.md"), "Uncommitted replacement");
  source = {
    branch, head: await git("rev-parse", "HEAD"), repository: "sample/docs", remote: "origin",
    repositoryId: "R_1", baseBranch: "trunk", baseHead: "1".repeat(40),
  };
});

afterAll(async () => {
  if (root) await rm(root, { force: true, recursive: true });
});

function fixture(options: {
  files?: Record<string, unknown>;
  object?: unknown;
  repository?: Record<string, unknown>;
  second?: Record<string, unknown>;
  beforeResponse?: () => Promise<void>;
} = {}) {
  const runCli = vi.fn<typeof runRestrictedCli>(async (_executable, args, request) => {
    if (args[0] === "pr") return { stdout: url, stderr: "" };
    const body = JSON.parse(request.input ?? "");
    const base = Object.fromEntries(TEMPLATE_PATHS.map((_, i) => [`template${i}`, null]));
    const repository = {
      nameWithOwner: "Sample/Docs",
      id: source.repositoryId,
      head: { name: branch, target: { oid: source.head } },
      defaultBranchRef: {
        name: source.baseBranch,
        target: { oid: source.baseHead, ...base, ...(options.files ?? { template0: file }) },
      },
      ...options.repository,
      ...(body.variables.oid ? { blob: options.object ?? blob, ...options.second } : {}),
    };
    await options.beforeResponse?.();
    return { stdout: JSON.stringify({ data: { repository } }), stderr: "" };
  });
  return {
    environment: async () => ({ env: {}, pathEntries: [] }),
    executableCandidates: async () => [gh.executable],
    runCli,
  };
}

const draft = { includeTemplate: true };
function input(source: PullRequestSource) {
  const evidence: PullRequestEvidence = {
    source,
    links: [{ kind: "Recording", revision: "After", url: "https://example.com/result.mp4" }],
    measurements: [{ name: "Bundle", before: "1000", after: "890", unit: "bytes" }],
  };
  return { title: "Keep docs current", draft: true, body: "Manual summary", evidence };
}

describe("read-only pull request preparation", () => {
  it("reads only a regular default-branch blob by its verified object ID through the restricted CLI", async () => {
    const dependencies = fixture();
    const signal = new AbortController().signal;
    await expect(readPullRequestDraft(root, gh, { ...draft, signal }, dependencies)).resolves.toEqual({
      source, template: { path: file.path, body: template.replaceAll("\r\n", "\n") }, templateUnavailable: false,
    });
    expect(dependencies.runCli).toHaveBeenCalledTimes(2);
    for (const [executable, args, request] of dependencies.runCli.mock.calls) {
      expect(executable).toBe(gh.executable);
      expect(args).toEqual(["api", "graphql", "--hostname", "github.com", "--input", "-"]);
      expect(request).toMatchObject({ cwd: root, signal, timeoutMs: 20_000, maxOutputBytes: 128 * 1024 });
    }
    const [metadata, content] = dependencies.runCli.mock.calls.map((call) => JSON.parse(call[2].input ?? ""));
    expect(metadata.variables).toEqual({ owner: "sample", name: "docs", head: `refs/heads/${branch}` });
    expect(metadata.query).toContain("defaultBranchRef");
    expect(metadata.query).toContain('file(path: ".github/PULL_REQUEST_TEMPLATE.md")');
    expect(metadata.query).not.toContain("text");
    expect(content.variables).toEqual({ ...metadata.variables, oid });
    expect(content.query).toContain("object(oid: $oid)");
    expect(await readFile(join(root, "PULL_REQUEST_TEMPLATE.md"), "utf8")).toBe("Uncommitted replacement");
  });

  it("never fetches a template for an evidence-only read", async () => {
    const dependencies = fixture();
    const result = await readPullRequestDraft(root, gh, { includeTemplate: false }, dependencies);
    expect(result).toEqual({ source, template: null, templateUnavailable: false });
    expect(dependencies.runCli).toHaveBeenCalledOnce();
    expect(dependencies.runCli.mock.calls[0][2].input).not.toMatch(/file\(|blob|text|PULL_REQUEST_TEMPLATE/u);
  });

  it("distinguishes no project template from unsafe or oversized candidates and never reads those blobs", async () => {
    const none = fixture({ files: {} });
    expect(await readPullRequestDraft(root, gh, draft, none))
      .toEqual({ source, template: null, templateUnavailable: false });
    expect(none.runCli).toHaveBeenCalledOnce();
    const unsafe = fixture({ files: {
      template0: { ...file, mode: 0o120000 },
      template1: { ...file, path: TEMPLATE_PATHS[1], size: MAX_PULL_REQUEST_TEMPLATE_BYTES + 1 },
      template2: { ...file, path: TEMPLATE_PATHS[2], type: "tree" },
      template3: { ...file, path: "../private" },
      template4: { ...file, path: TEMPLATE_PATHS[4], oid: "-c" },
    } });
    expect(await readPullRequestDraft(root, gh, draft, unsafe))
      .toEqual({ source, template: null, templateUnavailable: true });
    expect(unsafe.runCli).toHaveBeenCalledOnce();
  });

  it("supports a regular docs template when the preferred location is a symlink", async () => {
    const path = "docs/pull_request_template.md";
    const dependencies = fixture({ files: {
      template0: { ...file, mode: 0o120000 },
      [`template${TEMPLATE_PATHS.indexOf(path)}`]: { ...file, path, mode: 0o100755 },
    } });
    expect((await readPullRequestDraft(root, gh, draft, dependencies)).template?.path).toBe(path);
  });

  it.each([
    { isBinary: true }, { isTruncated: true }, { oid: "9".repeat(40) }, { byteSize: 1 },
    { text: "\0".repeat(file.size) }, { text: " ".repeat(file.size) },
  ])("rejects malformed or partial template contents %o", async (changes) => {
    const dependencies = fixture({ object: { ...blob, ...changes } });
    expect(await readPullRequestDraft(root, gh, draft, dependencies))
      .toEqual({ source, template: null, templateUnavailable: true });
  });

  it("rejects a repository swap between metadata and content reads", async () => {
    const dependencies = fixture({ second: { id: "R_replaced" } });
    await expect(readPullRequestDraft(root, gh, draft, dependencies)).rejects.toThrow("source changed");
  });

  it("rejects incomplete or failed GitHub output without surfacing its contents", async () => {
    const dependencies = fixture();
    dependencies.runCli.mockResolvedValueOnce({ stdout: '{"errors":[{"message":"private"}]}', stderr: "" })
      .mockRejectedValueOnce(new RestrictedCliError("output-limit", "private"));
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(readPullRequestDraft(root, gh, draft, dependencies)).rejects.toThrow("Could not verify");
    }
  });

  it("cancels the scoped read on disconnect and never starts a mutation or delivers a late result", async () => {
    const socket = new EventEmitter() as WebSocket;
    const runVerified = vi.fn();
    const send = vi.fn();
    const scope = {
      projectId: crypto.randomUUID(), conversationId: crypto.randomUUID(),
      repositoryPath: "modules/docs", authorityRef: crypto.randomUUID(), includeTemplate: true,
    };
    const pending = handlePullRequestDraftCommand({
      socket, command: { type: "git.pr.prepare", requestId: crypto.randomUUID(), payload: scope },
      resolveRepository: async (owner, payload, options) => {
        expect(owner).toBe(socket);
        expect(payload).toEqual(scope);
        expect(options.requireAuthority).toBe(true);
        return await new Promise<string>(() => undefined);
      },
      runVerified,
      send,
    });
    socket.emit("close");
    await expect(pending).rejects.toThrow("Git inspection took too long");
    expect(socket.listenerCount("close")).toBe(0);
    expect(runVerified).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("creating an evidence-backed pull request", () => {
  it("revalidates the target and sends exactly the preview via stdin once", async () => {
    const dependencies = fixture();
    const verifyRepository = vi.fn(async () => undefined);
    const request = input(source);
    await expect(createGitHubPullRequest(root, request, { ...dependencies, verifyRepository })).resolves.toBe(url);
    expect(dependencies.runCli).toHaveBeenCalledTimes(2);
    const [read, create] = dependencies.runCli.mock.calls;
    expect(read[1][0]).toBe("api");
    expect(read[2].input).not.toMatch(/Manual summary|Recording|example\.com|Bundle/u);
    expect(verifyRepository).toHaveBeenCalledOnce();
    expect(verifyRepository.mock.invocationCallOrder[0]).toBeLessThan(dependencies.runCli.mock.invocationCallOrder[1]);
    expect(create[1]).toEqual([
      "pr", "create", "--repo", "github.com/" + source.repository, "--title", request.title,
      "--body-file", "-", "--head", branch, "--base", source.baseBranch, "--draft",
    ]);
    expect(create[2].input).toBe(pullRequestBody(request.body, request.evidence));
  });

  it("does not add extra reads or change the manual GitHub workflow", async () => {
    const dependencies = fixture();
    const request = { title: "Title", body: "Manual text\n", draft: false };
    await expect(createGitHubPullRequest(root, request, dependencies)).resolves.toBe(url);
    expect(dependencies.runCli).toHaveBeenCalledOnce();
    expect(dependencies.runCli.mock.calls[0][1]).not.toContain("--base");
    expect(dependencies.runCli.mock.calls[0][1]).toContain("github.com/" + source.repository);
    expect(dependencies.runCli.mock.calls[0][2].input).toBe(request.body);
  });

  it("explains a moved repository without publishing to the new destination", async () => {
    const dependencies = fixture({ repository: { nameWithOwner: "other/docs" } });
    await expect(createGitHubPullRequest(root, input(source), dependencies)).rejects.toThrow("Update the remote");
    expect(dependencies.runCli).toHaveBeenCalledOnce();
    expect(dependencies.runCli.mock.calls[0][1][0]).toBe("api");
  });

  it.each([
    { id: "R_2" }, { head: null },
    { head: { name: branch, target: { oid: "f".repeat(40) } } },
    { defaultBranchRef: { name: "trunk", target: { oid: "4".repeat(40) } } },
    { defaultBranchRef: { name: "next", target: { oid: "1".repeat(40) } } },
  ])("blocks a write after source drift %o", async (repository) => {
    const dependencies = fixture({ repository });
    await expect(createGitHubPullRequest(root, input(source), dependencies)).rejects.toThrow();
    expect(dependencies.runCli).toHaveBeenCalledOnce();
    expect(dependencies.runCli.mock.calls[0][1][0]).toBe("api");
  });

  it("requires another check after keeping stale evidence and preserves the original measurements", async () => {
    const old = { ...source, head: "8".repeat(40) };
    const request = input(old);
    const dependencies = fixture();
    await expect(createGitHubPullRequest(root, request, dependencies)).rejects.toThrow("source changed");
    expect(dependencies.runCli).not.toHaveBeenCalled();
    request.evidence.reviewedSource = source;
    await expect(createGitHubPullRequest(root, request, dependencies)).resolves.toBe(url);
    expect(dependencies.runCli.mock.calls[1][2].input).toContain(old.head);
    expect(dependencies.runCli.mock.calls[1][2].input).toContain(source.head);
  });

  it("detects a changed local source during the final GitHub read", async () => {
    const dependencies = fixture({
      beforeResponse: async () => { await git("remote", "set-url", "origin", "https://github.com/other/docs"); },
    });
    try {
      await expect(createGitHubPullRequest(root, input(source), dependencies)).rejects.toThrow("source changed");
      expect(dependencies.runCli).toHaveBeenCalledOnce();
    } finally {
      await git("remote", "set-url", "origin", "git@github.com:sample/docs.git");
    }
  });

  it("never writes when validation fails or the live repository authority changes", async () => {
    const request = input(source);
    const dependencies = fixture();
    request.evidence.links[0].url = "file:///private.mov";
    await expect(createGitHubPullRequest(root, request, dependencies)).rejects.toThrow("invalid");
    await expect(createGitHubPullRequest(root, { ...input(source), body: "é".repeat(32_768) }, dependencies))
      .rejects.toThrow("too large");
    expect(dependencies.runCli).not.toHaveBeenCalled();
    await expect(createGitHubPullRequest(root, input(source), {
      ...dependencies, verifyRepository: async () => { throw new Error("Repository changed."); },
    })).rejects.toThrow("Repository changed.");
    expect(dependencies.runCli).toHaveBeenCalledOnce();
    expect(dependencies.runCli.mock.calls[0][1][0]).toBe("api");
  });
});
