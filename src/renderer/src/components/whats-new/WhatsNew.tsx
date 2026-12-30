import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ArrowLeft, ArrowRight, ChevronRight, ExternalLink } from "lucide-react";

import { captureModalFocus, trapModalFocus } from "../../utils/modalFocus";
import { whatsNewOffers, type WhatsNewOffer, type WhatsNewWorkspace } from "./actions";
import { RELEASE_SHOWCASES, type ReleaseHighlight, type ReleaseShowcase } from "./releases";
import type { Vignette } from "./vignettes/vignetteProps";
import "./WhatsNew.css";

export { openWhenQuiet } from "./quietOpening";

const PANEL_EXIT_MS = 220;
const IN_VIEW_RATIO = 0.98;

export interface WhatsNewProps {
  initialVersion?: string | null;
  productName: string;
  releasePages: readonly { version: string; url: string }[];
  releases?: readonly ReleaseShowcase[];
  workspace: WhatsNewWorkspace;
  onClose: () => void;
  onAction: (run: () => void) => void;
  onOpenPage: (url: string) => void;
}

type Panel =
  | { kind: "opening"; id: "opening"; title: string }
  | { kind: "highlight"; id: string; title: string; highlight: ReleaseHighlight }
  | { kind: "closing"; id: "closing"; title: string };

function releasePanels(release: ReleaseShowcase): Panel[] {
  return [
    { kind: "opening", id: "opening", title: release.headline },
    ...release.highlights.map((highlight): Panel => ({
      kind: "highlight",
      id: highlight.id,
      title: highlight.title,
      highlight,
    })),
    { kind: "closing", id: "closing", title: "Also in this release" },
  ];
}

function order(index: number): CSSProperties {
  return { "--i": index } as CSSProperties;
}

function HighlightAction({ offer, onRun }: { offer: WhatsNewOffer; onRun: (run: () => void) => void }): React.JSX.Element {
  if ("unavailable" in offer) return <p className="whats-new-unavailable">{offer.unavailable}</p>;
  return (
    <button type="button" className="secondary-button whats-new-action" onClick={() => onRun(offer.run)}>
      <span>{offer.label}</span>
      <ArrowRight size={14} aria-hidden="true" />
    </button>
  );
}

function HighlightVisual({ visual: Visual, shown }: { visual: Vignette; shown: boolean }): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    if (!frame.current || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry!.intersectionRatio >= IN_VIEW_RATIO), {
      threshold: IN_VIEW_RATIO,
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={frame} className="whats-new-visual">
      <Visual playing={shown && inView} />
    </div>
  );
}

