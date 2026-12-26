import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../../playwright.config";
import {
  assertE2eWindowResource,
  discoverE2eResources,
  scenarioResource,
} from "../support/e2e-resource-policy";

const directories: string[] = [];
function fixture(): string {
  const directory = mkdtempSync(join(tmpdir(), "inertia-e2e-policy-"));
  directories.push(directory);
  return directory;
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Electron scenario resource ownership", () => {
  it("assigns explicit scenario declarations and rejects duplicate or ambiguous declarations", () => {
    expect(scenarioResource("launchHelper();", "history-rollback-merge-back.spec.ts")).toBe("isolated");
    expect(() => scenarioResource("// @inertia-e2e-resource primary-display", "history-rollback-merge-back.spec.ts"))
      .toThrow("exactly one resource declaration");
    expect(() => scenarioResource("launchHelper();", "nested/history-rollback-merge-back.spec.ts"))
      .toThrow("exactly one first-line");
  });

  it.each([
    "launchHelper();",
    "// @inertia-e2e-resource isolated\n// @inertia-e2e-resource primary-display\n",
  ])("fails rather than silently omitting an undeclared/misdeclared spec", (source) => {
    expect(() => scenarioResource(source, "new.spec.ts")).toThrow("exactly one first-line");
  });

  it("discovers nested and renamed scenarios once and ignores support files", () => {
    const directory = fixture();
    const nested = join(directory, "nested");
    mkdirSync(nested);
    const primary = join(nested, "renamed [focus].spec.ts");
    const isolated = join(directory, "isolation.spec.ts");
    writeFileSync(primary, "// @inertia-e2e-resource primary-display\n");
    writeFileSync(isolated, "// @inertia-e2e-resource isolated\n");
    writeFileSync(join(nested, "support.ts"), "no metadata needed here");
    expect(discoverE2eResources(directory)).toEqual({
      isolated: [isolated], "primary-display": [primary],
    });
    writeFileSync(join(nested, "new.spec.ts"), "undeclared scenario");
    expect(() => discoverE2eResources(directory)).toThrow("new.spec.ts");
  });

  it("rejects an empty suite and symbolic-link traversal rather than losing or duplicating work", () => {
    const directory = fixture();
    expect(() => discoverE2eResources(directory)).toThrow("no scenarios");
    symlinkSync(directory, join(directory, "cycle"), process.platform === "win32" ? "junction" : "dir");
    expect(() => discoverE2eResources(directory)).toThrow("symbolic links");
  });

  it("rejects helper-selected primary display use before any isolated app is launched", () => {
    expect(() => assertE2eWindowResource("isolated", "primary")).toThrow("primary-display");
    expect(() => assertE2eWindowResource("runtime-recovery", "primary")).toThrow("primary-display");
    expect(() => assertE2eWindowResource("display-sensitive", "primary")).not.toThrow();
    expect(() => assertE2eWindowResource("isolated", undefined)).not.toThrow();
  });

  it("keeps scenarios that hold a synthetic pointer button out of the parallel isolated lane", () => {
    const { isolated } = discoverE2eResources(join(process.cwd(), "tests/e2e"));
    expect(isolated.filter((file) => /\.mouse\.down\(/u.test(readFileSync(file, "utf8")))).toEqual([]);
  });

  it("assigns every current spec/scenario exactly once in the actual Playwright configuration", () => {
    const resources = discoverE2eResources(join(process.cwd(), "tests/e2e"));
    const projects = config.projects!;
    expect(projects.map((project) => project.name)).toEqual([
      "display-sensitive", "isolated", "runtime-recovery",
    ]);
    for (const [resource, files] of Object.entries(resources)) {
      for (const file of files) {
        for (const title of ["ordinary scenario", "destructive scenario @runtime-recovery"]) {
          const assigned = projects.filter((project) => {
            expect(project.testMatch).toBeInstanceOf(RegExp);
            return (project.testMatch as RegExp).test(file)
              && (!project.grep || (project.grep as RegExp).test(title))
              && (!project.grepInvert || !(project.grepInvert as RegExp).test(title));
          });
          expect(assigned.map((project) => project.name), `${file}: ${title}`).toEqual([
            resource === "primary-display" ? "display-sensitive"
              : title.includes("@runtime-recovery") ? "runtime-recovery" : "isolated",
          ]);
        }
      }
    }
    for (const name of ["display-sensitive", "runtime-recovery"]) {
      expect(projects.find((project) => project.name === name)?.workers).toBe(1);
    }
    expect(config.retries ?? 0).toBe(0);
  });

  it("annotates failing scenarios on GitHub Actions and keeps the line reporter everywhere", async () => {
    try {
      vi.stubEnv("GITHUB_ACTIONS", "true");
      vi.resetModules();
      expect((await import("../../playwright.config")).default.reporter).toEqual([["line"], ["github"]]);
      vi.stubEnv("GITHUB_ACTIONS", "");
      vi.resetModules();
      expect((await import("../../playwright.config")).default.reporter).toBe("line");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
