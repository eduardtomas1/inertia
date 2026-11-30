import { useCallback, useState } from "react";

export interface PanelTabSelection<K> {
  selected: readonly K[];
  extend: (key: K) => void;
  clear: () => void;
}

export function usePanelTabSelection<K>(
  keys: readonly K[],
  active: K | null,
  visible: boolean,
  scope = "",
): PanelTabSelection<K> {
  const [range, setRange] = useState<{ scope: string; anchor: K; end: K } | null>(null);
  const anchorIndex = range ? keys.indexOf(range.anchor) : -1;
  const endIndex = range ? keys.indexOf(range.end) : -1;
  const valid = range !== null && visible && range.scope === scope && range.anchor === active && anchorIndex >= 0 && endIndex >= 0;
  if (range !== null && !valid) setRange(null);
  const selected = valid
    ? keys.slice(Math.min(anchorIndex, endIndex), Math.max(anchorIndex, endIndex) + 1)
    : [];
  const extend = useCallback((key: K) => {
    setRange(active === null || key === active ? null : { scope, anchor: active, end: key });
  }, [active, scope]);
  const clear = useCallback(() => setRange(null), []);
  return { selected, extend, clear };
}

export function groupMoveOrder<K>(
  all: readonly K[],
  visibleKeys: readonly K[],
  dragged: K,
  toIndex: number,
  group: readonly K[],
): K[] {
  const position = Math.min(Math.max(toIndex, 0), visibleKeys.length - 1);
  const single = visibleKeys.filter((key) => key !== dragged);
  single.splice(position, 0, dragged);
  const members = group.includes(dragged) ? group : [dragged];
  const rest = single.filter((key) => key === dragged || !members.includes(key));
  const at = rest.indexOf(dragged);
  const visibleOrder = [...rest.slice(0, at), ...members, ...rest.slice(at + 1)];
  let next = 0;
  return all.map((key) => visibleKeys.includes(key) ? visibleOrder[next++]! : key);
}
