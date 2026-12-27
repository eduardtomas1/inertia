import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/gu, "\n").replace(/\/\*[\s\S]*?\*\//gu, "");
}

function rule(path: string, selector: string): string {
  const css = source(path);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const bodies = [...css.matchAll(new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{(?<body>[^{}]*)\\}`, "gu"))]
    .map((match) => match.groups!.body!);
  expect(bodies.length, `${selector} in ${path}`).toBeGreaterThan(0);
  return bodies.join("\n");
}

const settings = "../../src/renderer/src/components/settings/settings.css";
const search = "../../src/renderer/src/components/settings/SettingsSearch.css";
const styles = "../../src/renderer/src/styles.css";

describe("settings nits", () => {
  it("marks an invalid custom colour in danger, keeps short welcome steps scrollable and truncates one-line statuses", () => {
    expect(rule("../../src/renderer/src/components/ThemeLibrary.css", ".custom-theme-inputs input[aria-invalid=\"true\"]")).toContain("border-color: var(--danger);");
    expect(rule("../../src/renderer/src/components/welcome-guide/WelcomeGuide.css", ".welcome-guide-step:is([data-step=\"welcome\"], [data-step=\"start\"])")).toContain("justify-content: safe center;");
    const status = rule(settings, ".setting-status");
    expect(status).toContain("overflow: hidden;");
    expect(status).toContain("text-overflow: ellipsis;");
  });
});

describe("completion sound choices", () => {
  const sound = "../../src/renderer/src/components/notifications/CompletionSoundSettings.css";

  it("fills hover lighter than the selected sound and draws no ring", () => {
    expect(rule(sound, ".completion-sound-choice")).toContain("background: transparent;");
    expect(rule(sound, ".completion-sound-choice:hover:not(:disabled)")).toContain("background: var(--fill);");
    const active = rule(sound, ".completion-sound-choice.is-active");
    expect(active).toContain("background: var(--fill-strong);");
    expect(active).toContain("font-weight: 500;");
    expect(source(sound)).not.toMatch(/var\(--line\)\b|box-shadow/u);
  });
});

describe("project appearance controls", () => {
  const controls = "../../src/renderer/src/components/ProjectAppearanceControls.css";
  const swatches = "../../src/renderer/src/components/ColorSwatchGroup.css";
  const panel = "../../src/renderer/src/components/ProjectCustomizePanel.css";
  const projectSettings = "../../src/renderer/src/components/ProjectSettings.css";

  it("marks the chosen emphasis and icon like other settings choices", () => {
    const emphasis = rule(controls, ".project-emphasis-picker > .project-emphasis-option[aria-checked=\"true\"]");
    expect(emphasis).toContain("background: var(--fill-strong);");
    expect(emphasis).toContain("font-weight: 500;");
    expect(rule(controls, ".project-emphasis-picker")).not.toMatch(/border:|background:/u);
    const icon = rule(controls, ".project-icon-choices > .project-icon-choice[aria-checked=\"true\"]");
    expect(icon).toContain("background: var(--fill-strong);");
    expect(icon).not.toContain("border-color");
  });

  it("keeps swatches still on hover and dims them with the shared opacity", () => {
    expect(source(controls) + source(swatches)).not.toMatch(/scale\(1\.08\)|opacity: \.5/u);
    expect(rule(swatches, ".project-swatch:disabled")).toContain("opacity: var(--disabled-opacity);");
    expect(rule(controls, ".project-color-well")).toContain("height: var(--control-height-small);");
  });

  it("draws the project chooser as a secondary control and quiet dividers", () => {
    const chooser = rule(projectSettings, ".project-chooser");
    expect(chooser).toContain("border: 1px solid var(--line);");
    expect(chooser).toContain("background: transparent;");
    expect(source(projectSettings)).not.toMatch(/border-top: 1px solid var\(--line\);/u);
  });

  it("fades the customise panel in and labels its sections at chrome size", () => {
    expect(source(panel)).not.toContain("translateX");
    expect(rule(panel, ".project-customize-section h3")).toContain("font-size: var(--text-sm);");
    expect(source(panel)).not.toMatch(/\b(?:11|7|5|3|25|26|30)px/u);
  });
});

describe("agents settings", () => {
  const providers = "../../src/renderer/src/components/settings/ProvidersSettings.css";
  const backends = "../../src/renderer/src/components/ModelBackendsSettings.css";

  it("marks the active provider tab with the selected fill, not an accent underline", () => {
    expect(source(providers)).not.toContain("var(--accent)");
    expect(rule(providers, ".provider-settings-tabs button.is-active")).toContain("background: var(--fill-strong);");
    expect(rule(providers, ".provider-settings-tabs button:hover")).toContain("background: var(--fill);");
  });

  it("lists provider accounts above their editor in the page's single column at every width", () => {
    const shell = rule(providers, ".provider-settings-shell");
    expect(shell).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(rule(providers, ".provider-settings-rail")).toContain("border-bottom: 1px solid var(--line-soft);");
    expect(rule(providers, ".provider-settings-rail")).not.toContain("border-right");
    expect(source(providers)).not.toContain("max-width: 760px");
  });

  it("uses quiet dividers and chrome sizes inside the provider and backend panes", () => {
    for (const path of [providers, backends]) expect(source(path)).not.toMatch(/solid var\(--line\);/u);
    expect(source(providers)).not.toContain("--text-base");
    expect(source(backends)).not.toContain("--text-base");
    expect(rule(providers, ".provider-settings-maintenance .provider-maintenance-actions > button:not(.icon-button)"))
      .toContain("min-height: var(--control-height-small);");
  });

  it("marks the selected backend and harness with the selected fill and no accent", () => {
    expect(rule(backends, ".backend-choice-grid > button.is-active")).toContain("background: var(--fill-strong);");
    expect(source(backends)).not.toMatch(/var\(--accent/u);
  });
});

describe("custom agents", () => {
  const agents = "../../src/renderer/src/components/custom-agents/CustomAgentsSettings.css";

  it("marks chosen symbols, accents and skills with the selected fill, never the accent", () => {
    expect(source(agents)).not.toMatch(/var\(--accent/u);
    expect(rule(agents, ".custom-agent-symbols > .custom-agent-symbol[aria-checked=\"true\"]")).toContain("background: var(--fill-strong);");
    expect(rule(agents, ".custom-agent-swatches > .custom-agent-swatch[aria-checked=\"true\"]")).toContain("background: var(--fill-strong);");
    expect(rule(agents, ".custom-agent-skill[aria-pressed=\"true\"]")).toContain("background: var(--fill-strong);");
  });

  it("uses quiet dividers, chrome type sizes and token tints for the block kinds", () => {
    expect(source(agents)).not.toMatch(/solid var\(--line\);|--text-base|font-size:\s*\d+px|#[0-9a-f]{3,8}\b/iu);
    expect(rule(agents, ".custom-agent-row")).toContain("border-top: 1px solid var(--line-soft);");
    expect(rule(agents, ".custom-agent-block[data-kind=\"must\"]")).toContain("--block-tint: var(--status-completed);");
    expect(rule(agents, ".custom-agent-block[data-kind=\"must-not\"]")).toContain("--block-tint: var(--danger);");
  });
});

describe("devices and integrations", () => {
  it("separates Discord fields and Private Connect blocks like other rows", () => {
    const discord = rule("../../src/renderer/src/components/DiscordSettings.css", ".discord-field");
    expect(discord).toContain("padding: 10px 0;");
    expect(discord).toContain("border-top: 1px solid var(--line-soft);");
    expect(source("../../src/renderer/src/components/ConnectionsAndDevicesSettings.css")).not.toMatch(/solid var\(--line\);/u);
    expect(rule("../../src/renderer/src/components/ConnectionsAndDevicesSettings.css", ".private-connect-projects legend")).toContain("font-size: var(--text-sm);");
  });
});

describe("data section", () => {
  it("separates storage rows like every other settings row", () => {
    const data = "../../src/renderer/src/components/settings/sections/DataSettings.css";
    const row = rule(data, ".attachment-storage-setting > .setting-row");
    expect(row).toContain("border-top: 1px solid var(--line-soft);");
    expect(row).not.toContain("margin-top");
    expect(source(data)).not.toMatch(/solid var\(--line\);|11px/u);
  });
});

describe("agent secrets", () => {
  const data = "../../src/renderer/src/components/settings/sections/DataSettings.css";
  const card = "../../src/renderer/src/components/response-timeline/SecretRequestCard.css";

  it("lists secrets as quiet settings rows with no accent", () => {
    expect(rule(data, ".agent-secrets-footer")).toContain("border-top: 1px solid var(--line-soft);");
    expect(rule(data, ".agent-secret-facts")).toContain("font-variant-numeric: tabular-nums;");
    expect(source(data)).not.toMatch(/var\(--accent/u);
  });

  it("keeps the transcript row quiet: a soft outline once settled, none while it points at the panel, no accent and no glow", () => {
    expect(rule(card, ".secret-request-card")).toContain("border: 1px solid var(--line-soft);");
    expect(rule(card, ".secret-request-card.is-pointer")).toContain("border: 0;");
    expect(source(card)).not.toMatch(/var\(--accent\)|box-shadow|outline: 2px|font-size:\s*\d+px|#[0-9a-f]{3,8}\b/iu);
    expect(source(card)).not.toMatch(/secret-request-(?:field|form|description|actions)/u);
  });

  it("keeps settled rows one control tall and stills the revoke action for reduced motion", () => {
    expect(rule(card, ".secret-request-card.is-settled")).toContain("height: calc(var(--ui-control-height) + 4px);");
    expect(source(card)).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?transition: none;/u);
  });
});

describe("help section", () => {
  it("keeps diagnostics dividers quiet and the issue report fields on the shared input", () => {
    const diagnostics = "../../src/renderer/src/components/DiagnosticsSettings.css";
    expect(source(diagnostics)).not.toMatch(/solid var\(--line\);|\b13px\b/u);
    expect(rule(diagnostics, ".diagnostics-section-label")).toContain("font-weight: 500;");
    const issue = "../../src/renderer/src/components/IssueReportSettings.css";
    expect(source(issue)).not.toMatch(/padding: 7px 10px|11px|\bh4\b/u);
  });
});

describe("provider auth dialog contents", () => {
  it("keeps accent off the status icon and the finished state", () => {
    expect(source("../../src/renderer/src/components/ProviderAuthDialog.css")).not.toMatch(/var\(--accent|font-weight: 600/u);
    expect(rule(styles, ".provider-auth-state.is-finished")).toContain("color: var(--status-completed);");
    expect(source(styles)).not.toContain(".provider-auth-mark");
  });
});

describe("welcome and help guides", () => {
  const welcome = "../../src/renderer/src/components/welcome-guide/WelcomeGuide.css";
  const help = "../../src/renderer/src/components/welcome-guide/HelpGuide.css";

  it("draws flat demos, rows instead of cards and an ink progress dot", () => {
    expect(rule(welcome, ".welcome-demo")).not.toMatch(/gradient|accent/u);
    expect(rule(welcome, ".welcome-guide-dots i[data-state=\"current\"]")).toContain("background: var(--text);");
    expect(rule(welcome, ".welcome-guide-tiles li")).not.toMatch(/border:|background:/u);
    expect(rule(welcome, ".welcome-guide-agents li")).not.toMatch(/border:|background:/u);
    expect(rule(help, ".help-guide-entries li,\n.help-guide-result")).not.toMatch(/border:|background:/u);
    expect(rule(welcome, ".welcome-guide-topics button[aria-selected=\"true\"]")).toContain("background: var(--fill-strong);");
  });

  it("marks help search matches with a visible fill, not only a weight the title already has", () => {
    const mark = rule(help, ".help-guide-results mark");
    expect(mark).toContain("color: var(--text);");
    expect(mark).toContain("background: var(--fill);");
  });

  it("draws the compact split demo's sidebar rows as bars, since 12px labels cannot fit their rows", () => {
    expect(rule(welcome, ".welcome-demo.is-compact .d-side")).toContain("color: transparent;");
  });

  it("fades the guide in on opacity alone and sets heading weights", () => {
    for (const name of ["welcome-step-in", "welcome-rise", "welcome-pop"]) {
      expect(new RegExp(`@keyframes ${name} \\{[^@]*?transform`, "u").test(source(welcome)), name).toBe(false);
    }
    expect(rule(welcome, ".welcome-guide h2:not(:where(.welcome-demo *))")).toContain("font-weight: 600;");
    expect(rule(welcome, ".welcome-guide-topic h3")).toContain("font-weight: 600;");
  });
});

describe("mascot overlay", () => {
  const mascot = "../../src/renderer/src/mascot/mascot.css";

  it("never sets text below 12px and fits its four lines in the bubble", () => {
    const sizes = [...source(mascot).matchAll(/font-size:\s*(\d+)px/gu)].map((match) => Number(match[1]));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
    const lines = ["mascot-heading", "mascot-chat", "mascot-message", "mascot-footer"].map((name) => {
      const body = rule(mascot, `.${name}`);
      const height = Number(/(?:^|[ ;])height:\s*(\d+)px/u.exec(body)?.[1] ?? /line-height:\s*(\d+)px/u.exec(body)?.[1]);
      const margin = Number(/margin-top:\s*(\d+)px/u.exec(body)?.[1] ?? 0);
      return height + margin;
    });
    expect(lines.reduce((total, line) => total + line, 0)).toBeLessThanOrEqual(116 - 16);
  });

  it("speaks Inertia's dark palette and font stack instead of its own slate", () => {
    const root = rule(mascot, ":root");
    for (const token of [
      "--bubble: #1f1f22;", "--bubble-border: rgb(255 255 255 / 0.10);", "--text: #ededf7;", "--muted: #9d9da7;",
      "--faint: #8e8e97;", "--live: #5eb8e7;", "--attention: #d9a05a;", "--done: #70c18e;", "--problem: #ea9088;", "--focus: #a3a3fa;",
    ]) expect(root).toContain(token);
    expect(root).toContain("font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", system-ui, sans-serif;");
    expect(source(mascot)).not.toMatch(/#(?:1d2229|f1f2e9|a9b5c2|9fb4c6|7fb0b3|d27e75|8d99a6|e4cb90|b8c4d0|d7dde3|2b323b|6f7a86|5d6773|b68e42|557e81|ffffff24)\b/u);
    const status = rule(mascot, ".mascot-status");
    expect(status).toContain("border: 1px solid var(--bubble-border);");
    expect(status).toContain("background: var(--bubble)");
    expect(status).toContain("border-radius: 14px;");
  });

  it("draws the keyboard focus ring in the accent, inset like other rows", () => {
    expect(source(mascot)).not.toContain("#f5ce69");
    expect(source(mascot)).not.toContain("outline-offset: -3px");
    expect(rule(mascot, ".mascot-open:focus-visible, .mascot-picker:focus-visible, .mascot-option:focus-visible")).toContain("outline-offset: -2px;");
  });
});

describe("settings shell rules", () => {
  it("anchors each group with a small semibold heading in the text colour", () => {
    const heading = rule(settings, ".settings-card-heading h3");
    expect(heading).toContain("font-size: var(--text-sm);");
    expect(heading).toContain("font-weight: 600;");
    expect(heading).toContain("color: var(--text);");
    expect(heading).not.toMatch(/text-transform|letter-spacing/u);
  });

  it("draws groups as hairline cards on a faint raised tint inside one centred column", () => {
    const card = rule(settings, ".settings-card");
    expect(card).toContain("padding: 0 16px 14px;");
    expect(card).toContain("border: 1px solid color-mix(in srgb, var(--line) 60%, transparent);");
    expect(card).toContain("border-radius: var(--radius-md);");
    expect(card).toContain("background: color-mix(in srgb, var(--surface-raised) 40%, transparent);");
    expect(card).toContain("box-shadow: 0 1px 2px rgb(0 0 0 / 0.05);");
    expect(card).toContain("margin-bottom: 32px;");
    expect(card).not.toMatch(/overflow:/u);
    expect(source(settings)).toMatch(/\.settings-card:has\([^{]*\.setting-row[^{]*\)\s*\{\s*padding-bottom: 0;/u);
    expect(rule(settings, ".settings-card-heading")).toContain("padding: 14px 0 6px;");
    const view = rule(settings, ".settings-view");
    expect(view).toContain("--settings-column: calc(var(--ui-control-height) * 20);");
    expect(view).toContain("--settings-gutter: max(24px, calc((100% - var(--settings-column)) / 2));");
    expect(view).toContain("background: var(--bg);");
    for (const scroller of [".settings-index", ".settings-content"]) {
      expect(rule(settings, scroller)).toContain("padding: 16px var(--settings-gutter) 48px;");
      expect(rule(settings, scroller)).toContain("overflow-y: auto;");
      expect(rule(settings, scroller)).not.toContain("max-width");
    }
    expect(rule(settings, ".settings-content")).toContain("scroll-padding-block: 24px;");
    expect(rule(settings, ".settings-content")).not.toContain("mask");
    expect(source(styles)).not.toMatch(/\n\s*\.settings-card\s*\{/u);
  });

  it("tops each category with a borderless header in the column and a quiet way back", () => {
    const header = rule(settings, ".settings-page-header");
    expect(header).toContain("min-height: 48px;");
    expect(header).toContain("padding: 8px var(--settings-gutter) 0;");
    expect(header).toContain("flex-wrap: wrap;");
    expect(header).not.toMatch(/border|mask-image|overflow:/u);
    const back = rule(settings, ".settings-back");
    expect(back).toContain("color: var(--text-muted);");
    expect(back).toContain("background: transparent;");
    expect(rule(settings, ".settings-back:hover")).toContain("color: var(--text);");
    const title = rule(settings, ".settings-page-title");
    expect(title).toContain("margin: 0;");
    expect(title).toContain("font-size: var(--text-base);");
    expect(title).toContain("font-weight: 600;");
    expect(rule(settings, ".header-popover.settings-section-reset-confirm")).toContain("border-radius: 8px;");
  });

  it("lists categories as dense neutral rows separated by spacing, with the value truncating first", () => {
    const list = rule(settings, ".settings-index nav");
    expect(list).toContain("gap: 12px;");
    expect(rule(settings, ".settings-index-group")).not.toMatch(/border|gap/u);
    const row = rule(settings, ".settings-index-row");
    expect(row).toContain("min-height: var(--ui-control-height);");
    expect(row).toContain("font-size: var(--text-sm);");
    expect(row).toContain("background: transparent;");
    expect(row).not.toMatch(/border(?!-radius)/u);
    expect(rule(settings, ".settings-index-row:hover")).toContain("background: var(--fill);");
    expect(rule(settings, ".settings-index-label")).toContain("flex: 0 0 auto;");
    const summary = rule(settings, ".settings-index-summary");
    expect(summary).toContain("color: var(--text-muted);");
    expect(summary).toContain("text-overflow: ellipsis;");
    expect(source(settings)).not.toMatch(/\.settings-index[^{]*\{[^}]*var\(--(?:accent|danger|success|warning)/u);
  });

  it("fades between the list and a category only when motion is allowed, and outlines hover in forced colours", () => {
    const css = source(settings);
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"), css.indexOf("@media (forced-colors: active)"));
    expect(motion).toMatch(/\.settings-index,\s*\.settings-page \{\s*animation: settings-step-in var\(--dur-fast\) var\(--ease-fade\) backwards;/u);
    expect(css.slice(0, css.indexOf("@media (prefers-reduced-motion: no-preference)"))).not.toMatch(/animation:|transition:/u);
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"), css.indexOf("@media (max-width: 900px)"));
    expect(forced).toMatch(/\.settings-index-row:hover,\s*\.settings-back:hover \{\s*outline: 1px solid Highlight;/u);
    expect(rule(search, ".settings-search")).toContain("background: var(--fill);");
    expect(source(search)).toMatch(/@media \(forced-colors: active\) \{[\s\S]*\.settings-search \{\s*border: 1px solid CanvasText;/u);
  });

  it("gives action rows the same title weight, gap and divider as other rows", () => {
    expect(rule(settings, ".setting-action-row > span > strong")).toContain("font-weight: 500;");
    expect(rule(settings, ".setting-copy strong,\n.response-density-setting > span > strong")).toContain("font-weight: 500;");
    expect(rule(styles, ".setting-action-row > span")).toContain("gap: 2px;");
    const action = rule(styles, ".runtime-log-setting");
    expect(action).toContain("border-top: 1px solid var(--line-soft);");
    expect(action).toContain("padding: 12px 0;");
    expect(action).not.toContain("margin-top");
  });

  it("draws the select picker as the shared popover", () => {
    expect(rule(settings, ".setting-select::picker(select)")).toContain("border: 1px solid var(--line-soft);");
    expect(rule(settings, ".setting-select option")).toContain("min-height: var(--control-height-small);");
    expect(rule(settings, ".setting-select option:focus-visible")).toContain("background: var(--fill-strong);");
  });

  it("shows fixed keys as plain text, not keycaps", () => {
    const key = rule(settings, ".setting-keys kbd");
    expect(key).toContain("border: 0;");
    expect(key).toContain("color: var(--text-faint);");
  });

  it("lets a long row error wrap at chrome line height", () => {
    const status = rule(settings, ".setting-status");
    expect(status).toContain("line-height: var(--leading-chrome);");
    expect(status).toContain("min-width: 0;");
    expect(rule(settings, ".setting-status.is-error")).toContain("white-space: normal;");
  });

  it("marks the keyboard-active search result like a selected row", () => {
    expect(rule(search, ".settings-search-group > span")).toContain("font-size: var(--text-sm);");
    expect(rule(search, ".settings-search-group button")).toContain("border-radius: var(--radius-control);");
    expect(rule(settings, ".settings-index-row")).toContain("border-radius: var(--radius-control);");
    expect(rule(search, ".settings-search-group button.is-active")).toContain("background: var(--fill-strong);");
    const mark = rule(search, ".settings-search-group mark");
    expect(mark).toContain("font-weight: 500;");
    expect(mark).toContain("background: transparent;");
  });

  it("keeps the Agents page on the shared settings column", () => {
    expect(source("../../src/renderer/src/components/settings/ProvidersSettings.css")).not.toContain("max-width: 952px");
  });
});
