import { describe, expect, it } from "vitest";

import { isSameRendererLocation, rendererEntryUrl } from "../../src/main/renderer-location";

const APPLICATION_URL = "inertia://app/index.html";

describe("renderer entry URL", () => {
  it("uses the application protocol when no development server is configured", () => {
    expect(rendererEntryUrl({ isPackaged: false, developmentUrl: undefined, applicationUrl: APPLICATION_URL }))
      .toBe(APPLICATION_URL);
  });

  it("ignores a development server in a packaged build", () => {
    expect(rendererEntryUrl({
      isPackaged: true,
      developmentUrl: "http://localhost:5173/",
      applicationUrl: APPLICATION_URL,
    })).toBe(APPLICATION_URL);
  });

  it.each([
    "http://localhost:5173/",
    "http://127.0.0.1:5173/",
    "https://[::1]:5173/",
  ])("accepts the loopback development server %s", (developmentUrl) => {
    expect(rendererEntryUrl({ isPackaged: false, developmentUrl, applicationUrl: APPLICATION_URL }))
      .toBe(developmentUrl);
  });

  it.each([
    ["http://example.com:5173/", "Development renderer must use a loopback HTTP origin"],
    ["file:///tmp/index.html", "Development renderer must use a loopback HTTP origin"],
    ["ftp://localhost/", "Development renderer must use a loopback HTTP origin"],
    ["not a url", "Development renderer must use a valid loopback HTTP origin"],
  ])("rejects the development server %s", (developmentUrl, message) => {
    expect(() => rendererEntryUrl({ isPackaged: false, developmentUrl, applicationUrl: APPLICATION_URL }))
      .toThrow(message);
  });
});

describe("renderer location trust", () => {
  it("trusts only the exact entry location", () => {
    expect(isSameRendererLocation(APPLICATION_URL, APPLICATION_URL)).toBe(true);
    expect(isSameRendererLocation("http://localhost:5173/", "http://localhost:5173/")).toBe(true);
  });

  it.each([
    "inertia://app/other.html",
    "inertia://app/index.html?next=1",
    "inertia://app/index.html#fragment",
    "inertia://other/index.html",
    "https://app/index.html",
    "not a url",
  ])("rejects %s", (candidate) => {
    expect(isSameRendererLocation(candidate, APPLICATION_URL)).toBe(false);
  });

  it("rejects another port on the development origin and an empty trusted location", () => {
    expect(isSameRendererLocation("http://localhost:5174/", "http://localhost:5173/")).toBe(false);
    expect(isSameRendererLocation(APPLICATION_URL, "")).toBe(false);
  });
});
