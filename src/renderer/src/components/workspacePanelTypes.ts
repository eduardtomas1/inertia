export type WorkspacePanelTab =
  | "changes"
  | "files"
  | "preview"
  | "terminal"
  | "attachments"
  | "agents"
  | "usage"
  | "goal"
  | "plan";

export type DelegatedAgentSurface = `agent:${string}`;

export type NativeAgentSurface = `subagent:${string}`;

export type WorkspacePanelSurface = WorkspacePanelTab | DelegatedAgentSurface | NativeAgentSurface;
