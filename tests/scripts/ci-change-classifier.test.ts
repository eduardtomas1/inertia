import { describe, expect, it } from "vitest";

import {
  CHANGE_TIERS,
  classifyChangedPaths,
} from "../../scripts/ci/change-classifier.mjs";

describe("CI change classifier", () => {
  it("exports the canonical ordered change tiers", () => {
    expect(CHANGE_TIERS).toEqual([
      "docs",
      "gate_only",
      "renderer",
      "provider",
      "cad",
      "os_packaging",
      "primary",
      "native",
    ]);
  });

  it("fails open to native all-evidence for an empty diff or unsafe path", () => {
    for (const paths of [
      [],
      [""],
      ["../outside"],
      ["/leading/slash.ts"],
      ["trailing/slash/"],
      ["a//b.ts"],
      ["a/./b.ts"],
      ["null\0byte.ts"],
      ["a".repeat(513)],
    ]) {
      const result = classifyChangedPaths(paths);
      expect(result.tier, JSON.stringify(paths)).toBe("native");
      expect(result.fullCertification, JSON.stringify(paths)).toBe(true);
      expect(result.nativeArchitecture, JSON.stringify(paths)).toBe(true);
      expect(result.documentationOnly, JSON.stringify(paths)).toBe(false);
      expect(result.cad, JSON.stringify(paths)).toBe(true);
      expect(result.userDocs, JSON.stringify(paths)).toBe(true);
      expect(result.performanceSmoke, JSON.stringify(paths)).toBe(true);
      expect(result.osPackaging, JSON.stringify(paths)).toEqual(["linux", "windows", "macos"]);
    }
  });

  it("fails open to native for unknown paths outside src/ and tests/", () => {
    for (const path of [
      "brand-new-root-format.xyz",
      "scripts/visual-evidence.mjs",
      "scripts/unknown-future-helper.mjs",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("native");
      expect(result.fullCertification, path).toBe(true);
      expect(result.nativeArchitecture, path).toBe(true);
      expect(result.documentationOnly, path).toBe(false);
      expect(result.reasons, path).toContain(`unclassified:${path}`);
    }
  });

  it("classifies documentation-only paths and flags user docs accurately", () => {
    const internalDocs = classifyChangedPaths([
      "docs/CI_EVIDENCE.md",
      "SECURITY.md",
      "AGENTS.md",
      "CHANGELOG.md",
      ".github/ISSUE_TEMPLATE/bug_report.yml",
      ".github/PULL_REQUEST_TEMPLATE.md",
    ]);
    expect(internalDocs).toMatchObject({
      tier: "docs",
      fullCertification: false,
      nativeArchitecture: false,
      documentationOnly: true,
      cad: false,
      provider: false,
      renderer: false,
      userDocs: false,
      performanceSmoke: false,
      osPackaging: [],
    });

    for (const path of ["README.md", "docs/user/getting-started.md"]) {
      const userDoc = classifyChangedPaths([path]);
      expect(userDoc.tier, path).toBe("docs");
      expect(userDoc.documentationOnly, path).toBe(true);
      expect(userDoc.userDocs, path).toBe(true);
    }

    expect(classifyChangedPaths(["docs/CI_EVIDENCE.md", "src/renderer/src/App.tsx"]).documentationOnly)
      .toBe(false);
  });

  it("keeps the shipped LICENSE out of documentation-only changes", () => {
    const license = classifyChangedPaths(["LICENSE"]);
    expect(license.documentationOnly).toBe(false);
    expect(license.tier).not.toBe("docs");
  });

  it("classifies dependabot config and version-only package diffs as gate_only", () => {
    const dependabot = classifyChangedPaths([".github/dependabot.yml"]);
    expect(dependabot).toMatchObject({
      tier: "gate_only",
      documentationOnly: false,
      fullCertification: false,
      nativeArchitecture: false,
    });

    const versionBump = classifyChangedPaths(["package.json", "package-lock.json"], {
      versionOnlyPackageFiles: ["package.json", "package-lock.json"],
    });
    expect(versionBump).toMatchObject({
      tier: "gate_only",
      documentationOnly: false,
      fullCertification: false,
      nativeArchitecture: false,
    });

    // If only package.json is version-only while package-lock.json has real dep diffs, escalate to native.
    const mixedBump = classifyChangedPaths(["package.json", "package-lock.json"], {
      versionOnlyPackageFiles: ["package.json"],
    });
    expect(mixedBump.tier).toBe("native");
    expect(mixedBump.nativeArchitecture).toBe(true);

    // Without versionOnlyPackageFiles, package.json and package-lock.json remain native.
    for (const path of ["package.json", "package-lock.json"]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("native");
      expect(result.nativeArchitecture, path).toBe(true);
      expect(result.fullCertification, path).toBe(true);
    }
  });

  it("classifies renderer paths with performanceSmoke enabled", () => {
    for (const path of [
      "src/renderer/src/App.tsx",
      "tests/renderer/app-shell.dom.test.tsx",
      "scripts/check-renderer-bundle.mjs",
      "scripts/renderer-bundle-imports.mjs",
      "scripts/renderer-bundle-budgets.mjs",
      "scripts/renderer-bundle-budgets.json",
      "scripts/color-palette.mjs",
      "scripts/generate-color-themes.mjs",
      "source-assets/mascot/idle.svg",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("renderer");
      expect(result.renderer, path).toBe(true);
      expect(result.performanceSmoke, path).toBe(true);
      expect(result.fullCertification, path).toBe(false);
      expect(result.nativeArchitecture, path).toBe(false);
    }
  });

  it("classifies provider paths without false-matching unrelated server tests containing 'pi'", () => {
    for (const path of [
      "src/server/provider/acp-auth.ts",
      "src/server/codex/approvals.ts",
      "tests/server/antigravity-acp-harness.test.ts",
      "tests/server/pi-bridge.test.ts",
      "tests/server/grok-acp-harness.test.ts",
      "tests/scripts/provider-drift-environment.test.ts",
      "tests/model-routing.test.ts",
      "scripts/provider-drift-probe.mjs",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("provider");
      expect(result.provider, path).toBe(true);
      expect(result.fullCertification, path).toBe(false);
      expect(result.nativeArchitecture, path).toBe(false);
    }

    // Files whose names contain "pi" as a substring (expiration, mapping, bookkeeping, api)
    // must NOT be narrowed to provider-only.
    for (const path of [
      "tests/server/checkpoint-expiration-migration.test.ts",
      "tests/server/steer-read-mapping.test.ts",
      "tests/server/watcher-turn-bookkeeping.test.ts",
      "tests/server/backend-api-key-routes.test.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("primary");
      expect(result.provider, path).toBe(false);
    }
  });

  it("classifies CAD host sources and tests into the cad tier", () => {
    for (const path of [
      "src/server/cad/cad-hosts.ts",
      "src/server/cad/hosts/autocad/InertiaCadBridge.ps1",
      "scripts/sync-cad-host-sources.mjs",
      "tests/server/cad-hosts.test.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("cad");
      expect(result.cad, path).toBe(true);
      expect(result.fullCertification, path).toBe(false);
      expect(result.nativeArchitecture, path).toBe(false);
    }
  });

  it("routes OS-specific packaging files to os_packaging while keeping cross-OS updater files native", () => {
    for (const path of [
      "scripts/linux-guarded-smoke.mjs",
      "scripts/validate-linux-package.mjs",
      "src/main/linux-singleton-launch.ts",
      "src/main/appimage-update-journal.ts",
      "tests/main/linux-packaging.test.ts",
      "tests/main/appimage-executing-identity.test.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("os_packaging");
      expect(result.osPackaging, path).toEqual(["linux"]);
      expect(result.nativeArchitecture, path).toBe(false);
    }

    for (const path of [
      "scripts/windows-installer-smoke.mjs",
      "resources/installer.nsh",
      "src/main/windows-runtime-job.ts",
      "src/main/runtime-windows-job-bootstrap.ts",
      "src/node/windows-command-shim.ts",
      "tests/main/windows-runtime-job.test.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("os_packaging");
      expect(result.osPackaging, path).toEqual(["windows"]);
      expect(result.nativeArchitecture, path).toBe(false);
    }

    const combinedOs = classifyChangedPaths([
      "scripts/validate-linux-package.mjs",
      "resources/installer.nsh",
    ]);
    expect(combinedOs.tier).toBe("os_packaging");
    expect(combinedOs.osPackaging).toEqual(["linux", "windows"]);

    for (const path of [
      "src/main/app-update.ts",
      "src/main/electron-app-updater.ts",
      "src/main/canary-rollback.ts",
      "scripts/prepare-canary-feed.mjs",
      "tests/main/app-update-handoff.test.ts",
      "tests/main/electron-app-updater.test.ts",
      "tests/main/canary-rollback.test.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("native");
      expect(result.nativeArchitecture, path).toBe(true);
      expect(result.fullCertification, path).toBe(true);
    }
  });

  it("classifies shared runtime, database, benchmark, config, and test infrastructure paths as primary", () => {
    for (const path of [
      "src/server/index.ts",
      "src/main/index.ts",
      "src/preload/index.ts",
      "src/shared/contracts.ts",
      "tests/e2e/support/electron-app-lifecycle.ts",
      "tests/e2e/runtime-live-recovery.spec.ts",
      "tests\\e2e\\support\\app-fixture.ts",
      "tests/support/runtime-event-queue.ts",
      "playwright.config.ts",
      "vitest.config.ts",
      "electron.vite.config.ts",
      "tsconfig.node.json",
      ".oxlintrc.json",
      "scripts/check-architecture.mjs",
      "scripts/check-dependency-audit.mjs",
      "scripts/verify-database-lineage.mjs",
      "scripts/run-platform-benchmark.mjs",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("primary");
      expect(result.fullCertification, path).toBe(true);
      expect(result.nativeArchitecture, path).toBe(false);
    }

    for (const path of [
      "database-migration-lineage.json",
      "src/server/database.ts",
      "src/server/persistence/migrations/runtime-catalog.ts",
      "src/server/runtime/turns/turn-controller.ts",
      "src/main/runtime-supervisor.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("primary");
      expect(result.fullCertification, path).toBe(true);
      expect(result.performanceSmoke, path).toBe(true);
    }

    for (const path of [
      "benchmarks/data-throughput.test.ts",
      "tests/performance/checkpoint.benchmark.test.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("primary");
      expect(result.fullCertification, path).toBe(true);
      expect(result.performanceSmoke, path).toBe(true);
    }

    const userDocsTest = classifyChangedPaths(["tests/docs/user-docs.test.ts"]);
    expect(userDocsTest.tier).toBe("primary");
    expect(userDocsTest.userDocs).toBe(true);
  });

  it("reserves the native tier for toolchain, CI, native C/C#, cross-OS packaging, and shared resources", () => {
    for (const path of [
      ".nvmrc",
      ".gitattributes",
      ".github/workflows/ci.yml",
      ".github/actions/install-dependencies/action.yml",
      ".github/test-durations/windows-x64.json",
      "scripts/ci/evidence-plan.mjs",
      "native/runtime-process-guardian/linux.c",
      "native/runtime-process-guardian/windows.cs",
      "resources/icon.png",
      "scripts/electron-builder.release.cjs",
      "scripts/run-electron-builder.mjs",
      "scripts/package-smoke.mjs",
      "scripts/release-assets.mjs",
      "scripts/verify-electron-fuses.mjs",
      "scripts/build-runtime-process-guardian.mjs",
      "scripts/ensure-node-pty-helper.mjs",
      "scripts/check-node-runtime-compatibility.mjs",
      "src/node/runtime-owned-process-linux.ts",
    ]) {
      const result = classifyChangedPaths([path]);
      expect(result.tier, path).toBe("native");
      expect(result.nativeArchitecture, path).toBe(true);
      expect(result.fullCertification, path).toBe(true);
      expect(result.cad, path).toBe(path === ".github/workflows/ci.yml");
    }
  });
});
