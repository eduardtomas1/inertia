import type { SurfaceHelpId } from "../../utils/surfaceHelp";
import { WelcomeDemo } from "./WelcomeDemos";
import { surfaceHelp } from "./surfaceHelpContent";
import "./WelcomeGuide.css";

/** The body of a surface's help popover: a synthetic demo and the matching Help entries. */
export function SurfaceHelpPanel({ surface }: { surface: SurfaceHelpId }): React.JSX.Element {
  const { demo, topic, entries } = surfaceHelp(surface);
  return (
    <>
      <div className="welcome-demo is-surface" aria-hidden="true">
        <WelcomeDemo demo={demo} />
      </div>
      <p className="surface-help-detail">{topic.detail}</p>
      <ul className="surface-help-entries">
        {entries.map((entry) => (
          <li key={entry.name}>
            <strong>{entry.name}</strong>
            <p>{entry.detail}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
