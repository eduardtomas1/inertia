import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AppSnapshot, Conversation, ServerEvent } from "@shared/contracts";
import {
  GROUP_ASSIGNMENT_FIELDS,
  GROUP_ASSIGNMENT_LABELS,
  groupContextIdentity,
  groupContextText,
  sameGroupIdentity,
} from "@shared/conversation-group-context";
import type { GroupContext, GroupContextRead } from "@shared/conversation-group-context-schemas";
import { MAX_CHAT_MESSAGE_CHARS } from "@shared/diff-review";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { resultEvent, type CommandWithoutId } from "../../lib/runtimeCommands";
import { COPY_FAILURE_MESSAGE, writeClipboardText } from "../../utils/clipboard";
import { insertGroupDraft, waitForGroupComposer } from "../../utils/composerPrefill";
import { DialogShell } from "../DialogShell";
import { LoadingMark } from "../ui";
import { GroupContextEditor } from "./GroupContextEditor";
import { GroupContextSharing, newSharingChoice, type SharingChoice } from "./GroupContextSharing";
import {
  groupContextAnchor,
  groupContextChanges,
  groupContextMatches,
  groupContextRoster,
  groupEditError,
  loadedGroupContext,
  rebaseGroupContext,
  type LoadedGroupContext,
} from "./groupContextModel";
import "./group-context.css";

interface GroupContextDialogProps {
  anchor: GroupContextRead;
  snapshot: AppSnapshot;
  online: boolean;
  detached?: ReadonlySet<string>;
  send: (command: CommandWithoutId) => Promise<ServerEvent>;
  openDraft?: (target: Conversation) => Promise<boolean>;
  restoreFocus: () => void;
  onClose: () => void;
}

const CHANGED = "The group or account changed. Reload the brief before continuing.";
const NO_CHATS = "There are no available chats left in this group.";
const CONFLICT = "The saved notes, assignments or group membership changed. Copy your edits or reload the latest version.";
const DELIVERY_ERROR = {
  unavailable: "The destination message box didn’t open. Dock the chat and try again.",
  changed: CHANGED,
  busy: "The message box is busy. Finish sending or editing a queued message and try again.",
  "too-long": "The existing draft and selected notes are too long together. Select fewer details.",
};

function copyText({ saved, draft, labels }: LoadedGroupContext): string {
  const parts: string[] = [];
  if (saved.brief !== draft.brief) parts.push("Brief\n" + (draft.brief || "(cleared)"));
  if (saved.decisions !== draft.decisions) parts.push("Decisions\n" + (draft.decisions || "(cleared)"));
  const previous = new Map(saved.members.map((member) => [member.conversationId, member]));
  draft.members.forEach((member, index) => {
    const before = previous.get(member.conversationId);
    const edits = GROUP_ASSIGNMENT_FIELDS.filter((field) => member[field] !== before?.[field])
      .map((field) => GROUP_ASSIGNMENT_LABELS[field] + " · " + (member[field] || "(cleared)"));
    if (edits.length) parts.push((labels.get(member.conversationId) ?? "Chat " + (index + 1)) + "\n" + edits.join("\n"));
  });
  return parts.join("\n\n");
}

