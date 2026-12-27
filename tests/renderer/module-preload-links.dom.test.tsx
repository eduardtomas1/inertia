import { afterEach, describe, expect, it } from "vitest";

import { releaseModulePreloadLinks } from "../../src/renderer/src/utils/modulePreloadLinks";

function appendLink(rel: string): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = rel;
  document.head.append(link);
  return link;
}

describe("module preload links", () => {
  let stop = (): void => undefined;

  afterEach(() => {
    stop();
    document.head.replaceChildren();
  });

  it("removes a module preload once it has loaded or failed", () => {
    stop = releaseModulePreloadLinks(document.head);
    const pending = appendLink("modulepreload");
    const loaded = appendLink("modulepreload");
    const failed = appendLink("modulepreload");

    loaded.dispatchEvent(new Event("load"));
    failed.dispatchEvent(new Event("error"));

    expect([...document.head.children]).toEqual([pending]);
  });

  it("keeps stylesheets and stops when released", () => {
    stop = releaseModulePreloadLinks(document.head);
    const stylesheet = appendLink("stylesheet");
    stylesheet.dispatchEvent(new Event("load"));
    stop();
    const late = appendLink("modulepreload");
    late.dispatchEvent(new Event("load"));

    expect([...document.head.children]).toEqual([stylesheet, late]);
  });
});
