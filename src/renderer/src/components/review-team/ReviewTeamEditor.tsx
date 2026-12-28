import { Plus, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type Ref } from "react";

import type { ModelBackendProfileView } from "@shared/contracts";
import { reviewRouteProblem } from "@shared/review-team-routes";
import {
  exactReviewModel, MAX_TEAM_REVIEWERS, reviewTeamDraftSchema,
  type ReviewTeam, type ReviewTeamDraft, type ReviewTeamMember,
} from "@shared/review-teams";
import { supportsToolFreeReview } from "@shared/watcher-policy";
import { IconButton } from "../ui";
import type { ReviewTeamContext } from "./useReviewTeam";

const roles = ["Correctness", "Edge cases", "Tests", "Performance", "Compatibility", "Maintainability"];

type EditorGroup = Pick<ReviewTeamMember, "role" | "count"> & {
  selection?: Omit<ReviewTeamMember, "role" | "count">;
};

function emptyGroup(index: number): EditorGroup {
  return { role: roles[index] ?? "Review", count: 1 };
}

export function memberProblem(member: ReviewTeamMember, context: ReviewTeamContext, mode: "save" | "run" = "run"): string | null {
  const profile = context.profiles.find((item) => item.id === member.route.backendProfileId);
  return reviewRouteProblem(member, profile, context.providers.find((item) => item.id === profile?.providerId), mode);
}

function selectableProfiles(context: ReviewTeamContext) {
  return context.profiles.filter((profile) => {
    const provider = context.providers.find((item) => item.id === profile.providerId);
    return supportsToolFreeReview(profile.harnessId, provider?.version, provider?.capabilityContract?.installedVersion)
      && profile.models.some((model) => exactReviewModel(model.id));
  });
}

function chooseRoute(profile: ModelBackendProfileView, modelId?: string, effort?: string | null) {
  const model = profile.models.find((item) => item.id === modelId && exactReviewModel(item.id))
    ?? profile.models.find((item) => exactReviewModel(item.id))!;
  return {
    backendRevision: profile.configurationRevision,
    ...(profile.preset === "native" ? {} : { backendUpdatedAt: profile.updatedAt }),
    modelLabel: model.displayName,
    route: {
      harnessId: profile.harnessId, backendProfileId: profile.id, modelId: model.id,
      reasoningEffort: model.reasoningOptions.some((item) => item.value === effort) ? effort ?? null : null,
    },
  };
}

function suggestedRoute(context: ReviewTeamContext): EditorGroup["selection"] {
  const profiles = selectableProfiles(context);
  const current = profiles.find((item) => item.id === context.selection.backendProfileId);
  const profile = current ?? profiles.find((item) => item.enabled
    && context.providers.some((provider) => provider.id === item.providerId && provider.canRun)) ?? profiles[0];
  return profile ? chooseRoute(profile, current ? context.selection.modelId : undefined,
    current ? context.selection.reasoningEffort : null) : undefined;
}

