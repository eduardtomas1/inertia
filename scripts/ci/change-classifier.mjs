export const CHANGE_TIERS = Object.freeze([
  "docs",
  "gate_only",
  "renderer",
  "provider",
  "cad",
  "os_packaging",
  "primary",
  "native",
]);

const OS_PACKAGING_ORDER = Object.freeze(["linux", "windows", "macos"]);
const VERSION_ONLY_PACKAGE_FILES = new Set(["package.json", "package-lock.json"]);

const NATIVE_SCRIPT_PATTERN = /^scripts\/(?:run-electron-builder|electron-builder|electron-runtime-preparation|package-smoke|release-|validate-release|verify-electron-fuses|verify-native|native-|runtime-process-guardian|build-runtime-process-guardian|ensure-node-pty|prepare-canary-feed|stable-release-latest|validate-canary-feed|generate-third-party-notices|bounded-process-tree|bounded-command-trampoline|check-node-runtime-compatibility)/u;
const PRIMARY_ROOT_CONFIG_PATTERN = /^(?:vitest|playwright|electron\.vite|vite|tsconfig|\.oxlintrc)/u;
const PRIMARY_SCRIPT_PATTERN = /^scripts\/(?:check-architecture\.mjs$|architecture\/|check-workflow-concurrency\.|check-dependency-audit\.|dependency-audit-exceptions\.json$|verify-database-lineage\.|build-private-connect\.mjs$|generate-database-fixtures\.mjs$|run-platform-benchmark\.mjs$|run-desktop-benchmark\.mjs$|runtime-status\.vite\.config\.mjs$)/u;
const PROVIDER_SERVER_TEST_PATTERN = /(?:codex|claude|cursor|kimi|opencode|antigravity|grok|\bpi\b|provider|agent-harness|\bacp\b)/iu;

function normalizedRepositoryPath(input) {
  if (typeof input !== "string") return null;
  const path = input.replaceAll("\\", "/");
  if (
    path.length === 0
    || path.length > 512
    || path.startsWith("/")
    || path.endsWith("/")
    || path.includes("\0")
    || path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return null;
  }
  return path;
}

function isDocumentationPath(path) {
  return path.startsWith("docs/")
    || path === "README.md"
    || path === "SECURITY.md"
    || path === "AGENTS.md"
    || path === "CHANGELOG.md"
    || path === "LICENSE"
    || (!path.includes("/") && path.endsWith(".md"))
    || path.startsWith(".github/ISSUE_TEMPLATE/")
    || path === ".github/PULL_REQUEST_TEMPLATE.md";
}

function isLinuxPackagingPath(path) {
  return path.startsWith("scripts/linux-")
    || path === "scripts/validate-linux-package.mjs"
    || path.startsWith("src/main/linux-")
    || path.startsWith("src/main/appimage-")
    || path.startsWith("tests/main/linux-")
    || path.startsWith("tests/main/appimage-");
}

function isWindowsPackagingPath(path) {
  return path.startsWith("scripts/windows-")
    || path === "resources/installer.nsh"
    || path.startsWith("src/main/windows-")
    || path.startsWith("src/main/runtime-windows-")
    || path.startsWith("src/node/windows-")
    || path.startsWith("tests/main/windows-");
}

function isNativePath(path) {
  return path === ".nvmrc"
    || path === ".gitattributes"
    || path.startsWith(".github/workflows/")
    || path.startsWith(".github/actions/")
    || path.startsWith(".github/test-durations/")
    || path.startsWith("scripts/ci/")
    || path.startsWith("native/")
    || path.startsWith("resources/")
    || NATIVE_SCRIPT_PATTERN.test(path)
    || /^src\/main\/(?:app-update|electron-app-updater|canary-rollback)/u.test(path)
    || path.startsWith("src/node/runtime-owned-process")
    || /^tests\/main\/(?:app-update|electron-app-updater|canary-)/u.test(path);
}

function isCadPath(path) {
  return path.startsWith("src/server/cad/")
    || path === "scripts/sync-cad-host-sources.mjs"
    || path.startsWith("tests/server/cad");
}

function isDatabaseOrPersistencePath(path) {
  return path === "database-migration-lineage.json"
    || path.startsWith("src/server/database")
    || path.startsWith("src/server/persistence/")
    || path.startsWith("tests/server/database")
    || path.startsWith("tests/server/persistence")
    || (path.startsWith("tests/server/") && path.includes("migration"));
}

function isProviderPath(path) {
  return path.startsWith("src/server/provider/")
    || path.startsWith("src/server/codex/")
    || (path.startsWith("tests/server/") && PROVIDER_SERVER_TEST_PATTERN.test(path))
    || path.startsWith("tests/scripts/provider-")
    || path === "tests/model-routing.test.ts"
    || path.startsWith("scripts/provider-drift-");
}

function isRendererPath(path) {
  return path.startsWith("src/renderer/")
    || path.startsWith("tests/renderer/")
    || path === "scripts/check-renderer-bundle.mjs"
    || path.startsWith("scripts/renderer-bundle-imports.")
    || path.startsWith("scripts/color-")
    || path.startsWith("scripts/generate-color-themes.")
    || path.startsWith("source-assets/");
}

function isPerformancePath(path) {
  return path.startsWith("benchmarks/") || path.startsWith("tests/performance/");
}

