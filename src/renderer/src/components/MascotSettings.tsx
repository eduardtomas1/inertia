import { Check, ChevronDown } from "lucide-react";
import { Switch } from "./ui";
import { useEffect, useState } from "react";
import type { SettingAction, SettingNotice } from "./settings/useSettingAction";
import { useRovingRadios } from "../hooks/useRovingRadios";
import { modelImage, spritePose, type MascotPose } from "../mascot/assets";
import { MASCOT_CHARACTERS, MASCOT_LABELS, mascotCharacter, type MascotCharacter, type MascotSettingsBridge, type MascotSnapshot } from "../../../shared/mascot";
import { MASCOT_SPRITE_LABELS, MASCOT_SPRITE_STATES, type MascotSprites } from "../../../shared/mascot-sprites";
import { MASCOT_SPRITE_NOTES, MASCOT_SPRITE_RULES, MASCOT_SPRITE_STEPS } from "../../../shared/mascot-sprite-guide";

declare global { interface Window { inertiaMascot?: MascotSettingsBridge } }

const classic = import.meta.glob<string>("../assets/mascot/*.png", { eager: true, import: "default", query: "?no-inline" });
const poses: Record<MascotPose, string> = {
  idle: "Idle", thinking: "Thinking", working: "Working", question: "Question",
  approval: "Approval", issue: "Issue", idea: "Complete", pickup: "Picked up",
};

function RowTitle({ title, notice, description }: { title: string; notice: SettingNotice | null; description?: string }) {
  return <span className="setting-copy">
    <span className="setting-title">
      <strong>{title}</strong>
      <span className="setting-status" role="status" aria-live="polite" aria-atomic="true">{notice && notice.tone !== "error" ? notice.text : ""}</span>
      {notice?.tone === "error" && <span className="setting-status is-error" role="alert">{notice.text}</span>}
    </span>
    {description && <small>{description}</small>}
  </span>;
}

