import { memo, type MemoExoticComponent, type ReactNode } from "react";

type Render = (props: object) => ReactNode;
type Memoised = MemoExoticComponent<Render> & {
  compare: ((left: object, right: object) => boolean) | null;
};

export interface RenderCounts {
  renders: Record<string, number>;
  identities: Record<string, number>;
  reset: () => void;
  countMemo: <Component>(name: string, component: Component) => Component;
  trackIdentity: <Value>(name: string, value: Value) => Value;
}

export function createRenderCounts(): RenderCounts {
  const renders: Record<string, number> = {};
  const identities: Record<string, number> = {};
  const latest = new Map<string, unknown>();
  return {
    renders,
    identities,
    reset: () => {
      for (const name of Object.keys(renders)) renders[name] = 0;
      for (const name of Object.keys(identities)) identities[name] = 0;
    },
    countMemo: <Component>(name: string, component: Component): Component => {
      const { type, compare } = component as unknown as Memoised;
      if (typeof type !== "function") throw new Error(`${name} is not a memoised component.`);
      renders[name] = 0;
      const counted: Render = (props) => {
        renders[name] = (renders[name] ?? 0) + 1;
        return type(props);
      };
      return memo(counted, compare ?? undefined) as unknown as Component;
    },
    trackIdentity: <Value>(name: string, value: Value): Value => {
      identities[name] ??= 0;
      if (latest.has(name) && !Object.is(latest.get(name), value)) identities[name] += 1;
      latest.set(name, value);
      return value;
    },
  };
}