function isRuntimePrimaryPath(path) {
  return path.startsWith("src/server/runtime/")
    || path.startsWith("src/server/runtime-")
    || path.startsWith("src/main/runtime");
}

function isPrimaryPath(path) {
  return path.startsWith("src/")
    || path.startsWith("tests/")
    || PRIMARY_ROOT_CONFIG_PATTERN.test(path)
    || PRIMARY_SCRIPT_PATTERN.test(path);
}

export function classifyChangedPaths(inputPaths, options = {}) {
  if (!Array.isArray(inputPaths) || inputPaths.length === 0) {
    return {
      tier: "native",
      fullCertification: true,
      nativeArchitecture: true,
      documentationOnly: false,
      cad: true,
      provider: true,
      renderer: true,
      userDocs: true,
      performanceSmoke: true,
      osPackaging: [...OS_PACKAGING_ORDER],
      reasons: ["empty-or-unavailable-diff"],
    };
  }

  const versionOnlySet = new Set();
  if (options?.versionOnlyPackageFiles) {
    for (const candidate of options.versionOnlyPackageFiles) {
      const normalized = normalizedRepositoryPath(candidate);
      if (normalized && VERSION_ONLY_PACKAGE_FILES.has(normalized)) {
        versionOnlySet.add(normalized);
      }
    }
  }

  const osPackaging = new Set();
  const reasons = new Set();
  let nativeArchitecture = false;
  let primary = false;
  let cad = false;
  let provider = false;
  let renderer = false;
  let gateOnly = false;
  let userDocs = false;
  let performanceSmoke = false;
  let documentationOnly = true;

  for (const input of inputPaths) {
    const path = normalizedRepositoryPath(input);
    if (path === null) {
      nativeArchitecture = true;
      documentationOnly = false;
      cad = true;
      provider = true;
      renderer = true;
      userDocs = true;
      performanceSmoke = true;
      for (const target of OS_PACKAGING_ORDER) osPackaging.add(target);
      reasons.add("unsafe-path");
      continue;
    }

    if (isDocumentationPath(path)) {
      if (path === "README.md" || path.startsWith("docs/user/")) {
        userDocs = true;
      }
      continue;
    }

    documentationOnly = false;

    if (path === ".github/dependabot.yml") {
      gateOnly = true;
      reasons.add("gate-only:.github/dependabot.yml");
      continue;
    }

    if (VERSION_ONLY_PACKAGE_FILES.has(path)) {
      if (versionOnlySet.has(path)) {
        gateOnly = true;
        reasons.add(`version-only:${path}`);
      } else {
        nativeArchitecture = true;
        reasons.add(`native:${path}`);
      }
      continue;
    }

    if (isLinuxPackagingPath(path)) {
      osPackaging.add("linux");
      reasons.add("os-packaging:linux");
      continue;
    }

    if (isWindowsPackagingPath(path)) {
      osPackaging.add("windows");
      reasons.add("os-packaging:windows");
      continue;
    }

    if (isNativePath(path)) {
      nativeArchitecture = true;
      if (path === ".github/workflows/ci.yml") {
        cad = true;
      }
      reasons.add(`native:${path}`);
      continue;
    }

    if (isCadPath(path)) {
      cad = true;
      reasons.add("cad");
      continue;
    }

    if (isPerformancePath(path)) {
      primary = true;
      performanceSmoke = true;
      reasons.add("performance");
      continue;
    }

    if (isDatabaseOrPersistencePath(path)) {
      primary = true;
      performanceSmoke = true;
      reasons.add("database-persistence");
      continue;
    }

    if (isRuntimePrimaryPath(path)) {
      primary = true;
      performanceSmoke = true;
      reasons.add("runtime");
      continue;
    }

    if (path.startsWith("tests/docs/")) {
      primary = true;
      userDocs = true;
      reasons.add("user-docs-test");
      continue;
    }

    if (isProviderPath(path)) {
      provider = true;
      reasons.add("provider");
      continue;
    }

    if (isRendererPath(path)) {
      renderer = true;
      performanceSmoke = true;
      reasons.add("renderer");
      continue;
    }

    if (isPrimaryPath(path)) {
      primary = true;
      reasons.add("primary");
      continue;
    }

    // Any unknown path outside src/ and tests/ fails open to native.
    nativeArchitecture = true;
    cad = true;
    provider = true;
    renderer = true;
    userDocs = true;
    performanceSmoke = true;
    for (const target of OS_PACKAGING_ORDER) osPackaging.add(target);
    reasons.add(`unclassified:${path}`);
  }

  const osPackagingList = OS_PACKAGING_ORDER.filter((target) => osPackaging.has(target));
  const tier = nativeArchitecture
    ? "native"
    : primary
      ? "primary"
      : osPackagingList.length > 0
        ? "os_packaging"
        : cad
          ? "cad"
          : provider
            ? "provider"
            : renderer
              ? "renderer"
              : gateOnly
                ? "gate_only"
                : "docs";

  return {
    tier,
    fullCertification: nativeArchitecture || primary,
    nativeArchitecture,
    documentationOnly,
    cad,
    provider,
    renderer,
    userDocs,
    performanceSmoke,
    osPackaging: osPackagingList,
    reasons: [...reasons].sort(),
  };
}
