import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MascotSettings as MascotRows } from "../../src/renderer/src/components/MascotSettings";
import { useSettingAction } from "../../src/renderer/src/components/settings/useSettingAction";
import { emptyMascotStatus, type MascotSettingsBridge, type MascotSnapshot } from "../../src/shared/mascot";
import { MASCOT_SPRITE_STATES, type MascotSprites } from "../../src/shared/mascot-sprites";
import { deferred } from "./composer-fixtures";

function MascotSettings(): React.JSX.Element {
  return <MascotRows showAction={useSettingAction()} motionAction={useSettingAction()} characterAction={useSettingAction()} statusAction={useSettingAction()} />;
}

afterEach(() => { Reflect.deleteProperty(window, "inertiaMascot"); });

const url = (id: string, name: string): string => `inertia://bundle/mascot-sprites/${id}/${name}`;
function sprites(id: string, animated: number): MascotSprites {
  return {
    id, animated,
    files: Object.fromEntries(MASCOT_SPRITE_STATES.map((state, index) => [state, {
      poster: url(id, `${state}.png`), animation: url(id, index < animated ? `${state}.webp` : `${state}.png`),
    }])) as MascotSprites["files"],
  };
}

function install() {
  let snapshot: MascotSnapshot = { preferences: { enabled: false, motion: true }, status: emptyMascotStatus() };
  const bridge = {
    snapshot: vi.fn(async () => snapshot),
    onChanged: vi.fn(() => () => undefined),
    action: vi.fn(async () => undefined),
    configure: vi.fn(async (preferences: MascotSnapshot["preferences"]) => (snapshot = { ...snapshot, preferences })),
    importSprites: vi.fn<MascotSettingsBridge["importSprites"]>(),
    applySprites: vi.fn(async (id: string) => (snapshot = { ...snapshot, sprites: sprites(id, 2) })),
    resetSprites: vi.fn(async () => (snapshot = { preferences: snapshot.preferences, status: snapshot.status })),
    exportSpriteTemplate: vi.fn<MascotSettingsBridge["exportSpriteTemplate"]>(),
  } satisfies MascotSettingsBridge;
  window.inertiaMascot = bridge;
  return bridge;
}

