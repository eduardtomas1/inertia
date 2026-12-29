import { ChevronDown, ChevronUp } from "lucide-react";
import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import type { TimelineMinimapMarker } from "../../utils/response-timeline/virtualization";
import { TooltipButton } from "../TooltipButton";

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
  const [layout, setLayout] = useState({ offset: 0, top: 0, gutter: 0, height: 0 });
  const [range, setRange] = useState({ start: 0, end: 0, request: -1, atEnd: false });
  useLayoutEffect(() => {
    const origin = anchor.current;
    const root = origin?.parentElement;
    const scroll = root?.closest<HTMLElement>(".message-scroll");
    if (!root || !scroll || !origin) return;
    let frame = 0;
    let height = 0;
    let width = 0;
    let rootWidth = 0;
    const atBottom = (): boolean => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1;
    const readRange = (): void => {
      frame = 0;
      const atEnd = atBottom();
      let start = 0;
      let end = 0;
      let request = -1;
      const viewport = scroll.getBoundingClientRect();
      const rows = root.querySelectorAll<HTMLElement>(virtualized
        ? ":scope > .response-virtual-window > .response-virtual-item"
        : ":scope > .response-static-item");
      for (const [index, row] of rows.entries()) {
        const rect = row.getBoundingClientRect();
        if (rect.top >= viewport.bottom) break;
        if (rect.bottom <= viewport.top) {
          start = index + 1;
          continue;
        }
        end = index;
        if (request >= 0) continue;
        const prompt = row.querySelector<HTMLElement>('[data-turn-jump-target="request"]')?.getBoundingClientRect();
        if (prompt && prompt.bottom > viewport.top + 25 && prompt.top < viewport.bottom) {
          request = virtualized ? Number(row.dataset.index) : index;
          if (virtualized) break;
        }
      }
      end = Math.max(start, end);
      setRange((old) => old.start === start && old.end === end && old.request === request && old.atEnd === atEnd
        ? old : { start, end, request, atEnd });
    };
    const schedule = (): void => {
      if (!frame) frame = requestAnimationFrame(readRange);
    };
    const measure = (): void => {
      if (width === scroll.clientWidth && rootWidth === root.clientWidth && height === scroll.clientHeight && width > 0) {
        if (!virtualized) schedule();
        else {
          const atEnd = atBottom();
          setRange((old) => old.atEnd === atEnd ? old : { ...old, atEnd });
        }
        return;
      }
      width = scroll.clientWidth;
      rootWidth = root.clientWidth;
      height = scroll.clientHeight;
      const { left, top } = scroll.getBoundingClientRect();
      const offset = left - root.getBoundingClientRect().left;
      const center = top + height / 2 - origin.getBoundingClientRect().top;
      const turn = root.querySelector<HTMLElement>(".response-turn")?.getBoundingClientRect();
      setLayout((old) => {
        const gutter = turn ? turn.left - left : old.gutter || -offset;
        return old.offset === offset && old.top === center && old.gutter === gutter && old.height === height
          ? old : { offset, top: center, gutter, height };
      });
      schedule();
    };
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
  }, [virtualized]);
  return { anchor, range, offset: layout.offset, top: layout.top, ...minimapGeometry(layout.gutter, layout.height, count) };
}

export const TimelineMinimap = memo(function TimelineMinimap({
  visibleStart, visibleEnd, markers, onNavigationIntent, onNavigate,
}: {
  visibleStart?: number;
  visibleEnd?: number;
  markers: TimelineMinimapMarker[];
  onNavigationIntent?: () => void;
  onNavigate: (index: number) => void;
}): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const dragging = useRef(false);
  const count = markers.length;
  const { anchor, range, offset, top, left, width, height, persistent, strips } = useIndexLayout(count, visibleStart !== undefined);
  const first = markerAt(markers, visibleStart ?? range.start);
  const last = markerAt(markers, visibleEnd ?? range.end);
  const current = range.request < 0 ? first : Math.min(last, Math.max(first, markerAt(markers, range.request)));
  const selected = active === null ? null : markers[active] ?? null;
  const strip = (index: number): number => Math.round(index * (strips - 1) / (count - 1));
  const highlighted = selected ? strip(active!) : -1;
  const firstLit = strip(first);
  const lastLit = strip(last);
  const go = (index: number, keepPreview = false): void => {
    const marker = markers[index];
    if (!marker) return;
    setActive(keepPreview ? index : null);
    onNavigationIntent?.();
    onNavigate(marker.timelineIndex);
  };
  const pointer = (event: MouseEvent<HTMLButtonElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = (event.clientY - rect.top - 4) / height;
    return Math.round(Math.max(0, Math.min(1, relative)) * (count - 1));
  };
  const navigate = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const base = active ?? current;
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
  const target = selected ?? markers[current];
  const label = `Go to turn ${target.number}: ${target.label}`;
  return <div ref={anchor} className="timeline-minimap-anchor">
    <nav className="timeline-minimap" aria-label="Conversation minimap" data-persistent={persistent}
      style={{ left: offset + left, top, width, height }}>
      {width >= 14 && <TooltipButton className="timeline-step previous" aria-label="Previous turn" tooltip="Previous turn"
        onMouseDown={(event) => event.preventDefault()} disabled={current === 0}
        onClick={() => go(current - 1)}><ChevronUp size={16} /></TooltipButton>}
      <button type="button" className="timeline-minimap-track"
        aria-label={label}
        onFocus={() => { setFocused(true); setActive((value) => value ?? current); }}
        onBlur={() => { setFocused(false); setActive(null); }}
        onKeyDownCapture={navigate}
        onMouseDown={(event) => { event.preventDefault(); dragging.current = event.button === 0; }}
        onMouseUp={() => { dragging.current = false; }}
        onMouseMove={(event) => { if (!event.buttons || dragging.current) setActive(pointer(event)); }}
        onMouseLeave={() => { dragging.current = false; setActive(null); }}
        onClick={(event) => go(event.detail ? pointer(event) : active ?? current, event.detail > 0 || active !== null)}
      />
      <span className="visually-hidden" aria-live="polite">{focused && selected ? label : ""}</span>
      {Array.from({ length: strips }, (_, index) => {
        const distance = highlighted < 0 ? Infinity : Math.abs(index - highlighted);
        const pixels = distance === 0 ? 24 : distance === 1 ? 16 : distance === 2 ? 10 : 8;
        const scale = Math.min(1, pixels / Math.min(width || 24, 24));
        return <span aria-hidden="true" key={index} className="timeline-minimap-strip"
          data-in-view={index >= firstLit && index <= lastLit}
          data-emphasized={distance === 0 || undefined}
          style={{ top: `${100 * index / (strips - 1)}%`, transform: `translateY(-50%) scaleX(${scale})` }} />;
      })}
      {width >= 14 && <TooltipButton className="timeline-step next" aria-label="Next turn" tooltip="Next turn"
        onMouseDown={(event) => event.preventDefault()} disabled={range.atEnd || current >= count - 1}
        onClick={() => go(current + 1)}><ChevronDown size={16} /></TooltipButton>}
      {selected && <span className="timeline-minimap-preview" aria-hidden="true" data-turn={selected.number}
        style={{ top: `${100 * active! / (count - 1)}%` }}>
        <strong dir="auto">{selected.label}</strong>
        {selected.summary && <span dir="auto" className="timeline-minimap-preview-summary">{selected.summary}</span>}
      </span>}
    </nav>
  </div>;
});
