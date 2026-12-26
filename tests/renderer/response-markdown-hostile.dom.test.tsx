import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RESPONSE_MARKDOWN_TAG_NAMES,
  ResponseMarkdown,
} from "../../src/renderer/src/components/ResponseMarkdown";

const PROJECT_ROOT = "/workspace/project";

function inertiaBridge() {
  const openExternal = vi.fn(async () => undefined);
  const openProjectPath = vi.fn(async () => undefined);
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: { openExternal, openProjectPath },
  });
  return { openExternal, openProjectPath };
}

function renderMarkdown(content: string): HTMLElement {
  const { container } = render(
    <ResponseMarkdown
      content={content}
      projectRoot={PROJECT_ROOT}
      projectId="project-1"
      defaultCodeWrap={false}
    />,
  );
  return container;
}

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
  vi.restoreAllMocks();
});

describe("hostile provider markdown", () => {
  it("never renders a script element", () => {
    const container = renderMarkdown(
      "<script>window.inertia.openExternal('https://evil.test')</script>",
    );
    expect(container.querySelector("script")).toBeNull();
  });

  it("strips event-handler attributes", () => {
    const container = renderMarkdown(
      "<div onclick=\"window.inertia.openExternal('https://evil.test')\">click</div>"
      + "<img src=x onerror=\"window.inertia.openExternal('https://evil.test')\">",
    );
    for (const element of container.querySelectorAll("*")) {
      for (const attribute of element.attributes) {
        expect(attribute.name.toLowerCase()).not.toMatch(/^on/u);
      }
    }
  });

  it("removes svg payloads", () => {
    const container = renderMarkdown(
      "<svg><script>alert(1)</script><use href=\"#x\" /></svg>",
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("use")).toBeNull();
  });

  it("blocks javascript: links", async () => {
    const bridge = inertiaBridge();
    renderMarkdown("[click](javascript:window.inertia.openExternal('x'))");
    const blocked = screen.getByText("click");
    expect(blocked).toHaveClass("response-unsafe-link");
    expect(blocked).not.toHaveAttribute("title");
    expect(blocked.tagName.toLowerCase()).toBe("span");
    expect(blocked.nextElementSibling).toHaveClass("visually-hidden");
    expect(blocked.nextElementSibling).toHaveTextContent("This link was blocked because its address is invalid or uses an unsafe protocol.");
    fireEvent.pointerEnter(blocked, { pointerType: "mouse" });
    await waitFor(() => expect(document.querySelector('[role="tooltip"]')).toHaveTextContent("This link was blocked because its address is invalid or uses an unsafe protocol."));
    fireEvent.pointerLeave(blocked, { pointerType: "mouse" });
    expect(bridge.openExternal).not.toHaveBeenCalled();
  });

  it("blocks data: links", () => {
    renderMarkdown("[click](data:text/html;base64,PHNjcmlwdD4x)");
    expect(screen.getByText("click")).toHaveClass("response-unsafe-link");
  });

  it("opens file: links only after clicking them", () => {
    const bridge = inertiaBridge();
    renderMarkdown("[notes](file:///elsewhere/notes.md)");
    expect(bridge.openExternal).not.toHaveBeenCalled();
    screen.getByRole("link", { name: "notes" }).click();
    expect(bridge.openExternal).toHaveBeenCalledWith("file:///elsewhere/notes.md");
  });

  it("blocks custom application schemes", () => {
    for (const href of ["inertia://runtime/command", "vscode://file/etc"]) {
      const container = renderMarkdown(`[open](${href})`);
      expect(container.querySelector("a")).toBeNull();
    }
  });

  it("never leaves an anchor pointing at a privileged protocol", () => {
    const container = renderMarkdown(
      "<a href=\"inertia://runtime\">x</a>"
      + "<a href=\"javascript:alert(1)\">y</a>"
      + "<a href=\"vbscript:msgbox\">z</a>",
    );
    for (const anchor of container.querySelectorAll("a")) {
      const href = anchor.getAttribute("href") ?? "";
      expect(href).not.toMatch(/^(?:javascript|vbscript|data|file|inertia):/iu);
    }
  });

  it("removes embedded forms", () => {
    const container = renderMarkdown(
      "<form action=\"https://evil.test\" method=\"post\">"
      + "<input name=\"secret\" /><button>go</button></form>",
    );
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("input[name]")).toBeNull();
  });

  it("removes iframes, objects and embeds", () => {
    const container = renderMarkdown(
      "<iframe src=\"https://evil.test\"></iframe>"
      + "<object data=\"https://evil.test\"></object>"
      + "<embed src=\"https://evil.test\" />",
    );
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("object")).toBeNull();
    expect(container.querySelector("embed")).toBeNull();
  });

  it("removes style and base elements", () => {
    const container = renderMarkdown(
      "<style>body{display:none}</style><base href=\"https://evil.test\" />",
    );
    expect(container.querySelector("style")).toBeNull();
    expect(container.querySelector("base")).toBeNull();
  });

  it("does not let images reference local files", () => {
    const container = renderMarkdown(
      "![local](file:///etc/passwd)<img src=\"file:///etc/shadow\" />",
    );
    for (const image of container.querySelectorAll("img")) {
      expect(image.getAttribute("src") ?? "").not.toMatch(/^file:/iu);
    }
  });

  it("survives malformed nested markdown and html", () => {
    const container = renderMarkdown(
      "<details><summary>a<summary><div><p>**bold"
      + "\n\n```js\nunclosed\n<script>alert(1)</script>"
      + "\n<table><tr><td>[link](javascript:x)",
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector('a[href^="javascript:" i]')).toBeNull();
    expect(container.textContent).toContain("[link](javascript:x)");
  });

  it("renders html that holds two unpaired low surrogates", () => {
    const pair = "\uDC00\uDC00";
    const container = renderMarkdown(
      `<div a${pair}="1">attribute</div>\n\n<div><x${pair}>element</x${pair}></div>\n\nafter`,
    );
    expect(container.textContent).toContain("attribute");
    expect(container.textContent).toContain("element");
    expect(container.textContent).toContain("after");
    for (const element of container.querySelectorAll("*")) {
      expect(element.tagName).not.toContain(pair);
      for (const attribute of element.attributes) expect(attribute.name).not.toContain(pair);
    }
  });

  it("never calls a privileged bridge method while rendering", () => {
    const bridge = inertiaBridge();
    renderMarkdown(
      "<script>window.inertia.openProjectPath({})</script>"
      + "<img src=x onerror=\"window.inertia.openProjectPath({})\">"
      + "[a](javascript:window.inertia.openProjectPath({}))",
    );
    expect(bridge.openExternal).not.toHaveBeenCalled();
    expect(bridge.openProjectPath).not.toHaveBeenCalled();
  });

  it("keeps the allowlist explicit and narrow", () => {
    const tags = new Set<string>(RESPONSE_MARKDOWN_TAG_NAMES);
    for (const forbidden of [
      "script", "iframe", "object", "embed", "form", "button", "style",
      "base", "link", "meta", "svg", "math", "template", "textarea",
      "select", "option", "audio", "video", "canvas", "noscript", "frame",
      "frameset", "applet", "portal", "slot",
    ]) {
      expect(tags.has(forbidden)).toBe(false);
    }
    expect(tags.has("details")).toBe(true);
    expect(tags.has("summary")).toBe(true);
    expect(tags.has("code")).toBe(true);
    expect(tags.has("pre")).toBe(true);
  });
});

describe("safe provider markdown still works", () => {
  it("keeps ordinary external links usable", () => {
    const bridge = inertiaBridge();
    const container = renderMarkdown("[docs](https://example.test/docs)");
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("https://example.test/docs");
    anchor?.click();
    expect(bridge.openExternal).toHaveBeenCalledWith(
      "https://example.test/docs",
    );
  });

  it("says so when the system browser refuses a link", async () => {
    const bridge = inertiaBridge();
    bridge.openExternal.mockRejectedValueOnce(new Error("Native error"));
    renderMarkdown("[docs](http://example.test/docs)");
    const link = screen.getByRole("link", { name: "docs" });
    fireEvent.click(link);
    expect(await screen.findByRole("alert")).toHaveTextContent("The link could not be opened.");
    expect(screen.queryByText(/Native error/u)).toBeNull();
    fireEvent.click(link);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(bridge.openExternal).toHaveBeenCalledTimes(2);
  });
});
