import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACCEPT_GROWTH_COMMAND,
  CEILING_HEADROOM_BYTES,
  CEILINGS_FILE,
  budgetSnapshot,
  budgetTable,
  ceilingsFor,
  compareBudgets,
  enforceRendererBundleBudgets,
  failureReport,
  failureSummary,
  parseBudgetArguments,
  parseCeilings,
  serializeCeilings,
} from "../../scripts/renderer-bundle-budgets.mjs";

const measurements = { coreJavaScript: 3_000_000, transcriptJavaScript: 800_000, colorThemesCss: 17_000 };

describe("renderer bundle ceilings", () => {
  it("sets every ceiling to the measured size plus one fixed headroom", () => {
    expect(CEILING_HEADROOM_BYTES).toBe(512);
    expect(ceilingsFor(measurements)).toEqual({
      colorThemesCss: 17_512,
      coreJavaScript: 3_000_512,
      transcriptJavaScript: 800_512,
    });
    expect(Object.keys(ceilingsFor(measurements))).toEqual([
      "colorThemesCss", "coreJavaScript", "transcriptJavaScript",
    ]);
  });

  it("accepts a build that differs from the written one by up to the headroom", () => {
    const ceilings = ceilingsFor(measurements);
    const grownBy = (bytes: number) => ({ ...measurements, coreJavaScript: measurements.coreJavaScript + bytes });

    expect(compareBudgets(measurements, ceilings).ok).toBe(true);
    expect(compareBudgets(grownBy(CEILING_HEADROOM_BYTES), ceilings).ok).toBe(true);
    expect(compareBudgets(grownBy(CEILING_HEADROOM_BYTES + 1), ceilings).ok).toBe(false);
    expect(compareBudgets(grownBy(-40_000), ceilings).ok).toBe(true);
  });

  it("stores one whole number per closure on its own line in name order", () => {
    const text = serializeCeilings({ transcriptJavaScript: 800_512, colorThemesCss: 17_512, coreJavaScript: 3_000_512 });

    expect(text).toBe([
      "{",
      '  "colorThemesCss": 17512,',
      '  "coreJavaScript": 3000512,',
      '  "transcriptJavaScript": 800512',
      "}",
      "",
    ].join("\n"));
    expect(parseCeilings(text)).toEqual({ colorThemesCss: 17_512, coreJavaScript: 3_000_512, transcriptJavaScript: 800_512 });
  });

  it("rejects ceilings that are not whole byte counts", () => {
    for (const text of [
      '{ "coreJavaScript": "3000000 + 512" }',
      '{ "coreJavaScript": 3000000.5 }',
      '{ "coreJavaScript": -1 }',
      '{ "coreJavaScript": null }',
      '{ "coreJavaScript": { "bytes": 1 } }',
      "[3000000]",
      "3000000",
      "null",
    ]) {
      expect(() => parseCeilings(text), text).toThrow(CEILINGS_FILE);
    }
    expect(() => parseCeilings("{")).toThrow(SyntaxError);
  });

  it("keeps the checked-in ceilings in the written form", async () => {
    const text = await readFile(resolve(CEILINGS_FILE), "utf8");

    expect(serializeCeilings(parseCeilings(text))).toBe(text);
    expect(Object.keys(parseCeilings(text)).length).toBeGreaterThan(0);
  });
});

