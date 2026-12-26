import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const components = join(import.meta.dirname, "../../src/renderer/src/components");

function sources(directory: string, names: RegExp): string {
  return readdirSync(join(components, directory))
    .filter((name) => names.test(name))
    .map((name) => readFileSync(join(components, directory, name), "utf8"))
    .join("\n");
}

function handWrittenClasses(vignette: string): string[] {
  const source = readFileSync(join(components, "whats-new/vignettes", vignette), "utf8");
  const classes = [...source.matchAll(/(?:className|control)="([^"]+)"/gu)].flatMap(([, value]) => value!.split(/\s+/u));
  return [...new Set(classes)].filter((name) => !name.startsWith("vg-")).sort();
}

function missingFrom(product: string, classes: readonly string[]): string[] {
  const used = new Set(product.match(/[\w-]+/gu));
  return classes.filter((name) => !used.has(name));
}

describe("markup the tour vignettes write by hand", () => {
  it("uses only classes the composer still uses", () => {
    const product = [
      sources("composer", /\.tsx$/u),
      sources(".", /^(?:Composer|SelectedModelChip|CheckoutBranchControl|ModelChooser|UsageIndicator).*\.tsx$/u),
    ].join("\n");
    const classes = handWrittenClasses("ComposerVignette.tsx");

    expect(classes).toContain("composer-toolbar");
    expect(missingFrom(product, classes)).toEqual([]);
  });

  it("uses only classes the details card still uses", () => {
    const product = sources("workspace-header/details", /\.tsx$/u);
    const classes = handWrittenClasses("EnvironmentVignette.tsx");

    expect(classes).toContain("chat-details-row");
    expect(missingFrom(product, classes)).toEqual([]);
  });
});
