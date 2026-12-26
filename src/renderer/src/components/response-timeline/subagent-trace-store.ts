import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import type { SubagentTrace } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { turnDelegatedTasks } from "../orchestration/delegation-model";
import { delegationTaskRows } from "../orchestration/delegation-task-rows";
import { useDelegationSurface } from "../orchestration/delegation-surface";
import { groupSubagentsByTurn } from "../../utils/response-timeline/virtualization";
import { sameDelegatedTasks, subagentGroupFoldable, turnAgentStatus } from "../../utils/turnAgentStatus";

const latest = new Map<string, readonly SubagentTrace[]>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishTurnSubagents(
  byTurn: ReadonlyMap<string, readonly SubagentTrace[]>,
  previous: ReadonlyMap<string, readonly SubagentTrace[]>,
): void {
  let changed = false;
  for (const [turnId, traces] of previous) {
    if (byTurn.has(turnId) || latest.get(turnId) !== traces) continue;
    latest.delete(turnId);
    changed = true;
  }
  for (const [turnId, traces] of byTurn) {
    if (latest.get(turnId) === traces) continue;
    latest.set(turnId, traces);
    changed = true;
  }
  if (changed) listeners.forEach((listener) => listener());
}

export function usePublishedTurnSubagents(
  subagents: readonly SubagentTrace[] | undefined,
): ReadonlyMap<string, SubagentTrace[]> {
  const previous = useRef(new Map<string, SubagentTrace[]>());
  const byTurn = useMemo(() => {
    previous.current = groupSubagentsByTurn(subagents ?? [], previous.current);
    return previous.current;
  }, [subagents]);
  const published = useRef<ReadonlyMap<string, readonly SubagentTrace[]>>(new Map());
  useLayoutEffect(() => {
    publishTurnSubagents(byTurn, published.current);
    published.current = byTurn;
  }, [byTurn]);
  useLayoutEffect(() => () => {
    publishTurnSubagents(new Map(), published.current);
    published.current = new Map();
  }, []);
  return byTurn;
}

export function useLatestTurnSubagents(
  turnId: string,
  fallback: readonly SubagentTrace[],
  enabled: boolean,
): readonly SubagentTrace[] {
  const read = useCallback(
    () => enabled ? latest.get(turnId) ?? null : null,
    [enabled, turnId],
  );
  const traces = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    if (!traces || traces === fallback) return fallback;
    const ids = new Set(fallback.map(({ id }) => id));
    const owned = traces.filter(({ id }) => ids.has(id));
    return owned.length === traces.length ? traces : owned;
  }, [fallback, traces]);
}

const NO_TASKS: readonly DelegatedTaskSummary[] = [];

interface DelegationSource {
  get(): ConversationDelegation | undefined;
  subscribe(listener: () => void): () => void;
  publish(delegation: ConversationDelegation | undefined): void;
}

function createDelegationSource(delegation: ConversationDelegation | undefined): DelegationSource {
  let current = delegation;
  const sourceListeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe(listener) {
      sourceListeners.add(listener);
      return () => {
        sourceListeners.delete(listener);
      };
    },
    publish(next) {
      if (next === current) return;
      current = next;
      for (const listener of sourceListeners) listener();
    },
  };
}

const DelegationSourceContext = createContext<DelegationSource | null>(null);

const NO_TASKS_BY_TURN: ReadonlyMap<string, readonly DelegatedTaskSummary[]> = new Map();

export function useTurnDelegatedTaskMap(): ReadonlyMap<string, readonly DelegatedTaskSummary[]> {
  const delegation = useDelegationSurface()?.delegation;
  return useMemo(() => {
    const tasks = delegationTaskRows(delegation);
    if (tasks.length === 0) return NO_TASKS_BY_TURN;
    const byTurn = new Map<string, DelegatedTaskSummary[]>();
    for (const task of tasks) byTurn.set(task.sourceTurnId, [...byTurn.get(task.sourceTurnId) ?? [], task]);
    return byTurn;
  }, [delegation]);
}

export function foldableSubagentTurnKey(
  subagentsByTurn: ReadonlyMap<string, readonly SubagentTrace[]>,
  tasksByTurn: ReadonlyMap<string, readonly DelegatedTaskSummary[]>,
): string {
  return [...new Set([...subagentsByTurn.keys(), ...tasksByTurn.keys()])]
    .filter((turnId) => subagentGroupFoldable(turnAgentStatus(subagentsByTurn.get(turnId) ?? [], tasksByTurn.get(turnId))))
    .sort()
    .join("\n");
}

export function delegatedTaskEstimateSignature(tasks: readonly DelegatedTaskSummary[] | undefined): string {
  return tasks ? tasks.map(({ taskId, status, needsAction }) => `${taskId}:${status}:${needsAction ? 1 : 0}`).join(",") : "no-tasks";
}

function noSubscription(): () => void {
  return () => undefined;
}

function TurnDelegatedTasksProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const delegation = useDelegationSurface()?.delegation;
  const [source] = useState(() => createDelegationSource(delegation));
  useLayoutEffect(() => source.publish(delegation), [delegation, source]);
  return createElement(DelegationSourceContext.Provider, { value: source }, children);
}

export function withTurnDelegatedTasks<P extends object>(View: ComponentType<P>): (props: P) => React.JSX.Element {
  return function WithTurnDelegatedTasks(props: P): React.JSX.Element {
    return createElement(TurnDelegatedTasksProvider, null, createElement(View, props));
  };
}

interface TurnTaskSnapshot {
  turnId: string;
  delegation: ConversationDelegation | undefined;
  tasks: readonly DelegatedTaskSummary[];
}

export function useTurnDelegatedTasks(turnId: string): readonly DelegatedTaskSummary[] {
  const source = useContext(DelegationSourceContext);
  const snapshot = useRef<TurnTaskSnapshot | null>(null);
  const read = useCallback((): readonly DelegatedTaskSummary[] => {
    if (!source) return NO_TASKS;
    const delegation = source.get();
    const previous = snapshot.current;
    if (previous && previous.turnId === turnId && previous.delegation === delegation) return previous.tasks;
    const next = turnDelegatedTasks(delegation, turnId);
    const tasks = previous && sameDelegatedTasks(previous.tasks, next) ? previous.tasks : next;
    snapshot.current = { turnId, delegation, tasks };
    return tasks;
  }, [source, turnId]);
  return useSyncExternalStore(source?.subscribe ?? noSubscription, read, read);
}
