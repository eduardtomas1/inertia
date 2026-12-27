import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { createEvidencePlan, PLATFORMS } from "../../scripts/ci/evidence-plan.mjs";
import {
  collectEvidence,
  EVIDENCE_CONTRACT_PATHS,
  evidenceContractDifferences,
  MAX_EVIDENCE_AGE_MS,
  planReleaseChecks,
  RELEASE_ELECTRON_CHECKS,
  RELEASE_UNIT_CHECKS,
  releaseEvidenceOutputs,
  releaseEvidenceSummary,
  type EvidenceSource,
} from "../../scripts/ci/release-evidence.mjs";

type Step = {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "continue-on-error"?: boolean;
};
type Job = {
  name?: string;
  if?: string;
  needs?: string | string[];
  "runs-on"?: string;
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  strategy?: { matrix?: unknown };
  steps?: Step[];
};
type Workflow = { on: Record<string, { inputs?: Record<string, { type?: string; default?: unknown }> }>; jobs: Record<string, Job> };

const ci = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as Workflow;
const release = parse(readFileSync(".github/workflows/release-platforms.yml", "utf8")) as Workflow;
const packageScripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;

const nightly = createEvidencePlan({ head: "a".repeat(40), event: "schedule" });

type Instance = {
  jobId: string;
  name: string;
  runner: string;
  steps: Array<{ run: string; condition: boolean | "unsupported"; continueOnError: boolean }>;
};

function render(template: string, values: Record<string, unknown>) {
  return template.replace(/\$\{\{\s*matrix\.([a-z_]+)\s*\}\}/gu, (_, key: string) => String(values[key] ?? ""));
}

function matrixEntries(jobId: string, matrix: unknown): Array<Record<string, unknown>> {
  if (matrix === undefined) return [{}];
  if (typeof matrix === "string") {
    if (matrix.includes("electron_matrix_json")) return nightly.electronMatrix.include as unknown as Array<Record<string, unknown>>;
    if (matrix.includes("matrix_json")) return nightly.matrix.include as unknown as Array<Record<string, unknown>>;
    throw new Error(`Unknown dynamic matrix in ${jobId}.`);
  }
  return Object.entries(matrix as Record<string, unknown[]>).reduce<Array<Record<string, unknown>>>(
    (entries, [key, values]) => entries.flatMap((entry) => values.map((value) => ({ ...entry, [key]: value }))),
    [{}],
  );
}

function runnerOs(runner: string) {
  if (runner.startsWith("ubuntu-")) return "Linux";
  if (runner.startsWith("windows-")) return "Windows";
  if (runner.startsWith("macos-")) return "macOS";
  throw new Error(`Unknown runner ${runner}.`);
}

function holds(condition: string | undefined, os: string, values: Record<string, unknown>): boolean | "unsupported" {
  if (condition === undefined) return true;
  const substituted = condition
    .replace(/\brunner\.os\b/gu, JSON.stringify(os))
    .replace(/\bmatrix\.([a-z_]+)\b/gu, (_, key: string) => JSON.stringify(values[key] ?? null));
  const remainder = substituted.replace(/"[^"]*"|'[^']*'|\b(?:true|false|null)\b|[0-9]+|==|!=|&&|\|\||[()!\s]/gu, "");
  if (remainder !== "") return "unsupported";
  const expression = substituted.replace(/'([^']*)'/gu, (_, text: string) => JSON.stringify(text))
    .replace(/==/gu, "===").replace(/!===/gu, "!==");
  return Boolean(new Function(`return (${expression});`)());
}

const ciInstances: Instance[] = Object.entries(ci.jobs).flatMap(([jobId, job]) =>
  matrixEntries(jobId, job.strategy?.matrix).map((values) => {
    const runner = render(job["runs-on"] ?? "", values);
    return {
      jobId,
      name: render(job.name ?? jobId, values),
      runner,
      steps: (job.steps ?? []).flatMap((step) => (step.run
        ? [{
          run: render(step.run, values),
          condition: holds(step.if, runnerOs(runner), values),
          continueOnError: step["continue-on-error"] === true,
        }]
        : [])),
    };
  }));

function ciInstance(name: string) {
  const matches = ciInstances.filter((instance) => instance.name === name);
  expect(matches, name).toHaveLength(1);
  return matches[0]!;
}