export function GroupContextDialog({
  anchor, snapshot, online, detached, send, openDraft, restoreFocus, onClose,
}: GroupContextDialogProps): React.JSX.Element {
  const titleId = useId();
  const dialog = useRef<HTMLElement>(null);
  const operation = useRef<AbortController | null>(null);
  const inserted = useRef(false);
  const roster = useMemo(() => groupContextRoster(snapshot, anchor.groupId), [snapshot, anchor.groupId]);
  const latest = useRef({ roster, online, detached, send, openDraft });
  const [loaded, setLoaded] = useState<LoadedGroupContext | null>(null);
  const [busy, setBusy] = useState<"reading" | "saving" | "adding" | null>("reading");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [choice, setChoice] = useState<SharingChoice | null>(null);
  const [discard, setDiscard] = useState<"close" | LoadedGroupContext | null>(null);
  const saved = loaded?.saved;
  const key = loaded?.key;
  const draftMembers = loaded?.draft.members;
  const changes = useMemo(() => saved && draftMembers ? groupContextChanges(saved.members, draftMembers) : [], [saved, draftMembers]);
  const dirty = Boolean(loaded && (changes.length || loaded.saved.brief !== loaded.draft.brief
    || loaded.saved.decisions !== loaded.draft.decisions));
  const stale = useMemo(() => Boolean(saved && (key !== roster.key || !groupContextMatches(saved, roster.chats))), [key, roster, saved]);
  const validation = loaded && dirty ? groupEditError(loaded.draft, changes) : null;
  const empty = roster.chats.size === 0;
  const problem = empty ? NO_CHATS : !online ? "Reconnect to load, save or use a group brief."
    : stale ? CHANGED : validation ?? error;
  const selection = choice?.selection;
  const preview = useMemo(() => selection && saved && !stale
    ? groupContextText(saved, selection, (id) => roster.chats.get(id)?.conversation.title)
    : null, [roster.chats, saved, selection, stale]);
  const canShare = useMemo(() => saved && (saved.brief.trim() || saved.decisions.trim()
    || saved.members.some((item) => GROUP_ASSIGNMENT_FIELDS.some((field) => item[field].trim()))), [saved]);

  useNativePreviewSuspension(true);
  useLayoutEffect(() => {
    latest.current = { roster, online, detached, send, openDraft };
  }, [roster, online, detached, send, openDraft]);
  useLayoutEffect(() => {
    dialog.current?.focus();
    return () => {
      operation.current?.abort();
      if (!inserted.current) restoreFocus();
    };
  }, [restoreFocus]);
  const sharing = choice !== null;
  const invalidDestination = !online || stale || Boolean(choice && detached?.has(choice.destination));
  useLayoutEffect(() => {
    if (!invalidDestination || !choice?.confirmed) return;
    if (busy === "adding") {
      operation.current?.abort();
      setBusy(null);
    }
    setChoice({ ...choice, confirmed: false });
  }, [busy, choice, invalidDestination]);
  useLayoutEffect(() => {
    if (busy) return;
    const root = dialog.current;
    if (!root) return;
    if (discard || !root.contains(document.activeElement) || document.activeElement === root) {
      const field = discard ? ".group-brief-keep" : problem ? ".group-brief-error" : "textarea";
      (root.querySelector<HTMLElement>(field) ?? root).focus();
    }
  }, [busy, sharing, discard, loaded?.saved.revision, problem]);

  const execute = useCallback(async (action: NonNullable<typeof busy>, work: (signal: AbortSignal) => Promise<void>) => {
    operation.current?.abort();
    const request = new AbortController();
    operation.current = request;
    setBusy(action);
    setError(null);
    setNotice("");
    try {
      await work(request.signal);
    } catch (reason) {
      if (!request.signal.aborted) {
        if (action === "adding") setChoice((previous) => previous ? { ...previous, confirmed: false } : null);
        setError(reason instanceof Error ? reason.message : "Couldn’t update the group brief.");
      }
    } finally {
      if (!request.signal.aborted) setBusy(null);
    }
  }, []);

  const { groupId, conversationId, projectId } = anchor;
  const reload = useCallback((previous: LoadedGroupContext | null, preserve: boolean) => {
    void execute("reading", async (signal) => {
      const { roster: current, send: read } = latest.current;
      const source = groupContextAnchor(previous?.anchor ?? { groupId, conversationId, projectId }, current.chats, previous?.saved);
      if (!source) throw new Error(NO_CHATS);
      const { result } = resultEvent(await read({ type: "conversation.group.context.get", payload: source }));
      if (signal.aborted) return;
      if (result.kind !== "conversation.group.context" || result.group.id !== groupId
        || current.key !== latest.current.roster.key || !groupContextMatches(result, latest.current.roster.chats)) throw new Error(CHANGED);
      const next = loadedGroupContext(source, result, current);
      if (previous && preserve) {
        const draft = rebaseGroupContext(previous, result);
        if (!draft) {
          setError(CONFLICT);
          setDiscard(next);
          return;
        }
        next.draft = draft;
        setNotice("Reloaded and kept your edits");
      }
      setLoaded(next);
      setChoice(null);
    });
  }, [conversationId, execute, groupId, projectId]);
  useEffect(() => reload(null, false), [reload]);

  const edit = useCallback((update: (draft: GroupContext) => GroupContext) => {
    setLoaded((current) => current && { ...current, draft: update(current.draft) });
    setNotice("");
  }, []);

  const save = (): void => {
    if (!loaded || busy || stale || !online || validation || !dirty) return;
    const { draft } = loaded;
    void execute("saving", async (signal) => {
      const { result } = resultEvent(await send({
        type: "conversation.group.context.save",
        payload: { ...loaded.anchor, brief: draft.brief, decisions: draft.decisions, changes, expectedRevision: loaded.saved.revision },
      }));
      if (signal.aborted) return;
      if (result.kind !== "conversation.group.context" || result.group.id !== anchor.groupId
        || loaded.key !== latest.current.roster.key || !groupContextMatches(result, latest.current.roster.chats)) throw new Error(CHANGED);
      setLoaded(loadedGroupContext(loaded.anchor, result, latest.current.roster));
      setNotice("Saved locally");
    });
  };
  const add = (): void => {
    if (!choice?.confirmed || !loaded || !preview || stale || busy || !online) return;
    const target = roster.chats.get(choice.destination)?.conversation;
    if (!target || !openDraft || detached?.has(target.id)) return;
    const identity = groupContextIdentity(target);
    const current = (): boolean => latest.current.online && latest.current.openDraft !== undefined
      && latest.current.roster.key === loaded.key && !latest.current.detached?.has(target.id)
      && latest.current.roster.chats.get(target.id)?.conversation.group?.id === loaded.anchor.groupId;
    void execute("adding", async (signal) => {
      if (!current()) throw new Error(CHANGED);
      const { result } = resultEvent(await send({
        type: "conversation.group.context.draft",
        payload: { ...loaded.anchor, expectedRevision: loaded.saved.revision, target: identity,
          selection: choice.selection, confirmedDestination: true },
      }));
      if (signal.aborted) return;
      if (!current() || result.kind !== "conversation.group.context.draft" || result.groupId !== anchor.groupId
        || result.revision !== loaded.saved.revision || !sameGroupIdentity(result.target, identity)
        || result.text !== preview) throw new Error(CHANGED);
      const opened = await latest.current.openDraft?.(target);
      if (signal.aborted) return;
      if (!current()) throw new Error(CHANGED);
      if (!opened) throw new Error(DELIVERY_ERROR.unavailable);
      const ready = await waitForGroupComposer(target.id, signal);
      if (signal.aborted) return;
      if (!current()) throw new Error(CHANGED);
      if (!ready) throw new Error(DELIVERY_ERROR.unavailable);
      const delivery = insertGroupDraft(result);
      if (delivery !== "inserted") throw new Error(DELIVERY_ERROR[delivery]);
      inserted.current = true;
      onClose();
    });
  };
  const close = (): void => {
    if (busy === "saving") return;
    if (busy === "reading") {
      operation.current?.abort();
      setBusy(null);
    }
    if (dirty) setDiscard("close");
    else {
      operation.current?.abort();
      onClose();
    }
  };
  const copy = async (): Promise<void> => {
    if (!loaded) return;
    const copied = await writeClipboardText(copyText(loaded));
    setNotice(copied ? "Copied" : COPY_FAILURE_MESSAGE);
  };
  const goBack = (): void => {
    setChoice(null);
    setError(null);
  };
  const name = loaded?.saved.group.name ?? roster.chats.get(anchor.conversationId)?.conversation.group?.name;
  const locked = Boolean(busy || stale || discard);

  return createPortal(
    <DialogShell ref={dialog} className="group-brief" tabIndex={-1}
      titleId={titleId} title={(choice ? "Use in a chat" : "Group brief") + (name ? " · " + name : "")}
      description={choice ? "Only the selected text goes into the draft. Nothing is sent." : "Chats don’t receive this automatically."}
      closeLabel="Close group brief" closeDisabled={busy === "saving"} onClose={close} onDismiss={close}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (discard) setDiscard(null);
        else if (choice && !busy) goBack();
        else close();
      }}
      footerStart={<span role="status">{busy === "saving" ? "Saving…" : busy === "adding" ? "Opening draft…" : notice}</span>}
      footer={discard ? <>
        <span role="alert">{discard === "close" ? "Discard unsaved edits?" : "The brief or group changed. Discard your edits?"}</span>
        <button type="button" className="secondary-button group-brief-keep" onClick={() => setDiscard(null)}>Keep editing</button>
        <button type="button" className="secondary-button" onClick={() => {
          setDiscard(null);
          if (discard === "close") onClose();
          else if (online && discard.key === roster.key) {
            setLoaded(discard);
            setChoice(null);
            setError(null);
          } else setError(CHANGED);
        }}>Discard</button>
      </> : <>
        {problem && <div className="group-brief-error" role="alert" tabIndex={-1}>
          <span>{problem}</span>
          {(error || stale) && <>
            {dirty && <button className="text-button" type="button" onClick={() => void copy()}>Copy mine</button>}
            {!empty && <button type="button" className="text-button" disabled={Boolean(busy || !online)}
              onClick={() => reload(loaded, dirty)}>Reload</button>}
          </>}
        </div>}
        {choice ? <>
          <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={goBack}>Back</button>
          <button type="button" className="primary-button"
            disabled={Boolean(locked || !online || !openDraft || !choice.confirmed || !preview || preview.length > MAX_CHAT_MESSAGE_CHARS || detached?.has(choice.destination))}
            onClick={add}>Add to draft</button>
        </> : <>
          {dirty ? <>
            <button type="button" className="secondary-button" disabled={busy === "saving"} onClick={close}>Cancel</button>
            <button type="button" className="primary-button" disabled={Boolean(locked || !online || validation)} onClick={save}>Save changes</button>
          </> : <>
            <button type="button" className="secondary-button" onClick={close}>Close</button>
            {loaded && <button type="button" className="primary-button" disabled={locked || !online || !canShare}
              onClick={() => { setChoice(newSharingChoice()); setError(null); setNotice(""); }}>Use in a chat…</button>}
          </>}
        </>}
      </>}>
      {!loaded && busy && <LoadingMark label="Loading group brief" />}
      {loaded && <fieldset className="group-brief-content" disabled={locked}>
        {choice ? <GroupContextSharing context={loaded.saved} chats={roster.chats} detached={detached}
          choice={choice} preview={preview} onChange={(next) => { setChoice(next); setError(null); }} />
          : <GroupContextEditor draft={loaded.draft} chats={roster.chats} onNotice={setNotice} onChange={edit} />}
      </fieldset>}
    </DialogShell>,
    document.body,
  );
}