export function MascotSettings({ showAction, motionAction, characterAction, statusAction }: {
  showAction: SettingAction;
  motionAction: SettingAction;
  characterAction: SettingAction;
  statusAction: SettingAction;
}) {
  const [snapshot, setSnapshot] = useState<MascotSnapshot | null>(null);
  const [pending, setPending] = useState<MascotSprites | null>(null);
  const [pose, setPose] = useState<MascotPose>("idle");
  const [busy, setBusy] = useState<"import" | "export" | "apply" | "reset" | null>(null);
  const [error, setError] = useState("");
  const [spriteError, setSpriteError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const bridge = window.inertiaMascot;
    if (!bridge) return;
    let active = true;
    let received = false;
    const unsubscribe = bridge.onChanged((value) => { received = true; setSnapshot(value); });
    void bridge.snapshot().then((value) => {
      if (active && !received) setSnapshot(value);
    }).catch(() => { if (active) setError("Could not load mascot settings."); });
    return () => { active = false; unsubscribe(); };
  }, []);
  const bridge = window.inertiaMascot;
  const held = busy !== null || showAction.busy || motionAction.busy || characterAction.busy || statusAction.busy || undefined;
  const characters = MASCOT_CHARACTERS.filter((character) => character !== "custom" || snapshot?.sprites);
  const current = snapshot ? mascotCharacter(snapshot.preferences, Boolean(snapshot.sprites)) : "classic";
  const { groupProps, radioProps } = useRovingRadios<MascotCharacter>(characters, current, (character) => {
    if (character !== current) configure(characterAction, { character });
  });
  if (!bridge) return null;
  const run = (
    kind: NonNullable<typeof busy>,
    operation: () => Promise<void>,
    failure: string,
    report = setError,
  ): void => {
    if (held) return;
    setBusy(kind);
    setError("");
    setSpriteError("");
    setNotice("");
    void operation().catch(() => report(failure)).finally(() => setBusy(null));
  };
  const configure = (action: SettingAction, change: Partial<MascotSnapshot["preferences"]>): void => {
    if (!snapshot || held) return;
    setNotice("");
    void action.run(async () => setSnapshot(await bridge.configure({ ...snapshot.preferences, ...change })), {
      exclusive: true,
      failure: "Could not update the mascot. Try again.",
    });
  };
  const importSprites = (): void => run("import", async () => {
    const result = await bridge.importSprites();
    setPending(result.status === "ready" ? result.sprites : null);
    if (result.status === "invalid") setSpriteError(result.message);
  }, "Could not import the sprites.", setSpriteError);
  const applySprites = (sprites: MascotSprites): void => run("apply", async () => {
    setSnapshot(await bridge.applySprites(sprites.id));
    setPending(null);
    setNotice("Custom sprites applied.");
  }, "Could not apply the sprites. Import them again.", setSpriteError);
  const resetSprites = (): void => run("reset", async () => {
    setSnapshot(await bridge.resetSprites());
    setPending(null);
    setNotice(current === "custom" ? "Default sprites restored." : "Custom sprites removed.");
  }, "Could not reset the sprites.", setSpriteError);
  const exportTemplate = (): void => run("export", async () => {
    const result = await bridge.exportSpriteTemplate();
    if (result.status === "exported") setNotice("Template exported. Replace its PNG files, then import the folder.");
    if (result.status === "invalid") setSpriteError(result.message);
  }, "Could not export the template.", setSpriteError);
  const enabled = snapshot?.preferences.enabled ?? false;
  const noticeFor = (action: SettingAction) => snapshot?.unsaved && action.notice?.tone === "saved" ? null : action.notice;
  const poster = (character: MascotCharacter): string => {
    if (character === "classic") return classic[`../assets/mascot/${spritePose(pose)}.png`]!;
    if (character === "custom") return snapshot!.sprites!.files[spritePose(pose)].poster;
    return modelImage(character, pose);
  };
  const shown = pending ?? snapshot?.sprites;
  const counts = shown && `${MASCOT_SPRITE_STATES.length} states, ${shown.animated} animated`;
  const discardPreview = (): void => {
    if (held) return;
    setPending(null);
    setSpriteError("");
    setNotice("");
  };
  return (
    <div className="mascot-settings">
      <div className="setting-row" data-setting-id="desktop-mascot">
        <RowTitle title="Show mascot" notice={noticeFor(showAction)} />
        {snapshot?.hidden && <button className="secondary-button" type="button" onClick={() => {
          void bridge.action("show").catch(() => setError("Could not show the mascot."));
        }}>Unhide</button>}
        <Switch label="Show mascot" checked={enabled} inactive={held || !snapshot} onChange={(value) => configure(showAction, { enabled: value })} />
      </div>
      {snapshot?.unsaved && <p role="alert" className="settings-card-note">Inertia couldn't save the mascot settings. Changes apply only to this session.</p>}
      <div className="mascot-characters">
        <div className="mascot-characters-heading">
          <RowTitle title="Character" notice={noticeFor(characterAction)} />
          {snapshot && <label>Preview
            <select className="setting-select" aria-label="Preview pose" value={pose} onChange={(event) => setPose(event.target.value as MascotPose)}>
              {Object.entries(poses).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </label>}
        </div>
        <div role="radiogroup" aria-label="Character" className="mascot-choices" data-setting-id="mascot-character"
          onKeyDown={held ? (event) => {
            if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") event.preventDefault();
          } : groupProps.onKeyDown}>
          {snapshot && characters.map((character) => <button key={character} type="button" {...radioProps(character)}
            aria-disabled={held} data-character={character}>
            <img src={poster(character)} width={96} height={96} alt="" draggable={false} />
            {character[0]!.toUpperCase() + character.slice(1)}
            {character === current && <Check size={14} aria-hidden="true" />}
          </button>)}
        </div>
      </div>
      <div className="setting-row" data-setting-id="mascot-motion">
        <RowTitle title="Animate mascot" notice={noticeFor(motionAction)} />
        <Switch label="Animate mascot" checked={snapshot?.preferences.motion ?? true} inactive={held || !snapshot || !enabled} onChange={(motion) => configure(motionAction, { motion })} />
      </div>
      <div className="setting-row" data-setting-id="mascot-status-only">
        <RowTitle title="Status only" notice={noticeFor(statusAction)}
          description="Follow the most urgent chat without showing names or messages. Click the status to open it." />
        <Switch label="Status only" checked={snapshot?.preferences.statusOnly ?? false} inactive={held || !snapshot} onChange={(statusOnly) => configure(statusAction, { statusOnly })} />
      </div>
      {enabled && snapshot && <div className="mascot-settings-controls">
        <span role="status">{MASCOT_LABELS[snapshot.status.phase]}</span>
        <button className="secondary-button" type="button" onClick={() => {
          void bridge.action("focus").catch(() => setError("Could not focus the mascot."));
        }}>{snapshot.placement === "system" ? "Focus mascot" : "Move with keyboard"}</button>
        <button className="secondary-button" type="button" disabled={snapshot.placement === "system"} onClick={() => {
          void bridge.action("reset-position").catch(() => setError("Could not reset the position."));
        }}>Reset position</button>
        <small>{snapshot.placement === "system" ? "Your Wayland window manager controls mascot placement. " : ""}Right-click to pause it, or hide it until you show it again.</small>
      </div>}
      {snapshot && <section className="mascot-sprites" aria-labelledby="mascot-sprites-heading">
        <div className="mascot-sprites-heading">
          <span className="setting-copy">
            <strong id="mascot-sprites-heading">Custom sprites</strong>
            {shown && <small>{pending ? `Preview: ${counts}.` : current === "custom" ? `Using your sprites: ${counts}.` : `Saved sprites: ${counts}.`}</small>}
          </span>
          <div>
            <button className="secondary-button" type="button" aria-disabled={held} onClick={exportTemplate}>{busy === "export" ? "Exporting…" : "Export template"}</button>
            <button className="secondary-button" type="button" aria-disabled={held} onClick={importSprites}>{busy === "import" ? "Importing…" : "Import sprites"}</button>
          </div>
        </div>
        <details className="setting-disclosure mascot-sprite-guide">
          <summary><ChevronDown size={14} aria-hidden="true" className="setting-disclosure-chevron" />How custom sprites work</summary>
          <ol aria-label="Steps">
            {MASCOT_SPRITE_STEPS.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <ul aria-label="Format">
            {MASCOT_SPRITE_RULES.map((rule) => <li key={rule}>{rule}</li>)}
          </ul>
          {!shown && <ul className="mascot-sprite-files" aria-label="Required files">
            {MASCOT_SPRITE_STATES.map((state) => <li key={state}>
              <code>{`${state}.png`}</code>
              <strong>{MASCOT_SPRITE_LABELS[state]}</strong>
              <small>{MASCOT_SPRITE_NOTES[state]}</small>
            </li>)}
          </ul>}
        </details>
        {shown && <ul className="mascot-sprite-preview" aria-label={pending ? "Sprite preview" : current === "custom" ? "Current sprites" : "Saved sprites"}>
          {MASCOT_SPRITE_STATES.map((state) => <li key={state}>
            <picture>
              {snapshot.preferences.motion && (pending || current === "custom") && <source media="(prefers-reduced-motion: no-preference)" srcSet={shown.files[state].animation} />}
              <img src={shown.files[state].poster} width={96} height={96} alt="" draggable={false} />
            </picture>
            <span>{MASCOT_SPRITE_LABELS[state]}</span>
            <code>{`${state}.png`}</code>
            {shown.files[state].animation !== shown.files[state].poster && <small>Animated</small>}
          </li>)}
        </ul>}
        {spriteError && <p role="alert" className="mascot-sprites-error">{spriteError}</p>}
        {(pending || snapshot.sprites) && <div className="mascot-sprites-actions">
          {pending ? <>
            <button className="primary-button" type="button" aria-disabled={held} onClick={() => applySprites(pending)}>{busy === "apply" ? "Applying…" : "Apply sprites"}</button>
            <button className="secondary-button" type="button" aria-disabled={held} onClick={discardPreview}>Discard preview</button>
          </> : <button className="secondary-button" type="button" aria-disabled={held} onClick={resetSprites}>{busy === "reset" ? "Resetting…" : current === "custom" ? "Reset to default" : "Remove custom sprites"}</button>}
        </div>}
        {notice && <p role="status" className="settings-card-note">{notice}</p>}
        {!enabled && (pending || current === "custom") && <p className="settings-card-note">
          {pending ? "Apply the sprites and turn on Show mascot" : "Turn on Show mascot"} to see these sprites on your desktop.
        </p>}
      </section>}
      {error && <p role="alert" className="settings-card-note">{error}</p>}
    </div>
  );
}
