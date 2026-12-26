import { modalIsOpen } from "./modalIsOpen";

const EDITOR = "textarea[aria-label=Message]";

function mainChatEditor(): HTMLTextAreaElement | null {
  const primary = document.querySelector<HTMLTextAreaElement>(`#primary-conversation-pane ${EDITOR}`);
  if (primary) return primary;
  for (const editor of document.querySelectorAll<HTMLTextAreaElement>(`.chat-workspace ${EDITOR}`)) {
    if (!editor.closest("[data-delegated-agent-pane]")) return editor;
  }
  return null;
}

export function focusNewChatComposer(): void {
  const deadline = performance.now() + 800;
  const attempt = (): void => {
    if (document.activeElement?.matches(`input,select,[contenteditable=true],textarea:not(${EDITOR})`)) return;
    const editor = mainChatEditor();
    if (editor && !modalIsOpen()) editor.focus({ preventScroll: true });
    else if (performance.now() < deadline) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
