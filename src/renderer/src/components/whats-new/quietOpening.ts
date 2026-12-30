import { modalIsOpen } from "../../utils/modalIsOpen";

const QUIET_MS = 1_500;

function holdsDraft(element: Element | null): boolean {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value !== "";
  return element instanceof HTMLElement && element.isContentEditable && element.textContent !== "";
}

export function openWhenQuiet(open: () => void): () => void {
  let timer = 0;
  let pointerHeld = false;
  let dragging = false;
  const interrupts = (): boolean => pointerHeld
    || dragging
    || holdsDraft(document.activeElement)
    || modalIsOpen()
    || document.querySelector('[role="alertdialog"], [data-dictating]') !== null;
  const wait = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (interrupts()) wait();
      else open();
    }, QUIET_MS);
  };
  const track = (type: string, update: () => void): (() => void) => {
    const listener = (): void => {
      update();
      wait();
    };
    window.addEventListener(type, listener, true);
    return () => window.removeEventListener(type, listener, true);
  };
  const untrack = [
    track("keydown", () => undefined),
    track("pointerdown", () => { pointerHeld = true; }),
    track("pointerup", () => { pointerHeld = false; }),
    track("pointercancel", () => { pointerHeld = false; }),
    track("dragstart", () => { dragging = true; }),
    track("dragend", () => { dragging = false; }),
    track("drop", () => { dragging = false; }),
  ];
  wait();
  return () => {
    window.clearTimeout(timer);
    for (const stop of untrack) stop();
  };
}
