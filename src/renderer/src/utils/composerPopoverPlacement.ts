export interface PopoverRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export type PopoverVerticalPlacement = "above" | "below";
export type PopoverHorizontalPlacement = "start" | "end" | "clamped";

export interface ComposerPopoverPlacement {
  top: number;
  left: number;
  maxWidth: number;
  maxHeight: number;
  vertical: PopoverVerticalPlacement;
  horizontal: PopoverHorizontalPlacement;
}

const DEFAULT_GAP = 4;
const DEFAULT_PADDING = 8;
const MINIMUM_WIDTH_EM = 18;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

export function intersectPopoverRects(
  first: PopoverRect,
  second: PopoverRect,
): PopoverRect {
  const left = Math.max(first.left, second.left);
  const top = Math.max(first.top, second.top);
  return {
    top,
    right: Math.max(left, Math.min(first.right, second.right)),
    bottom: Math.max(top, Math.min(first.bottom, second.bottom)),
    left,
  };
}

function insetPopoverRect(bounds: PopoverRect, padding: number): PopoverRect {
  const left = Math.ceil(bounds.left + padding);
  const top = Math.ceil(bounds.top + padding);
  return {
    top,
    right: Math.max(left, Math.floor(bounds.right - padding)),
    bottom: Math.max(top, Math.floor(bounds.bottom - padding)),
    left,
  };
}

export function calculateComposerPopoverPlacement({
  trigger,
  boundary,
  popover,
  preferredVertical = "above",
  gap = DEFAULT_GAP,
  padding = DEFAULT_PADDING,
  minimumWidth = 0,
}: {
  trigger: PopoverRect;
  boundary: PopoverRect;
  popover: PopoverSize;
  preferredVertical?: PopoverVerticalPlacement;
  gap?: number;
  padding?: number;
  minimumWidth?: number;
}): ComposerPopoverPlacement {
  const safe = insetPopoverRect(boundary, padding);
  const maxWidth = Math.max(1, safe.right - safe.left);
  const startRoom = safe.right - trigger.left;
  const endRoom = trigger.right - safe.left;
  const alignEnd = endRoom > startRoom;
  const alignedWidth = clamp(
    alignEnd ? endRoom : startRoom,
    Math.min(minimumWidth, maxWidth),
    maxWidth,
  );
  const width = Math.min(Math.max(1, popover.width), alignedWidth);
  const aligned = alignEnd ? trigger.right - width : trigger.left;
  const left = clamp(aligned, safe.left, safe.right - width);
  const horizontal: PopoverHorizontalPlacement = left !== aligned
    ? "clamped"
    : alignEnd ? "end" : "start";

  // A popover below starts on the whole pixel nearest the gap. Measure the
  // space below from that edge: measured from a fractional trigger edge, a
  // popover filling it would be clamped back up over the gap.
  const belowTop = Math.round(trigger.bottom + gap);
  const above = Math.max(0, trigger.top - gap - safe.top);
  const below = Math.max(0, safe.bottom - belowTop);
  const preferredSpace = preferredVertical === "above" ? above : below;
  const alternateSpace = preferredVertical === "above" ? below : above;
  const naturalHeight = Math.max(1, popover.height);
  let vertical: PopoverVerticalPlacement;
  if (naturalHeight <= preferredSpace) {
    vertical = preferredVertical;
  } else if (naturalHeight <= alternateSpace) {
    vertical = preferredVertical === "above" ? "below" : "above";
  } else if (alternateSpace > preferredSpace) {
    vertical = preferredVertical === "above" ? "below" : "above";
  } else {
    vertical = preferredVertical;
  }

  const maxHeight = Math.max(1, vertical === "above" ? above : below);
  const height = Math.min(naturalHeight, maxHeight);
  const top = vertical === "above"
    ? trigger.top - gap - height
    : belowTop;

  return {
    top: clamp(Math.round(top), safe.top, Math.floor(safe.bottom - height)),
    left: clamp(Math.round(left), safe.left, Math.floor(safe.right - width)),
    maxWidth: alignedWidth,
    maxHeight,
    vertical,
    horizontal,
  };
}

function viewportRect(): PopoverRect {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  return {
    top,
    right: left + (viewport?.width ?? window.innerWidth),
    bottom: top + (viewport?.height ?? window.innerHeight),
    left,
  };
}

export function composerPopoverBoundary(element: Element): PopoverRect {
  const workspace = element.closest<HTMLElement>(".chat-workspace");
  const pane = element.closest<HTMLElement>(".conversation-split-pane");
  let bounds: PopoverRect = workspace?.getBoundingClientRect()
    ?? pane?.getBoundingClientRect()
    ?? viewportRect();
  if (pane) {
    bounds = intersectPopoverRects(bounds, pane.getBoundingClientRect());
  }
  return intersectPopoverRects(bounds, viewportRect());
}

export function unscaledPopoverRect({
  rect,
  scaleX,
  scaleY,
  originX,
  originY,
}: {
  rect: PopoverRect;
  scaleX: number;
  scaleY: number;
  originX: number;
  originY: number;
}): PopoverRect {
  const left = rect.left - originX * (1 - scaleX);
  const top = rect.top - originY * (1 - scaleY);
  return {
    top,
    right: left + (rect.right - rect.left) / scaleX,
    bottom: top + (rect.bottom - rect.top) / scaleY,
    left,
  };
}

