import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { SquareMenu } from "lucide-react";
import { useNativePreviewSuspension } from "../../../hooks/useNativePreviewSuspension";
import { IconButton } from "../../ui";
import { chatDetailsPanelOpen, useChatDetailsPlacement, type ChatDetailsPlacementChange } from "./chatDetailsPlacement";
import { chatDetailsOpen, setChatDetailsOpen, useChatDetailsOpen } from "./chatDetailsState";
import type { DelegatedAgentOpenIntent } from "../../orchestration/delegated-agents-contract";
import type { ChatDetailsProps } from "./chatDetailsTypes";

const ChatDetailsCard = lazy(() => import("./ChatDetailsCard"));

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], dialog[open]';
const USER_INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
const USER_SCROLL_EVENTS = [...USER_INPUT_EVENTS, "scroll"] as const;

function onNextUserInput(callback: () => void, types: readonly string[] = USER_INPUT_EVENTS): () => void {
  const options = { capture: true, passive: true } as const;
  const listener = (): void => callback();
  for (const type of types) window.addEventListener(type, listener, options);
  return () => {
    for (const type of types) window.removeEventListener(type, listener, options);
  };
}

function isMac(): boolean {
  return typeof navigator !== "undefined" && navigator.platform.includes("Mac");
}

export function isChatDetailsShortcut(event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing">, mac: boolean): boolean {
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = /^Key[A-Z]$/u.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
  return modifier && event.shiftKey && !event.altKey && !event.isComposing && key === "b";
}

export function chatDetailsShortcutLabel(mac: boolean): string {
  return mac ? "⌘⇧B" : "Ctrl+Shift+B";
}

export function chatDetailsHasContent(card: Pick<ChatDetailsProps, "conversationId" | "checkoutPath" | "gitStatus" | "details">): boolean {
  if (card.checkoutPath?.trim() || card.gitStatus?.isRepository) return true;
  const details = card.details;
  if (!details) return false;
  if ((details.delegation?.asParent?.tasks.length ?? 0) > 0) return true;
  if (details.archivedChildren?.some(({ delegatedFrom }) => delegatedFrom.parentConversationId === card.conversationId)) return true;
  return details.conversations.some(({ id, delegatedFrom }) => delegatedFrom
    && (delegatedFrom.parentConversationId === card.conversationId || id === card.conversationId));
}

