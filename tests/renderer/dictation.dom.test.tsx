import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DictationBridge, DictationReply, DictationState } from "../../src/shared/dictation";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { Composer } from "../../src/renderer/src/components/composer/Composer";
import { DictationSettings } from "../../src/renderer/src/components/dictation/DictationSettings";
import { insertTranscript } from "../../src/renderer/src/components/dictation/insertTranscript";
import { startRecorder } from "../../src/renderer/src/components/dictation/recorder";
import { composerProps, conversation, deferred, routedProvider } from "./composer-fixtures";

vi.mock("../../src/renderer/src/components/dictation/recorder", async (load) => ({
  ...await load<typeof import("../../src/renderer/src/components/dictation/recorder")>(),
  startRecorder: vi.fn(),
}));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const input = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const begin = async () => {
  fireEvent.click(button("Start dictation"));
  await screen.findByRole("button", { name: "Stop and transcribe" });
};

async function fixture() {
  const transcript = deferred<DictationReply>();
  const finish = vi.fn(async () => new Int16Array(8_000));
  const dictation = vi.fn<DictationBridge>(async (request) => {
    if (request.type === "prepare") return { type: "ready" };
    if (request.type === "transcribe") return transcript.promise;
    return { type: "cancelled" };
  });
  vi.stubGlobal("inertia", { dictation });
  vi.mocked(startRecorder).mockResolvedValue({ finish });
  const onSend = vi.fn(async () => undefined);
  const props = composerProps(conversation("one"), { providers: [routedProvider], onSend });
  const view = render(<Composer {...props} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  const speak = async (text: string) => {
    await act(async () => transcript.resolve({ type: "transcript", text }));
  };
  return { ...view, props, dictation, finish, speak, transcript, onSend };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  window.localStorage.clear();
});

