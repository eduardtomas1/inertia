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
const recoveryWorkflow = parse(source(".github/workflows/rerun-unacquired.yml")) as WorkflowDoc;
const evidenceWorkflow = parse(source(".github/workflows/visual-evidence.yml")) as WorkflowDoc;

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
      if (file !== ".github/workflows/rerun-unacquired.yml") expect(doc.on.workflow_run, file).toBeUndefined();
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

  it("builds on the declared Node minimum and exercises the result on Node 22.13", () => {
    const { engines } = JSON.parse(source("package.json")) as { engines: { node: string } };
    const steps = ciWorkflow.jobs["node-22-minimum"]!.steps!;
    const setups = steps.filter((step) => step.uses?.startsWith("actions/setup-node@"));
    expect(setups).toHaveLength(2);
    expect(setups[1]!.uses).toBe(setups[0]!.uses);
    const sequence = steps.map((step) => step.with?.["node-version"] ?? step.run).filter(Boolean);
    expect(engines.node).toBe(`>=${sequence[0]} <23`);
    expect(sequence).toEqual([
      expect.stringMatching(/^22\.\d+\.\d+$/u),
      "npm ci --engine-strict",
      "npm run check:node-runtime",
      "22.13.0",
      expect.stringMatching(/^npm query .*--no-expect-results .*:semver\(22\.13\.0,/u),
      "node scripts/check-node-runtime-compatibility.mjs",
    ]);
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
    let servers = 0;
    for (const file of workflowFiles) {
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
        servers += xvfb.length;
      }
    }
    expect(servers).toBeGreaterThan(0);
  });

  it("clears the Windows ARM64 desktop right before the display-sensitive tests in CI and release", () => {
    const [ci, release] = [ciWorkflow, releaseWorkflow].map(({ jobs }) => {
      const steps = jobs.electron?.steps ?? [];
      const index = steps.findIndex(({ name }) => name === "Clear the Windows setup screens from the desktop");
      expect(steps[index + 1]?.name).toBe("Run display-sensitive Electron end-to-end tests");
      return steps[index];
    });
    expect(ci?.if).toBe("runner.os == 'Windows' && matrix.arch == 'arm64' && matrix.phase == 'display-sensitive'");
    expect(release).toEqual(ci);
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

describe("Runner recovery workflow contract", () => {
  it("watches completed CI and Release runs with only the rights a rerun needs", () => {
    expect(recoveryWorkflow.on).toEqual({ workflow_run: { workflows: ["CI", "Release"], types: ["completed"] } });
    expect([ciWorkflow.name, releaseWorkflow.name]).toEqual(["CI", "Release"]);
    const job = recoveryWorkflow.jobs.rerun;
    expect(job?.permissions).toEqual({ actions: "write", checks: "read", contents: "read", "pull-requests": "read" });
    expect(job?.if).toContain("github.event.workflow_run.conclusion != 'success'");
    expect(job?.if).toContain("github.event.workflow_run.event != 'schedule'");
  });

  it("runs the default branch's script, never the code of the run it recovers", () => {
    const [checkout, rerun] = recoveryWorkflow.jobs.rerun?.steps ?? [];
    expect(checkout?.with).toMatchObject({ ref: "${{ github.sha }}", "persist-credentials": false });
    expect(String(rerun?.with?.script)).toContain("scripts/ci/runner-acquisition.mjs");
    expect(source(".github/workflows/rerun-unacquired.yml")).not.toMatch(/workflow_run\.head_(?:sha|branch)/u);
  });
});

describe("Visual evidence workflow contract", () => {
  const captureSteps = evidenceWorkflow.jobs.capture?.steps ?? [];
  const buildSteps = evidenceWorkflow.jobs.build?.steps ?? [];
  const stepNamed = (steps: typeof captureSteps, name: string) => steps.find((step) => step.name === name);
  const run = (name: string) => stepNamed(captureSteps, name);

  it("runs only when a pull request is given its label, cancels superseded runs and stays out of merge-ready", () => {
    expect(evidenceWorkflow.on).toEqual({ pull_request: { types: ["labeled"], branches: ["main"] } });
    expect(evidenceWorkflow.jobs.build?.if).toBe("github.event.label.name == 'visual evidence'");
    expect(evidenceWorkflow.jobs.capture?.needs).toBe("build");
    expect(evidenceWorkflow.jobs.capture?.if).toBe("${{ needs.build.result == 'success' }}");
    const harness = [...source("scripts/visual-evidence.mjs").matchAll(/"((?:tests|scripts)\/[\w./-]+)"/gu)].map((match) => match[1]!);
    expect(harness.length).toBeGreaterThan(0);
    for (const file of harness) expect(existsSync(file), file).toBe(true);
    expect(evidenceWorkflow.concurrency).toEqual({
      group: "visual-evidence-${{ github.event.pull_request.number }}-${{ github.event.label.name }}",
      "cancel-in-progress": true,
    });
    expect(source(".github/workflows/ci.yml")).not.toContain("visual-evidence");
  });

  it.each([["build", buildSteps], ["capture", captureSteps]])("puts the pull request's harness on the base in the %s job", (_job, steps) => {
    const [merge, base] = steps;
    expect(merge?.with).toMatchObject({ ref: "${{ github.sha }}", "fetch-depth": 2 });
    expect(merge?.if).toBeUndefined();
    expect(base?.if).toBe("matrix.side == 'before'");
    expect(base?.run).toBe("git checkout --detach HEAD^1");
    const harness = stepNamed(steps, "Check out the pull request's harness");
    expect(harness?.if).toBe("matrix.side == 'before'");
    expect(harness?.with).toMatchObject({ ref: "${{ github.sha }}", path: "head-harness" });
    const install = stepNamed(steps, "Capture the base with the pull request's harness");
    expect(install?.if).toBe("matrix.side == 'before'");
    expect(install?.run).toContain("node head-harness/scripts/visual-evidence.mjs --install .");
  });

  it("treats only the before side as a baseline", () => {
    expect(run("Capture the screenshots under Xvfb")?.run).toContain("${{ matrix.side == 'before' && '--baseline' || '' }}");
  });

  it("builds each side once and hands that build to every capture", () => {
    expect(evidenceWorkflow.jobs.build?.strategy).toEqual({ "fail-fast": false, matrix: { side: ["before", "after"] } });
    expect(captureSteps.some((step) => step.run?.includes("electron-vite build"))).toBe(false);
    const kept = buildSteps.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(kept?.with).toMatchObject({ name: "build-${{ matrix.side }}", path: "visual-evidence-build.tar", "if-no-files-found": "error" });
    expect(stepNamed(buildSteps, "Pack the build")?.run).toBe("tar -cf visual-evidence-build.tar out resources/generated");
    const fetched = captureSteps.find((step) => step.uses?.startsWith("actions/download-artifact@"));
    expect(fetched?.with).toEqual({ name: kept?.with?.name });
    const order = [fetched!, run("Unpack the build")!, run("Capture the screenshots under Xvfb")!].map((step) => captureSteps.indexOf(step));
    expect(order).toEqual([...order].sort((first, second) => first - second));
    expect(run("Unpack the build")?.run).toBe("tar -xf visual-evidence-build.tar");
  });

  it("splits each set over the numbered parts and records the flows in a part of their own", () => {
    const parts = [1, 2, 3, 4];
    expect(evidenceWorkflow.jobs.capture?.strategy).toEqual({
      "fail-fast": false,
      matrix: {
        side: ["before", "after"],
        part: [...parts, "recordings"],
        exclude: [{ side: "before", part: "recordings" }],
      },
    });
    const capture = run("Capture the screenshots under Xvfb");
    expect(capture?.if).toBe("matrix.part != 'recordings'");
    expect(capture?.run).toContain(`node scripts/visual-evidence.mjs --out visual-evidence --shard \${{ matrix.part }}/${parts.length} `);
    const record = run("Record the flows under Xvfb");
    expect(record?.if).toBe("matrix.part == 'recordings'");
    expect(record?.run).toContain("node scripts/visual-evidence.mjs --recordings visual-evidence-recordings");
  });

  it("downloads the recorder only when its cache misses", () => {
    const restore = run("Restore the recorder Playwright records video with");
    expect(restore?.id).toBe("recorder");
    expect(restore?.uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/u);
    expect(restore?.with).toEqual({
      path: "~/.cache/ms-playwright",
      key: "playwright-recorder-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('node_modules/playwright-core/browsers.json') }}",
    });
    const install = run("Install the recorder Playwright records video with");
    expect(install?.run).toBe("npm exec -- playwright install ffmpeg");
    expect(install?.if).toContain("steps.recorder.outputs.cache-hit != 'true'");
    expect(captureSteps.indexOf(restore!)).toBeLessThan(captureSteps.indexOf(install!));
    expect(captureSteps.indexOf(install!)).toBeLessThan(captureSteps.indexOf(run("Record the flows under Xvfb")!));
  });

  it("builds what build:packaged builds, without the renderer budget gate, and still records the chunk sizes", () => {
    const { scripts } = JSON.parse(source("package.json")) as { scripts: Record<string, string> };
    const commands = (script: string): string[] => scripts[script]!.split(" && ");
    expect(scripts["prebuild:bundle"]).toBeDefined();
    const expected = commands("build:packaged").flatMap((command) => (command === "npm run build:bundle"
      ? ["npm run prebuild:bundle", ...commands("build:bundle")]
      : [command]))
      .filter((command) => command !== "npm run check:renderer-bundle")
      .map((command) => (command.startsWith("npm run ") ? command : `npm exec -- ${command}`));
    expect(expected).toContain("npm exec -- electron-vite build");
    const build = stepNamed(buildSteps, "Build the application bundle without the budget gate");
    expect(build?.run?.trim().split("\n").map((line) => line.trim())).toEqual(["set -euo pipefail", ...expected]);
    const sizes = stepNamed(buildSteps, "Record the renderer chunk sizes");
    expect(sizes?.run).toContain("node scripts/check-renderer-bundle.mjs --json out/renderer-bundle.json");
    expect(sizes?.run).toContain("|| echo");
    expect(buildSteps.indexOf(build!)).toBeLessThan(buildSteps.indexOf(sizes!));
    const share = run("Add the renderer chunk sizes to the first share");
    expect(share?.if).toBe("matrix.part == 1 && hashFiles('out/renderer-bundle.json') != ''");
    expect(share?.run).toBe("mkdir -p visual-evidence && cp out/renderer-bundle.json visual-evidence/");
  });

  it("uploads the sets under the names the comparison and its summary read", () => {
    const compareSteps = evidenceWorkflow.jobs.compare?.steps ?? [];
    const uploads = (steps: typeof captureSteps) => steps.filter((step) => step.uses?.startsWith("actions/upload-artifact@")).map((step) => step.with?.name);
    expect(uploads(captureSteps)).toEqual([
      "visual-evidence-part-${{ matrix.side }}-${{ matrix.part }}",
      "visual-evidence-recordings",
      "ci-test-results-visual-evidence-${{ matrix.side }}-${{ matrix.part }}",
      "ci-xvfb-log-visual-evidence-${{ matrix.side }}-${{ matrix.part }}",
    ]);
    expect(uploads(compareSteps)).toEqual(["visual-evidence-before", "visual-evidence-after", "visual-evidence-comparison"]);
    for (const side of ["before", "after"]) {
      expect(compareSteps.find((step) => step.name === `Join the ${side} set`)?.run)
        .toBe(`node scripts/ci/join-visual-evidence.mjs --out visual-evidence-${side} evidence/visual-evidence-part-${side}-*`);
    }
    expect(evidenceWorkflow.jobs.compare?.needs).toBe("capture");
    expect(evidenceWorkflow.jobs.compare?.if).toBe("${{ !cancelled() && needs.capture.result != 'skipped' }}");
    expect(compareSteps.find((step) => step.uses?.startsWith("actions/download-artifact@"))?.with).toEqual({
      pattern: "visual-evidence-*",
      path: "evidence",
    });
    const summarize = compareSteps.find((step) => step.run?.includes("compare-visual-evidence.mjs"))?.run ?? "";
    for (const argument of [
      "--before visual-evidence-before",
      "--after visual-evidence-after",
      "--recordings evidence/visual-evidence-recordings",
      '--pull-request-commit "$PULL_REQUEST_COMMIT"',
    ]) expect(summarize).toContain(argument);
    expect(compareSteps.find((step) => step.run === summarize)?.env).toEqual({
      PULL_REQUEST_COMMIT: "${{ github.event.pull_request.head.sha }}",
    });
    const summary = source("scripts/ci/visual-evidence-report.mjs");
    for (const artifact of ["visual-evidence-before", "visual-evidence-after", "visual-evidence-recordings"]) {
      expect(summary).toContain(artifact);
    }
  });
});
