import { useState } from "react";
import { SettingActionRow, SettingsGroup } from "../settings/SettingsLayout";
import { DictationDialog } from "./DictationDialog";

export function DictationSettings(): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (!window.inertia?.dictation) return null;
  return <SettingsGroup title="Voice" headingId="dictation-heading">
    <SettingActionRow id="local-dictation" title="Local dictation"
      description={<>Click the microphone or press <kbd>{navigator.platform.includes("Mac") ? "⌘⇧D" : "Ctrl+Shift+D"}</kbd> in a chat to dictate. Press again to insert text, or Esc to discard.</>}
      actions={<button type="button" className="secondary-button" onClick={() => setOpen(true)}>Manage speech models</button>} />
    {open && <DictationDialog onClose={() => setOpen(false)} />}
  </SettingsGroup>;
}
