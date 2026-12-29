import type WebSocket from "ws";

import { parseUnifiedDiff, sha256 } from "../../../shared/diff-review";
import { redactCredentialUrls } from "../../../shared/private-connect/credential-redaction";
import {
  MAX_TEAM_REVIEW_BYTES, MAX_TEAM_REVIEW_FILES, reviewPinSchema, sameReviewPin,
  type ReviewPin, type ReviewSource, type ReviewTeamInspection,
} from "../../../shared/review-teams";
import { GIT_READ_OPERATION_TIMEOUT_MS } from "../../../shared/runtime-command-timeouts";
import { getUnifiedDiff, listBranches } from "../../git";
import { showGitCommit } from "../../git/commit-show";
import { repositoryMetadataMarkerIdentity, repositoryRoot, sameFilesystemPath } from "../../git/paths";
import { runGitInspection } from "../../git/runner";
import { headCommit } from "../../git/status";
import { GitError } from "../../git/types";
import type { ReviewTeamScope } from "../../persistence/review-team-repository";
import { RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../../runtime-errors";
import type { RuntimeSecureFileBroker, SecureFileRootCapability } from "../../secure-files";
import { resolveWorkspaceGitRepositoryIdentity } from "../../workspace-git";
import { repositoryAuthorityBinding } from "../commands/source-control-authority";
import { SourceControlDeadline } from "../commands/source-control-deadline";
import type { SecureFileAuthorityRegistry } from "../secure-file-authorities";

export interface ReviewDiffDependencies {
  workspacePath(projectId: string, conversationId?: string): string;
  secureFiles: RuntimeSecureFileBroker;
  secureFileAuthorities: Pick<SecureFileAuthorityRegistry, "resolve">;
}

type RepositoryScope = ReviewTeamScope & { authorityRef: string };
type InspectionOptions = { signal: AbortSignal; deadlineAt: number };
const fullCommit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const changed = "The repository or commit changed. Refresh Changes and review the new diff.";
const incomplete = "Review a smaller diff. The team needs complete text for up to 100 files and 128 KiB.";
const restrictedPath = /(?:^|\/)(?:\.env(?:\..+)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.json)?|[^/]+\.(?:pem|p12|pfx|key))$/iu;
const credential = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[opusr]_|github_pat_|glpat-|sk-)[a-z0-9_-]{20,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["'][^"'\n]{8,}["']/iu;

export interface CapturedReview {
  pin: ReviewPin;
  patch: string;
  files: ReturnType<typeof parseUnifiedDiff>["files"];
}

async function patchForSource(
  root: SecureFileRootCapability,
  secureFiles: RuntimeSecureFileBroker,
  source: ReviewSource,
  head: string,
  branches: Map<string, string>,
  options: InspectionOptions,
): Promise<{ patch: string; base: string | null; truncated: boolean; totalFiles?: number }> {
  if (source.kind === "changes") {
    const diff = await getUnifiedDiff(root.root, {
      ...options, maxBytes: MAX_TEAM_REVIEW_BYTES, maxFiles: MAX_TEAM_REVIEW_FILES,
    }, undefined, secureFiles, root);
    return { patch: diff.text, base: head, truncated: diff.truncated, totalFiles: diff.totalFiles };
  }
  if (source.kind === "commit") {
    const commit = await showGitCommit(root.root, { ...options, sha: head });
    if (commit.sha !== head) throw new RuntimeRequestError(changed);
    return {
      patch: commit.diff, base: commit.parents[0] ?? null, totalFiles: commit.files.length,
      truncated: commit.diffTruncated || commit.filesTruncated,
    };
  }
  const target = branches.get(source.base);
  if (!target || !fullCommit.test(target)) throw new RuntimeRequestError("Choose an existing base branch.");
  const merge = await runGitInspection(root.root, ["merge-base", "--all", target, head], {
    ...options, maxOutputBytes: 512, failureMessage: "These branches have no common ancestor.",
  });
  const base = merge.stdout.toString("utf8").trim();
  if (!fullCommit.test(base)) throw new RuntimeRequestError("The branch comparison needs one unambiguous merge base.");
  const diff = await runGitInspection(root.root, [
    "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=3", "--src-prefix=a/", "--dst-prefix=b/", base, head, "--",
  ], {
    ...options, maxOutputBytes: MAX_TEAM_REVIEW_BYTES, truncateOutput: true,
    failureMessage: "The branch diff could not be read.",
  });
  return { patch: diff.stdout.toString("utf8"), base, truncated: diff.truncated };
}

export async function inspectTeamDiff(
  dependencies: ReviewDiffDependencies,
  socket: WebSocket,
  scope: RepositoryScope,
  source: ReviewSource,
  signal: AbortSignal,
  expected?: ReviewPin,
): Promise<{ inspection: ReviewTeamInspection; captured: CapturedReview | null }> {
  const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
  const deadline = new SourceControlDeadline(deadlineAt, "read");
  const cancel = (): void => deadline.cancel();
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
  try {
    return await deadline.runToSettlement(async (operationSignal) => {
      const options = { signal: operationSignal, deadlineAt };
      const { projectId, conversationId, repositoryPath } = scope;
      const workspace = dependencies.workspacePath(projectId, conversationId);
      const repository = await resolveWorkspaceGitRepositoryIdentity(workspace, repositoryPath, undefined, operationSignal);
      const root = await dependencies.secureFileAuthorities.resolve(socket, scope.authorityRef, "git-repository",
        repositoryAuthorityBinding(projectId, conversationId, workspace, repositoryPath, repository.metadataMarkerIdentity),
        { signal: operationSignal });
      if (!await sameFilesystemPath(root.root, repository.root, options)) throw new RuntimeRequestError(changed);
      const repositoryId = sha256(JSON.stringify([
        root.identity.dev, root.identity.ino, root.birthtimeNs, repository.metadataMarkerIdentity,
      ]));
      if (expected && expected.repositoryId !== repositoryId) throw new RuntimeRequestError(changed);
      const refs = new Map<string, string>();
      if (!expected || source.kind === "branch") {
        const branches = await listBranches(root.root, options).catch((error: unknown) => {
          if (source.kind !== "branch" && error instanceof GitError && error.code === "output-limit") return null;
          throw error;
        });
        for (const branch of branches ? [...branches.local, ...branches.remote] : []) {
          const ref = `refs/${branch.kind === "local" ? "heads" : "remotes"}/${branch.name}`;
          if (!branch.current && ref.length <= 1_024 && !/[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Zl}\p{Zp}]/u.test(ref)
            && fullCommit.test(branch.commit)) refs.set(ref, branch.commit);
        }
      }
      const branches = [...refs.keys()];
      const head = await headCommit(root.root, options);
      const result = (captured: CapturedReview | null, reason: string | null) => {
        if (expected && (!captured || !sameReviewPin(expected, captured.pin))) {
          throw new RuntimeRequestError(changed, USER_CORRECTABLE_REQUEST);
        }
        const inspection: ReviewTeamInspection = {
          kind: "review.team.inspection", branches, head: head && fullCommit.test(head) ? head : null, pin: captured?.pin ?? null, reason,
          ...(captured ? { paths: captured.files.map(({ path }) => path) } : {}),
        };
        return { inspection, captured };
      };
      if (!head || !fullCommit.test(head)) return result(null, "Create a commit before starting a team review.");
      if (expected && head !== expected.head) throw new RuntimeRequestError(changed, USER_CORRECTABLE_REQUEST);
      const { patch, base, truncated, totalFiles } = await patchForSource(root, dependencies.secureFiles, source, head, refs, options);
      await dependencies.secureFiles.verifyRoot(root, operationSignal);
      if (dependencies.workspacePath(projectId, conversationId) !== workspace
        || !await sameFilesystemPath(await repositoryRoot(root.root, options), root.root, options)
        || await repositoryMetadataMarkerIdentity(root.root, options) !== repository.metadataMarkerIdentity
        || await headCommit(root.root, options) !== head) throw new RuntimeRequestError(changed);
      const bytes = Buffer.byteLength(patch);
      if (truncated || bytes > MAX_TEAM_REVIEW_BYTES) return result(null, incomplete);
      const { files, fingerprint } = parseUnifiedDiff(patch);
      if (files.length > MAX_TEAM_REVIEW_FILES) return result(null, incomplete);
      if ((totalFiles !== undefined && files.length < totalFiles) || /^\+Subproject commit [a-f0-9]{40,64}-dirty$/mu.test(patch)) {
        return result(null, "The diff omits staged or nested changes. Reconcile the index and worktree or review a commit.");
      }
      if (!patch.trim()) return result(null, "No changes in this comparison. Choose a different scope.");
      if (!files.length || patch.includes("\0") || patch.includes("\uFFFD")
        || files.some((file) => file.binary || file.path.length > 4096 || /[\p{Cc}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(file.path))) {
        return result(null, "This diff includes binary, unreadable or incomplete changes. Choose a smaller text-only comparison.");
      }
      const content = patch.replace(/^[+-]/gmu, "");
      if (files.some(({ oldPath, newPath }) => restrictedPath.test(oldPath) || restrictedPath.test(newPath))
        || credential.test(content) || redactCredentialUrls(content) !== content) {
        return result(null, "The diff may contain credentials. Remove sensitive files and values before sharing it with reviewers.");
      }
      const pin = reviewPinSchema.parse({ repositoryId, source, head, base, fingerprint, files: files.length, bytes });
      return result({ pin, patch, files }, null);
    });
  } finally {
    signal.removeEventListener("abort", cancel);
    deadline.dispose();
  }
}