export function WhatsNew({
  initialVersion,
  productName,
  releasePages,
  releases = RELEASE_SHOWCASES,
  workspace,
  onClose,
  onAction,
  onOpenPage,
}: WhatsNewProps): React.JSX.Element {
  const [release, setRelease] = useState(
    () => releases.find(({ version }) => version === initialVersion) ?? releases[0]!,
  );
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const titleId = useId();
  const bodyId = useId();
  const dialog = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<() => void>(() => undefined);
  const leaveTimer = useRef<number | null>(null);
  const panels = releasePanels(release);
  const last = panels.length - 1;
  const current = panels[index]!;
  const releasePage = releasePages.find(({ version }) => version === release.version)?.url;
  const otherReleases = releases.filter(({ version }) => version !== release.version);
  const recap = otherReleases.find(({ version }) => version === release.recapVersion);
  const overview = otherReleases.find(({ recapVersion }) => recapVersion === release.version);
  const offers = whatsNewOffers(workspace, Date.now());

  useLayoutEffect(() => {
    let restore: (() => void) | null = captureModalFocus();
    restoreFocus.current = () => {
      restore?.();
      restore = null;
    };
    primary.current?.focus({ preventScroll: true });
    return () => restoreFocus.current();
  }, []);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (dialog.current?.contains(active) && !active?.closest("[inert]")) return;
    primary.current?.focus({ preventScroll: true });
  }, [index, release]);
  useEffect(() => () => {
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
  }, []);

  const close = (): void => {
    restoreFocus.current();
    onClose();
  };
  const go = (target: number): void => {
    const next = Math.min(last, Math.max(0, target));
    if (next === index) return;
    setDirection(next > index ? "forward" : "back");
    setLeaving(index);
    setIndex(next);
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = null;
      setLeaving(null);
    }, PANEL_EXIT_MS);
  };
  const showRelease = (next: ReleaseShowcase, panel = 0): void => {
    setRelease(next);
    setLeaving(null);
    setDirection("forward");
    setIndex(panel);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      go(index + (event.key === "ArrowRight" ? 1 : -1));
      return;
    }
    trapModalFocus(event, event.currentTarget);
  };

  const contents = (edition: ReleaseShowcase): React.JSX.Element => {
    const active = edition === release;
    return (
      <div className="whats-new-edition">
        {recap && <h3>{active ? "This release" : "Previous release"} <span>{edition.version}</span></h3>}
        <ul className="whats-new-contents" aria-label={active ? "In this release" : `Previous release ${edition.version}`}>
          {edition.highlights.map((highlight, i) => (
            <li key={highlight.id} style={order(i)}>
              <button type="button" onClick={() => active ? go(i + 1) : showRelease(edition, i + 1)}>
                <highlight.icon size={16} aria-hidden="true" />
                <span>{highlight.title}</span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  const renderPanel = (panel: Panel, shown: boolean): React.JSX.Element => {
    const heading = shown ? titleId : undefined;
    const description = shown ? bodyId : undefined;
    if (panel.kind === "opening") {
      return (
        <div className={recap ? "whats-new-opening is-paired" : "whats-new-opening"}>
          <h2 id={heading}>
            <span className="welcome-guide-logo whats-new-logo" aria-hidden="true" />
            {release.headline}
          </h2>
          <p id={description} className="whats-new-lede">{release.summary}</p>
          <div className="whats-new-editions">
            {contents(release)}
            {recap && contents(recap)}
          </div>
        </div>
      );
    }
    if (panel.kind === "closing") {
      return (
        <div className="whats-new-closing">
          <h2 id={heading}>Also in this release</h2>
          <ul id={description} className="whats-new-also">
            {release.also.map((line, lineIndex) => <li key={line} style={order(lineIndex)}>{line}</li>)}
          </ul>
          <div className="whats-new-links">
            {releasePage && (
              <button type="button" className="secondary-button" onClick={() => onOpenPage(releasePage)}>
                Read the full release notes
                <ExternalLink size={14} aria-hidden="true" />
              </button>
            )}
            {otherReleases.map((other) => (
              <button key={other.version} type="button" className="subtle-button" onClick={() => showRelease(other)}>
                {other === overview ? `Back to what’s new in ${other.version}` : `See what was new in ${other.version}`}
              </button>
            ))}
          </div>
        </div>
      );
    }
    const { highlight } = panel;
    return (
      <div className="whats-new-highlight">
        <div className="whats-new-copy">
          <h2 id={heading}>{highlight.title}</h2>
          <p id={description} className="whats-new-lede">{highlight.body}</p>
          {highlight.points.length > 0 && (
            <ul className="whats-new-points">
              {highlight.points.map((point, pointIndex) => <li key={point} style={order(pointIndex)}>{point}</li>)}
            </ul>
          )}
          {highlight.action && <HighlightAction offer={offers[highlight.action]} onRun={(run) => {
            restoreFocus.current = () => undefined;
            onAction(run);
          }} />}
        </div>
        <HighlightVisual visual={highlight.visual} shown={shown} />
      </div>
    );
  };

  return (
    <div className="dialog-backdrop whats-new-backdrop">
      <section
        ref={dialog}
        className="whats-new"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        data-direction={direction}
        onKeyDown={onKeyDown}
      >
        <header className="whats-new-header">
          <span className="whats-new-eyebrow">{`What’s new in ${productName} ${release.version}`}</span>
          {overview && (
            <button type="button" className="subtle-button whats-new-overview" onClick={() => showRelease(overview)}>
              <ArrowLeft size={14} aria-hidden="true" />
              All changes
            </button>
          )}
          <button type="button" className="subtle-button" onClick={close}>
            {index === last ? "Close" : "Skip"}
          </button>
        </header>
        <div className="whats-new-body">
          {(leaving === null ? [index] : [leaving, index]).map((panelIndex) => {
            const panel = panels[panelIndex]!;
            const shown = panelIndex === index;
            return (
              <div
                key={`${release.version}:${panel.id}`}
                className={`whats-new-panel${shown ? "" : " is-leaving"}`}
                data-panel={panel.id}
                aria-hidden={shown ? undefined : true}
                inert={!shown}
              >
                {renderPanel(panel, shown)}
              </div>
            );
          })}
        </div>
        <p className="visually-hidden" role="status">{`${index + 1} of ${panels.length}: ${current.title}`}</p>
        <footer className="whats-new-footer">
          <nav className="whats-new-progress" aria-label="Panels">
            {panels.map((panel, panelIndex) => (
              <button
                key={panel.id}
                type="button"
                aria-label={`${panel.title}, ${panelIndex + 1} of ${panels.length}`}
                aria-current={panelIndex === index ? "step" : undefined}
                data-state={panelIndex === index ? "current" : panelIndex < index ? "done" : "next"}
                onClick={() => go(panelIndex)}
              />
            ))}
          </nav>
          <span className="whats-new-actions">
            {index > 0 && (
              <button type="button" className="secondary-button" onClick={() => go(index - 1)}>
                <ArrowLeft size={14} aria-hidden="true" />
                Back
              </button>
            )}
            <button
              ref={primary}
              type="button"
              className="primary-button"
              onClick={index === last ? close : () => go(index + 1)}
            >
              {index === 0 ? "Take a look" : index === last ? "Done" : "Next"}
              {index < last && <ArrowRight size={14} aria-hidden="true" />}
            </button>
          </span>
        </footer>
      </section>
    </div>
  );
}
