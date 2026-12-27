import { describe, expect, it } from "vitest";
import {
  createEvidencePlan,
  EVIDENCE_JOBS,
  evaluateMergeEvidence,
  outputsForEvidencePlan,
  planForGate,
  PLATFORMS,
} from "../../scripts/ci/evidence-plan.mjs";

const head = "a".repeat(40);
const sourceHead = "b".repeat(40);
const base = "c".repeat(40);

function plan(paths: string[], options = {}) {
  return createEvidencePlan({ head, sourceHead, base, paths, ...options });
}

function passingNeeds(selected: ReturnType<typeof createEvidencePlan>) {
  const results: Record<string, string> = { classify: "success" };
  for (const job of Object.keys(EVIDENCE_JOBS)) {
    results[job] = selected.requiredJobs.includes(job) ? "success" : "skipped";
  }
  return results;
}

function parseOutputs(raw: string): Record<string, string> {
  return Object.fromEntries(
    raw.trim().split("\n").map((line) => {
      const idx = line.indexOf("=");
      return [line.slice(0, idx), line.slice(idx + 1)];
    }),
  );
}

describe("platforms configuration", () => {
  it("keeps all six platforms and leaves macOS arm64 time for its unit suite and its package", () => {
    expect(PLATFORMS.map(({ artifact }) => artifact)).toEqual([
      "linux-x64",
      "linux-arm64",
      "windows-x64",
      "windows-arm64",
      "macos-arm64",
      "macos-x64",
    ]);
    const macArm = PLATFORMS.find(({ artifact }) => artifact === "macos-arm64");
    expect(macArm?.timeout_minutes).toBe(75);
  });
});

