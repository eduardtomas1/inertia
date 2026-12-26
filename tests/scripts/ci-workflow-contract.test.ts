import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import {
  createEvidencePlan,
  EVIDENCE_JOBS,
  outputsForEvidencePlan,
  PLATFORMS,
} from "../../scripts/ci/evidence-plan.mjs";

type WorkflowStep = {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  shell?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "continue-on-error"?: boolean;
};

type WorkflowJob = {
  name?: string;
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  "runs-on"?: string;
  outputs?: Record<string, string>;
  uses?: string;
  "continue-on-error"?: boolean;
  strategy?: {
    "fail-fast"?: boolean;
    "max-parallel"?: unknown;
    matrix?: unknown;
  };
  steps?: WorkflowStep[];
};

type WorkflowDoc = {
  name?: string;
  on: Record<string, Record<string, unknown>>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: unknown; queue?: string };
  jobs: Record<string, WorkflowJob>;
};

const source = (file: string) => readFileSync(file, "utf8");
const ciWorkflow = parse(source(".github/workflows/ci.yml")) as WorkflowDoc;
const releaseWorkflow = parse(source(".github/workflows/release-platforms.yml")) as WorkflowDoc;
const driftWorkflow = parse(source(".github/workflows/provider-contract-drift.yml")) as WorkflowDoc;

const workflowFiles = readdirSync(".github/workflows")
  .filter((name) => /\.ya?ml$/u.test(name))
  .sort()
  .map((name) => `.github/workflows/${name}`);
const actionFiles = readdirSync(".github/actions")
  .sort()
  .map((name) => `.github/actions/${name}/action.yml`);

function stepsOf(file: string): Array<WorkflowStep & { job?: string }> {
  const document = parse(source(file)) as {
    runs?: { steps?: WorkflowStep[] };
    jobs?: Record<string, WorkflowJob>;
  };
  if (document.runs) return document.runs.steps ?? [];
  return Object.entries(document.jobs ?? {}).flatMap(([job, entry]) => [
    ...(entry.uses ? [{ uses: entry.uses, job }] : []),
    ...(entry.steps ?? []).map((step) => ({ ...step, job })),
  ]);
}