describe("composer dictation", () => {
  it("installs the default model inline on first click and waits for another click before recording", async () => {
    const { dictation } = await fixture();
    const download = deferred<DictationReply>();
    const missing: DictationState = { selected: null, installed: [], language: "", downloading: null };
    dictation.mockResolvedValueOnce({ type: "state", state: missing })
      .mockReturnValueOnce(download.promise)
      .mockResolvedValueOnce({ type: "state", state: { ...missing, downloading: { model: "base", received: 42_481_440 } } });
    fireEvent.click(button("Start dictation"));
    await screen.findByText(/Downloading Whisper Base · 50%/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(startRecorder).not.toHaveBeenCalled();
    expect(dictation).toHaveBeenCalledWith({ type: "download", id: expect.any(String), model: "base" });
    fireEvent.change(input(), { target: { value: "While downloading" } });
    await act(async () => download.resolve({ type: "state", state: { ...missing, installed: ["base"], selected: "base" } }));
    await screen.findByText(/Voice input is ready/);
    expect(startRecorder).not.toHaveBeenCalled();
    expect(input().value).toBe("While downloading");
    await begin();
    expect(startRecorder).toHaveBeenCalledOnce();
  });

  it("cancels the first download and ignores a late completion", async () => {
    const { dictation } = await fixture();
    const download = deferred<DictationReply>();
    const state: DictationState = { selected: null, installed: [], language: "", downloading: null };
    dictation.mockResolvedValueOnce({ type: "state", state }).mockReturnValueOnce(download.promise);
    fireEvent.click(button("Start dictation"));
    await screen.findByRole("progressbar");
    fireEvent.keyDown(input(), { key: "Escape" });
    await act(async () => download.resolve({ type: "state", state: { ...state, installed: ["base"], selected: "base" } }));
    expect(dictation).toHaveBeenCalledWith({ type: "cancel", id: expect.any(String) });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/Voice input is ready/)).toBeNull();
    expect(startRecorder).not.toHaveBeenCalled();
  });

  it("replaces a selection, lets Enter finish once, and waits for an explicit send", async () => {
    const { speak, finish, onSend, dictation } = await fixture();
    fireEvent.change(input(), { target: { value: "Review this, please." } });
    input().setSelectionRange(7, 11);
    await begin();
    expect(document.activeElement).toBe(input());
    expect((button(/^Send/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.keyDown(input(), { key: "Enter" });
    await screen.findByText("Transcribing on this device…");
    expect(finish).toHaveBeenCalledOnce();
    await speak("  the diff ");
    expect(input().value).toBe("Review the diff, please.");
    expect(dictation.mock.calls.map(([request]) => request.type)).toEqual(["prepare", "transcribe"]);
    expect(onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(input().selectionStart).toBe(15));
    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
  });

  it("preserves typing and the new selection during capture and recognition", async () => {
    const { speak } = await fixture();
    fireEvent.change(input(), { target: { value: "To replace" } });
    input().select();
    await begin();
    fireEvent.change(input(), { target: { value: "My edits" } });
    fireEvent.click(button("Finish"));
    await screen.findByText("Transcribing on this device…");
    fireEvent.change(input(), { target: { value: "My edits stay." } });
    input().setSelectionRange(3, 8);
    await speak("Next.");
    expect(input().value).toBe("My edits stay. Next.");
    await waitFor(() => expect([input().selectionStart, input().selectionEnd]).toEqual([3, 8]));
  });

  it("keeps IME composition intact, including a result arriving before compositionend", async () => {
    const { speak, finish } = await fixture();
    await begin();
    fireEvent.compositionStart(input());
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(finish).not.toHaveBeenCalled();
    fireEvent.click(button("Finish"));
    await speak("世界");
    expect(input().value).toBe("");
    fireEvent.change(input(), { target: { value: "你好" } });
    fireEvent.compositionEnd(input());
    await waitFor(() => expect(input().value).toBe("你好世界"));
  });

  it("aborts pending setup, ignores key repeat and never opens a late microphone", async () => {
    const { dictation } = await fixture();
    const response = deferred<DictationReply>();
    dictation.mockReturnValueOnce(response.promise);
    const key = { key: "D", shiftKey: true, ctrlKey: !navigator.platform.includes("Mac"), metaKey: navigator.platform.includes("Mac") };
    fireEvent.keyDown(input(), { ...key, repeat: true });
    expect(dictation).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), key);
    fireEvent.keyDown(input(), { key: "Escape" });
    await act(async () => response.resolve({ type: "ready" }));
    expect(startRecorder).not.toHaveBeenCalled();
    expect(dictation.mock.calls.map(([request]) => request.type)).toEqual(["prepare", "cancel"]);
    expect(button("Start dictation")).toBeTruthy();
  });

  it.each(["escape", "pagehide", "disable", "switch", "unmount"])("drops results on %s and revokes ownership", async (reason) => {
    const { rerender, unmount, props, speak, dictation, onSend } = await fixture();
    await begin();
    fireEvent.click(button("Stop and transcribe"));
    await screen.findByText("Transcribing on this device…");
    const signal = vi.mocked(startRecorder).mock.calls[0][0];
    if (reason === "escape") fireEvent.keyDown(input(), { key: "Escape" });
    if (reason === "pagehide") act(() => { window.dispatchEvent(new Event("pagehide")); });
    if (reason === "disable") rerender(<Composer {...props} disabled />);
    if (reason === "switch") rerender(<Composer {...props} conversation={conversation("two")} />);
    if (reason === "unmount") unmount();
    await speak("Late.");
    expect(signal.aborted).toBe(true);
    expect(dictation).toHaveBeenCalledWith({ type: "cancel", id: expect.any(String) });
    if (reason !== "unmount") expect(input().value).toBe("");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("allows retry after denial and ignores short or silent clips without modifying the draft", async () => {
    const { dictation, finish, transcript } = await fixture();
    fireEvent.change(input(), { target: { value: "Keep me" } });
    vi.mocked(startRecorder).mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
    fireEvent.click(button("Start dictation"));
    expect((await screen.findByRole("alert")).textContent).toContain("denied");
    finish.mockResolvedValueOnce(new Int16Array(800));
    await begin();
    fireEvent.click(button("Finish"));
    await screen.findByText(/Recording too short/);
    expect(dictation.mock.calls.some(([request]) => request.type === "transcribe")).toBe(false);
    await begin();
    fireEvent.click(button("Finish"));
    await act(async () => transcript.resolve({ type: "error", message: "No speech detected." }));
    expect(screen.getByRole("alert").textContent).toContain("No speech");
    fireEvent.click(button("Dismiss dictation message"));
    expect(input().value).toBe("Keep me");
    expect(document.activeElement).toBe(input());
  });

  it("offers a copyable result when the draft would overflow instead of truncating it", async () => {
    const { speak } = await fixture();
    const draft = "a".repeat(MAX_CHAT_MESSAGE_CHARS - 3);
    fireEvent.change(input(), { target: { value: draft } });
    input().setSelectionRange(draft.length, draft.length);
    await begin();
    fireEvent.click(button("Finish"));
    await speak("Preserve me.");
    expect(input().value).toBe(draft);
    expect((screen.getByRole("textbox", { name: "Transcript" }) as HTMLTextAreaElement).value).toBe("Preserve me.");
  });
});

describe("model management", () => {
  it("changes language, selects another installed model and confirms before removal", async () => {
    const state: DictationState = { installed: ["base", "parakeet"], selected: "base", language: "", downloading: null };
    const dictation = vi.fn<DictationBridge>(async (request) => {
      if (request.type === "select") Object.assign(state, { selected: request.model, language: request.language });
      if (request.type === "remove") Object.assign(state, { installed: ["base"], selected: "base" });
      return { type: "state", state: { ...state } };
    });
    vi.stubGlobal("inertia", { dictation });
    render(<DictationSettings />);
    fireEvent.click(button("Manage speech models"));
    const language = await screen.findByRole("combobox", { name: "Language" });
    fireEvent.change(language, { target: { value: "es" } });
    await waitFor(() => expect((language as HTMLSelectElement).value).toBe("es"));
    fireEvent.click(screen.getByRole("radio", { name: /Parakeet/ }));
    fireEvent.click(button("Use model"));
    await screen.findByText("Language detected automatically");
    expect(dictation).toHaveBeenCalledWith({ type: "select", model: "parakeet", language: "" });
    fireEvent.click(button(/Remove Parakeet/));
    fireEvent.click(button("Keep"));
    expect(dictation).not.toHaveBeenCalledWith({ type: "remove", model: "parakeet" });
    fireEvent.click(button(/Remove Parakeet/));
    fireEvent.click(button("Remove model"));
    await screen.findByRole("button", { name: "Download 740 MB" });
    expect(dictation).toHaveBeenCalledWith({ type: "remove", model: "parakeet" });
  });
});

describe("transcript spacing", () => {
  it.each([
    ["", 0, " hello ", "hello"],
    ["see(test)", 4, "new", "see(new test)"],
    ["hello!", 5, "world", "hello world!"],
    ["hola\n", 5, "mundo", "hola\nmundo"],
    ["日本", 1, "語", "日語本"],
    ["🤝 here", 2, "done", "🤝 done here"],
    ["untouched", 0, "  ", "untouched"],
  ] as const)("inserts into %s at %i", (value, point, text, expected) => {
    const initial = { value, selectionStart: point, selectionEnd: point };
    expect(insertTranscript(initial, initial, text).value).toBe(expected);
  });
});
