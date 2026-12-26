import { join, parse, resolve, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { isContained } from "../../src/node/path-containment";

const root = resolve("containment-root");

describe("isContained", () => {
  it("contains the root itself and anything below it", () => {
    expect(isContained(root, root)).toBe(true);
    expect(isContained(root, join(root, "child"))).toBe(true);
    expect(isContained(root, join(root, "child", "leaf.txt"))).toBe(true);
    expect(isContained(root, `${root}${sep}`)).toBe(true);
  });

  it("contains a child whose name merely starts with two dots", () => {
    expect(isContained(root, join(root, "..hidden"))).toBe(true);
    expect(isContained(root, join(root, "...", "leaf"))).toBe(true);
  });

  it("refuses the parent, a sibling and a sibling that shares the root's prefix", () => {
    expect(isContained(root, resolve(root, ".."))).toBe(false);
    expect(isContained(root, resolve(root, "..", "sibling"))).toBe(false);
    expect(isContained(root, `${root}-other`)).toBe(false);
    expect(isContained(root, join(root, "child", "..", "..", "escape"))).toBe(false);
  });

  it("refuses the filesystem root when the root is below it", () => {
    expect(isContained(root, parse(root).root)).toBe(false);
  });

  it.runIf(process.platform === "win32")("ignores case and refuses another drive on Windows", () => {
    expect(isContained("C:\\Work\\Project", "c:\\work\\project\\src")).toBe(true);
    expect(isContained("C:\\Work\\Project", "D:\\Work\\Project\\src")).toBe(false);
  });
});
