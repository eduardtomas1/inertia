import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DictationBridge, DictationReply, DictationState } from "../../src/shared/dictation";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { Composer } from "../../src/renderer/src/components/composer/Composer";
import { composeComposerCitations } from "../../src/renderer/src/utils/composerCitations";
import type { QueueCommandRunner } from "../../src/renderer/src/components/composer/runtimeQueueClient";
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
    const { dictation, rerender, props } = await fixture();
    const download = deferred<DictationReply>();
    const missing: DictationState = { selected: null, installed: [], language: "", downloading: null };
    dictation.mockResolvedValueOnce({ type: "state", state: missing })
      .mockReturnValueOnce(download.promise)
      .mockResolvedValueOnce({ type: "state", state: { ...missing, downloading: { model: "base", received: 42_481_440 } } })
      .mockResolvedValueOnce({ type: "state", state: { ...missing, downloading: { model: "base", received: 63_722_160 } } });
    fireEvent.click(button("Start dictation"));
    await screen.findByText("50%");
    expect(screen.getByRole("status").textContent).toBe("Downloading Whisper Base");
    rerender(<Composer {...props} conversation={conversation("two")} />);
    await screen.findByText("75%");
    expect(dictation).not.toHaveBeenCalledWith({ type: "cancel", id: expect.any(String) });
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

  it("keeps a single download visible and cancellable across split panes before the first byte", async () => {
    const { props, dictation, unmount } = await fixture();
    const download = deferred<DictationReply>();
    const state: DictationState = { selected: null, installed: [], language: "", downloading: null };
    const sibling = render(<Composer {...props} conversation={conversation("two")} />);
    dictation.mockResolvedValueOnce({ type: "state", state }).mockReturnValueOnce(download.promise);
    fireEvent.click(screen.getAllByRole("button", { name: "Start dictation" })[0]);
    await within(sibling.container).findByText("Downloading Whisper Base");
    expect(screen.getAllByRole("progressbar")).toHaveLength(2);
    expect(document.querySelectorAll("[data-dictating]")).toHaveLength(2);
    expect(dictation.mock.calls.filter(([request]) => request.type === "status")).toHaveLength(1);
    unmount();
    const third = render(<Composer {...props} conversation={conversation("three")} />);
    expect(screen.getAllByText("0%")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel download" })[1]);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(document.querySelector("[data-dictating]")).toBeNull();
    expect(dictation.mock.calls.filter(([request]) => request.type === "cancel")).toHaveLength(1);
    expect(startRecorder).not.toHaveBeenCalled();
    await act(async () => download.resolve({ type: "error", message: "Too late" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    third.unmount();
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
    expect(document.querySelector("[data-dictating]")).not.toBeNull();
    expect((button(/^Send/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.keyDown(input(), { key: "Enter" });
    await screen.findByText("Transcribing on this device…");
    expect(finish).toHaveBeenCalledOnce();
    await speak("  the diff ");
    expect(document.querySelector("[data-dictating]")).toBeNull();
    expect(input().value).toBe("Review the diff, please.");
    expect(dictation.mock.calls.map(([request]) => request.type)).toEqual(["prepare", "transcribe"]);
    expect(onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(input().selectionStart).toBe(15));
    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
  });

  it("shows elapsed time and finishes once when both recording limits fire", async () => {
    const { finish, speak, onSend } = await fixture();
    await begin();
    const [, level, limit] = vi.mocked(startRecorder).mock.calls[0];
    act(() => level(0.7, 299.9));
    expect(screen.getByText("4:59")).toBeVisible();
    act(() => { limit(); limit(); });
    await screen.findByText("Transcribing on this device…");
    expect(finish).toHaveBeenCalledOnce();
    await speak("Last words.");
    expect(input().value).toBe("Last words.");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps the draft on device loss and ignores callbacks from the disconnected microphone after retry", async () => {
    const { dictation, finish } = await fixture();
    fireEvent.change(input(), { target: { value: "Keep me" } });
    await begin();
    const [signal, , limit, fail] = vi.mocked(startRecorder).mock.calls[0];
    act(() => fail("Microphone disconnected."));
    expect(screen.getByRole("alert")).toHaveTextContent("Microphone disconnected.");
    expect(signal.aborted).toBe(true);
    expect(dictation).toHaveBeenCalledWith({ type: "cancel", id: expect.any(String) });
    await begin();
    act(() => { limit(); fail("Late failure"); });
    expect(finish).not.toHaveBeenCalled();
    expect(button("Stop and transcribe")).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input().value).toBe("Keep me");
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

  it("keeps a quote attached when adding speech and sending the reviewed draft", async () => {
    const { speak, onSend } = await fixture();
    const quote = {
      version: 1 as const, conversationId: "one", messageId: "message", text: "Verify offline",
      start: 0, end: 14, prefix: "", suffix: "",
    };
    const value = composeComposerCitations([quote], "Please");
    fireEvent.change(input(), { target: { value } });
    expect(input().value).toBe("Please");
    input().setSelectionRange(6, 6);
    await begin();
    fireEvent.click(button("Finish"));
    await speak("check this.");
    expect(input().value).toBe("Please check this.");
    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(vi.mocked(onSend).mock.calls.at(-1)).toContain(composeComposerCitations([quote], "Please check this."));
  });

  it("keeps recording and accepts the transcript during a pending chat setting change", async () => {
    const { speak, rerender, props } = await fixture();
    const update = deferred<void>();
    const current = conversation("one");
    current.modelSelection = providerNativeModelSelection({ providerId: "codex", modelId: "agent" });
    current.model = "agent";
    const fast = {
      ...routedProvider,
      models: [{ ...routedProvider.models[0], fastMode: {
        providerValue: "priority", label: "Fast", description: "Faster responses", isDefault: false,
      } }],
    };
    rerender(<Composer {...props} conversation={current} providers={[fast]} onUpdateConversation={() => update.promise} />);
    await begin();
    fireEvent.click(button(/Choose response speed/));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Fast/ }));
    await waitFor(() => expect(input()).toBeDisabled());
    fireEvent.click(button("Finish"));
    await speak("Kept while updating.");
    await act(async () => update.resolve());
    expect(input()).toBeEnabled();
    expect(input().value).toBe("Kept while updating.");
  });

  it("appends speech when prompt history replaced the draft during recording", async () => {
    const { speak, props, rerender } = await fixture();
    rerender(<Composer {...props} promptHistory={[{ id: "last", content: "From history" }]} />);
    await begin();
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    await waitFor(() => expect(input().value).toBe("From history"));
    fireEvent.click(button("Finish"));
    await speak("with new instructions.");
    expect(input().value).toBe("From history with new instructions.");
  });

  it("discards recording from the transcript only when Escape is unhandled", async () => {
    const { dictation, finish } = await fixture();
    fireEvent.change(input(), { target: { value: "Keep my draft" } });
    await begin();
    input().blur();
    const consumed = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    consumed.preventDefault();
    fireEvent(document.body, consumed);
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
    expect(button("Stop and transcribe")).toBeEnabled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(button("Start dictation")).toBeEnabled();
    expect(dictation).toHaveBeenCalledWith({ type: "cancel", id: expect.any(String) });
    expect(finish).not.toHaveBeenCalled();
    expect(input().value).toBe("Keep my draft");
  });

  it.each(["Finish", "Stop and transcribe"])("returns focus from %s before transcription so Escape can discard", async (label) => {
    const { speak } = await fixture();
    await begin();
    const finish = button(label);
    finish.focus();
    fireEvent.click(finish);
    await screen.findByText("Transcribing on this device…");
    expect(document.activeElement).toBe(input());
    fireEvent.keyDown(input(), { key: "Escape" });
    await speak("Discarded");
    expect(input().value).toBe("");
  });

  it("keeps a queued edit separate and locks its actions until the transcript is ready", async () => {
    const { props, rerender, speak } = await fixture();
    const current = conversation("80808080-8080-4080-8080-808080808084");
    const run = vi.fn<QueueCommandRunner>(async () => ({
      kind: "message.queue", conversationId: current.id, receipt: null,
      entries: [{
        id: "81818181-8181-4181-8181-818181818181", conversationId: current.id, content: "Queued",
        attachments: [], state: "waiting", createdAt: "2026-11-26T00:00:00.000Z",
        editRevision: 1, error: null, turnId: null, userMessageId: null,
      }],
    }));
    rerender(<Composer {...props} conversation={current} onQueueCommand={run} />);
    fireEvent.change(input(), { target: { value: "Separate draft" } });
    fireEvent.click(await screen.findByRole("button", { name: "Edit queued message" }, { timeout: 5_000 }));
    fireEvent.change(input(), { target: { value: "Updated" } });
    input().setSelectionRange(7, 7);
    await begin();
    expect(button("Save")).toBeDisabled();
    expect(button("Cancel")).toBeDisabled();
    fireEvent.click(button("Save"));
    fireEvent.click(button("Finish"));
    expect(button("Save")).toBeDisabled();
    expect(run.mock.calls.some(([cmd]) => cmd.type === "message.queue.edit")).toBe(false);
    await speak("by voice");
    expect(input().value).toBe("Updated by voice");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(input().value).toBe("Separate draft"));
    expect(run.mock.calls.find(([cmd]) => cmd.type === "message.queue.edit")?.[0].payload)
      .toMatchObject({ content: "Updated by voice", expectedRevision: 1 });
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
  it("refreshes the selected model when returning from another chat window", async () => {
    const state: DictationState = { installed: [], selected: null, language: "", downloading: null };
    const dictation = vi.fn<DictationBridge>().mockResolvedValueOnce({ type: "state", state })
      .mockResolvedValue({ type: "state", state: { ...state, installed: ["small"], selected: "small" } });
    vi.stubGlobal("inertia", { dictation });
    render(<DictationSettings />);
    fireEvent.click(button("Manage speech models"));
    await screen.findByRole("button", { name: "Download 85 MB" });
    act(() => { window.dispatchEvent(new Event("focus")); });
    const done = await screen.findByRole("button", { name: "Done" });
    expect(screen.getByRole("radio", { name: /Whisper Small/ })).toBeChecked();
    fireEvent.click(done);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(dictation.mock.calls.map(([request]) => request.type)).toEqual(["status", "status"]);
  });

  it("accepts only one install at a time and cancels the original request on close", async () => {
    const state: DictationState = { installed: [], selected: null, language: "", downloading: null };
    const pending = deferred<DictationReply>();
    const dictation = vi.fn<DictationBridge>(async (request) =>
      request.type === "download" ? pending.promise : { type: "state", state });
    vi.stubGlobal("inertia", { dictation });
    const view = render(<DictationSettings />);
    fireEvent.click(button("Manage speech models"));
    const install = await screen.findByRole("button", { name: "Download 85 MB" });
    act(() => { install.click(); install.click(); });
    const requests = dictation.mock.calls.map(([request]) => request).filter((request) => request.type === "download");
    expect(requests).toHaveLength(1);
    expect(button("Cancel download")).toBeEnabled();
    view.unmount();
    expect(dictation).toHaveBeenCalledWith({ type: "cancel", id: requests[0].id });
    await act(async () => pending.resolve({ type: "cancelled" }));
  });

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
    language.focus();
    fireEvent.change(language, { target: { value: "es" } });
    await waitFor(() => expect((language as HTMLSelectElement).value).toBe("es"));
    expect(document.activeElement).toBe(language);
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
    ["你好。", 3, "世界", "你好。世界"],
    ["你好", 2, "，世界", "你好，世界"],
    ["スーパー", 4, "マーケット", "スーパーマーケット"],
    ["🤝 here", 2, "done", "🤝 done here"],
    ["untouched", 0, "  ", "untouched"],
  ] as const)("inserts into %s at %i", (value, point, text, expected) => {
    const initial = { value, selectionStart: point, selectionEnd: point };
    expect(insertTranscript(initial, initial, text).value).toBe(expected);
  });
});