describe("renderer bundle budget comparison", () => {
  const ceilings = { coreJavaScript: 2_999_000, transcriptJavaScript: 800_000, colorThemesCss: 18_000, retiredJavaScript: 4_096 };
  const report = compareBudgets({ ...measurements, newJavaScript: 1_234 }, ceilings);

  it("reports every measured and every budgeted closure in name order", () => {
    expect(report.ok).toBe(false);
    expect(report.rows).toEqual([
      { name: "colorThemesCss", measured: 17_000, ceiling: 18_000, headroom: 1_000, status: "within" },
      { name: "coreJavaScript", measured: 3_000_000, ceiling: 2_999_000, headroom: -1_000, status: "over" },
      { name: "newJavaScript", measured: 1_234, ceiling: null, headroom: null, status: "unbudgeted" },
      { name: "retiredJavaScript", measured: null, ceiling: 4_096, headroom: null, status: "unmeasured" },
      { name: "transcriptJavaScript", measured: 800_000, ceiling: 800_000, headroom: 0, status: "within" },
    ]);
  });

  it("refuses a measurement that is not a whole byte count", () => {
    expect(() => compareBudgets({ coreJavaScript: 1.5 }, {})).toThrow("coreJavaScript");
    expect(() => compareBudgets({ coreJavaScript: Number.NaN }, {})).toThrow("coreJavaScript");
  });

  it("prints one table row per closure with measured size, ceiling and headroom left", () => {
    expect(budgetTable(report).split("\n")).toEqual([
      "Renderer bundle budgets, in bytes:",
      "closure                measured    ceiling  headroom left",
      "colorThemesCss           17,000     18,000          1,000",
      "coreJavaScript        3,000,000  2,999,000         -1,000  over",
      "newJavaScript             1,234          -              -  unbudgeted",
      "retiredJavaScript             -      4,096              -  unmeasured",
      "transcriptJavaScript    800,000    800,000              0",
      "2 of 5 closures are within their ceilings.",
    ]);
  });

  it("names each failing closure, the amount over and the command that accepts the growth", () => {
    expect(failureReport(report).split("\n")).toEqual([
      "Renderer bundle budgets failed for 3 of 5 closures:",
      "  coreJavaScript: 1,000 bytes over (measured 3,000,000, ceiling 2,999,000)",
      "  newJavaScript: measured 1,234 bytes and has no ceiling",
      "  retiredJavaScript: has a ceiling of 4,096 bytes and is no longer measured",
      "If the growth is intended, accept it and commit the changed ceilings:",
      `  ${ACCEPT_GROWTH_COMMAND}`,
    ]);
    expect(ACCEPT_GROWTH_COMMAND).toBe("npm run check:renderer-bundle -- --write");
  });

  it("summarises only the failing closures for the job summary", () => {
    const summary = failureSummary(report);

    expect(summary).toContain("| `coreJavaScript` | 3,000,000 | 2,999,000 | -1,000 | over |");
    expect(summary).toContain("| `newJavaScript` | 1,234 | - | - | unbudgeted |");
    expect(summary).toContain("| `retiredJavaScript` | - | 4,096 | - | unmeasured |");
    expect(summary).not.toContain("colorThemesCss");
    expect(summary).not.toContain("transcriptJavaScript");
    expect(summary).toContain(`\`${ACCEPT_GROWTH_COMMAND}\``);
    expect(summary.endsWith("\n")).toBe(true);
  });

  it("exports measured sizes and ceilings by closure name", () => {
    expect(budgetSnapshot(report)).toEqual({
      measured: { colorThemesCss: 17_000, coreJavaScript: 3_000_000, newJavaScript: 1_234, transcriptJavaScript: 800_000 },
      ceilings: { colorThemesCss: 18_000, coreJavaScript: 2_999_000, retiredJavaScript: 4_096, transcriptJavaScript: 800_000 },
    });
  });
});

describe("renderer bundle budget options", () => {
  it("reads the check, write and JSON forms", () => {
    expect(parseBudgetArguments([])).toEqual({ write: false, jsonPath: null });
    expect(parseBudgetArguments(["--write"])).toEqual({ write: true, jsonPath: null });
    expect(parseBudgetArguments(["--json", "sizes.json"])).toEqual({ write: false, jsonPath: "sizes.json" });
    expect(parseBudgetArguments(["--json", "sizes.json", "--write"])).toEqual({ write: true, jsonPath: "sizes.json" });
  });

  it("rejects unknown options and a JSON option without a path", () => {
    expect(() => parseBudgetArguments(["--update"])).toThrow("Unknown option --update");
    expect(() => parseBudgetArguments(["sizes.json"])).toThrow("Unknown option sizes.json");
    expect(() => parseBudgetArguments(["--json"])).toThrow("--json needs a file path");
    expect(() => parseBudgetArguments(["--json", "--write"])).toThrow("--json needs a file path");
  });
});

