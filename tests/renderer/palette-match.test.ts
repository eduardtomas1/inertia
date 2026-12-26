import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Highlight, paletteScore, rankPaletteItems } from "../../src/renderer/src/utils/paletteMatch";

describe("palette matching", () => {
  it("scores label prefixes above word prefixes above substrings", () => {
    expect(paletteScore("Code reviewer", "code-reviewer", "")).toBe(1);
    expect(paletteScore("Code reviewer", undefined, "code")).toBe(4);
    expect(paletteScore("Code reviewer", undefined, "rev")).toBe(3);
    expect(paletteScore("Code reviewer", undefined, "view")).toBe(2);
    expect(paletteScore("Code reviewer", "detail", "zzz")).toBe(0);
    expect(paletteScore("Open", "Settings", "sett")).toBe(3);
    expect(paletteScore("Open", undefined, "agent", "custom agents")).toBe(3);
  });

  it("matches a name with a typographic apostrophe however the apostrophe is typed", () => {
    for (const query of ["what's new", "what’s new", "whats new", "WHAT'S N", "whats"]) {
      expect(paletteScore("What’s new", undefined, query), query).toBe(4);
    }
    expect(paletteScore("Open", undefined, "what's", "what’s new highlights")).toBe(3);
    expect(rankPaletteItems([{ id: "tour", label: "What’s new" }, { id: "other", label: "Open settings" }], "whats new").map(({ id }) => id))
      .toEqual(["tour"]);
  });

  it("ignores punctuation between words and matches nothing for punctuation alone", () => {
    expect(paletteScore("Code reviewer", "code-reviewer", "code-rev")).toBe(4);
    expect(paletteScore("Create pull request…", undefined, "request...")).toBe(3);
    expect(paletteScore("Studio", "/home/me/studio", "/home/me")).toBe(2);
    expect(paletteScore("Café notes", undefined, "cafe")).toBe(4);
    expect(paletteScore("Code reviewer", undefined, "…")).toBe(0);
    expect(rankPaletteItems([{ id: "a", label: "Archive" }], " - ")).toEqual([]);
  });

  it("ranks stably, honours the limit and keeps word matches as a last resort", () => {
    const items = [
      { id: "a", label: "Archive" },
      { id: "b", label: "Browse archive" },
      { id: "c", label: "Search chats" },
      { id: "d", label: "Unrelated" },
    ];
    expect(rankPaletteItems(items, "arch").map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(rankPaletteItems(items, " ARCH ", 1).map(({ id }) => id)).toEqual(["a"]);
    expect(rankPaletteItems(items, "arch", undefined, new Set(["d"])).map(({ id }) => id)).toEqual(["a", "b", "c", "d"]);
    expect(rankPaletteItems(items, "").map(({ id }) => id)).toEqual(["a", "b", "c", "d"]);
  });

  it("highlights every case-insensitive match and escapes the query", () => {
    const highlighted = Highlight({ text: "Review the reviewer", query: "rev" });
    expect(isValidElement(highlighted)).toBe(true);
    expect(renderToStaticMarkup(highlighted as ReactElement)).toBe("<mark>Rev</mark>iew the <mark>rev</mark>iewer");
    expect(renderToStaticMarkup(Highlight({ text: "a.b+c", query: ".b+" }) as ReactElement)).toBe("a<mark>.b+</mark>c");
    expect(Highlight({ text: "plain", query: "  " })).toBe("plain");
    expect(renderToStaticMarkup(Highlight({ text: "What’s new", query: "what's n" }) as ReactElement)).toBe("<mark>What’s n</mark>ew");
  });
});
