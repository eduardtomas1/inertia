import { ChevronDown, ChevronUp } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import type { TimelineMinimapMarker } from "../../utils/response-timeline/virtualization";

export function minimapGeometry(gutter: number, viewportHeight: number, count: number) {
  const available = Math.max(0, Math.floor(gutter));
  const left = available >= 46 ? 32 : 0;
  const width = left ? Math.min(40, available - left) : Math.min(8, available);
  const height = Math.min((count - 1) * 8, Math.max(64, viewportHeight - 236));
  return {
    left, width, height,
    persistent: Math.round(gutter) >= 48,
    strips: Math.min(count, Math.floor(height / 5) + 1),
  };
}

function markerAt(markers: TimelineMinimapMarker[], row: number): number {
  let low = 0;
  let high = markers.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (markers[mid].timelineIndex <= row) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

function useIndexLayout(count: number, virtualized: boolean) {
  const anchor = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ offset: 0, gutter: 0, height: 0 });
  const [range, setRange] = useState({ start: 0, end: 0, atEnd: false });
  useLayoutEffect(() => {
    const root = anchor.current?.parentElement;
    const scroll = root?.closest<HTMLElement>(".message-scroll");
    if (!root || !scroll) return;
    let frame = 0;
    const readRange = (): void => {
      frame = 0;
      const atEnd = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 40;
      let start = 0;
      let end = 0;
      if (!virtualized) {
        const viewport = scroll.getBoundingClientRect();
        const rows = root.querySelectorAll<HTMLElement>(":scope > .response-static-item");
        for (const [index, row] of rows.entries()) {
          const rect = row.getBoundingClientRect();
          if (rect.top >= viewport.bottom) break;
          if (rect.bottom <= viewport.top) start = index + 1;
          end = index;
        }
      }
      setRange((old) => old.start === start && old.end === end && old.atEnd === atEnd
        ? old : { start, end, atEnd });
    };
    const measure = (): void => {
      const left = scroll.getBoundingClientRect().left;
      const offset = left - root.getBoundingClientRect().left;
      const row = root.querySelector<HTMLElement>(".response-turn");
      const gutter = row ? row.getBoundingClientRect().left - left : -offset;
      const height = scroll.clientHeight;
      setLayout((old) => old.offset === offset && old.gutter === gutter && old.height === height
        ? old : { offset, gutter, height });
      schedule();
    };
    function schedule(): void {
      if (!frame) frame = requestAnimationFrame(readRange);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(root);
    measure();
    scroll.addEventListener("scroll", schedule, { passive: true });
    return () => {
      observer.disconnect();
      scroll.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    };
  }, [count, virtualized]);
  return { anchor, range, offset: layout.offset, ...minimapGeometry(layout.gutter, layout.height, count) };
}

export function TimelineMinimap({
  visibleStart, visibleEnd, markers, onNavigationIntent, onNavigate,
}: {
  visibleStart?: number;
  visibleEnd?: number;
  markers: TimelineMinimapMarker[];
  onNavigationIntent?: () => void;
  onNavigate: (index: number, target: "request") => void;
}): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const count = markers.length;
  const { anchor, range, offset, left, width, height, persistent, strips } = useIndexLayout(count, visibleStart !== undefined);
  const first = markerAt(markers, visibleStart ?? range.start);
  const last = markerAt(markers, visibleEnd ?? range.end);
  const selected = active === null ? null : markers[active] ?? null;
  const strip = (index: number): number => Math.round(index * (strips - 1) / (count - 1));
  const highlighted = selected ? strip(active!) : -1;
  const firstLit = strip(first);
  const lastLit = strip(last);
  const go = (index: number): void => {
    const marker = markers[index];
    if (!marker) return;
    setActive(null);
    onNavigationIntent?.();
    onNavigate(marker.timelineIndex, "request");
  };
  const pointer = (event: MouseEvent<HTMLButtonElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = (event.clientY - rect.top - 4) / height;
    return Math.round(Math.max(0, Math.min(1, relative)) * (count - 1));
  };
  const navigate = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const base = active ?? first;
    switch (event.key) {
      case "Home": setActive(0); break;
      case "End": setActive(count - 1); break;
      case "ArrowUp": setActive(Math.max(0, base - 1)); break;
      case "ArrowDown": setActive(Math.min(count - 1, base + 1)); break;
      case "Escape":
        if (!selected) return;
        setActive(null);
        break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const current = selected ?? markers[first];
  return <div ref={anchor} className="timeline-minimap-anchor">
    <nav className="timeline-minimap" aria-label="Conversation minimap" data-persistent={persistent}
      style={{ left: offset + left, width, height }}>
      {width >= 14 && <button className="timeline-step previous" aria-label="Previous turn" type="button"
        disabled={first === 0} onClick={() => go(first - 1)}><ChevronUp size={16} /></button>}
      <button type="button" className="timeline-minimap-track"
        aria-label={`Go to turn ${current.number}: ${current.label}`}
        onFocus={() => setActive((value) => value ?? first)}
        onBlur={() => setActive(null)}
        onKeyDownCapture={navigate}
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={(event) => { if (!event.buttons) setActive(pointer(event)); }}
        onMouseLeave={() => setActive(null)}
        onClick={(event) => go(event.detail ? pointer(event) : active ?? first)}
      />
      {Array.from({ length: strips }, (_, index) => {
        const distance = highlighted < 0 ? Infinity : Math.abs(index - highlighted);
        const scale = distance === 0 ? 1 : distance === 1 ? 2 / 3 : distance === 2 ? 10 / 24 : 1 / 3;
        return <span aria-hidden="true" key={index} className="timeline-minimap-strip"
          data-in-view={index >= firstLit && index <= lastLit}
          data-emphasized={distance === 0 || undefined}
          style={{ top: `${100 * index / (strips - 1)}%`, transform: `translateY(-50%) scaleX(${scale})` }} />;
      })}
      {width >= 14 && <button className="timeline-step next" aria-label="Next turn" type="button"
        disabled={range.atEnd || first >= count - 1} onClick={() => go(first + 1)}><ChevronDown size={16} /></button>}
      {selected && <span className="timeline-minimap-preview" aria-hidden="true" data-turn={selected.number}
        style={{ top: `${100 * active! / (count - 1)}%` }}>
        <strong dir="auto">{selected.label}</strong>
        {selected.summary && <span dir="auto" className="timeline-minimap-preview-summary">{selected.summary}</span>}
      </span>}
    </nav>
  </div>;
}