function layoutRect(element: HTMLElement): PopoverRect & PopoverSize {
  const style = getComputedStyle(element);
  const [originX = 0, originY = 0] = style.transformOrigin
    .split(" ")
    .map((value) => Number.parseFloat(value) || 0);
  const matrix = style.transform && style.transform !== "none"
    ? new DOMMatrixReadOnly(style.transform)
    : null;
  const rect = unscaledPopoverRect({
    rect: element.getBoundingClientRect(),
    scaleX: matrix?.a || 1,
    scaleY: matrix?.d || 1,
    originX,
    originY,
  });
  return { ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top };
}

export function positionComposerPopover(
  trigger: HTMLElement,
  popover: HTMLElement,
  preferredVertical: PopoverVerticalPlacement = "above",
): ComposerPopoverPlacement {
  popover.style.transitionProperty = "none";
  popover.style.translate = "none";
  for (const property of ["max-width", "min-width", "max-height", "overflow-y"]) {
    popover.style.removeProperty(property);
  }

  const boundary = composerPopoverBoundary(trigger);
  const minimumWidth = Math.max(
    MINIMUM_WIDTH_EM * (Number.parseFloat(getComputedStyle(trigger).fontSize) || 0),
    Number.parseFloat(getComputedStyle(popover).minWidth) || 0,
  );
  const initialBounds = layoutRect(popover);
  const horizontal = calculateComposerPopoverPlacement({
    trigger: trigger.getBoundingClientRect(),
    boundary,
    popover: initialBounds,
    minimumWidth,
  });
  const constrainedWidth = Math.min(initialBounds.width, horizontal.maxWidth);
  popover.style.maxWidth = `${horizontal.maxWidth}px`;
  popover.style.minWidth = `${constrainedWidth}px`;

  const widthConstrainedBounds = layoutRect(popover);
  const borderHeight = widthConstrainedBounds.height - popover.clientHeight;
  const naturalHeight = Math.max(
    widthConstrainedBounds.height,
    popover.scrollHeight + Math.max(0, borderHeight),
  );
  const placement = calculateComposerPopoverPlacement({
    trigger: trigger.getBoundingClientRect(),
    boundary,
    preferredVertical,
    minimumWidth,
    popover: {
      width: widthConstrainedBounds.width,
      height: naturalHeight,
    },
  });
  popover.style.maxHeight = `${placement.maxHeight}px`;
  popover.style.overflowY = "auto";
  const triggerBounds = trigger.getBoundingClientRect();
  const originX = clamp(
    (triggerBounds.left + triggerBounds.right) / 2 - placement.left,
    0,
    widthConstrainedBounds.width,
  );
  popover.style.transformOrigin = `${originX}px ${placement.vertical === "above" ? "100%" : "0%"}`;

  const positionedBounds = layoutRect(popover);
  popover.style.translate = `${placement.left - positionedBounds.left}px ${
    placement.top - positionedBounds.top
  }px`;
  popover.dataset.composerPopoverPositioned = "true";
  popover.dataset.popoverVertical = placement.vertical;
  popover.dataset.popoverHorizontal = placement.horizontal;
  return placement;
}

export function observeComposerPopover(
  trigger: HTMLElement,
  popover: HTMLElement,
  preferredVertical: PopoverVerticalPlacement = "above",
): () => void {
  let frame: number | null = null;
  const update = (): void => {
    frame = null;
    positionComposerPopover(trigger, popover, preferredVertical);
  };
  const schedule = (): void => {
    if (frame === null) frame = window.requestAnimationFrame(update);
  };
  const settle = (event: AnimationEvent): void => {
    if (event.target === popover) schedule();
  };
  update();
  const observer = typeof ResizeObserver === "undefined"
    ? null
    : new ResizeObserver(schedule);
  const workspace = trigger.closest<HTMLElement>(".chat-workspace");
  // Empty-thread centering changes the composer's position without resizing
  // any observed box when conversation detail finishes loading.
  const layoutObserver = workspace ? new MutationObserver(schedule) : null;
  if (workspace) {
    layoutObserver?.observe(workspace, { attributeFilter: ["class"] });
  }
  for (const element of [
    trigger,
    popover,
    trigger.closest<HTMLElement>(".composer"),
    workspace,
    trigger.closest<HTMLElement>(".conversation-split-pane"),
  ]) {
    if (element) observer?.observe(element);
  }
  popover.addEventListener("animationend", settle);
  window.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("scroll", schedule);
  return () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    observer?.disconnect();
    layoutObserver?.disconnect();
    popover.removeEventListener("animationend", settle);
    window.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("scroll", schedule);
  };
}

export function focusComposerPopoverEdge(
  id: string,
  edge: "first" | "last",
): void {
  const focus = (attempt = 0): void => {
    const menu = document.getElementById(id);
    if (
      !menu
      || (
        menu.closest(".composer")
        && !menu.closest('[data-composer-popover-positioned="true"]')
      )
    ) {
      if (attempt < 60) {
        window.requestAnimationFrame(() => focus(attempt + 1));
      }
      return;
    }
    // Placement can finish after keyboard navigation or submenu focus has
    // already advanced. Initial edge focus must not overwrite that choice.
    if (menu.contains(document.activeElement)) return;
    const items = [...menu.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    )];
    (edge === "first" ? items[0] : items.at(-1))?.focus();
  };
  window.requestAnimationFrame(() => focus());
}
