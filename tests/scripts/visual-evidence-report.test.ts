import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";

import {
  ABSENT_ANNOTATION,
  bundleTable,
  captureManifest,
  compareCaptures,
  differingPixels,
  evidenceSummary,
  parseBundleMeasurements,
  type EvidenceCapture,
} from "../../scripts/ci/visual-evidence-report.mjs";

const test = (title: string, status: string, annotations: Array<{ type: string; description?: string }> = []) => ({
  title,
  tests: [{ status, annotations }],
});

describe("visual evidence manifest", () => {
  it("records each evidence test as captured, absent from the build or failed", () => {
    const manifest = captureManifest({
      suites: [{
        specs: [
          test("welcome-light-1440x920", "expected"),
          test("whats-new-opening-light-1440x920", "skipped", [{ type: "skip" }, { type: ABSENT_ANNOTATION, description: "0.0.97" }]),
        ],
        suites: [{ specs: [test("settings-light-1440x920", "unexpected"), test("toast-light-1440x920", "skipped")] }],
      }],
    });
    expect(manifest).toEqual([
      { name: "settings-light-1440x920", status: "failed" },
      { name: "toast-light-1440x920", status: "failed" },
      { name: "welcome-light-1440x920", status: "captured" },
      { name: "whats-new-opening-light-1440x920", status: "absent", since: "0.0.97" },
    ]);
  });

  it("refuses two evidence tests with one name", () => {
    expect(() => captureManifest({
      suites: [{ specs: [test("welcome-light-1440x920", "expected"), test("welcome-light-1440x920", "expected")] }],
    })).toThrow("Two evidence tests are named welcome-light-1440x920.");
  });

  it("uses the annotation the harness puts on a surface the build does not have", () => {
    expect(readFileSync("tests/e2e/support/visual-evidence.ts", "utf8")).toContain(`const ABSENT_ANNOTATION = "${ABSENT_ANNOTATION}";`);
  });

  it("is copied into a base checkout together with every evidence spec and support file", () => {
    const script = readFileSync("scripts/visual-evidence.mjs", "utf8");
    const harness = [
      ...readdirSync("tests/e2e").filter((name) => /^visual-evidence.*\.spec\.ts$/u.test(name)).map((name) => `tests/e2e/${name}`),
      ...readdirSync("tests/e2e/support").filter((name) => /^visual-evidence.*\.ts$/u.test(name)).map((name) => `tests/e2e/support/${name}`),
    ];
    expect(harness.length).toBeGreaterThan(0);
    for (const file of harness) expect(script, file).toContain(`"${file}"`);
  });
});