const testSteps = (job: Job | undefined) => (job?.steps ?? [])
  .filter((step) => step.name?.startsWith("Run "))
  .map(({ name, if: condition, run, env }) => ({ name, if: condition, run, env }));

describe("release checks map onto CI jobs that run the same commands", () => {
  it("covers all six platforms and keeps Windows ARM64 units release-only", () => {
    expect(new Set(RELEASE_UNIT_CHECKS.map(({ platform }) => platform))).toEqual(
      new Set(PLATFORMS.map(({ artifact }) => artifact)),
    );
    expect(new Set(RELEASE_ELECTRON_CHECKS.map(({ platform }) => platform))).toEqual(
      new Set(PLATFORMS.map(({ artifact }) => artifact)),
    );
    for (const check of RELEASE_UNIT_CHECKS.filter(({ platform }) => platform === "windows-arm64")) {
      expect(check.ci_jobs, check.label).toEqual([]);
    }
    const names = [...RELEASE_UNIT_CHECKS.map(({ label }) => label), ...RELEASE_ELECTRON_CHECKS.map(({ check }) => check)];
    expect(new Set(names).size).toBe(names.length);
  });

  it("only reuses a CI unit job that runs the release command on the same runner", () => {
    expect(packageScripts["test:coverage"]).toBe(`${packageScripts.test} --coverage`);
    for (const check of RELEASE_UNIT_CHECKS) {
      for (const name of check.ci_jobs) {
        const instance = ciInstance(name);
        expect(instance.runner, name).toBe(check.runner);
        const accepted = check.unit_command === "npm test"
          ? ["npm test", "npm run test:coverage"]
          : [check.unit_command];
        const matched = instance.steps.filter((step) => accepted.includes(step.run) && step.condition !== false);
        expect(matched, `${check.label} -> ${name}`).toHaveLength(1);
        expect(matched[0], `${check.label} -> ${name}`).toMatchObject({ condition: true, continueOnError: false });
      }
    }
  });

  it("only reuses the matching CI Electron phase and shard, whose test steps equal the release job's", () => {
    expect(RELEASE_ELECTRON_CHECKS.flatMap(({ ci_jobs }) => ci_jobs).sort()).toEqual(
      nightly.electronMatrix.include.map(({ check }) => check).sort(),
    );
    for (const check of RELEASE_ELECTRON_CHECKS) {
      const [name] = check.ci_jobs;
      const entry = nightly.electronMatrix.include.find((candidate) => candidate.check === name);
      expect(entry, name).toMatchObject({
        runner: check.runner,
        artifact: check.platform,
        phase: check.phase,
        isolated_workers: check.isolated_workers,
        runtime_recovery: check.runtime_recovery,
      });
      expect(entry?.shard, name).toBe(check.shard);
      expect(ciInstance(name!).jobId, name).toBe("electron");
    }
    expect(testSteps(release.jobs.electron)).toEqual(testSteps(ci.jobs.electron));
  });
});

