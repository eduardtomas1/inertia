import { LoaderCircle, Mic, Settings2, Square, X } from "lucide-react";
import {
  Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type Ref, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { DICTATION_MODELS } from "@shared/dictation";
import { IconButton } from "../ui";
import { lazySurface } from "../lazySurface";
import { failedControl } from "../surfaceFailure";
import { insertTranscript, type DictationSelection } from "./insertTranscript";
import { microphoneError, startRecorder, type DictationRecorder } from "./recorder";
import { useDictationStatus } from "./useDictationStatus";
import "./DictationControl.css";

const DictationDialog = lazySurface(async () => ({
  default: (await import("./DictationDialog")).DictationDialog,
}), failedControl("Dictation settings"));

export interface DictationHandle {
  handleKey: (event: KeyboardEvent) => boolean;
  editing: (text: string) => void;
  checkDraft: (text: string) => void;
}

interface Session {
  id: string;
  initial: DictationSelection;
  draft: string;
  abort: AbortController;
  recorder?: DictationRecorder;
  finishing: boolean;
}

function readSelection({ value, selectionStart, selectionEnd }: HTMLTextAreaElement): DictationSelection {
  return { value, selectionStart, selectionEnd };
}

type Phase = "idle" | "starting" | "downloading" | "recording" | "transcribing";
const recommended = DICTATION_MODELS[0];

export function DictationControl({ ref, editor, host, disabled, onActiveChange, onInsert }: {
  ref: Ref<DictationHandle>;
  editor: RefObject<HTMLTextAreaElement | null>;
  host: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  onActiveChange: (active: boolean) => void;
  onInsert: (value: string) => boolean;
}): React.JSX.Element {
  const active = useRef<Session | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const [dialog, setDialog] = useState<{ initialError?: string } | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [overflow, setOverflow] = useState("");
  const [levels, setLevels] = useState<number[]>([]);
  const [seconds, setSeconds] = useState(0);
  const mac = navigator.platform.includes("Mac");
  const downloading = phase === "downloading";
  useDictationStatus(downloading, (state) => {
    if (state.downloading) setProgress(state.downloading.received);
  });
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => setReady(false), 6_000);
    return () => window.clearTimeout(timer);
  }, [ready]);

  const end = useCallback((session: Session, cancel: boolean): void => {
    if (active.current !== session) return;
    active.current = null;
    session.abort.abort();
    if (cancel) void window.inertia!.dictation({ type: "cancel", id: session.id }).catch(() => undefined);
    onActiveChange(false);
    setPhase("idle");
  }, [onActiveChange]);
  const fail = (session: Session, message: string): void => {
    if (active.current !== session) return;
    end(session, true);
    setError(message);
  };

  useLayoutEffect(() => {
    const input = editor.current;
    const begin = (): void => { composing.current = true; };
    const finish = (): void => { composing.current = false; };
    const cancel = (): void => { if (active.current) end(active.current, true); };
    input?.addEventListener("compositionstart", begin);
    input?.addEventListener("compositionend", finish);
    window.addEventListener("pagehide", cancel);
    return () => {
      input?.removeEventListener("compositionstart", begin);
      input?.removeEventListener("compositionend", finish);
      window.removeEventListener("pagehide", cancel);
      cancel();
    };
  }, [editor, end]);

  useLayoutEffect(() => {
    if (disabled && !downloading && active.current) end(active.current, true);
  }, [disabled, downloading, end]);

  useLayoutEffect(() => {
    if (phase === "starting") editor.current?.focus({ preventScroll: true });
  }, [editor, phase]);

  const insert = (session: Session, text: string): void => {
    const input = editor.current;
    if (active.current !== session || !input) return;
    if (composing.current) {
      input.addEventListener("compositionend", () => requestAnimationFrame(() => insert(session, text)), {
        once: true, signal: session.abort.signal,
      });
      return;
    }
    end(session, false);
    if (input.disabled || input.readOnly || input.value !== session.draft) return;
    const next = insertTranscript(session.initial, readSelection(input), text);
    if (!onInsert(next.value)) {
      setOverflow(text);
      setError("This transcript exceeds the message limit. Copy it before dismissing.");
      return;
    }
    if (document.activeElement === trigger.current) input.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (editor.current === input && input.isConnected && input.value === next.value) {
        input.setSelectionRange(next.selectionStart, next.selectionEnd);
      }
    });
  };

  const stop = async (session: Session): Promise<void> => {
    if (session !== active.current || session.finishing || !session.recorder) return;
    session.finishing = true;
    setPhase("transcribing");
    try {
      const samples = await session.recorder.finish();
      if (session !== active.current) return;
      if (samples.length < 3_200) return fail(session, "Recording too short. Speak for a moment and try again.");
      const reply = await window.inertia!.dictation({ type: "transcribe", id: session.id, samples });
      if (reply.type === "transcript" && reply.text.trim()) insert(session, reply.text);
      else if (reply.type === "cancelled") end(session, false);
      else fail(session, reply.type === "error" ? reply.message : "No speech detected. Try again.");
    } catch {
      fail(session, "Could not transcribe this recording. Try again.");
    }
  };

  const install = async (session: Session): Promise<void> => {
    onActiveChange(false);
    setProgress(0);
    setPhase("downloading");
    try {
      const result = await window.inertia!.dictation({ type: "download", id: session.id, model: recommended.id });
      if (session !== active.current) return;
      end(session, false);
      if (result.type === "state" && result.state.selected) setReady(true);
      else if (result.type !== "cancelled") {
        setDialog({ initialError: result.type === "error" ? result.message : "The model is not ready. Try again." });
      }
    } catch {
      fail(session, "The model could not be downloaded. Check your connection and try again.");
    }
  };

  const start = async (): Promise<void> => {
    const input = editor.current;
    if (disabled || active.current || !input || input.disabled || input.readOnly || composing.current) return;
    setDialog(null);
    setReady(false);
    setError(null);
    setOverflow("");
    const session: Session = {
      id: crypto.randomUUID(), initial: readSelection(input), draft: input.value,
      abort: new AbortController(), finishing: false,
    };
    active.current = session;
    onActiveChange(true);
    setPhase("starting");
    const timeout = window.setTimeout(() => fail(session, "Microphone setup timed out. Try again."), 60_000);
    try {
      const result = await window.inertia!.dictation({ type: "prepare", id: session.id });
      if (session !== active.current) return;
      if (result.type === "state") {
        void install(session);
        return;
      }
      if (result.type !== "ready") {
        if (result.type === "error") fail(session, result.message);
        else end(session, false);
        return;
      }
      setLevels([]);
      setSeconds(0);
      session.recorder = await startRecorder(session.abort.signal, (level, elapsed) => {
        if (active.current !== session || session.finishing) return;
        setSeconds(Math.floor(elapsed));
        setLevels((old) => [...old.slice(-47), level]);
      }, () => void stop(session), (message) => fail(session, message));
      if (active.current === session) setPhase("recording");
    } catch (cause) {
      fail(session, microphoneError(cause));
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const toggle = (): void => {
    if (!active.current) void start();
    else if (active.current.recorder) void stop(active.current);
    else end(active.current, true);
  };
  const cancel = (): void => {
    if (active.current) end(active.current, true);
    setError(null);
    setReady(false);
    setOverflow("");
    editor.current?.focus({ preventScroll: true });
  };
  const handleKey = (event: KeyboardEvent): boolean => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || dialog) return false;
    const shortcut = event.key.toLowerCase() === "d" && event.shiftKey && !event.altKey
      && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
    if (shortcut) {
      if (!event.repeat) toggle();
    } else if (event.key === "Escape" && (active.current || error || ready)) cancel();
    else if (event.key === "Enter" && active.current && !downloading && !event.shiftKey && event.target === editor.current) {
      if (!event.repeat) void stop(active.current);
    } else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  useImperativeHandle(ref, () => ({
    handleKey,
    editing: (text) => { if (active.current) active.current.draft = text; },
    checkDraft: (text) => {
      if (active.current && !downloading && active.current.draft !== text) end(active.current, true);
    },
  }));

  const time = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  const recording = phase === "recording";
  const label = downloading ? "Cancel model download" : recording ? "Stop and transcribe" : phase === "starting" ? "Cancel dictation"
    : phase === "transcribing" ? "Transcribing locally" : "Start dictation";
  return <>
    <IconButton ref={trigger} label={label} shortcut={mac ? "⌘⇧D" : "Ctrl+Shift+D"}
      className="dictation-trigger" data-recording={recording || undefined}
      aria-keyshortcuts={mac ? "Meta+Shift+D" : "Control+Shift+D"}
      disabled={disabled || phase === "transcribing"}
      onMouseDown={(event) => event.preventDefault()} onClick={toggle} onKeyDown={handleKey}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!active.current) setDialog({});
      }}>
      {recording ? <Square size={13} fill="currentColor" /> : phase === "idle" ? <Mic size={16} /> : <LoaderCircle className="dictation-spinner" size={16} />}
    </IconButton>
    {dialog && <Suspense fallback={null}><DictationDialog initialError={dialog.initialError} onClose={() => setDialog(null)}
      onStart={() => void start()} /></Suspense>}
    {host.current && (phase !== "idle" || error || ready) && createPortal(<div className="dictation-strip" onKeyDown={handleKey}>
      {downloading ? <>
        <span role="status">Downloading {recommended.name} · {Math.floor(100 * progress / recommended.bytes)}%</span>
        <progress aria-label="Model download" max={recommended.bytes} value={progress} />
      </> : ready ? <span role="status">Voice input is ready. Click the microphone to start.</span>
        : error ? <><div role="alert">{error}{overflow && <textarea readOnly value={overflow} aria-label="Transcript" onFocus={(event) => event.currentTarget.select()} />}</div>
        <IconButton label="Dictation settings" onClick={() => setDialog({})}><Settings2 size={15} /></IconButton></>
        : recording ? <>
          <span className="dictation-live" role="status">Recording</span>
          <span className="dictation-time">{time}</span>
          <div className="dictation-levels" aria-hidden="true">{levels.map((level, index) =>
            <i key={index} style={{ height: Math.max(2, Math.round(Math.sqrt(level) * 22)) }} />)}</div>
          <button type="button" className="dictation-finish" onMouseDown={(event) => event.preventDefault()}
            onClick={toggle}>Finish</button>
        </> : <span role="status">{phase === "starting" ? "Preparing microphone…" : "Transcribing on this device…"}</span>}
      <IconButton label={downloading ? "Cancel download" : error || ready ? "Dismiss dictation message" : "Discard dictation"}
        shortcut="Esc" onClick={cancel}><X size={15} /></IconButton>
    </div>, host.current)}
  </>;
}
