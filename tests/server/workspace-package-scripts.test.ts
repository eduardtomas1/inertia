import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  discoverPackageScripts,
  identifyPreviewScripts,
} from "../../src/server/workspace-package-scripts";
import { removeTemporaryDirectory } from "../helpers/temporary-directory";

const temporaryDirectories: string[] = [];

async function workspace(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "inertia-package-scripts-"));
  temporaryDirectories.push(root);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, name), content);
  }
  return root;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => removeTemporaryDirectory(directory)));
});

describe("discoverPackageScripts", () => {
  it("reads the root package.json scripts and names the package manager from its lockfile", async () => {
    const root = await workspace({
      "package.json": JSON.stringify({ scripts: { dev: "vite", build: "vite build" } }),
      "pnpm-lock.yaml": "",
    });
    const discovered = await discoverPackageScripts(root);
    expect(discovered.packageJsonPath).toBe("package.json");
    expect(discovered.packageManager).toBe("pnpm");
    expect(discovered.scripts).toEqual([
      { name: "dev", command: "vite" },
      { name: "build", command: "vite build" },
    ]);
    expect(discovered.scriptMap).toEqual({ dev: "vite", build: "vite build" });
    expect(Object.isFrozen(discovered.scriptMap)).toBe(true);
  });

  it("reports an unknown package manager when no lockfile is present", async () => {
    const root = await workspace({ "package.json": JSON.stringify({ scripts: { dev: "vite" } }) });
    await expect(discoverPackageScripts(root)).resolves.toMatchObject({ packageManager: "unknown" });
  });

  it("drops scripts that are not plain single-line named commands", async () => {
    const root = await workspace({
      "package.json": JSON.stringify({
        scripts: { dev: "vite", "": "empty name", "bad\nname": "node a.js", blank: "", notText: 3 },
      }),
    });
    await expect(discoverPackageScripts(root)).resolves.toMatchObject({ scripts: [{ name: "dev", command: "vite" }] });
  });

  it("treats a package.json without a scripts object as having none", async () => {
    const root = await workspace({ "package.json": JSON.stringify({ scripts: ["dev"] }) });
    await expect(discoverPackageScripts(root)).resolves.toMatchObject({ scripts: [], scriptMap: {} });
  });

  it("refuses a missing, malformed or non-object package.json", async () => {
    await expect(discoverPackageScripts(await workspace())).rejects.toMatchObject({
      code: "not-found",
      message: "No package.json was found at the workspace root.",
    });
    await expect(discoverPackageScripts(await workspace({ "package.json": "{" }))).rejects.toMatchObject({ code: "invalid-package" });
    await expect(discoverPackageScripts(await workspace({ "package.json": "[]" }))).rejects.toMatchObject({ code: "invalid-package" });
  });

  it.skipIf(process.platform === "win32")("refuses a package.json that is a link out of the workspace", async () => {
    const outside = await workspace({ "package.json": JSON.stringify({ scripts: { dev: "vite" } }) });
    const root = await workspace();
    await symlink(join(outside, "package.json"), join(root, "package.json"));
    await expect(discoverPackageScripts(root)).rejects.toMatchObject({ name: "WorkspaceError" });
  });

  it("ignores a lockfile name that is a directory", async () => {
    const root = await workspace({ "package.json": "{}" });
    await mkdir(join(root, "yarn.lock"));
    await expect(discoverPackageScripts(root)).resolves.toMatchObject({ packageManager: "unknown" });
  });
});

describe("identifyPreviewScripts", () => {
  it("ranks conventional preview scripts and leaves out build, test and lifecycle scripts", () => {
    expect(identifyPreviewScripts({
      build: "vite build",
      test: "vitest",
      predev: "node prepare.js",
      start: "node server.js",
      dev: "vite",
      "dev:api": "node api.js",
      storybook: "http-server ./storybook",
    })).toEqual([
      { name: "dev", command: "vite", confidence: "high", reason: "The conventional local development script." },
      { name: "storybook", command: "http-server ./storybook", confidence: "medium", reason: "The command invokes a recognized local web server." },
      { name: "start", command: "node server.js", confidence: "medium", reason: "A conventional application start script." },
      { name: "dev:api", command: "node api.js", confidence: "low", reason: "A named development or preview variant." },
    ]);
  });

  it("accepts a script list and returns at most twelve candidates", () => {
    const scripts = Array.from({ length: 20 }, (_, index) => ({ name: `dev:${String(index).padStart(2, "0")}`, command: "vite" }));
    const previews = identifyPreviewScripts(scripts);
    expect(previews).toHaveLength(12);
    expect(previews[0]).toMatchObject({ name: "dev:00", confidence: "medium" });
  });

  it("ignores inherited keys on a script map", () => {
    const inherited = Object.create({ dev: "vite" }) as Record<string, string>;
    inherited.preview = "vite preview";
    expect(identifyPreviewScripts(inherited).map(({ name }) => name)).toEqual(["preview"]);
  });
});
