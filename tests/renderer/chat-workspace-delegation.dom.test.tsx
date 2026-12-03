import { render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Conversation, Project } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

const openerProps: { value: unknown; panelUnavailableReason?: string }[] = [];

vi.mock("../../src/renderer/src/components/Composer", () => ({
  Composer: () => <textarea aria-label="Message" defaultValue="" />,
}));
vi.mock("../../src/renderer/src/components/orchestration/delegated-agent-opener", () => ({
  DelegatedAgentOpenerProvider: ({ value, panelUnavailableReason, children }: {
    value: unknown; panelUnavailableReason?: string; children: ReactNode;
  }) => {
    openerProps.push({ value, ...(panelUnavailableReason ? { panelUnavailableReason } : {}) });
    return <>{children}</>;
  },
  useDelegatedAgentOpenerContext: () => null,
}));

import { ChatWorkspace } from "../../src/renderer/src/components/ChatWorkspace";

const project: Project = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Hydration project",
  path: "/hydration-project",
  normalizedPath: "/hydration-project",
  repositoryIdentity: null,
  repositoryRoot: null,
  repositoryRelativePath: ".",
  groupingMode: null,
  gitRepositoryLimit: 64,
  color: "#5555ff",
  status: "ready",
  createdAt: "2026-08-02T10:00:00.000Z",
  updatedAt: "2026-08-02T10:00:00.000Z",
};

function conversation(id: string): Conversation {
  return {
    id,
    projectId: project.id,
    title: id,
    providerId: "codex",
    modelSelection: providerNativeModelSelection({
      providerId: "codex",
      modelId: "provider-default",
      reasoningEffort: "high",
    }),
    continuationIdentity: null,
    model: "",
    reasoningEffort: "high",
    interactionMode: "build",
    accessMode: "supervised",
    status: "running",
    attentionKind: null,
    branch: "main",
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: null,
    createdAt: "2026-08-02T10:00:00.000Z",
    updatedAt: "2026-08-02T10:00:00.000Z",
  };
}

function workspaceProps(
  activeConversation: Conversation,
): ComponentProps<typeof ChatWorkspace> {
  return {
    project,
    conversation: activeConversation,
    latestTurnSummary: null,
    turns: [],
    messages: [],
    activities: [],
    subagents: [],
    reasonings: [],
    plans: [],
    checkpoints: [],
    turnGitArtifacts: [],
    usage: null,
    skills: [],
    skillsCapability: null,
    skillsLoading: false,
    skillsError: null,
    approvals: [],
    inputRequests: [],
    providers: [],
    backendProfiles: [],
    maintenanceStatus: null,
    maintenanceOperation: null,
    actions: [],
    mentionResults: [],
    showTimestamps: false,
    showThinking: false,
    usageDisplayMode: "compact",
    responseDensity: "default",
    defaultCodeWrap: false,
    autoCollapseWorkLog: true,
    showChangedFileSummaries: false,
    autoScrollToFinalAnswer: true,
    loading: false,
    sending: false,
    onAddProject: () => undefined,
    onCreateConversation: () => undefined,
    onSendMessage: async () => null,
    onListSkills: async () => undefined,
    onRespondToApproval: async () => undefined,
    onRespondToInput: async () => undefined,
    onUpdateConversation: async () => undefined,
    onChooseAttachments: async () => null,
    onImportAttachments: async () => null,
    onReleaseAttachment: async () => undefined,
    onRunAction: () => undefined,
    onMentionQuery: () => undefined,
    onConnectProvider: () => undefined,
    onRefreshProvider: () => undefined,
    onOpenProviderSetup: () => undefined,
    onOpenBackendSetup: () => undefined,
    onProbeBackendProfile: async () => undefined,
    onRefreshProviderMaintenance: async () => undefined,
    onUpdateProvider: async () => undefined,
    onCancelProviderUpdate: async () => undefined,
    onOpenProviderUpdateInstructions: () => undefined,
    onOpenResume: () => undefined,
    onUsageDisplayModeChange: () => undefined,
    onStop: async () => undefined,
    onRevertCheckpoint: () => undefined,
    onOpenTurnDiff: () => undefined,
    onCompareTurnArtifacts: () => undefined,
    onOpenTurnFile: () => undefined,
  };
}

const parentId = "33333333-3333-4333-8333-333333333333";
const childId = "44444444-4444-4444-8444-444444444444";

const delegation = {
  asParent: {
    tasks: [{
      taskId: "b".repeat(64), kind: "original", childConversationId: "55555555-5555-4555-8555-555555555555", childTitle: "Grandchild",
      title: "Grandchild task", role: null, route: { providerId: "codex", modelId: "default", label: "Codex" },
      sourceTurnId: "66666666-6666-4666-8666-666666666666", status: "running", workState: "working",
      completionWake: "always", wakeArmed: true, delivery: { state: null, generation: null }, resultTurnId: null,
      resultPreview: null, createdAt: "2026-11-29T08:00:00.000Z", updatedAt: "2026-11-29T08:00:00.000Z",
    }],
    totalTasks: 1,
    mailbox: null,
  },
  asChild: { taskId: "a".repeat(64), parentConversationId: parentId, parentTitle: "Parent chat", status: "running", workState: "working" },
} as unknown as NonNullable<ComponentProps<typeof ChatWorkspace>["delegation"]>;

describe("delegation in the chat transcript", () => {
  it("shows only the Delegated by breadcrumb in the main view and hands the opener to the transcript", async () => {
    const openAgent = vi.fn();
    render(<ChatWorkspace
      {...workspaceProps(conversation(childId))}
      delegation={delegation}
      onOpenConversation={() => true}
      delegatedAgentOpener={{ openAgent }}
    />);
    const breadcrumb = await screen.findByRole("navigation", { name: "Delegation lineage" });
    expect(breadcrumb).toHaveTextContent("Delegated by");
    expect(screen.queryByRole("region", { name: "Delegated tasks" })).toBeNull();
    expect(screen.queryByText("Grandchild task")).toBeNull();
    expect(openerProps.at(-1)).toEqual({ value: openAgent });
  });

  it("shows a running subagent at the end of the timeline once the parent turn has ended", async () => {
    const view = render(<ChatWorkspace {...workspaceProps(conversation(childId))} delegation={delegation} />);
    await waitFor(() => expect(document.querySelector("[data-subagent-now]")).toBeNull());
    view.unmount();
    render(<ChatWorkspace {...workspaceProps({ ...conversation(childId), status: "idle" })} delegation={delegation} />);
    const line = await waitFor(() => {
      const found = document.querySelector('[data-subagent-now-line="work"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(line).toHaveTextContent(/^Waiting · Grandchild task/u);
    expect(line.closest(".composer-region")).toBeNull();
  });

  it("passes the detached reason to the transcript opener", () => {
    const openAgent = vi.fn();
    render(<ChatWorkspace
      {...workspaceProps(conversation(childId))}
      delegatedAgentOpener={{ openAgent, panelUnavailableReason: "Open this chat in the main window." }}
    />);
    expect(openerProps.at(-1)).toEqual({ value: openAgent, panelUnavailableReason: "Open this chat in the main window." });
  });
});
