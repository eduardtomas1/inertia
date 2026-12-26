import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { settingsEscapeAction } from "../../src/renderer/src/hooks/useSettingsMode";
import { modalIsOpen } from "../../src/renderer/src/utils/modalIsOpen";

const ROOT = join(process.cwd(), "src/renderer/src");
const MODAL_SELECTOR = /\[aria-modal|dialog\[open\]/u;
const OWNERS = [
  "components/status-surface/useQuestionStatus.ts",
  "utils/modalFocus.ts",
  "utils/modalIsOpen.ts",
];

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/u.test(entry.name) ? [path] : [];
  });
}

afterEach(() => { document.body.innerHTML = ""; });

describe("modalIsOpen", () => {
  it.each([
    ["a modal dialog", '<div role="dialog" aria-modal="true"></div>', true],
    ["an open native dialog", "<dialog open></dialog>", true],
    ["a dialog that is leaving", '<div inert><div role="dialog" aria-modal="true"></div></div>', false],
    ["a leaving dialog under an open one", '<div inert><div aria-modal="true"></div></div><div aria-modal="true"></div>', true],
    ["a popover that is not modal", '<div role="dialog" aria-modal="false"></div>', false],
    ["a closed native dialog", "<dialog></dialog>", false],
  ])("answers for %s", (_name, markup, open) => {
    document.body.innerHTML = markup;
    expect(modalIsOpen()).toBe(open);
  });

  it("lets Escape leave Settings while a dialog is fading out", () => {
    const escape = (): KeyboardEvent => new KeyboardEvent("keydown", { key: "Escape" });
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(settingsEscapeAction(escape())).toBeNull();
    document.body.innerHTML = '<div inert><div role="dialog" aria-modal="true"></div></div>';
    expect(settingsEscapeAction(escape())).toBe("leave");
  });

  it("is the only place that looks for an open modal", () => {
    const owners = sources(ROOT)
      .filter((path) => MODAL_SELECTOR.test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path).replaceAll("\\", "/"));
    expect(owners.sort()).toEqual(OWNERS);
  });
});
