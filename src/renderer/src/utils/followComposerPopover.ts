import type { PopoverVerticalPlacement } from "./composerPopoverPlacement";

export function followComposerPopover(
  trigger: HTMLElement,
  popover: HTMLElement,
  { preferredVertical, onPlaced }: {
    preferredVertical?: PopoverVerticalPlacement;
    onPlaced?: () => void;
  } = {},
): () => void {
  let active = true;
  let stop: (() => void) | undefined;
  void import("./composerPopoverPlacement").then(({ observeComposerPopover }) => {
    if (!active) return;
    stop = observeComposerPopover(trigger, popover, preferredVertical);
    onPlaced?.();
  });
  return () => {
    active = false;
    stop?.();
  };
}
