import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { SquareMenu } from "lucide-react";
import { useNativePreviewSuspension } from "../../../hooks/useNativePreviewSuspension";
import { IconButton } from "../../ui";
import { useChatDetailsPlacement } from "./chatDetailsPlacement";
import { chatDetailsOpen, setChatDetailsOpen, useChatDetailsOpen } from "./chatDetailsState";
import type { DelegatedAgentOpenIntent } from "../../orchestration/delegated-agents-contract";
import type { ChatDetailsProps } from "./chatDetailsTypes";

const ChatDetailsCard = lazy(() => import("./ChatDetailsCard"));

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], dialog[open]';
const KEEP_OPEN_AFTER_AGENT_OPEN_MS = 1500;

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

export default function ChatDetails({ headerRef, toggleSlot, details: source, ...card }: ChatDetailsProps): React.JSX.Element {
  const { conversationId } = card;
  const keepOpenUntilRef = useRef(0);
  const previousModeRef = useRef<string | null>(null);
  const placement = useChatDetailsPlacement(headerRef);
  const mode = placement.mode;
  const [open, setOpen] = useChatDetailsOpen(conversationId, mode);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const focusCardRef = useRef(false);
  const toggleRefState = useRef({ open, setOpen });
  toggleRefState.current = { open, setOpen };
  const popover = open && mode === "popover";
  useNativePreviewSuspension(popover);

  const details = useMemo(() => source && {
    ...source,
    openAgent: (childConversationId: string, intent: DelegatedAgentOpenIntent) => {
      keepOpenUntilRef.current = Date.now() + KEEP_OPEN_AFTER_AGENT_OPEN_MS;
      source.openAgent(childConversationId, intent);
    },
  }, [source]);

  useEffect(() => {
    const previous = previousModeRef.current;
    previousModeRef.current = mode;
    if (mode === "docked") {
      setChatDetailsOpen(conversationId, "popover", false);
      return;
    }
    if (previous === "docked" && Date.now() < keepOpenUntilRef.current && chatDetailsOpen(conversationId, "docked")) {
      setChatDetailsOpen(conversationId, "popover", true);
    }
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
  }, [conversationId, popover]);

  useLayoutEffect(() => {
    if (open) return;
    if (cardRef.current?.contains(document.activeElement)) toggleRef.current?.focus();
  }, [open]);

  const focusCard = (node: HTMLDivElement | null): void => {
    if (!node || !focusCardRef.current) return;
    focusCardRef.current = false;
    node.focus({ preventScroll: true });
  };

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
      {open && (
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
        >
          <Suspense fallback={null}>
            <ChatDetailsCard {...card} details={details} />
          </Suspense>
        </div>
      )}
    </>
  );
}