describe("mascot appearance", () => {
  it("previews every character without changing the saved choice or enabling the overlay", async () => {
    const bridge = install();
    render(<MascotSettings />);
    const group = screen.getByRole("radiogroup", { name: "Character" });
    const choices = await within(group).findAllByRole("radio");
    expect(choices.map((option) => option.textContent)).toEqual([
      "Classic", "Orbit", "Sprout", "Ember", "Pip", "Button", "Inky", "Wisp", "Byte", "Comet",
    ]);
    expect(choices[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Preview pose" }), { target: { value: "approval" } });
    expect(choices[0]!.querySelector("img")!.getAttribute("src")).toContain("thinking.png");
    for (const choice of choices.slice(1)) {
      expect(choice.querySelector("img")).toHaveAttribute("src", `./mascot/${choice.textContent!.toLowerCase()}/approval.webp`);
    }
    expect(bridge.configure).not.toHaveBeenCalled();
    fireEvent.keyDown(choices[0]!, { key: "ArrowRight" });
    await waitFor(() => expect(choices[1]).toHaveAttribute("aria-checked", "true"));
    expect(choices[1]).toHaveFocus();
    expect(bridge.configure).toHaveBeenLastCalledWith({ enabled: false, motion: true, character: "orbit" });
    fireEvent.click(screen.getByRole("switch", { name: "Status only" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Status only" })).toHaveAttribute("aria-checked", "true"));
    expect(bridge.configure).toHaveBeenLastCalledWith({ enabled: false, motion: true, character: "orbit", statusOnly: true });
    fireEvent.click(screen.getByRole("switch", { name: "Show mascot" }));
    await waitFor(() => expect(bridge.configure).toHaveBeenLastCalledWith({ enabled: true, motion: true, character: "orbit", statusOnly: true }));
  });

  it("wraps keyboard selection between Classic and the last available character", async () => {
    install();
    render(<MascotSettings />);
    const classic = await screen.findByRole("radio", { name: "Classic" });
    const comet = screen.getByRole("radio", { name: "Comet" });
    for (const [from, key, to] of [
      [classic, "End", comet], [comet, "ArrowRight", classic], [classic, "ArrowLeft", comet], [comet, "Home", classic],
    ] as const) {
      fireEvent.keyDown(from, { key });
      await waitFor(() => expect(to).toHaveAttribute("aria-checked", "true"));
      expect(to).toHaveFocus();
      expect(to).toHaveAttribute("tabindex", "0");
      expect(from).toHaveAttribute("tabindex", "-1");
    }
  });

  it("holds keyboard focus during a save and distinguishes session changes from saved choices", async () => {
    const bridge = install();
    const pending = deferred<MascotSnapshot>();
    bridge.configure.mockReturnValueOnce(pending.promise);
    render(<MascotSettings />);
    const classic = await screen.findByRole("radio", { name: "Classic" });
    const orbit = screen.getByRole("radio", { name: "Orbit" });
    fireEvent.keyDown(classic, { key: "ArrowRight" });
    for (const key of ["ArrowRight", "ArrowDown", "Home", "End"]) {
      expect(fireEvent.keyDown(orbit, { key })).toBe(false);
    }
    expect(fireEvent.keyDown(orbit, { key: "Tab" })).toBe(true);
    expect(orbit).toHaveFocus();
    expect(bridge.configure).toHaveBeenCalledOnce();
    pending.resolve({ preferences: { enabled: false, motion: true, character: "orbit" }, status: emptyMascotStatus(), unsaved: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("only to this session");
    expect(orbit).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("Saved")).toBeNull();
    fireEvent.keyDown(orbit, { key: "ArrowRight" });
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("radio", { name: "Sprout" })).toHaveFocus();
  });

  it("keeps the previous choice and reports a rejected change on the affected control", async () => {
    const bridge = install();
    render(<MascotSettings />);
    const option = await screen.findByRole("radio", { name: "Ember" });
    bridge.configure.mockRejectedValueOnce(new Error("bridge disconnected"));
    fireEvent.click(option);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not update the mascot");
    expect(screen.getByRole("radio", { name: "Classic" })).toHaveAttribute("aria-checked", "true");
    expect(option).toHaveAttribute("aria-checked", "false");
    fireEvent.click(option);
    await waitFor(() => expect(option).toHaveAttribute("aria-checked", "true"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("only suggests enabling saved sprites when Custom is selected", async () => {
    const bridge = install();
    await bridge.applySprites("0123456789abcdef");
    render(<MascotSettings />);
    expect(await screen.findByText(/Turn on Show mascot/)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Byte" }));
    expect(await screen.findByRole("button", { name: "Remove custom sprites" })).toBeVisible();
    expect(screen.getByRole("list", { name: "Saved sprites" })).toBeVisible();
    expect(screen.queryByText(/Turn on Show mascot/)).toBeNull();
    expect(bridge.resetSprites).not.toHaveBeenCalled();
  });

  it("keeps an imported pack selectable and uses posters when motion is paused", async () => {
    const bridge = install();
    await bridge.configure({ enabled: true, motion: false });
    await bridge.applySprites("0123456789abcdef");
    render(<MascotSettings />);
    const custom = await screen.findByRole("radio", { name: "Custom" });
    expect(custom).toHaveAttribute("aria-checked", "true");
    expect(custom.querySelector("img")).toHaveAttribute("src", url("0123456789abcdef", "idle.png"));
    expect(document.querySelector(".mascot-sprite-preview source")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Sprout" }));
    expect(await screen.findByText("Saved sprites: 5 states, 2 animated.")).toBeVisible();
    expect(bridge.resetSprites).not.toHaveBeenCalled();
    fireEvent.click(custom);
    await waitFor(() => expect(custom).toHaveAttribute("aria-checked", "true"));
    expect(bridge.configure).toHaveBeenLastCalledWith({ enabled: true, motion: false, character: "custom" });
  });
});

describe("mascot custom sprite settings", () => {
  it("shows the mascot controls with only the hide and menu consequences", async () => {
    const bridge = install();
    await bridge.configure({ enabled: true, motion: true });
    render(<MascotSettings />);
    expect(await screen.findByRole("button", { name: "Move with keyboard" })).toBeVisible();
    expect(document.body).not.toHaveTextContent("Drag to move");
    expect(screen.getByText("Right-click to pause it, or hide it until you show it again.")).toBeVisible();
  });


  it("exports the template, previews a valid import, applies it and resets to the default artwork", async () => {
    const bridge = install();
    render(<MascotSettings />);
    const section = await screen.findByRole("region", { name: "Custom sprites" });
    expect(section).not.toHaveTextContent("Import your own artwork for each state.");
    expect(document.body).not.toHaveTextContent("A tiny companion above your windows");
    const guide = section.querySelector("details.mascot-sprite-guide")!;
    expect(guide).toHaveClass("setting-disclosure");
    expect(guide).toHaveProperty("open", false);
    expect(within(section).getByText("How custom sprites work")).toBeInTheDocument();
    expect(within(section).getByRole("list", { name: "Steps" }).querySelectorAll("li")).toHaveLength(4);
    expect(within(section).getByRole("list", { name: "Steps" })).toHaveTextContent("Export template to get a folder with the five built-in images");
    const format = within(section).getByRole("list", { name: "Format" });
    expect(format).toHaveTextContent("Each state needs a PNG: 96 × 96 pixels, a single frame, up to 512 KB.");
    expect(format).toHaveTextContent("To animate a state, add a .webp or .gif with the same name, like working.webp.");
    expect(format).toHaveTextContent("When animation is paused or reduced motion is on, the still PNG is shown.");
    const required = within(section).getByRole("list", { name: "Required files" });
    expect(guide).toContainElement(required);
    expect(within(required).getAllByRole("listitem").map((item) => [
      item.querySelector("code")!.textContent,
      item.querySelector("strong")!.textContent,
      item.querySelector("small")!.textContent,
    ])).toEqual([
      ["idle.png", "Idle", "Ready, or the latest chat stopped without finishing."],
      ["thinking.png", "Thinking", "Queued, starting, retrying, or waiting for your answer or approval."],
      ["working.png", "Working", "An agent is running, delegating, or stopping."],
      ["idea.png", "Complete", "Plays once for about 3 seconds when work finishes."],
      ["pickup.png", "Picked up", "Shown while you drag the mascot."],
    ]);
    expect(within(section).queryByRole("list", { name: "Sprite preview" })).toBeNull();

    bridge.exportSpriteTemplate.mockResolvedValueOnce({ status: "exported" });
    fireEvent.click(screen.getByRole("button", { name: "Export template" }));
    expect(await screen.findByText("Template exported. Replace its PNG files, then import the folder.")).toBeInTheDocument();

    bridge.importSprites.mockResolvedValueOnce({ status: "invalid", message: "idea.png must be 96 × 96 pixels, not 128 × 128." });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    const rejected = await within(section).findByRole("alert");
    expect(rejected).toHaveTextContent("idea.png must be 96 × 96 pixels, not 128 × 128.");
    expect(rejected).toHaveClass("mascot-sprites-error");
    expect(rejected.previousElementSibling).toBe(guide);

    bridge.importSprites.mockResolvedValueOnce({ status: "ready", sprites: sprites("0123456789abcdef", 2) });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    const preview = await screen.findByRole("list", { name: "Sprite preview" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(preview).getAllByRole("listitem").map((item) => item.querySelector("span")!.textContent)).toEqual(["Idle", "Thinking", "Working", "Complete", "Picked up"]);
    expect(within(preview).getAllByRole("listitem").map((item) => item.querySelector("code")!.textContent)).toEqual(["idle.png", "thinking.png", "working.png", "idea.png", "pickup.png"]);
    expect(within(preview).getAllByRole("listitem").map((item) => item.querySelector("small")?.textContent ?? null)).toEqual(["Animated", "Animated", null, null, null]);
    expect(within(section).queryByRole("list", { name: "Required files" })).toBeNull();
    expect(preview.querySelector("img")).toHaveAttribute("src", url("0123456789abcdef", "idle.png"));
    expect(preview.querySelector("source")).toHaveAttribute("srcset", url("0123456789abcdef", "idle.webp"));
    expect(preview.querySelector("source")).toHaveAttribute("media", "(prefers-reduced-motion: no-preference)");
    expect(section).toHaveTextContent("Preview: 5 states, 2 animated.");
    expect(section).not.toHaveTextContent("Apply to use them");
    expect(bridge.applySprites).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Apply sprites" }));
    expect(await screen.findByText("Custom sprites applied.")).toBeInTheDocument();
    expect(bridge.applySprites).toHaveBeenCalledWith("0123456789abcdef");
    expect(screen.getByRole("list", { name: "Current sprites" })).toBeInTheDocument();
    expect(section).toHaveTextContent("Using your sprites: 5 states, 2 animated.");

    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
    expect(await screen.findByText("Default sprites restored.")).toBeInTheDocument();
    expect(bridge.resetSprites).toHaveBeenCalledOnce();
    expect(within(section).queryByRole("list", { name: "Current sprites" })).toBeNull();
    expect(within(section).getByRole("list", { name: "Required files" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull();
  });

  it("discards a preview without applying it and reports bridge failures", async () => {
    const bridge = install();
    render(<MascotSettings />);
    await screen.findByRole("region", { name: "Custom sprites" });
    bridge.importSprites.mockResolvedValueOnce({ status: "ready", sprites: sprites("fedcba9876543210", 1) });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    expect(await screen.findByText("Preview: 5 states, 1 animated.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard preview" }));
    expect(screen.queryByRole("list", { name: "Sprite preview" })).toBeNull();
    expect(screen.getByRole("list", { name: "Required files" })).toBeInTheDocument();
    expect(bridge.applySprites).not.toHaveBeenCalled();
    bridge.exportSpriteTemplate.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getByRole("button", { name: "Export template" }));
    expect(await within(screen.getByRole("region", { name: "Custom sprites" })).findByRole("alert")).toHaveTextContent("Could not export the template.");
  });

  it("shows progress, makes apply the primary action, hints when the mascot is off and folds the guide once a set is applied", async () => {
    const bridge = install();
    render(<MascotSettings />);
    const section = await screen.findByRole("region", { name: "Custom sprites" });
    let finishImport: (value: Awaited<ReturnType<MascotSettingsBridge["importSprites"]>>) => void = () => undefined;
    bridge.importSprites.mockReturnValueOnce(new Promise((resolve) => { finishImport = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    expect(await screen.findByRole("button", { name: "Importing…" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Export template" })).toHaveAttribute("aria-disabled", "true");
    finishImport({ status: "invalid", message: "idle.png is missing." });
    expect(await within(section).findByRole("alert")).toHaveTextContent("idle.png is missing.");

    bridge.importSprites.mockResolvedValueOnce({ status: "ready", sprites: sprites("0011223344556677", 0) });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    const apply = await screen.findByRole("button", { name: "Apply sprites" });
    expect(apply).toHaveClass("primary-button");
    expect(screen.getByRole("button", { name: "Discard preview" })).toHaveClass("secondary-button");
    expect(section).toHaveTextContent("Apply the sprites and turn on Show mascot");

    bridge.importSprites.mockResolvedValueOnce({ status: "invalid", message: "working.png is missing." });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    expect(await within(section).findByRole("alert")).toHaveTextContent("working.png is missing.");
    bridge.importSprites.mockResolvedValueOnce({ status: "ready", sprites: sprites("8899aabbccddeeff", 0) });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard preview" }));
    expect(within(section).queryByRole("alert")).toBeNull();

    bridge.importSprites.mockResolvedValueOnce({ status: "ready", sprites: sprites("0123456789abcdef", 2) });
    fireEvent.click(screen.getByRole("button", { name: "Import sprites" }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply sprites" }));
    expect(await screen.findByText("Custom sprites applied.")).toBeInTheDocument();
    expect(section.querySelector("details.mascot-sprite-guide")).toHaveProperty("open", false);
    expect(within(section).getByText("How custom sprites work")).toBeInTheDocument();
  });
});

describe("mascot animation setting", () => {
  it("pauses and resumes the mascot's animation through the mascot preferences", async () => {
    const bridge = install();
    await bridge.configure({ enabled: true, motion: true });
    bridge.configure.mockClear();
    render(<MascotSettings />);
    const control = await screen.findByRole("switch", { name: "Animate mascot" });
    expect(control.closest("[data-setting-id]")).toHaveAttribute("data-setting-id", "mascot-motion");
    expect(control).toBeChecked();
    expect(control).not.toHaveAttribute("aria-disabled");

    fireEvent.click(control);
    await waitFor(() => expect(bridge.configure).toHaveBeenCalledWith({ enabled: true, motion: false }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Animate mascot" })).not.toBeChecked());
    fireEvent.click(screen.getByRole("switch", { name: "Animate mascot" }));
    await waitFor(() => expect(bridge.configure).toHaveBeenLastCalledWith({ enabled: true, motion: true }));
  });

  it("keeps the animation switch focusable but unavailable while the mascot is off", async () => {
    const bridge = install();
    render(<MascotSettings />);
    const control = await screen.findByRole("switch", { name: "Animate mascot" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Show mascot" })).not.toHaveAttribute("aria-disabled"));
    expect(control).toHaveAttribute("aria-disabled", "true");
    control.focus();
    expect(control).toHaveFocus();
    fireEvent.click(control);
    expect(bridge.configure).not.toHaveBeenCalled();
  });

  it("reports a failed animation change", async () => {
    const bridge = install();
    await bridge.configure({ enabled: true, motion: true });
    bridge.configure.mockRejectedValueOnce(new Error("offline"));
    render(<MascotSettings />);
    fireEvent.click(await screen.findByRole("switch", { name: "Animate mascot" }));
    const motion = document.querySelector<HTMLElement>('[data-setting-id="mascot-motion"]')!;
    expect(await within(motion).findByRole("alert")).toHaveTextContent("Could not update the mascot. Try again.");
  });

  it("confirms each switch save in its own row", async () => {
    install();
    render(<MascotSettings />);
    fireEvent.click(await screen.findByRole("switch", { name: "Show mascot" }));
    const show = document.querySelector<HTMLElement>('[data-setting-id="desktop-mascot"]')!;
    const motion = document.querySelector<HTMLElement>('[data-setting-id="mascot-motion"]')!;
    expect(await within(show).findByText("Saved")).toBeInTheDocument();
    expect(within(motion).queryByText("Saved")).toBeNull();
  });
});

describe("mascot hidden for the session", () => {
  it("offers a plain Unhide button only while the enabled mascot is hidden and says how hiding works", async () => {
    const bridge = install();
    let changed = (_snapshot: MascotSnapshot): void => undefined;
    bridge.onChanged.mockImplementation(((listener: (snapshot: MascotSnapshot) => void) => { changed = listener; return () => undefined; }) as never);
    bridge.snapshot.mockResolvedValue({ preferences: { enabled: true, motion: true }, status: emptyMascotStatus(), hidden: true });
    render(<MascotSettings />);
    const button = await screen.findByRole("button", { name: "Unhide" });
    expect(screen.queryAllByRole("button", { name: /Show mascot/u })).toEqual([]);
    expect(screen.getByRole("switch", { name: "Show mascot" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Right-click to pause it, or hide it until you show it again\./u)).toBeTruthy();
    fireEvent.click(button);
    expect(bridge.action).toHaveBeenCalledWith("show");
    changed({ preferences: { enabled: true, motion: true }, status: emptyMascotStatus() });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Unhide" })).toBeNull());
  });
});