describe("CI workflow security and supply-chain policies", () => {
  it("pins every external action to a 40-character commit SHA and disables checkout credential persistence", () => {
    let checkouts = 0;
    for (const file of [...workflowFiles, ...actionFiles]) {
      for (const step of stepsOf(file)) {
        if (!step.uses || step.uses.startsWith("./")) continue;
        expect(step.uses, `${file} ${step.name ?? step.job}`).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/u);
        if (!step.uses.startsWith("actions/checkout@")) continue;
        checkouts += 1;
        expect(step.with?.["persist-credentials"], `${file} ${step.job}`).toBe(false);
      }
    }
    expect(checkouts).toBeGreaterThan(0);
  });

  it("keeps least-privilege top-level permissions and forbids untrusted PR triggers or secrets in CI", () => {
    for (const file of workflowFiles) {
      const text = source(file);
      const doc = parse(text) as WorkflowDoc;
      expect(doc.permissions, file).toEqual({ contents: "read" });
      expect(doc.on.pull_request_target, file).toBeUndefined();
      expect(doc.on.workflow_run, file).toBeUndefined();
      if (file !== ".github/workflows/release-platforms.yml") {
        expect(text, file).not.toMatch(/\bsecrets\./u);
      }
    }
  });

  it("forbids cache restoration in release jobs, node-22-minimum, and uncached setup-node calls", () => {
    const releaseSteps = stepsOf(".github/workflows/release-platforms.yml");
    expect(releaseSteps.filter((step) => step.uses?.startsWith("actions/cache"))).toEqual([]);
    for (const step of releaseSteps) {
      if (step.uses === "./.github/actions/install-dependencies" || step.uses === "./.github/actions/install-linux-packages") {
        expect(step.with?.cache, `release ${step.job}`).toBe("false");
      }
      if (step.uses?.startsWith("actions/setup-node@")) {
        expect(step.with?.cache, `release ${step.job} must not set setup-node cache`).toBeUndefined();
        expect(step.with?.["package-manager-cache"], `release ${step.job} must disable package-manager-cache`).toBe(false);
      }
    }

    const minNodeSteps = ciWorkflow.jobs["node-22-minimum"]?.steps ?? [];
    for (const step of minNodeSteps.filter((entry) => entry.uses?.startsWith("actions/setup-node@"))) {
      expect(step.with?.cache).toBeUndefined();
      expect(step.with?.["package-manager-cache"]).toBe(false);
    }

    const depActionSteps = stepsOf(".github/actions/install-dependencies/action.yml");
    const setupNode = depActionSteps.find((step) => step.uses?.startsWith("actions/setup-node@"));
    expect(setupNode?.with?.["package-manager-cache"]).toBe(false);
    for (const step of depActionSteps.filter((entry) => entry.uses?.startsWith("actions/cache"))) {
      expect(step.if, step.name).toContain("inputs.cache == 'true'");
    }
  });

  it("installs Linux packages only after a signed index refresh and hash-verifies reused archives", () => {
    const text = source(".github/actions/install-linux-packages/action.yml");
    expect(text).not.toContain("/var/lib/apt/lists");
    expect(text).not.toMatch(/\[\s*trusted=yes|AllowUnauthenticated|allow-unauthenticated|allow-insecure/iu);
    expect(text).toContain("Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg");
    expect(text).toContain("--print-uris");
    expect(text).toContain("sha512sum");
    expect(text).toContain('sudo rm -f -- "$archives/$file"');
    expect(text).toContain("install --download-only");
    expect(text).toContain("install --no-download");
  });

  it("captures readelf output before grep in static-guardian checks (no SIGPIPE false green)", () => {
    for (const file of [".github/workflows/ci.yml", ".github/workflows/release-platforms.yml"]) {
      const steps = stepsOf(file).filter((step) => step.name === "Verify the packaged Linux guardian is static");
      expect(steps, file).toHaveLength(1);
      const run = steps[0]!.run ?? "";
      expect(run, file).not.toMatch(/readelf\b[^\n]*\|\s*grep/u);
      expect(run, file).toContain('readelf --program-headers "$guardian"');
      expect(run, file).toContain('readelf --dynamic "$guardian"');
    }
  });

  it("enforces production moderate audits and full dependency audits in CI and release", () => {
    const audits = (file: string) => stepsOf(file)
      .filter((step) => step.run?.startsWith("npm audit") || step.run === "npm run check:dependency-audit")
      .map(({ run }) => run);
    const expected = [
      "npm audit --omit=dev --audit-level=moderate",
      "npm run check:dependency-audit",
    ];
    expect(audits(".github/workflows/ci.yml")).toEqual([...expected, ...expected]);
    expect(audits(".github/workflows/release-platforms.yml")).toEqual(expected);
  });

  it("keeps every Xvfb server alive across clients and retains its log on failure", () => {
    const prefix = 'xvfb-run --auto-servernum -s "-screen 0 1280x1024x24 -noreset" -e "$RUNNER_TEMP/xvfb.log" ';
    for (const file of [".github/workflows/ci.yml", ".github/workflows/release-platforms.yml"]) {
      const doc = parse(source(file)) as WorkflowDoc;
      for (const [id, job] of Object.entries(doc.jobs)) {
        const steps = job.steps ?? [];
        const xvfb = steps.map((step, index) => ({ step, index })).filter(({ step }) => step.run?.includes("xvfb-run"));
        if (xvfb.length === 0) continue;
        for (const { step } of xvfb) {
          expect(step.run!.split("xvfb-run").length - 1, `${file} ${id}`).toBe(step.run!.split(prefix).length - 1);
        }
        const uploads = steps
          .map((step, index) => ({ step, index }))
          .filter(({ step }) => step.with?.path === "${{ runner.temp }}/xvfb.log");
        expect(uploads, `${file} ${id}`).toHaveLength(1);
        expect(uploads[0]!.step.if).toContain("failure()");
        expect(uploads[0]!.index).toBeGreaterThan(xvfb.at(-1)!.index);
      }
    }
  });
});