describe("evidence plan tiers and lanes", () => {
  it("runs only gate for docs and gate_only changes, enabling user_docs when user docs change", () => {
    const internalDocs = plan(["docs/CI_EVIDENCE.md"]);
    expect(internalDocs.tier).toBe("docs");
    expect(internalDocs.requiredJobs).toEqual(["gate"]);
    expect(internalDocs.platforms).toEqual([]);
    expect(internalDocs.userDocs).toBe(false);
    expect([internalDocs.platformBenchmarks, internalDocs.desktopBenchmarks]).toEqual([false, false]);
    expect(internalDocs.performanceSmoke).toBe(false);

    const readme = plan(["README.md"]);
    expect(readme.tier).toBe("docs");
    expect(readme.requiredJobs).toEqual(["gate"]);
    expect(readme.userDocs).toBe(true);

    const versionOnly = plan(["package.json", "package-lock.json"], {
      versionOnlyPackageFiles: ["package.json", "package-lock.json"],
    });
    expect(versionOnly.tier).toBe("gate_only");
    expect(versionOnly.requiredJobs).toEqual(["gate"]);
    expect(versionOnly.platforms).toEqual([]);
  });

  it("routes renderer, provider, and cad tiers to their targeted sentinel jobs", () => {
    const renderer = plan(["src/renderer/src/App.tsx"]);
    expect(renderer.tier).toBe("renderer");
    expect(renderer.platforms).toEqual([]);
    expect(renderer.renderer).toBe(true);
    expect(renderer.performanceSmoke).toBe(true);
    expect(renderer.requiredJobs).toEqual(["gate", "pr-linux-core", "pr-linux-lifecycle"]);

    const provider = plan(["src/server/provider/acp-auth.ts"]);
    expect(provider.tier).toBe("provider");
    expect(provider.platforms).toEqual([]);
    expect(provider.renderer).toBe(false);
    expect(provider.requiredJobs).toEqual([
      "gate",
      "pr-linux-core",
      "pr-linux-lifecycle",
      "pr-windows-lifecycle",
      "pr-macos-lifecycle",
    ]);

    const cad = plan(["src/server/cad/cad-hosts.ts"]);
    expect(cad.tier).toBe("cad");
    expect(cad.platforms).toEqual([]);
    expect(cad.requiredJobs).toEqual([
      "gate",
      "cad-sketchup",
      "cad-autocad",
      "pr-linux-core",
      "pr-linux-lifecycle",
      "pr-windows-lifecycle",
      "pr-macos-lifecycle",
    ]);
  });

  it("routes os_packaging changes only to the affected OS targets without duplicating sentinels", () => {
    const linuxPkg = plan(["scripts/validate-linux-package.mjs"]);
    expect(linuxPkg.tier).toBe("os_packaging");
    expect(linuxPkg.platforms).toEqual(["linux-x64", "linux-arm64"]);
    expect(linuxPkg.requiredJobs).toEqual(["gate", "node-22-minimum", "test", "electron"]);
    expect(linuxPkg.matrix.include.map((entry) => [entry.artifact, entry.run_recovery_e2e])).toEqual([
      ["linux-x64", false],
      ["linux-arm64", true],
    ]);
    expect(linuxPkg.electronMatrix.include.map(({ check }) => check)).toEqual([
      "Linux x64 Electron (display-sensitive)",
      "Linux x64 Electron (isolated)",
    ]);

    const winPlusProvider = plan(["resources/installer.nsh", "src/server/provider/acp-auth.ts"]);
    expect(winPlusProvider.tier).toBe("os_packaging");
    expect(winPlusProvider.platforms).toEqual(["windows-x64", "windows-arm64"]);
    expect(winPlusProvider.requiredJobs).toEqual([
      "gate",
      "node-22-minimum",
      "pr-linux-core",
      "pr-linux-lifecycle",
      "pr-macos-lifecycle",
      "test",
      "electron",
      "windows-unit",
    ]);
    expect(winPlusProvider.requiredJobs).not.toContain("pr-windows-lifecycle");
  });

  it("selects primary 3 platforms for primary tier and all 6 (with inline sibling recovery) for native PRs", () => {
    const primary = plan(["src/server/database.ts"]);
    expect(primary.tier).toBe("primary");
    expect(primary.platforms).toEqual(["linux-x64", "windows-x64", "macos-arm64"]);
    expect(primary.requiredJobs).toEqual([
      "gate",
      "node-22-minimum",
      "test",
      "electron",
      "windows-unit",
    ]);
    expect(primary.performanceSmoke).toBe(true);
    expect([primary.platformBenchmarks, primary.desktopBenchmarks]).toEqual([false, true]);
    expect(primary.matrix.include.every((entry) => entry.run_recovery_e2e === false)).toBe(true);
    expect(primary.electronMatrix.include).toHaveLength(7);

    const nativePr = plan(["package-lock.json"]);
    expect(nativePr.tier).toBe("native");
    expect([nativePr.platformBenchmarks, nativePr.desktopBenchmarks]).toEqual([false, true]);
    expect(nativePr.platforms).toEqual([
      "linux-x64",
      "linux-arm64",
      "windows-x64",
      "windows-arm64",
      "macos-arm64",
      "macos-x64",
    ]);
    expect(nativePr.requiredJobs).toEqual([
      "gate",
      "node-22-minimum",
      "test",
      "electron",
      "windows-unit",
      "macos-x64-unit",
    ]);
    expect(nativePr.matrix.include.map((entry) => [entry.artifact, entry.run_recovery_e2e])).toEqual([
      ["linux-x64", false],
      ["linux-arm64", true],
      ["windows-x64", false],
      ["windows-arm64", true],
      ["macos-arm64", false],
      ["macos-x64", true],
    ]);
    // On PR, only primary 3 run dedicated Electron matrix jobs.
    expect(nativePr.electronMatrix.include.map(({ check }) => check)).toEqual([
      "Linux x64 Electron (display-sensitive)",
      "Linux x64 Electron (isolated)",
      "Windows x64 Electron (display-sensitive)",
      "Windows x64 Electron (isolated 1/2)",
      "Windows x64 Electron (isolated 2/2)",
      "macOS arm64 Electron (display-sensitive)",
      "macOS arm64 Electron (isolated)",
    ]);
  });

  it("runs complete 6-target certification, benchmarks, CAD, user_docs, and macOS x64 units on nightly", () => {
    const nightly = plan(["README.md"], { event: "schedule" });
    expect(nightly.lane).toBe("nightly");
    expect([nightly.platformBenchmarks, nightly.desktopBenchmarks]).toEqual([true, true]);
    expect(nightly.userDocs).toBe(true);
    expect(nightly.platforms).toHaveLength(6);
    expect(nightly.requiredJobs).toEqual([
      "gate",
      "node-22-minimum",
      "cad-sketchup",
      "cad-autocad",
      "test",
      "electron",
      "windows-unit",
      "macos-x64-unit",
    ]);
    expect(nightly.matrix.include.every((entry) => entry.run_recovery_e2e === false)).toBe(true);
    // Natural forward platform order (no reversed nightly ordering).
    expect(nightly.electronMatrix.include.map(({ check }) => check)).toEqual([
      "Linux x64 Electron (display-sensitive)",
      "Linux x64 Electron (isolated)",
      "Linux ARM64 Electron (display-sensitive)",
      "Linux ARM64 Electron (isolated)",
      "Windows x64 Electron (display-sensitive)",
      "Windows x64 Electron (isolated 1/2)",
      "Windows x64 Electron (isolated 2/2)",
      "Windows ARM64 Electron (display-sensitive)",
      "Windows ARM64 Electron (isolated 1/2)",
      "Windows ARM64 Electron (isolated 2/2)",
      "macOS arm64 Electron (display-sensitive)",
      "macOS arm64 Electron (isolated)",
      "macOS x64 Electron (display-sensitive)",
      "macOS x64 Electron (isolated 1/2)",
      "macOS x64 Electron (isolated 2/2)",
    ]);
    expect(nightly.electronMatrix.include.filter((entry) => entry.runtime_recovery).map(({ check }) => check)).toEqual([
      "Linux x64 Electron (isolated)",
      "Linux ARM64 Electron (isolated)",
      "Windows x64 Electron (isolated 2/2)",
      "Windows ARM64 Electron (isolated 2/2)",
      "macOS arm64 Electron (isolated)",
      "macOS x64 Electron (isolated 2/2)",
    ]);
  });

  it("treats draft PRs, main pushes, main-reused pushes, and unknown events (including removed merge_group) properly", () => {
    const draft = plan(["package-lock.json"], { draft: true });
    expect(draft.lane).toBe("draft");
    expect(draft.platforms).toEqual([]);
    expect(draft.requiredJobs).toEqual(["gate", "pr-linux-core", "pr-linux-lifecycle"]);
    expect(draft.performanceSmoke).toBe(false);
    expect([draft.platformBenchmarks, draft.desktopBenchmarks]).toEqual([false, false]);

    const mainNative = plan(["package-lock.json"], { event: "push" });
    expect(mainNative.lane).toBe("main");
    expect(mainNative.requiredJobs).toContain("macos-x64-unit");
    expect([mainNative.platformBenchmarks, mainNative.desktopBenchmarks]).toEqual([false, false]);

    const reusedRun = { runId: 7, pullRequest: 12, sourceHead: "d".repeat(40) };
    // Even benchmark changes reuse certified PR runs on main (no measuredPerformance exception).
    const reused = plan(["benchmarks/data-throughput.test.ts"], { event: "push", reusedRun });
    expect(reused.lane).toBe("main-reused");
    expect(reused.reusedRun).toEqual(reusedRun);
    expect(reused.requiredJobs).toEqual(["gate"]);
    expect(reused.platforms).toEqual([]);
    expect([reused.platformBenchmarks, reused.desktopBenchmarks]).toEqual([false, false]);
    expect(reused.userDocs).toBe(false);

    // Missing base on push fails open to all 6 targets.
    expect(plan(["README.md"], { event: "push", base: null, reusedRun }).platforms).toHaveLength(6);

    // merge_group is no longer supported; unknown events fail open to complete 6-target certification.
    const unknown = plan(["README.md"], { event: "merge_group" });
    expect(unknown.lane).toBe("unknown");
    expect(unknown.platforms).toHaveLength(6);
    expect(unknown.requiredJobs).toContain("macos-x64-unit");
  });

  it("keeps compact plan_json well under 4 KiB even for a 5,000-file PR and omits dead gate output", () => {
    const manyPaths = Array.from({ length: 5000 }, (_, i) => `src/renderer/src/generated-${i}.ts`);
    const selected = plan(manyPaths);
    const compact = planForGate(selected);
    expect(compact.schemaVersion).toBe(2);
    expect(compact.changedFileCount).toBe(5000);
    expect("paths" in compact).toBe(false);
    expect("reasons" in compact).toBe(false);

    const rawOutputs = outputsForEvidencePlan(selected);
    const outputs = parseOutputs(rawOutputs);
    expect(Buffer.byteLength(outputs.plan_json!, "utf8")).toBeLessThan(4096);
    expect(JSON.parse(outputs.plan_json!)).toEqual(compact);
    expect("gate" in outputs).toBe(false);
    expect("lineage" in outputs).toBe(false);
    expect(outputs.user_docs).toBe("false");
    expect(outputs.cad_sketchup).toBe("false");
    expect(outputs.cad_autocad).toBe("false");
    expect(outputs.platform_benchmarks).toBe("false");
    expect(outputs.desktop_benchmarks).toBe("false");
    expect(outputs.pr_linux_core).toBe("true");
    expect(outputs.pr_linux_lifecycle).toBe("true");
  });
});

