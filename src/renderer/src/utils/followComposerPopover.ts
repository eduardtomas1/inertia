import type { PopoverVerticalPlacement } from "./composerPopoverPlacement";
import type { HorizontalSubmenuSide } from "./dismissibleMenu";

export function followComposerPopover(
  trigger: HTMLElement,
  popover: HTMLElement,
  { preferredVertical, onPlaced, onSubmenuSide }: {
    preferredVertical?: PopoverVerticalPlacement;
    onPlaced?: () => void;
    onSubmenuSide?: (side: HorizontalSubmenuSide | null) => void;
  } = {},
): () => void {
  let active = true;
  let stop: (() => void) | undefined;
  void import("./composerPopoverPlacement").then(({ observeComposerPopover }) => {
    if (!active) return;
    stop = observeComposerPopover(trigger, popover, onSubmenuSide, preferredVertical);
    onPlaced?.();
  });
  return () => {
    active = false;
    stop?.();
  };
}