describe("CI trigger, planner, and merge-ready wiring", () => {
  it("scopes PR triggers to main without path filters and keeps merge-ready fail-closed", () => {
    expect(ciWorkflow.on.pull_request.branches).toEqual(["main"]);
    expect(ciWorkflow.on.pull_request.paths).toBeUndefined();
    expect(ciWorkflow.on.pull_request["paths-ignore"]).toBeUndefined();
    expect(ciWorkflow.on.pull_request.types).toEqual([
      "opened", "synchronize", "reopened", "ready_for_review", "converted_to_draft",
    ]);
    expect(ciWorkflow.on.merge_group).toBeUndefined();

    const mergeReady = ciWorkflow.jobs["merge-ready"]!;
    expect(mergeReady.name).toBe("merge-ready");
    expect(mergeReady.if).toBe("${{ !cancelled() }}");
    expect(mergeReady.needs).toEqual(["classify", ...Object.keys(EVIDENCE_JOBS)]);

    const gateStep = mergeReady.steps?.find((step) => step.run === "node scripts/ci/merge-ready.mjs");
    expect(gateStep).toBeDefined();
    expect(gateStep?.env?.RESULT_CLASSIFY).toBe("${{ needs.classify.result }}");
    for (const jobId of Object.keys(EVIDENCE_JOBS)) {
      const envKey = `RESULT_${jobId.toUpperCase().replaceAll("-", "_")}`;
      expect(gateStep?.env?.[envKey], envKey).toBe(`\${{ needs.${jobId}.result }}`);
    }
    expect(gateStep?.env?.NEEDS_JSON).toBeUndefined();
  });

  it("hands merge-ready's failure lines to a nightly reporter that reads jobs and annotations and writes only issues", () => {
    const mergeReady = ciWorkflow.jobs["merge-ready"]!;
    const gateStep = mergeReady.steps?.find((step) => step.run === "node scripts/ci/merge-ready.mjs");
    expect(gateStep?.id).toBe("evidence");
    expect(gateStep?.["continue-on-error"]).toBeUndefined();
    expect(mergeReady.outputs).toEqual({ failures: "${{ steps.evidence.outputs.failures }}" });
    expect(mergeReady.permissions).toEqual({ contents: "read" });

    const report = ciWorkflow.jobs["report-nightly"]!;
    expect(report.if).toBe(
      "${{ !cancelled() && github.event_name == 'schedule' && needs.merge-ready.result != 'cancelled' }}",
    );
    expect(report.permissions).toEqual({ actions: "read", checks: "read", contents: "read", issues: "write" });
    const reportStep = report.steps?.find((step) => step.uses?.startsWith("actions/github-script@"));
    expect(reportStep?.env).toEqual({
      MERGE_READY_RESULT: "${{ needs.merge-ready.result }}",
      MERGE_READY_FAILURES: "${{ needs.merge-ready.outputs.failures }}",
    });
    expect(String(reportStep?.with?.script)).toContain("mergeReadyFailures: process.env.MERGE_READY_FAILURES");
    expect(String(reportStep?.with?.script)).not.toContain("${{");
  });

  it("keeps a scheduled run's failure diagnostics for thirty days and a pull request's for seven", () => {
    const kept = ["test", "electron", "windows-unit"].flatMap((jobId) =>
      (ciWorkflow.jobs[jobId]!.steps ?? [])
        .filter((step) => step.uses?.startsWith("actions/upload-artifact@") && step.if?.startsWith("failure()"))
        .map((step) => [jobId, step.name, step.with?.["retention-days"]]));
    expect(kept).toEqual([
      ["test", "Keep failure diagnostics", "${{ github.event_name == 'schedule' && 30 || 7 }}"],
      ["test", "Keep Xvfb server log", "${{ github.event_name == 'schedule' && 30 || 7 }}"],
      ["electron", "Keep failure diagnostics", "${{ github.event_name == 'schedule' && 30 || 7 }}"],
      ["electron", "Keep Xvfb server log", "${{ github.event_name == 'schedule' && 30 || 7 }}"],
      ["windows-unit", "Keep Windows shard evidence", "${{ github.event_name == 'schedule' && 30 || 7 }}"],
    ]);
  });

  it("binds every CI checkout to github.sha and matches emitted plan outputs 1-to-1 with workflow jobs", () => {
    for (const [jobId, job] of Object.entries(ciWorkflow.jobs)) {
      for (const step of job.steps ?? []) {
        if (step.uses?.startsWith("actions/checkout@")) {
          expect(step.with?.ref, jobId).toBe("${{ github.sha }}");
        }
      }
    }

    const scenarios: Array<[string[], boolean]> = [
      [["README.md"], false],
      [["src/renderer/src/App.tsx"], false],
      [["src/server/provider/codex-app-server-harness.ts"], false],
      [["src/server/cad/cad-hosts.ts"], false],
      [["src/main/linux-singleton.ts"], false],
      [["src/server/database.ts"], false],
      [["package-lock.json"], false],
      [["package-lock.json"], true],
    ];

    for (const [paths, draft] of scenarios) {
      const selected = createEvidencePlan({
        head: "a".repeat(40),
        base: "b".repeat(40),
        paths,
        draft,
      });
      const outputs = Object.fromEntries(
        outputsForEvidencePlan(selected)
          .trim()
          .split("\n")
          .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
      );

      for (const key of Object.keys(outputs)) {
        expect(ciWorkflow.jobs.classify.outputs?.[key], `classify.outputs.${key}`)
          .toBe(`\${{ steps.changes.outputs.${key} }}`);
      }

      const selectedJobs = Object.keys(EVIDENCE_JOBS).filter((jobId) => {
        const job = ciWorkflow.jobs[jobId];
        expect(job, jobId).toBeDefined();
        if (!job?.if) return true;
        const match = /^needs\.classify\.outputs\.([a-z0-9_]+) == 'true'$/u.exec(job.if);
        expect(match, `Unexpected if condition for ${jobId}: ${job.if}`).not.toBeNull();
        return outputs[match![1]!] === "true";
      });

      expect(selectedJobs, `${paths.join(",")} draft=${String(draft)}`).toEqual(selected.requiredJobs);
    }
  });

  it("references only existing test files in every workflow run block", () => {
    const referenced = new Set<string>();
    for (const file of workflowFiles) {
      for (const step of stepsOf(file)) {
        for (const match of (step.run ?? "").matchAll(/\btests\/[A-Za-z0-9_./-]+\.(?:test|spec)\.tsx?\b/gu)) {
          referenced.add(match[0]);
        }
      }
    }
    expect(referenced.size).toBeGreaterThan(0);
    for (const testPath of referenced) {
      expect(existsSync(testPath), `Missing workflow-referenced test file: ${testPath}`).toBe(true);
    }
  });

  it("installs the Linux guardian toolchain in gate before running npm run build:bundle", () => {
    const gateSteps = ciWorkflow.jobs.gate?.steps ?? [];
    const bundleIndex = gateSteps.findIndex((step) => step.run?.includes("npm run build:bundle"));
    const muslIndex = gateSteps.findIndex(
      (step) => step.uses === "./.github/actions/install-linux-packages"
        && String(step.with?.packages ?? "").includes("musl-tools="),
    );
    expect(bundleIndex).toBeGreaterThan(-1);
    expect(muslIndex).toBeGreaterThan(-1);
    expect(muslIndex).toBeLessThan(bundleIndex);
    expect(gateSteps[muslIndex]?.if).toBe(gateSteps[bundleIndex]?.if);
  });

  it("checks out full tag history (fetch-depth: 0) in every job that runs the full unit suite", () => {
    const unitJobs: Array<[string, WorkflowJob | undefined]> = [
      ["ci.yml:pr-linux-core", ciWorkflow.jobs["pr-linux-core"]],
      ["ci.yml:test", ciWorkflow.jobs.test],
      ["ci.yml:windows-unit", ciWorkflow.jobs["windows-unit"]],
      ["ci.yml:macos-arm64-unit", ciWorkflow.jobs["macos-arm64-unit"]],
      ["ci.yml:macos-x64-unit", ciWorkflow.jobs["macos-x64-unit"]],
      ["release-platforms.yml:unit", releaseWorkflow.jobs.unit],
    ];
    for (const [label, job] of unitJobs) {
      const checkout = (job?.steps ?? []).find((step) => step.uses?.startsWith("actions/checkout@"));
      expect(checkout, label).toBeDefined();
      expect(checkout?.with?.["fetch-depth"], label).toBe(0);
    }
  });
});