describe("merge-ready evidence evaluation", () => {
  it("accepts complete passing needsResults for both full and compact gate plans", () => {
    for (const selected of [
      plan(["package-lock.json"]),
      plan(["README.md"]),
      plan(["src/server/cad/cad-hosts.ts"]),
      plan(["benchmarks/data-throughput.test.ts"], {
        event: "push",
        reusedRun: { runId: 7, pullRequest: 12, sourceHead: "d".repeat(40) },
      }),
    ]) {
      const compact = planForGate(selected);
      expect(evaluateMergeEvidence(compact, {
        head,
        sourceHead,
        event: selected.event,
        draft: false,
        needsResults: passingNeeds(selected),
      })).toEqual([]);
    }
  });

  it("rejects mismatched identity, event, schemaVersion, draft PRs, and failed/missing/unplanned jobs", () => {
    const selected = plan(["src/server/database.ts"]);
    const compact = planForGate(selected);

    expect(evaluateMergeEvidence(null, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: passingNeeds(selected),
    })).toEqual(["Plan identity does not match the exact candidate."]);

    expect(evaluateMergeEvidence({ ...compact, schemaVersion: 1 as unknown as 2 }, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: passingNeeds(selected),
    })).toEqual(["Plan identity does not match the exact candidate."]);

    expect(evaluateMergeEvidence(compact, {
      head: base, sourceHead, event: "pull_request", draft: false, needsResults: passingNeeds(selected),
    })).toEqual(["Plan identity does not match the exact candidate."]);

    expect(evaluateMergeEvidence(compact, {
      head, sourceHead, event: "push", draft: false, needsResults: passingNeeds(selected),
    })).toContain("Plan event does not match the workflow context.");

    expect(evaluateMergeEvidence(compact, {
      head, sourceHead, event: "pull_request", draft: true, needsResults: passingNeeds(selected),
    }).join(" ")).toContain("Draft pull requests cannot merge");

    const draftPlan = planForGate(plan(["README.md"], { draft: true }));
    expect(evaluateMergeEvidence(draftPlan, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: passingNeeds(plan(["README.md"], { draft: true })),
    }).join(" ")).toContain("Draft pull requests cannot merge");

    const failedClassify = { ...passingNeeds(selected), classify: "failure" };
    expect(evaluateMergeEvidence(compact, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: failedClassify,
    })).toContain("Classification did not succeed.");

    const failedRequired = { ...passingNeeds(selected), "windows-unit": "failure" };
    expect(evaluateMergeEvidence(compact, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: failedRequired,
    })).toContain("Required job windows-unit: failure.");

    const unplannedFailed = { ...passingNeeds(selected), "cad-sketchup": "failure" };
    expect(evaluateMergeEvidence(compact, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: unplannedFailed,
    })).toContain("Unplanned job cad-sketchup had unexpected result: failure.");

    const missingGate = { ...compact, requiredJobs: ["test"] };
    expect(evaluateMergeEvidence(missingGate, {
      head, sourceHead, event: "pull_request", draft: false, needsResults: passingNeeds(selected),
    })).toContain("Plan is missing the mandatory gate job.");
  });
});
