export const STATUS_KIND_PRIORITY = [
  "connection",
  "error",
  "approval",
  "secret",
  "question",
  "limit",
  "route",
  "notice",
  "activity",
  "working",
] as const;

export type StatusKind = (typeof STATUS_KIND_PRIORITY)[number];

export type StatusTone = "neutral" | "approval" | "input" | "attention" | "danger";

export interface StatusEntry {
  id: string;
  kind: StatusKind;
  sequence: number;
  announcement: string;
}

export interface StatusPin {
  id: string;
  after: number;
}

export interface StatusSurfaceState {
  ordered: readonly StatusEntry[];
  activeId: string | null;
  position: number;
  total: number;
}

export interface StatusAnnouncement {
  key: string;
  text: string;
}

const AMBIENT_KINDS: ReadonlySet<StatusKind> = new Set(["activity", "working"]);

const KIND_RANK: ReadonlyMap<StatusKind, number> = new Map(
  STATUS_KIND_PRIORITY.map((kind, rank) => [kind, rank]),
);

function rank(entry: StatusEntry): number {
  return KIND_RANK.get(entry.kind) ?? 0;
}

export function statusKindIsAmbient(kind: StatusKind): boolean {
  return AMBIENT_KINDS.has(kind);
}

export function orderStatusEntries(entries: Iterable<StatusEntry>): StatusEntry[] {
  const sorted = [...entries].sort((first, second) => rank(first) - rank(second) || first.sequence - second.sequence);
  const pending = sorted.filter(({ kind }) => !statusKindIsAmbient(kind));
  return pending.length > 0 ? pending : sorted.slice(0, 1);
}

export function statusPinHolds(ordered: readonly StatusEntry[], pin: StatusPin | null): pin is StatusPin {
  const pinned = pin === null ? undefined : ordered.find(({ id }) => id === pin.id);
  if (!pin || !pinned) return false;
  return !ordered.some((entry) => rank(entry) < rank(pinned) && entry.sequence > pin.after);
}

export function resolveStatusSurface({
  entries,
  previousActiveId,
  pin,
  focused,
}: {
  entries: Iterable<StatusEntry>;
  previousActiveId: string | null;
  pin: StatusPin | null;
  focused: boolean;
}): StatusSurfaceState {
  const ordered = orderStatusEntries(entries);
  const present = (id: string | null): id is string =>
    id !== null && ordered.some((entry) => entry.id === id);
  const activeId = statusPinHolds(ordered, pin)
    ? pin.id
    : focused && present(previousActiveId)
      ? previousActiveId
      : ordered[0]?.id ?? null;
  return {
    ordered,
    activeId,
    position: activeId === null ? 0 : ordered.findIndex((entry) => entry.id === activeId) + 1,
    total: ordered.length,
  };
}

export function stepStatusSurface(
  state: Pick<StatusSurfaceState, "ordered" | "activeId">,
  direction: 1 | -1,
): string | null {
  const { ordered, activeId } = state;
  if (ordered.length === 0) return null;
  const current = ordered.findIndex((entry) => entry.id === activeId);
  if (current < 0) return ordered[0]!.id;
  return ordered[(current + direction + ordered.length) % ordered.length]!.id;
}

export function statusAnnouncementPoliteness(kind: StatusKind): "polite" | "assertive" {
  return kind === "error" ? "assertive" : "polite";
}

export function statusAnnouncements({
  entries,
  state,
  steppedId,
}: {
  entries: Iterable<StatusEntry>;
  state: Pick<StatusSurfaceState, "activeId" | "position" | "total">;
  steppedId: string | null;
}): Record<"polite" | "assertive", StatusAnnouncement[]> {
  const spoken: Record<"polite" | "assertive", StatusAnnouncement[]> = { polite: [], assertive: [] };
  const arrived = [...entries].sort((first, second) => first.sequence - second.sequence);
  for (const entry of arrived) {
    if (statusKindIsAmbient(entry.kind) && entry.id !== state.activeId) continue;
    spoken[statusAnnouncementPoliteness(entry.kind)].push({ key: `${entry.id}:${entry.sequence}`, text: entry.announcement });
  }
  const stepped = steppedId !== null && steppedId === state.activeId
    ? arrived.find(({ id }) => id === steppedId)
    : undefined;
  if (stepped) {
    spoken.polite.push({
      key: `shown:${stepped.id}`,
      text: `Item ${state.position} of ${state.total}. ${stepped.announcement}`,
    });
  }
  return spoken;
}
