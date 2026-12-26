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

export type StatusTone = "neutral" | "attention" | "danger";

export interface StatusEntry {
  id: string;
  kind: StatusKind;
  sequence: number;
  announcement: string;
}

export interface StatusSurfaceState {
  ordered: readonly StatusEntry[];
  activeId: string | null;
  position: number;
  total: number;
}

const AMBIENT_KINDS: ReadonlySet<StatusKind> = new Set(["activity", "working"]);

const KIND_RANK: ReadonlyMap<StatusKind, number> = new Map(
  STATUS_KIND_PRIORITY.map((kind, rank) => [kind, rank]),
);

export function statusKindIsAmbient(kind: StatusKind): boolean {
  return AMBIENT_KINDS.has(kind);
}

export function orderStatusEntries(entries: Iterable<StatusEntry>): StatusEntry[] {
  const sorted = [...entries].sort((first, second) =>
    (KIND_RANK.get(first.kind) ?? 0) - (KIND_RANK.get(second.kind) ?? 0)
    || first.sequence - second.sequence
    || first.id.localeCompare(second.id));
  const pending = sorted.filter(({ kind }) => !statusKindIsAmbient(kind));
  return pending.length > 0 ? pending : sorted.slice(0, 1);
}

export function resolveStatusSurface({
  entries,
  previousActiveId,
  pinnedId,
  locked,
}: {
  entries: Iterable<StatusEntry>;
  previousActiveId: string | null;
  pinnedId: string | null;
  locked: boolean;
}): StatusSurfaceState {
  const ordered = orderStatusEntries(entries);
  const present = (id: string | null): id is string =>
    id !== null && ordered.some((entry) => entry.id === id);
  const activeId = present(pinnedId)
    ? pinnedId
    : locked && present(previousActiveId)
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