describe("release workflow wiring", () => {
  it("plans evidence in parallel with quality and runs only the checks the plan selects", () => {
    const evidence = release.jobs.evidence!;
    expect(evidence.needs).toBe("release_identity");
    expect(evidence.permissions).toEqual({ contents: "read", actions: "read", "pull-requests": "read" });
    expect(evidence.steps?.find((step) => step.run === "node scripts/ci/release-evidence.mjs")).toBeDefined();
    for (const [jobId, kind] of [["unit", "unit"], ["electron", "electron"]] as const) {
      const job = release.jobs[jobId]!;
      expect(job.needs).toEqual(["release_identity", "quality", "evidence"]);
      expect(job.if).toBe(`needs.evidence.outputs.${kind}_count != '0'`);
      expect(job.strategy?.matrix).toBe(`\${{ fromJSON(needs.evidence.outputs.${kind}_matrix) }}`);
    }
    expect(release.on.workflow_dispatch?.inputs?.run_all_checks).toMatchObject({ type: "boolean", default: false });
  });

  it("checks the publisher result explicitly in every job after it", () => {
    const downstream = Object.entries(release.jobs).filter(([, job]) => {
      const needs = typeof job.needs === "string" ? [job.needs] : job.needs ?? [];
      return needs.includes("upload");
    });
    expect(downstream.map(([id]) => id).sort()).toEqual(["notify-discord", "publish-canary-feed"]);
    for (const [id, job] of downstream) {
      expect(job.if, id).toMatch(/^\$\{\{ !cancelled\(\) && needs\.upload\.result == 'success' && /u);
    }
  });

  it("runs the planner from the trusted workflow commit against the fetched release commit", () => {
    const steps = release.jobs.evidence?.steps ?? [];
    expect(steps[0]).toMatchObject({ with: { ref: "${{ github.sha }}" } });
    expect(steps[1]?.run).toBe('git fetch --no-tags --depth=2 origin "$RELEASE_SHA"');
  });

  it("publishes only when every planned check passed and a skipped job was planned empty", () => {
    const upload = release.jobs.upload!;
    expect(upload.needs).toEqual(["release_identity", "evidence", "build", "unit", "electron"]);
    const condition = upload.if!.replace(/\s+/gu, " ");
    for (const clause of [
      "!cancelled()",
      "needs.release_identity.result == 'success'",
      "needs.evidence.result == 'success'",
      "needs.build.result == 'success'",
      "(needs.unit.result == 'success' || (needs.unit.result == 'skipped' && needs.evidence.outputs.unit_count == '0'))",
      "(needs.electron.result == 'success' || (needs.electron.result == 'skipped' && needs.evidence.outputs.electron_count == '0'))",
    ]) {
      expect(condition).toContain(clause);
    }
  });
});

const releaseSha = "a".repeat(40);
const parent = "b".repeat(40);
const sourceHead = "c".repeat(40);
const tree = "d".repeat(40);
const repository = "test/ci";
const releaseRunId = 500;
const now = Date.parse("2026-12-03T08:00:00Z");

function job(name: string, runId: number, headSha: string, overrides: Record<string, unknown> = {}) {
  return {
    id: runId * 1000 + name.length,
    run_id: runId,
    name,
    head_sha: headSha,
    status: "completed",
    conclusion: "success",
    html_url: `https://github.com/${repository}/actions/runs/${runId}/job/${runId * 1000 + name.length}`,
    ...overrides,
  };
}

function source(runId: number, headSha: string, names: string[], label = `run ${runId}`): EvidenceSource {
  return { run: { id: runId, head_sha: headSha }, jobs: names.map((name) => job(name, runId, headSha)), label };
}

const everyCiJob = [
  ...RELEASE_UNIT_CHECKS.flatMap(({ ci_jobs }) => ci_jobs),
  ...RELEASE_ELECTRON_CHECKS.flatMap(({ ci_jobs }) => ci_jobs),
];

describe("planReleaseChecks", () => {
  it("runs every check when there is no evidence", () => {
    const plan = planReleaseChecks([]);
    expect(plan.unit.include).toHaveLength(RELEASE_UNIT_CHECKS.length);
    expect(plan.electron.include).toHaveLength(RELEASE_ELECTRON_CHECKS.length);
    expect(plan.reused).toEqual([]);
    expect(plan.unit.include.every((entry) => !("ci_jobs" in entry))).toBe(true);
  });

  it("reuses every mapped check and still runs Windows ARM64 units when CI passed everything", () => {
    const plan = planReleaseChecks([source(7, sourceHead, everyCiJob)]);
    expect(plan.unit.include.map(({ label }) => label)).toEqual(
      ["1/6", "2/6", "3/6", "4/6", "5/6", "6/6"].map((shard) => `Windows ARM64 (${shard})`),
    );
    expect(plan.electron.include).toEqual([]);
    expect(plan.reused).toHaveLength(RELEASE_UNIT_CHECKS.length - 6 + RELEASE_ELECTRON_CHECKS.length);
  });

  it("combines jobs from several runs on the same tree", () => {
    const plan = planReleaseChecks([
      source(7, sourceHead, ["macOS arm64", "macOS x64 unit tests (1/2)"]),
      source(8, releaseSha, ["macOS x64 unit tests (2/2)"]),
    ]);
    expect(plan.unit.include.some(({ label }) => label.startsWith("macOS"))).toBe(false);
  });

  it.each([
    ["failed", { conclusion: "failure" }],
    ["skipped", { conclusion: "skipped" }],
    ["cancelled", { conclusion: "cancelled" }],
    ["still running", { status: "in_progress", conclusion: null }],
    ["from another run", { run_id: 99 }],
    ["on another commit", { head_sha: "e".repeat(40) }],
  ])("does not reuse a %s job", (_label, overrides) => {
    const evidence: EvidenceSource = {
      run: { id: 7, head_sha: sourceHead },
      jobs: [job("Linux ARM64", 7, sourceHead, overrides)],
      label: "run 7",
    };
    expect(planReleaseChecks([evidence]).unit.include.map(({ label }) => label)).toContain("Linux ARM64");
  });

  it("does not reuse an ambiguous job name", () => {
    const evidence = source(7, sourceHead, ["Linux ARM64", "Linux ARM64"]);
    expect(planReleaseChecks([evidence]).unit.include.map(({ label }) => label)).toContain("Linux ARM64");
  });

  it("writes matrix outputs and a summary that links each reused job", () => {
    const plan = planReleaseChecks([source(7, sourceHead, ["Linux ARM64"], "pull request #12")]);
    const outputs = releaseEvidenceOutputs(plan);
    expect(outputs).toContain(`unit_count=${RELEASE_UNIT_CHECKS.length - 1}\n`);
    expect(outputs).toContain(`electron_count=${RELEASE_ELECTRON_CHECKS.length}\n`);
    const unitMatrix = /^unit_matrix=(.*)$/mu.exec(outputs)?.[1];
    expect(JSON.parse(unitMatrix!).include).toEqual(plan.unit.include);
    const summary = releaseEvidenceSummary(plan, ["main:run-list-invalid"]);
    expect(summary).toContain(`| unit Linux ARM64 | [Linux ARM64](https://github.com/${repository}/actions/runs/7/job/`);
    expect(summary).toContain("(pull request #12)");
    expect(summary).toContain("`main:run-list-invalid`");
  });
});

function api(table: Record<string, unknown>) {
  return (endpoint: string) => {
    if (!(endpoint in table)) throw Object.assign(new Error("unavailable"), { code: "api-command-failed" });
    return table[endpoint];
  };
}

const git = (args: string[]) => (args[0] === "rev-list" ? `${releaseSha} ${parent}\n` : `${tree}\n`);
const directRunsEndpoint = `repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${releaseSha}&status=completed&per_page=20`;
const jobsEndpoint = (runId: number) => `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=100&page=1`;

function run(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    event: "push",
    head_branch: "main",
    head_sha: releaseSha,
    path: ".github/workflows/ci.yml",
    status: "completed",
    conclusion: "success",
    created_at: "2026-12-03T07:00:00Z",
    repository: { full_name: repository },
    head_repository: { full_name: repository },
    ...overrides,
  };
}

function table(overrides: Record<string, unknown> = {}) {
  const pull = {
    number: 12,
    merged_at: "2026-12-03T06:59:00Z",
    merge_commit_sha: releaseSha,
    base: { ref: "main", repo: { full_name: repository } },
    head: { ref: "release/v1", sha: sourceHead, repo: { full_name: repository } },
  };
  const pullJobs = [job("merge-ready", 7, sourceHead), job("Linux ARM64", 7, sourceHead)];
  return {
    [`repos/${repository}/commits/${releaseSha}/pulls`]: [pull],
    [`repos/${repository}/commits/${sourceHead}/pulls`]: [pull],
    [`repos/${repository}/git/commits/${sourceHead}`]: { sha: sourceHead, tree: { sha: tree } },
    [`repos/${repository}/compare/${parent}...${sourceHead}`]: { status: "ahead", merge_base_commit: { sha: parent } },
    [`repos/${repository}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sourceHead}&status=completed&per_page=20`]: {
      workflow_runs: [run(7, {
        event: "pull_request",
        head_branch: "release/v1",
        head_sha: sourceHead,
        created_at: "2026-12-03T06:00:00Z",
        pull_requests: [],
      })],
    },
    [jobsEndpoint(7)]: { jobs: pullJobs, total_count: pullJobs.length },
    [directRunsEndpoint]: {
      workflow_runs: [
        run(9, { event: "schedule" }),
        run(10, { event: "pull_request" }),
        run(11, { head_branch: "feature" }),
        run(12, { head_sha: "e".repeat(40) }),
        run(13, { created_at: new Date(now - MAX_EVIDENCE_AGE_MS - 1).toISOString() }),
        run(releaseRunId + 1),
        run(14, { repository: { full_name: "fork/ci" } }),
      ],
    },
    [jobsEndpoint(9)]: { jobs: [job("macOS x64 Electron (isolated 1/2)", 9, releaseSha)], total_count: 1 },
    ...overrides,
  };
}

function collect(overrides: Record<string, unknown> = {}) {
  return collectEvidence({ releaseSha, repository, runId: releaseRunId, api: api(table(overrides)), git, now: () => now });
}

describe("collectEvidence", () => {
  it("uses the certified pull-request run and fresh main or nightly runs on the exact release commit", () => {
    const { sources, notes } = collect();
    expect(sources.map(({ run: evidence, label }) => [evidence.id, label])).toEqual([
      [7, "pull request #12"],
      [9, "nightly run 9"],
    ]);
    expect(notes).toEqual([]);
    const plan = planReleaseChecks(sources);
    expect(plan.reused.map(({ check }) => check).sort()).toEqual(["Linux ARM64", "macOS x64 (isolated 1/2)"]);
  });

  it("ignores a stale pull-request run", () => {
    const { sources, notes } = collectEvidence({
      releaseSha,
      repository,
      runId: releaseRunId,
      api: api(table()),
      git,
      now: () => Date.parse("2026-12-03T06:00:00Z") + MAX_EVIDENCE_AGE_MS + 1,
    });
    expect(sources.map(({ run: evidence }) => evidence.id)).toEqual([9]);
    expect(notes).toEqual(["pull-request:stale-run:7"]);
  });

  it("explains a missing certification and still reads main runs", () => {
    const { sources, notes } = collect({ [`repos/${repository}/commits/${releaseSha}/pulls`]: [] });
    expect(sources.map(({ run: evidence }) => evidence.id)).toEqual([9]);
    expect(notes).toEqual(["pull-request:pull-request-not-unique"]);
  });

  it("falls back to running every check when GitHub metadata is unavailable", () => {
    const { sources, notes } = collectEvidence({
      releaseSha,
      repository,
      runId: releaseRunId,
      api: () => {
        throw Object.assign(new Error("down"), { code: "api-timeout" });
      },
      git,
      now: () => now,
    });
    expect(sources).toEqual([]);
    expect(notes).toEqual(["lookup:api-timeout"]);
    expect(planReleaseChecks(sources).reused).toEqual([]);
  });

  it("rejects an invalid release identity without calling GitHub", () => {
    const { sources, notes } = collectEvidence({
      releaseSha: "main",
      repository,
      runId: releaseRunId,
      api: () => {
        throw new Error("must not be called");
      },
      git,
      now: () => now,
    });
    expect(sources).toEqual([]);
    expect(notes).toEqual(["release-identity-invalid"]);
  });
});

describe("evidenceContractDifferences", () => {
  const blobs = (overrides: Record<string, string | null> = {}) => (args: string[]) => {
    const spec = args.at(-1)!;
    if (spec in overrides) return overrides[spec] ?? null;
    const path = spec.slice(spec.indexOf(":") + 1);
    return `${String(EVIDENCE_CONTRACT_PATHS.indexOf(path) + 1).repeat(40).slice(0, 40)}\n`;
  };

  it("allows reuse only when the planner, both workflows, actions and platform data equal the release tree's", () => {
    expect(evidenceContractDifferences({ releaseSha, git: blobs() })).toEqual([]);
    expect(evidenceContractDifferences({
      releaseSha,
      git: blobs({ [`${releaseSha}:.github/workflows/ci.yml`]: `${"f".repeat(40)}\n` }),
    })).toEqual([".github/workflows/ci.yml"]);
  });

  it("refuses reuse for a release tree from before the planner existed", () => {
    expect(evidenceContractDifferences({
      releaseSha,
      git: blobs({ [`${releaseSha}:scripts/ci/release-evidence.mjs`]: null }),
    })).toEqual(["scripts/ci/release-evidence.mjs"]);
  });

  it("compares real blobs in this checkout", () => {
    expect(evidenceContractDifferences({ releaseSha: "HEAD" })).toEqual([]);
  });
});