export default function ChatDetails({ headerRef, toggleSlot, details: source, ...card }: ChatDetailsProps): React.JSX.Element {
  const { conversationId } = card;
  const carryOpenRef = useRef(false);
  const carryResetRef = useRef<(() => void) | null>(null);
  const restoreDockedRef = useRef(false);
  const restoreResetRef = useRef<(() => void) | null>(null);
  const dropRestore = useCallback(() => {
    restoreDockedRef.current = false;
    restoreResetRef.current?.();
    restoreResetRef.current = null;
  }, []);
  useEffect(() => dropRestore, [dropRestore]);
  const dropCarry = useCallback(() => {
    carryOpenRef.current = false;
    carryResetRef.current?.();
    carryResetRef.current = null;
  }, []);
  useEffect(() => dropCarry, [dropCarry]);
  const placement = useChatDetailsPlacement(headerRef, (change: ChatDetailsPlacementChange) => {
    const carry = carryOpenRef.current;
    dropCarry();
    const popoverWasOpen = chatDetailsOpen(conversationId, "popover") || restoreDockedRef.current;
    dropRestore();
    if (change.panelClosed && popoverWasOpen && !chatDetailsOpen(conversationId, "docked")) {
      setChatDetailsOpen(conversationId, "docked", true);
    }
    if (!carry || change.frameResized || !change.panelOpened) return;
    if (change.previous === "docked" && change.next === "popover" && chatDetailsOpen(conversationId, "docked")) {
      setChatDetailsOpen(conversationId, "popover", true);
    }
  });
  const mode = placement.mode;
  const [open, setOpen] = useChatDetailsOpen(conversationId, mode);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const focusCardRef = useRef(false);
  const focusInsideRef = useRef(false);
  const toggleRefState = useRef({ open, setOpen });
  toggleRefState.current = { open, setOpen };
  const popover = open && mode === "popover";
  useNativePreviewSuspension(popover);

  const details = useMemo(() => source && {
    ...source,
    openAgent: (childConversationId: string, intent: DelegatedAgentOpenIntent) => {
      dropCarry();
      if (intent === "panel" && !chatDetailsPanelOpen(headerRef.current)) {
        carryOpenRef.current = true;
        carryResetRef.current = onNextUserInput(dropCarry, USER_SCROLL_EVENTS);
      }
      const opened: unknown = source.openAgent(childConversationId, intent);
      if (opened === false) dropCarry();
      return opened;
    },
  }, [dropCarry, headerRef, source]);

  useEffect(() => {
    if (mode === "docked") setChatDetailsOpen(conversationId, "popover", false);
  }, [conversationId, mode]);

  const toggle = (): void => {
    const { open: current, setOpen: update } = toggleRefState.current;
    focusCardRef.current = !current;
    update(!current);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || !isChatDetailsShortcut(event, isMac())) return;
      if (event.target instanceof Element && event.target.closest(".xterm")) return;
      if (document.querySelector(MODAL_SELECTOR)) return;
      event.preventDefault();
      event.stopPropagation();
      const { open: current, setOpen: update } = toggleRefState.current;
      focusCardRef.current = !current;
      update(!current);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (cardRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-chat-details-layer]")) return;
      dropRestore();
      restoreDockedRef.current = true;
      restoreResetRef.current = onNextUserInput(dropRestore);
      setChatDetailsOpen(conversationId, "popover", false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(MODAL_SELECTOR)) return;
      const focusInside = cardRef.current?.contains(document.activeElement) ?? false;
      event.preventDefault();
      setChatDetailsOpen(conversationId, "popover", false);
      if (focusInside || document.activeElement === document.body) toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [conversationId, dropRestore, popover]);

  useLayoutEffect(() => {
    if (open || !focusInsideRef.current) return;
    focusInsideRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) toggleRef.current?.focus({ preventScroll: true });
  }, [open]);

  const focusCard = (node: HTMLDivElement | null): void => {
    if (!node || !focusCardRef.current) return;
    focusCardRef.current = false;
    node.focus({ preventScroll: true });
  };

  const layer = headerRef.current?.parentElement ?? null;
  const style = {
    position: "absolute",
    top: placement.top,
    right: placement.right,
    "--chat-details-max-height": `${Math.max(0, placement.maxHeight)}px`,
  } as CSSProperties;

  return (
    <>
      {createPortal(
        <IconButton
          ref={toggleRef}
          className="corner-toggle chat-details-toggle"
          label="Toggle chat details"
          shortcut={chatDetailsShortcutLabel(isMac())}
          aria-pressed={open}
          aria-expanded={mode === "popover" ? open : undefined}
          aria-controls={open ? `chat-details-${conversationId}` : undefined}
          data-chat-details-toggle
          onClick={toggle}
        >
          <SquareMenu size={16} aria-hidden="true" />
        </IconButton>,
        toggleSlot,
      )}
      {open && mode === "docked" && chatDetailsHasContent({ ...card, details: source }) && <span hidden data-chat-details-docked="" />}
      {open && layer && chatDetailsHasContent({ ...card, details: source }) && createPortal(
        <div
          ref={(node) => {
            cardRef.current = node;
            focusCard(node);
          }}
          id={`chat-details-${conversationId}`}
          className="chat-details-card no-drag"
          data-chat-details-placement={mode}
          role={mode === "popover" ? "dialog" : "complementary"}
          aria-label="Chat details"
          tabIndex={-1}
          style={style}
          onFocus={() => { focusInsideRef.current = true; }}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && !event.currentTarget.contains(next) && !(next instanceof Element && next.closest("[data-chat-details-layer]"))) {
              focusInsideRef.current = false;
            }
          }}
        >
          <Suspense fallback={null}>
            <ChatDetailsCard {...card} details={details} />
          </Suspense>
        </div>,
        layer,
      )}
    </>
  );
}
