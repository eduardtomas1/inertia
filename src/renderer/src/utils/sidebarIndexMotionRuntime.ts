interface RowPosition {
  left: number;
  top: number;
}

interface Offset {
  x: number;
  y: number;
}

interface MotionState {
  animations: Map<string, Animation>;
  identities: ReadonlySet<string> | null;
  positions: Map<string, RowPosition>;
}

const POSITION_EPSILON = 0.75;
export const SIDEBAR_INDEX_MOTION_MS = 200;
export const SIDEBAR_INDEX_MAX_TRAVEL = 40;
export const SIDEBAR_INDEX_ARRIVAL_RISE = 6;
export const SIDEBAR_INDEX_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";
export const SIDEBAR_INDEX_SETTLE_EASING = "cubic-bezier(0.25, 1.3, 0.45, 1)";
const AT_REST: Offset = { x: 0, y: 0 };
const stateByContainer = new WeakMap<HTMLElement, MotionState>();
const ignoreAnimationCancellation = (): void => undefined;

function cancelAnimation(animation: Animation): void {
  void animation.finished.catch(ignoreAnimationCancellation);
  animation.cancel();
}

function motionState(container: HTMLElement): MotionState {
  const current = stateByContainer.get(container);
  if (current) return current;
  const created: MotionState = {
    animations: new Map<string, Animation>(),
    identities: null,
    positions: new Map<string, RowPosition>(),
  };
  stateByContainer.set(container, created);
  return created;
}

function containerScale(container: HTMLElement): number {
  const transform = getComputedStyle(container).transform;
  return transform && transform !== "none" ? new DOMMatrixReadOnly(transform).a || 1 : 1;
}

function glideOffset(state: MotionState, identity: string, row: HTMLElement): Offset {
  if (!state.animations.has(identity)) return AT_REST;
  const transform = getComputedStyle(row).transform;
  if (!transform || transform === "none") return AT_REST;
  const { e: x, f: y } = new DOMMatrixReadOnly(transform);
  return { x, y };
}

function entranceOffset(row: HTMLElement, container: HTMLElement): Offset {
  let item = row;
  while (item.parentElement && item.parentElement !== container) item = item.parentElement;
  if (item === row) return AT_REST;
  const [x = 0, y = 0] = (getComputedStyle(item).translate || "none").split(" ").map((part) => Number.parseFloat(part) || 0);
  return { x, y };
}

function clampTravel(delta: number, distance: number): number {
  return distance > SIDEBAR_INDEX_MAX_TRAVEL ? (delta / distance) * SIDEBAR_INDEX_MAX_TRAVEL : delta;
}

function track(state: MotionState, identity: string, animation: Animation): void {
  state.animations.set(identity, animation);
  for (const event of ["finish", "cancel"]) {
    animation.addEventListener(event, () => {
      if (state.animations.get(identity) === animation) {
        state.animations.delete(identity);
      }
    }, { once: true });
  }
}

export function updateSidebarIndexMotion(container: HTMLElement, identities?: ReadonlySet<string>): void {
  const state = motionState(container);
  const rows = [...container.querySelectorAll<HTMLElement>(
    "[data-sidebar-motion-id]",
  )];
  const containerBounds = container.getBoundingClientRect();
  const scale = containerScale(container);
  const nextPositions = new Map<string, RowPosition>();
  const glides = new Map<string, Offset>();
  for (const row of rows) {
    const identity = row.dataset.sidebarMotionId;
    if (!identity) continue;
    const bounds = row.getBoundingClientRect();
    const glide = glideOffset(state, identity, row);
    const entrance = entranceOffset(row, container);
    glides.set(identity, glide);
    nextPositions.set(identity, {
      left: (bounds.left - containerBounds.left) / scale - glide.x - entrance.x,
      top: (bounds.top - containerBounds.top) / scale - glide.y - entrance.y,
    });
  }
  const shell = container.closest<HTMLElement>(".app-shell");
  if (
    state.positions.size > 0
    && document.visibilityState !== "hidden"
    && shell?.dataset.documentVisible !== "false"
  ) {
    for (const row of rows) {
      const identity = row.dataset.sidebarMotionId;
      if (!identity || typeof row.animate !== "function") continue;
      const previous = state.positions.get(identity);
      const next = nextPositions.get(identity);
      if (!previous && next && identities && state.identities && !state.identities.has(identity)) {
        track(state, identity, row.animate([
          { opacity: 0, transform: `translate(0, ${SIDEBAR_INDEX_ARRIVAL_RISE}px)` },
          { opacity: 1, transform: "translate(0, 0)" },
        ], {
          duration: SIDEBAR_INDEX_MOTION_MS,
          easing: SIDEBAR_INDEX_SETTLE_EASING,
        }));
        continue;
      }
      if (!previous || !next) continue;
      if (
        Math.abs(previous.left - next.left) < POSITION_EPSILON
        && Math.abs(previous.top - next.top) < POSITION_EPSILON
      ) continue;
      const glide = glides.get(identity) ?? AT_REST;
      const deltaX = previous.left + glide.x - next.left;
      const deltaY = previous.top + glide.y - next.top;
      const previousAnimation = state.animations.get(identity);
      if (previousAnimation) cancelAnimation(previousAnimation);
      const distance = Math.hypot(deltaX, deltaY);
      const capped = distance > SIDEBAR_INDEX_MAX_TRAVEL;
      track(state, identity, row.animate([
        {
          opacity: capped ? 0.4 : 0.86,
          transform: `translate(${clampTravel(deltaX, distance)}px, ${clampTravel(deltaY, distance)}px)`,
        },
        { opacity: 1, transform: "translate(0, 0)" },
      ], {
        duration: SIDEBAR_INDEX_MOTION_MS,
        easing: SIDEBAR_INDEX_SETTLE_EASING,
      }));
    }
  }
  state.positions = nextPositions;
  state.identities = identities ?? null;
}

export function cancelSidebarIndexMotion(container: HTMLElement): void {
  const state = stateByContainer.get(container);
  if (!state) return;
  for (const animation of state.animations.values()) cancelAnimation(animation);
  stateByContainer.delete(container);
}