function ReviewerFields({ context, index, member, change, remove, roleRef, busy }: {
  context: ReviewTeamContext;
  index: number;
  member: ReviewTeamMember;
  change(patch: Partial<EditorGroup>): void;
  remove?: () => void;
  roleRef: Ref<HTMLInputElement>;
  busy: boolean;
}) {
  const profiles = selectableProfiles(context);
  const profile = profiles.find((item) => item.id === member.route.backendProfileId);
  const models = profile?.models.filter((item) => exactReviewModel(item.id)) ?? [];
  const model = models.find(({ id }) => id === member.route.modelId);
  const problem = memberProblem(member, context);
  const effort = member.route.reasoningEffort;
  const number = index + 1;
  return (
    <fieldset className="team-editor-row" disabled={busy}>
      <legend className="visually-hidden">Reviewer group {number}</legend>
      <div className="team-edit-role">
        <label className="dialog-field">Role
          <input ref={roleRef} aria-label={`Role ${number}`} maxLength={100} value={member.role}
            onChange={(event) => change({ role: event.target.value })} />
        </label>
        <label className="dialog-field">Count
          <select aria-label={`Count ${number}`} value={member.count} onChange={(event) => change({ count: Number(event.target.value) })}>
            {Array.from({ length: MAX_TEAM_REVIEWERS }, (_, option) => <option key={option} value={option + 1}>{option + 1}</option>)}
          </select>
        </label>
        {remove && <IconButton label={`Remove group ${number}`} onClick={remove}><Trash2 size={14} /></IconButton>}
      </div>
      <div className="team-edit-route">
        <label className="dialog-field">Provider
          <select aria-label={`Provider ${number}`} value={profile?.id ?? ""} onChange={(event) => {
            const next = profiles.find(({ id }) => id === event.target.value);
            if (next) change({ selection: chooseRoute(next) });
          }}>
            {!profile && <option value="" disabled>Unavailable</option>}
            {profiles.map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
          </select>
        </label>
        <label className="dialog-field">Model
          <select aria-label={`Model ${number}`} value={model && model.displayName === member.modelLabel ? model.id : ""}
            onChange={(event) => { if (profile) change({ selection: chooseRoute(profile, event.target.value) }); }}>
            {(!model || model.displayName !== member.modelLabel) && <option value="" disabled>{member.modelLabel} · unavailable</option>}
            {models.map((item) => <option key={item.id} value={item.id}>
              {item.displayName}{models.some((other) => other.id !== item.id && other.displayName === item.displayName) && ` · ${item.id}`}
            </option>)}
          </select>
        </label>
        <label className="dialog-field">Effort
          <select aria-label={`Effort ${number}`} value={effort ?? ""} disabled={!effort && !model?.reasoningOptions.length}
            onChange={(event) => change({ selection: {
              ...member,
              route: { ...member.route, reasoningEffort: event.target.value || null },
            } })}>
            <option value="">Default</option>
            {effort && !model?.reasoningOptions.some((option) => option.value === effort)
              && <option value={effort} disabled>{effort} · unavailable</option>}
            {model?.reasoningOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>
      {problem && <p className="dialog-error">{problem}{" "}
        {profile && model && (profile.configurationRevision !== member.backendRevision
          || (profile.preset !== "native" && profile.updatedAt !== member.backendUpdatedAt))
          && (!effort || model.reasoningOptions.some((option) => option.value === effort))
          && <button type="button" className="text-button" onClick={() => change({ selection: chooseRoute(profile, model.id, effort) })}>Confirm backend</button>}
      </p>}
    </fieldset>
  );
}

export function ReviewTeamEditor({ context, team, busy, onSave, onDelete, onBack }: {
  context: ReviewTeamContext;
  team?: ReviewTeam;
  busy: boolean;
  onSave(draft: ReviewTeamDraft): void;
  onDelete(): void;
  onBack(): void;
}) {
  const [name, setName] = useState(team?.name ?? "");
  const [groups, setGroups] = useState<EditorGroup[]>(() => team?.members.map((member) => ({
    role: member.role, count: member.count, selection: member,
  })) ?? [emptyGroup(0)]);
  const suggestion = suggestedRoute(context);
  const members = groups.map(({ count, role, selection }) => {
    const route = selection ?? suggestion;
    return route ? { ...route, count, role } : null;
  });
  const [confirm, setConfirm] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const roleInputs = useRef<Array<HTMLInputElement | null>>([]);
  const keep = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef<number | "keep" | "delete" | null>(null);
  useLayoutEffect(() => { nameInput.current?.focus(); }, []);
  useLayoutEffect(() => {
    const target = focusAfterEdit.current;
    if (target === null) return;
    focusAfterEdit.current = null;
    const field = target === "keep" ? keep.current : target === "delete" ? deleteButton.current : roleInputs.current[target];
    (field ?? nameInput.current)?.focus();
  }, [groups, confirm]);
  const showConfirmation = (show: boolean) => {
    if (busy) return;
    focusAfterEdit.current = show ? "keep" : "delete";
    setConfirm(show);
  };
  const parsed = reviewTeamDraftSchema.safeParse({ name, members });
  const count = groups.reduce((total, group) => total + group.count, 0);
  const setup = members.some((member) => !member || memberProblem(member, context));
  const canSave = parsed.success && members.every((member) => member && !memberProblem(member, context, "save"));
  const canAdd = count < MAX_TEAM_REVIEWERS && Boolean(suggestion);
  return (
    <>
      <label className="dialog-field">Team name
        <input ref={nameInput} value={name} maxLength={80} readOnly={busy} onChange={(event) => setName(event.target.value)} />
      </label>
      {members.map((member, index) => member && (
        <ReviewerFields key={index} context={context} index={index} member={member} busy={busy}
          roleRef={(field) => { roleInputs.current[index] = field; }}
          change={(patch) => setGroups(groups.map((item, i) => i === index ? { ...item, ...patch } : item))}
          remove={groups.length > 1 ? () => {
            focusAfterEdit.current = Math.min(index, groups.length - 2);
            setGroups(groups.filter((_, i) => i !== index));
          } : undefined} />
      ))}
      <div className="team-line">
        <button type="button" className="text-button" disabled={!canAdd} aria-disabled={busy || undefined}
          onClick={() => {
            if (!canAdd || busy) return;
            focusAfterEdit.current = groups.length;
            setGroups([...groups, emptyGroup(groups.length)]);
          }}><Plus size={14} /> Add group</button>
        <span className={count > MAX_TEAM_REVIEWERS ? "dialog-error" : "team-muted"}>{count} of {MAX_TEAM_REVIEWERS} reviewers</span>
      </div>
      {setup && <div className="team-muted">
        {!suggestion && "Set up Codex, Claude or OpenCode 1.x with an available model for tool-free reviews. "}
        <button type="button" className="text-button" aria-disabled={busy || undefined} onClick={context.onSetup}>Agent settings</button>
      </div>}
      {count > MAX_TEAM_REVIEWERS && <p className="dialog-error" role="alert">Reduce the team to six reviewers or fewer.</p>}
      {confirm ? (
        <div className="team-editor-actions">
          <span>Delete this team? Past reports stay in the chat.</span>
          <button ref={keep} type="button" className="secondary-button" aria-disabled={busy || undefined} onClick={() => showConfirmation(false)}>Keep</button>
          <button type="button" className="secondary-button team-danger" aria-disabled={busy || undefined} onClick={() => { if (!busy) onDelete(); }}>Delete team</button>
        </div>
      ) : (
        <div className="team-editor-actions">
          {team && <button ref={deleteButton} type="button" className="text-button team-danger" aria-disabled={busy || undefined} onClick={() => showConfirmation(true)}>Delete…</button>}
          <button type="button" className="secondary-button" aria-disabled={busy || undefined} onClick={() => { if (!busy) onBack(); }}>Back</button>
          <button type="button" className="primary-button" disabled={!canSave} aria-disabled={busy || undefined}
            onClick={() => { if (!busy && canSave && parsed.success) onSave(parsed.data); }}>{busy ? "Saving…" : "Save team"}</button>
        </div>
      )}
    </>
  );
}