describe("renderer bundle budget enforcement", () => {
  let directory: string;
  let ceilingsPath: string;
  let summaryPath: string;
  let printed: string[];
  let errors: string[];

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "inertia-bundle-budgets-"));
    ceilingsPath = join(directory, "ceilings.json");
    summaryPath = join(directory, "summary.md");
    printed = [];
    errors = [];
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function enforce(measured: Record<string, number>, argv: string[] = []) {
    return enforceRendererBundleBudgets({
      measurements: measured,
      options: parseBudgetArguments(argv),
      ceilingsPath,
      summaryPath,
      print: (text) => printed.push(text),
      printError: (text) => errors.push(text),
    });
  }

  it("passes a build within its ceilings and leaves the job summary alone", async () => {
    await writeFile(ceilingsPath, serializeCeilings(ceilingsFor(measurements)));

    expect(await enforce(measurements)).toBe(true);
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain("3 of 3 closures are within their ceilings.");
    expect(errors).toEqual([]);
    await expect(readFile(summaryPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("fails a build over a ceiling, says by how much and appends the failure to the job summary", async () => {
    await writeFile(ceilingsPath, serializeCeilings(ceilingsFor(measurements)));
    await writeFile(summaryPath, "earlier step\n");
    const grown = { ...measurements, transcriptJavaScript: 801_000 };

    expect(await enforce(grown)).toBe(false);
    expect(printed[0]).toContain("2 of 3 closures are within their ceilings.");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("transcriptJavaScript: 488 bytes over (measured 801,000, ceiling 800,512)");
    expect(errors[0]).toContain(ACCEPT_GROWTH_COMMAND);
    const summary = await readFile(summaryPath, "utf8");
    expect(summary.startsWith("earlier step\n### Renderer bundle budgets failed\n")).toBe(true);
    expect(summary).toContain("| `transcriptJavaScript` | 801,000 | 800,512 | -488 | over |");
    expect(await readFile(ceilingsPath, "utf8")).toBe(serializeCeilings(ceilingsFor(measurements)));
  });

  it("writes measured size plus headroom for exactly the measured closures, after which the check passes", async () => {
    await writeFile(ceilingsPath, serializeCeilings({ coreJavaScript: 10, retiredJavaScript: 4_096, colorThemesCss: 900_000 }));

    expect(await enforce(measurements)).toBe(false);
    expect(await enforce(measurements, ["--write"])).toBe(true);
    expect(await readFile(ceilingsPath, "utf8")).toBe([
      "{",
      '  "colorThemesCss": 17512,',
      '  "coreJavaScript": 3000512,',
      '  "transcriptJavaScript": 800512',
      "}",
      "",
    ].join("\n"));
    expect(printed.at(-1)).toBe(`Wrote 3 ceilings to ${CEILINGS_FILE}: measured size plus 512 bytes.`);

    errors = [];
    expect(await enforce(measurements)).toBe(true);
    expect(errors).toEqual([]);
  });

  it("creates the ceilings file in write mode and names the write command when it is missing", async () => {
    await expect(enforce(measurements)).rejects.toThrow(ACCEPT_GROWTH_COMMAND);
    expect(await enforce(measurements, ["--write"])).toBe(true);
    expect(parseCeilings(await readFile(ceilingsPath, "utf8"))).toEqual(ceilingsFor(measurements));
  });

  it("writes the measured sizes and ceilings as JSON whether the check passes or fails", async () => {
    const jsonPath = join(directory, "sizes.json");
    await writeFile(ceilingsPath, serializeCeilings(ceilingsFor(measurements)));

    expect(await enforce(measurements, ["--json", jsonPath])).toBe(true);
    expect(JSON.parse(await readFile(jsonPath, "utf8"))).toEqual({
      measured: measurements,
      ceilings: ceilingsFor(measurements),
    });

    const grown = { ...measurements, coreJavaScript: 3_100_000 };
    expect(await enforce(grown, ["--json", jsonPath])).toBe(false);
    expect(JSON.parse(await readFile(jsonPath, "utf8"))).toEqual({
      measured: grown,
      ceilings: ceilingsFor(measurements),
    });
  });
});