describe("visual evidence comparison", () => {
  it("reads the measured bytes from a passing and from a failing bundle check", () => {
    expect(parseBundleMeasurements([
      "Renderer bundle measurements:",
      "  coreJavaScript: 2974.5 KiB (3045908 bytes) / 2974.8 KiB (3046169 bytes)",
      "  morphiconsJavaScript: 20.2 KiB (20732 bytes) / 20.2 KiB (20732 bytes)",
      "  transcriptJavaScript: 784.0 KiB (802844 bytes) / 783.9 KiB (802700 bytes)",
      "Error: Renderer bundle budgets failed:",
      "transcriptJavaScript: 784.0 KiB (802844 bytes) exceeds 783.9 KiB (802700 bytes)",
    ].join("\n"))).toEqual({ coreJavaScript: 3045908, morphiconsJavaScript: 20732, transcriptJavaScript: 802844 });
    expect(parseBundleMeasurements("deferredChatDetailsJavaScript: 39.7 KiB (40689 bytes) exceeds 35.3 KiB (36119 bytes)"))
      .toEqual({ deferredChatDetailsJavaScript: 40689 });
  });

  it("counts the pixels that differ in any channel", () => {
    const before = [0, 0, 0, 255, 10, 20, 30, 255, 1, 2, 3, 255];
    const after = [0, 0, 0, 255, 10, 21, 30, 255, 1, 2, 3, 254];
    expect(differingPixels(before, before)).toBe(0);
    expect(differingPixels(before, after)).toBe(2);
    expect(() => differingPixels(before, after.slice(4))).toThrow("same size");
  });

  it("sorts captures into changed, unchanged, new and failed", async () => {
    const before: EvidenceCapture[] = [
      { name: "composer-dark", status: "captured" },
      { name: "settings-dark", status: "captured" },
      { name: "sidebar-dark", status: "failed" },
      { name: "toast-dark", status: "captured" },
      { name: "whats-new-dark", status: "absent", since: "0.0.97" },
    ];
    const after: EvidenceCapture[] = [
      { name: "composer-dark", status: "captured" },
      { name: "groups-dark", status: "captured" },
      { name: "settings-dark", status: "captured" },
      { name: "sidebar-dark", status: "captured" },
      { name: "toast-dark", status: "failed" },
      { name: "whats-new-dark", status: "captured" },
    ];
    const differences: Record<string, { differing: number; total: number }> = {
      "composer-dark": { differing: 0, total: 100 },
      "settings-dark": { differing: 40, total: 100 },
    };
    const comparison = await compareCaptures({ before, after, difference: async (name) => differences[name]! });
    expect(comparison).toEqual({
      changed: [{ name: "settings-dark", differing: 40, total: 100 }],
      unchanged: ["composer-dark"],
      added: ["groups-dark", "whats-new-dark"],
      failedBefore: ["sidebar-dark"],
      failedAfter: ["toast-dark"],
    });
  });

  it("writes the pairs, the new captures, the recordings and the chunk sizes into the summary", () => {
    expect(bundleTable({ core: 1000, gone: 5 }, { core: 1250, fresh: 7 })).toEqual([
      "| Chunk | Before (bytes) | After (bytes) | Difference |",
      "| --- | ---: | ---: | ---: |",
      "| `core` | 1,000 | 1,250 | +250 |",
      "| `gone` | 5 | – | removed |",
      "| `fresh` | – | 7 | new |",
    ]);
    const summary = evidenceSummary({
      beforeCommit: "c2db1057f",
      afterCommit: "95845166e",
      comparison: {
        changed: [{ name: "settings-dark", differing: 4200, total: 1_324_800 }, { name: "composer-dark", differing: 3, total: 1_324_800 }],
        unchanged: ["welcome-dark"],
        added: ["whats-new-dark"],
        failedBefore: [],
        failedAfter: ["toast-dark"],
      },
      recordings: [{ name: "whats-new", status: "captured" }, { name: "groups-drag", status: "failed" }],
      bundle: { before: { core: 1000 }, after: { core: 990 } },
    });
    expect(summary).toContain("Before `c2db1057f`, after `95845166e`.");
    expect(summary).toContain("3 pairs compared: 2 differ, 1 match pixel for pixel. 1 captures are new in the after set.");
    expect(summary).toContain("**1 captures failed on the after build.**");
    expect(summary).toContain("| `settings-dark` | 4,200 | 0.32% |");
    expect(summary).toContain("| `composer-dark` | 3 | under 0.01% |");
    expect(summary).toContain("<details><summary>New in the after set (1)</summary>");
    expect(summary).toContain("- `groups-drag.webm` (failed)");
    expect(summary).toContain("| `core` | 1,000 | 990 | −10 |");
  });
});

describe("visual evidence comparison command", () => {
  let directory: string | null = null;

  afterEach(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = null;
  });

  it("compares the screenshots of two capture folders pixel by pixel", () => {
    directory = mkdtempSync(join(tmpdir(), "inertia-visual-evidence-test-"));
    const paint = (side: string, name: string, color: string, width = 4) => {
      const canvas = createCanvas(width, 4);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, 4);
      context.fillStyle = color;
      context.fillRect(0, 0, 2, 2);
      writeFileSync(join(directory!, side, `${name}.png`), canvas.toBuffer("image/png"));
    };
    const captures = ["same", "changed", "resized"].map((name): EvidenceCapture => ({ name, status: "captured" }));
    for (const side of ["before", "after"]) {
      mkdirSync(join(directory, side));
      writeFileSync(join(directory, side, "manifest.json"), JSON.stringify({ captures }));
      writeFileSync(join(directory, side, "renderer-bundle.txt"), `  coreJavaScript: 1.0 KiB (${side === "before" ? 1024 : 1034} bytes) / 2.0 KiB (2048 bytes)\n`);
      paint(side, "same", "#000000");
    }
    paint("before", "changed", "#000000");
    paint("after", "changed", "#ff0000");
    paint("before", "resized", "#000000");
    paint("after", "resized", "#000000", 8);

    const out = join(directory, "comparison.md");
    execFileSync(process.execPath, [
      "scripts/ci/compare-visual-evidence.mjs",
      "--before", join(directory, "before"),
      "--after", join(directory, "after"),
      "--recordings", join(directory, "recordings"),
      "--before-commit", "aaaaaaa",
      "--after-commit", "bbbbbbb",
      "--out", out,
    ], { env: { ...process.env, GITHUB_STEP_SUMMARY: "" }, stdio: "pipe" });

    const summary = readFileSync(out, "utf8");
    expect(summary).toContain("3 pairs compared: 2 differ, 1 match pixel for pixel. 0 captures are new in the after set.");
    expect(summary).toContain("| `resized` | size changed | – |");
    expect(summary).toContain("| `changed` | 4 | 25.00% |");
    expect(summary).toContain("| `coreJavaScript` | 1,024 | 1,034 | +10 |");
  });
});
