import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

import type { GitHubRequiredChecks } from "../../shared/contracts/git";
import { followRepositoryPathSchema, gitHubSlugSchema, pullRequestFollowStatusSchema, type PullRequestFollowStatus } from "../../shared/pull-request-follow";

export const FOLLOW_INTERVAL_MS = 120_000;
const MAX_BACKOFF_MS = 30 * 60_000;
const checkLabels = { approval: "Needs approval", cancelled: "Cancelled", failed: "Failed", missing: "Missing" };

export interface PullRequestObservation {
  nodeId: string;
  head: string;
  headRepository: string;
  headBranch: string;
  baseBranch: string;
  state: PullRequestFollowStatus["state"];
  required: GitHubRequiredChecks | null;
  anyChecksPending?: boolean;
  review: PullRequestFollowStatus["review"];
  changeRequests?: string[] | null;
  unresolved: string[] | null;
  conflict: boolean | null;
  problem: PullRequestFollowStatus["problem"];
}

const blockerKeys = z.array(z.string().max(64)).max(420);

export const storedFollowSchema = z.object({
  repositoryPath: followRepositoryPathSchema,
  nodeId: z.string().min(1).max(256),
  headRepository: gitHubSlugSchema,
  baseBranch: z.string().min(1).max(255),
  status: pullRequestFollowStatusSchema,
  known: blockerKeys,
  pending: blockerKeys,
  missingSince: z.number().int().nonnegative().optional(),
  failures: z.number().int().min(0).max(8),
}).strict();

export type StoredFollow = z.infer<typeof storedFollowSchema>;

function blockerKey(kind: string, ...parts: unknown[]): string {
  return kind + ":" + createHash("sha256").update(JSON.stringify(parts)).digest("base64url");
}

export function nextPollAt(follow: StoredFollow, now: number): number | null {
  if (follow.status.state !== "open") return null;
  if (follow.status.problem === "head-changed") return now + Math.min(10_000 * 2 ** follow.failures, MAX_BACKOFF_MS);
  return now + Math.min(FOLLOW_INTERVAL_MS * 2 ** follow.failures, MAX_BACKOFF_MS);
}

export function failedFollow(
  previous: StoredFollow,
  problem: NonNullable<PullRequestFollowStatus["problem"]>,
): StoredFollow {
  return {
    ...previous,
    failures: Math.min(8, previous.failures + 1),
    status: {
      ...previous.status,
      required: "unknown", checkProblems: [], review: "unknown", unresolved: null, conflict: null, problem,
    },
  };
}

export function observeFollow(previous: StoredFollow | null, observation: PullRequestObservation, now: number, repositoryPath = previous?.repositoryPath ?? "."): StoredFollow {
  const { nodeId, head, headRepository, baseBranch, state } = observation;
  const stamp = new Date(now).toISOString();
  if (state !== "open") {
    return {
      nodeId, headRepository, baseBranch, repositoryPath, known: [], pending: [], failures: 0,
      status: {
        head, state, required: "unknown", checkProblems: [], review: "none", unresolved: 0, conflict: null,
        problem: null, lastSuccessfulAt: stamp, alertId: null, alertReason: null,
      },
    };
  }
  const { required, review, unresolved, conflict, problem } = observation;
  const same = previous?.status.head === head && previous.baseBranch === baseBranch ? previous : null;
  const known = new Set(previous?.known.filter((key) => same || !key.startsWith("check:")));
  const keys = new Set<string>();
  const reasons = new Map<string, string>();
  const add = (key: string, reason: string): void => {
    keys.add(key);
    reasons.set(key, reason);
  };
  const preserve = (prefix: string): void => {
    for (const key of known) if (key.startsWith(prefix + ":")) keys.add(key);
  };
  const checkProblems: PullRequestFollowStatus["checkProblems"] = [];
  let missingSince: number | undefined;
  if (!required || required.state === "unknown") {
    preserve("check");
    missingSince = same?.missingSince;
  } else {
    const waiting = observation.anyChecksPending || required.checks.some(({ state }) => state === "pending" || state === "approval");
    for (const check of required.checks) {
      if (check.state !== "failed" && check.state !== "approval" && check.state !== "cancelled" && check.state !== "missing") continue;
      const key = blockerKey("check", check.name, check.sourceAppId, check.state);
      if (keys.has(key)) continue;
      const name = check.name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, " ").trim().slice(0, 240) || "Required check";
      if (checkProblems.length < 5) checkProblems.push({ name, state: check.state });
      if (check.state === "missing") {
        if (waiting) continue;
        missingSince = same?.missingSince ?? now;
        if (now - missingSince < FOLLOW_INTERVAL_MS) continue;
      }
      add(key, `${checkLabels[check.state]} · ${name}`);
    }
  }
  if (review === "unknown") preserve("review");
  else if (review === "changes-requested") {
    add("review:changes-requested", "Changes requested");
    if (observation.changeRequests === null) {
      preserve("review");
      keys.delete("review:required");
    }
    else for (const id of observation.changeRequests ?? []) add(blockerKey("review", id), "Changes requested");
  } else if (review === "required") add("review:required", "Review required");
  if (unresolved === null) preserve("thread");
  else for (const id of unresolved) add(blockerKey("thread", id), "Unresolved review comment");
  if (conflict === null) preserve("conflict");
  else if (conflict) add("conflict:dirty", "Merge conflict");
  const fresh = previous ? [...keys].filter((key) => !known.has(key)) : [];
  const pending = [...fresh, ...(previous?.pending ?? []).filter((key) => known.has(key) && keys.has(key))];
  const alertId = pending.length === 0 ? null : fresh.length ? randomUUID() : previous?.status.alertId ?? randomUUID();
  const alertReason = !alertId ? null
    : reasons.get(pending[0]) ?? (pending[0] === previous?.pending[0] ? previous?.status.alertReason : null) ?? "Review pull request";
  const firstMove = problem === "head-changed" && same?.status.problem !== problem;
  return {
    nodeId, headRepository, baseBranch, repositoryPath, known: [...keys], pending,
    ...(missingSince !== undefined ? { missingSince } : {}),
    failures: problem && problem !== "incomplete" && !firstMove ? Math.min(8, (same?.failures ?? 0) + 1) : 0,
    status: {
      state, head, required: required?.state ?? "unknown", checkProblems, review,
      unresolved: unresolved?.length ?? null, conflict, problem, alertId, alertReason,
      lastSuccessfulAt: problem ? previous?.status.lastSuccessfulAt ?? null : stamp,
    },
  };
}
