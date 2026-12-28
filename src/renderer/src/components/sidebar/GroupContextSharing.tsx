import { GROUP_ASSIGNMENT_FIELDS, GROUP_ASSIGNMENT_LABELS } from "@shared/conversation-group-context";
import type { GroupContext, GroupContextSelection } from "@shared/conversation-group-context-schemas";
import { MAX_CHAT_MESSAGE_CHARS } from "@shared/diff-review";
import { groupPrLabel, type AssignmentField, type GroupAssignment, type GroupChat } from "./groupContextModel";

export interface SharingChoice {
  destination: string;
  selection: GroupContextSelection;
  confirmed: boolean;
}

export function newSharingChoice(destination = ""): SharingChoice {
  return { destination, selection: { brief: false, decisions: false, members: [] }, confirmed: false };
}

export function GroupContextSharing({ context, chats, detached, choice, preview, onChange }: {
  context: GroupContext;
  chats: ReadonlyMap<string, GroupChat>;
  detached?: ReadonlySet<string>;
  choice: SharingChoice;
  preview: string | null;
  onChange: (choice: SharingChoice) => void;
}): React.JSX.Element {
  const { destination, selection, confirmed } = choice;
  const target = chats.get(destination);
  const dockFirst = detached?.has(destination) ?? false;
  const selected = new Map(selection.members.map((member) => [member.conversationId, member.fields]));
  const change = (patch: Partial<GroupContextSelection>): void => {
    onChange({ destination, selection: { ...selection, ...patch }, confirmed: false });
  };
  const toggle = ({ conversationId, projectId }: GroupAssignment, field: AssignmentField): void => {
    const previous = selected.get(conversationId) ?? [];
    const fields = previous.includes(field) ? previous.filter((item) => item !== field) : [...previous, field];
    const members = selection.members.filter((member) => member.conversationId !== conversationId);
    if (fields.length) members.push({ conversationId, projectId, fields });
    change({ members, includeTitles: previous.length && members.length ? selection.includeTitles : undefined });
  };
  const crossProject = target && context.members.some((member) => member.projectId !== target.project.id);
  return (
    <>
      <label className="dialog-field">
        Destination chat
        <select autoFocus value={destination} onChange={(event) => onChange(newSharingChoice(event.target.value))}>
          <option value="">Choose a chat…</option>
          {context.members.map(({ conversationId }) => (
            <option key={conversationId} value={conversationId} disabled={detached?.has(conversationId)}>
              {chats.get(conversationId)?.label}{detached?.has(conversationId) ? " (dock first)" : ""}
            </option>
          ))}
        </select>
      </label>
      {dockFirst && <p role="alert" className="dialog-error">Dock the destination chat before adding notes.</p>}
      <fieldset className="group-brief-choices" disabled={!target || dockFirst}>
        <legend>Include in draft</legend>
        <div className="group-brief-options">
          {context.brief.trim() && <label>
            <input type="checkbox" checked={selection.brief} onChange={(event) => change({ brief: event.target.checked })} />
            Brief
          </label>}
          {context.decisions.trim() && <label>
            <input type="checkbox" checked={selection.decisions} onChange={(event) => change({ decisions: event.target.checked })} />
            Decisions
          </label>}
        </div>
        {context.members.map((member) => {
          const fields = GROUP_ASSIGNMENT_FIELDS.filter((field) => member[field].trim());
          const chat = chats.get(member.conversationId);
          if (!fields.length || !chat) return null;
          return (
            <div className="group-brief-source" key={member.conversationId} role="group" aria-label={chat.label}>
              <strong>{chat.conversation.title}</strong> · {chat.projectName} · {chat.account}
              <div className="group-brief-options">
                {fields.map((field) => (
                  <label key={field}>
                    <input type="checkbox" checked={selected.get(member.conversationId)?.includes(field) ?? false}
                      onChange={() => toggle(member, field)} />
                    {GROUP_ASSIGNMENT_LABELS[field]} · {field === "pullRequestUrl" ? groupPrLabel(member[field]) : member[field]}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        {selected.size > 0 && <div className="group-brief-options">
          <label>
            <input type="checkbox" checked={selection.includeTitles ?? false}
              onChange={(event) => change({ includeTitles: event.target.checked })} />
            Include selected chat titles
          </label>
        </div>}
      </fieldset>
      <h3>Preview</h3>
      {preview
        ? <pre className="group-brief-preview" aria-label="Text to add" tabIndex={0}>{preview}</pre>
        : <p className="group-brief-hint">Choose a chat and select the details to preview.</p>}
      {preview && preview.length > MAX_CHAT_MESSAGE_CHARS && (
        <p className="dialog-error" role="alert">Select fewer details to fit in the draft.</p>
      )}
      {target && preview && (
        <div className="group-brief-confirm">
          {crossProject && <p className="group-brief-hint">This group spans projects. Check what will go into {target.projectName}.</p>}
          <label>
            <input type="checkbox" checked={confirmed} disabled={dockFirst}
              onChange={(event) => onChange({ ...choice, confirmed: event.target.checked })} />
            I’ve checked the destination and account · {target.label}
          </label>
        </div>
      )}
    </>
  );
}
