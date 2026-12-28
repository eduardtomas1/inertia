import { Check, Download, Mic, Trash2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DICTATION_MODELS,
  dictationLanguages,
  type DictationModelId,
  type DictationRequest,
  type DictationState,
} from "@shared/dictation";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { captureModalFocus, focusModalInitially } from "../../utils/modalFocus";
import { DialogShell } from "../DialogShell";
import { IconButton } from "../ui";
import { useDictationStatus } from "./useDictationStatus";
import "./DictationDialog.css";

const size = (bytes: number): string => Math.round(bytes / 1_000_000) + " MB";
const names = new Intl.DisplayNames(["en"], { type: "language" });
const languages = dictationLanguages("base").map((id) => ({
  id, name: names.of(id === "jw" ? "jv" : id) ?? id,
})).sort((left, right) => left.name.localeCompare(right.name, "en"));

export function DictationDialog({ initialError, onClose, onStart }: {
  initialError?: string;
  onClose: () => void;
  onStart?: () => void;
}): React.JSX.Element {
  const title = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<DictationState>();
  const [choice, setChoice] = useState<DictationModelId | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const downloadId = useRef<string | null>(null);
  const selected = choice ?? state?.selected ?? "base";
  const model = DICTATION_MODELS.find((item) => item.id === selected)!;
  const installed = state?.installed.includes(selected);
  const current = state?.selected === selected;
  const progress = state?.downloading;
  const downloading = Boolean(progress || downloadId.current);
  const hasState = Boolean(state);
  const active = DICTATION_MODELS.find((item) => item.id === progress?.model) ?? model;
  const shortcut = navigator.platform.includes("Mac") ? "⌘⇧D" : "Ctrl+Shift+D";
  useNativePreviewSuspension(true);

  useLayoutEffect(() => {
    const restore = captureModalFocus();
    return () => {
      const id = downloadId.current;
      if (id) void window.inertia?.dictation({ type: "cancel", id }).catch(() => undefined);
      restore();
    };
  }, []);

  useLayoutEffect(() => {
    focusModalInitially(actionRef.current ?? closeRef.current);
  }, [busy, confirm, downloading, hasState]);

  useDictationStatus(!hasState || downloading, setState, setError);
  const act = async (request: DictationRequest): Promise<void> => {
    if (busy) return;
    setError(null);
    setBusy(true);
    setConfirm(false);
    if (request.type === "download") downloadId.current = request.id;
    try {
      const reply = await window.inertia!.dictation(request);
      if (reply.type === "state") setState(reply.state);
      else {
        setState((previous) => previous ? { ...previous, downloading: null } : previous);
        if (reply.type === "error") setError(reply.message);
      }
    } catch {
      setError("Could not update local dictation. Please try again.");
    } finally {
      downloadId.current = null;
      setBusy(false);
    }
  };

  const cancel = (): void => {
    const id = downloadId.current;
    if (id) void window.inertia!.dictation({ type: "cancel", id }).catch(() => setError("Could not cancel the download."));
  };
  const submit = (): void => {
    if (busy) return;
    if (confirm) void act({ type: "remove", model: selected });
    else if (!installed) void act({ type: "download", id: crypto.randomUUID(), model: selected });
    else if (!current) void act({ type: "select", model: selected, language: "" });
    else if (onStart) onStart();
    else onClose();
  };

  return createPortal(<DialogShell
    className="dictation-dialog"
    title="Local dictation"
    titleId={title}
    description="Download a speech model once to dictate offline. Your audio stays on this device."
    closeLabel="Close dictation settings"
    closeRef={closeRef}
    closeInert={busy}
    onClose={onClose}
    onDismiss={busy ? undefined : onClose}
    onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      if (confirm) setConfirm(false);
      else if (busy) cancel();
      else onClose();
    }}
    footerStart={<span className="dictation-shortcut"><kbd>{shortcut}</kbd> in the composer</span>}
    footer={downloadId.current
      ? <button type="button" ref={actionRef} className="secondary-button" onClick={cancel}>Cancel download</button>
      : <>
        {confirm && <button type="button" ref={actionRef} className="secondary-button" onClick={() => setConfirm(false)}>Keep</button>}
        {state && !downloading && <button type="button" ref={confirm || busy ? undefined : actionRef}
          className={confirm ? "danger-button" : "primary-button"} disabled={busy} onClick={submit}>
          {confirm ? "Remove model" : !installed ? <><Download size={15} /> Download {size(model.bytes)}</>
            : !current ? "Use model" : onStart ? <><Mic size={15} /> Start dictation</> : "Done"}
        </button>}
      </>}
  >
    {state && <fieldset className="dictation-models" disabled={busy || downloading || confirm} aria-label="Speech model">
      {DICTATION_MODELS.map((item) => <label key={item.id}>
        <input type="radio" name={title} value={item.id} checked={selected === item.id}
          onChange={() => { setChoice(item.id); setError(null); }} />
        <span><strong>{item.name}</strong><small>{item.description}</small></span>
        {state.selected === item.id ? <small className="dictation-current"><Check size={14} /> In use</small>
          : state.installed.includes(item.id) ? <small>Installed</small> : <small>{size(item.bytes)}</small>}
      </label>)}
    </fieldset>}
    {!state && !error && <p role="status">Checking installed models…</p>}
    {downloading && <div className="dictation-progress">
      <div role="status"><span>Downloading {active.name}</span><span>{size(progress?.received ?? 0)} / {size(active.bytes)}</span></div>
      <progress aria-label="Model download" max={active.bytes} value={progress?.received ?? 0} />
    </div>}
    {installed && !downloading && !confirm && <div className="dictation-options">
      {current && dictationLanguages(selected).length > 0
        ? <label>Language
          <select value={state?.language} disabled={busy}
            onChange={(event) => void act({ type: "select", model: selected, language: event.target.value })}>
            <option value="">Auto-detect</option>
            {languages.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        : <span>{current ? "Language detected automatically" : size(model.bytes) + " on disk"}</span>}
      <IconButton label={`Remove ${model.name} (${size(model.bytes)})`} disabled={busy}
        onClick={() => setConfirm(true)}><Trash2 size={15} /></IconButton>
    </div>}
    {confirm && <p role="alert">Remove {model.name} and free {size(model.bytes)}? You can download it again later.</p>}
    {selected === "parakeet" && !confirm && <p className="dictation-credit">NVIDIA Parakeet TDT 0.6B v3 · CC BY 4.0 · GGUF by Handy</p>}
    {error && <p role="alert" className="dictation-error">{error}</p>}
  </DialogShell>, document.body);
}