describe("Release and provider-drift workflow contracts", () => {
  it("keeps release build targets aligned with scripts/ci/platforms.json and non-cancellable publication", () => {
    expect(releaseWorkflow.concurrency?.["cancel-in-progress"]).toBe(false);
    expect(releaseWorkflow.jobs.upload?.needs).toEqual(["release_identity", "evidence", "build", "unit", "electron"]);

    const buildMatrix = releaseWorkflow.jobs.build?.strategy?.matrix as {
      include: Array<{ platform: string; runner: string; arch: string; package_script: string; app_path: string }>;
    } | undefined;
    expect(buildMatrix).toBeDefined();
    const buildTargets = buildMatrix!.include;

    expect(buildTargets.map(({ platform }) => platform).sort()).toEqual(
      PLATFORMS.map(({ artifact }) => artifact).sort(),
    );
    for (const platform of PLATFORMS) {
      const target = buildTargets.find((entry) => entry.platform === platform.artifact);
      expect(target, platform.artifact).toMatchObject({
        runner: platform.runner,
        arch: platform.arch,
        package_script: platform.release_package_script,
        app_path: platform.app_path,
      });
    }
  });

  it("keeps provider contract drift scheduled, secret-free, and out of merge-ready", () => {
    expect(driftWorkflow.on.push).toBeUndefined();
    expect(driftWorkflow.on.pull_request).toBeUndefined();
    expect(ciWorkflow.jobs["merge-ready"]?.needs).not.toContain("provider-drift");
    expect(driftWorkflow.jobs["report-failure"]?.if).toContain("github.ref == 'refs/heads/main'");
    expect(driftWorkflow.jobs["report-failure"]?.if).toContain("needs.provider-drift.result != 'cancelled'");
    expect(driftWorkflow.jobs["report-failure"]?.["continue-on-error"]).not.toBe(true);
  });
});
