import { join, parse, posix, resolve, sep, win32 } from "node:path";

import { describe, expect, it } from "vitest";

import { isInsideOrEqual, isStrictlyInside } from "../../src/node/path-containment";

const root = resolve("containment-root");

describe.each([
  { rule: isInsideOrEqual, acceptsRoot: true },
  { rule: isStrictlyInside, acceptsRoot: false },
])("$rule.name", ({ rule, acceptsRoot }) => {
  it(`${acceptsRoot ? "accepts" : "refuses"} the root itself`, () => {
    expect(rule(root, root)).toBe(acceptsRoot);
    expect(rule(root, `${root}${sep}`)).toBe(acceptsRoot);
    expect(rule(root, join(root, "child", ".."))).toBe(acceptsRoot);
    expect(rule("/work/project", "/work/project/", posix)).toBe(acceptsRoot);
    expect(rule("C:\\Work\\Project", "c:/work/project/", win32)).toBe(acceptsRoot);
  });

  it("accepts anything below the root", () => {
    expect(rule(root, join(root, "child"))).toBe(true);
    expect(rule(root, join(root, "child", "leaf.txt"))).toBe(true);
    expect(rule(parse(root).root, root)).toBe(true);
  });

  it("accepts a child whose name merely starts with two dots", () => {
    expect(rule(root, join(root, "..hidden"))).toBe(true);
    expect(rule(root, join(root, "...", "leaf"))).toBe(true);
  });

  it("refuses the parent, a sibling and a sibling that shares the root's prefix", () => {
    expect(rule(root, resolve(root, ".."))).toBe(false);
    expect(rule(root, resolve(root, "..", "sibling"))).toBe(false);
    expect(rule(root, `${root}-other`)).toBe(false);
    expect(rule(root, join(`${root}-other`, "leaf"))).toBe(false);
    expect(rule(root, join(root, "child", "..", "..", "escape"))).toBe(false);
    expect(rule(root, parse(root).root)).toBe(false);
  });

  it("applies Windows separators, case and drives", () => {
    const project = "C:\\Work\\Project";
    expect(rule(project, "C:\\Work\\Project\\src\\main.ts", win32)).toBe(true);
    expect(rule(project, "c:/work/project/src/main.ts", win32)).toBe(true);
    expect(rule(project, "C:\\Work\\Project\\..hidden", win32)).toBe(true);
    expect(rule(project, "C:\\Work", win32)).toBe(false);
    expect(rule(project, "C:\\Work\\Project-other\\main.ts", win32)).toBe(false);
    expect(rule(project, "C:\\Work\\Project\\..\\other", win32)).toBe(false);
    expect(rule(project, "C:/Work/Project/../other", win32)).toBe(false);
    expect(rule(project, "D:\\Work\\Project\\src", win32)).toBe(false);
    expect(rule("\\\\server\\share\\project", "\\\\server\\share\\project\\src", win32)).toBe(true);
    expect(rule("\\\\server\\share\\project", "\\\\server\\other\\project\\src", win32)).toBe(false);
  });

  it("treats a backslash as part of a name where it is not a separator", () => {
    expect(rule("/work/project", "/work/project/..\\name", posix)).toBe(true);
    expect(rule("/work/project", "/work/project\\src", posix)).toBe(false);
  });
});
