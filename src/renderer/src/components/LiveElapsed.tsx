import { useEffect, useRef } from "react";

import { useDocumentVisibility } from "../hooks/useDocumentPresence";
import { formatElapsed } from "../utils/response-timeline/timing";

export function LiveElapsed({
  startedAt,
  excludedMs = 0,
}: {
  startedAt: string;
  excludedMs?: number;
}): React.JSX.Element {
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const documentVisible = useDocumentVisibility();
  useEffect(() => {
    if (!documentVisible) return;
    const started = Date.parse(startedAt);
    const write = (): void => {
      const element = elapsedRef.current;
      if (element) {
        element.textContent = formatElapsed(Math.max(0, Date.now() - started - excludedMs), true);
      }
    };
    write();
    const timer = window.setInterval(write, 1_000);
    return () => window.clearInterval(timer);
  }, [documentVisible, excludedMs, startedAt]);
  return (
    <span ref={elapsedRef}>
      {formatElapsed(Math.max(0, Date.now() - Date.parse(startedAt) - excludedMs), true)}
    </span>
  );
}
