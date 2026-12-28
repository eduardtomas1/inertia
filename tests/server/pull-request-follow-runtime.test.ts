import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import * as environment from "../../src/server/environment";
import { detachedChatCommandRejection, type DetachedChatRuntimePolicyResources } from "../../src/server/runtime/detached-chat-runtime-policy";
import { clientCommandSchema, type ServerEvent } from "../../src/shared/contracts";
import { portableNodeExecutable, writeNodeSubcommand } from "../helpers/portable-provider-fixture";
import { apiSource, prSource } from "../helpers/pull-request-follow-github";
import { loadConversationDetail } from "../support/runtime-conversation-detail";
import { connectRuntime } from "../support/runtime-event-queue";
import { SecureFileTestBroker } from "../support/secure-file-test-broker";
import { seedAppConversation } from "../support/seed-app-conversation";
import { startTestRuntime } from "../support/test-runtime";

type Client = Awaited<ReturnType<typeof connectRuntime>>;
type Result = Extract<ServerEvent, { type: "request.result" | "request.ok" }>;

async function request(client: Client, type: string, payload: object): Promise<Result> {
  const requestId = randomUUID();
  client.socket.send(JSON.stringify({ type, requestId, payload }));
  return await client.events.nextForRequest(requestId,
    (event): event is Result => event.type === "request.result" || event.type === "request.ok",
    Date.now() + 30_000);
}

describe("linked PR runtime command boundary", () => {
  it("uses the live checkout authorization, publishes follow state, and never invokes an agent", async () => {
    const root = mkdtempSync(join(tmpdir(), "inertia-follow-runtime-"));
    const workspace = join(root, "workspace");
    const bin = join(root, "bin");
    const data = join(root, "data");
    let runtime: Awaited<ReturnType<typeof startTestRuntime>> | undefined;
    let client: Client | undefined;
    try {
      for (const dir of [workspace, bin, data]) mkdirSync(dir);
      const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim();
      git("init", "--quiet");
      writeFileSync(join(workspace, "sample.ts"), "export const version = 1;\n");
      git("add", "sample.ts");
      git("-c", "user.name=Inertia", "-c", "user.email=runtime@inertia.local", "-c", "commit.gpgsign=false", "commit", "-qm", "Release");
      git("branch", "-m", "release/validation");
      git("remote", "add", "origin", "https://github.com/acme/widgets.git");
      const head = git("rev-parse", "HEAD");
      const phase = (value: string) => writeFileSync(join(data, "pr-observation.json"), JSON.stringify({ phase: value, head }));
      phase("healthy");
      portableNodeExecutable(bin, "gh");
      writeNodeSubcommand(workspace, "pr", prSource);
      writeNodeSubcommand(workspace, "api", apiSource);
      writeNodeSubcommand(data, "api", apiSource);
      vi.spyOn(environment, "providerEnvironment").mockResolvedValue({
        env: { PATH: bin, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT }, pathEntries: [bin],
      });
      await seedAppConversation({
        testDirectory: root, workspaceDirectory: workspace, name: "Link PR",
        seedAssistantCodeBlock: false, secondWorkspaceDirectory: null,
      });
      runtime = await startTestRuntime({
        dataDirectory: data, defaultWorkspacePath: workspace, enableProviders: false,
        runtimeGenerationId: "00000000-0000-4000-8000-000000000001:1",
        systemBootId: "test:00000000-0000-4000-8000-000000000001",
        secureFiles: new SecureFileTestBroker(),
      });
      client = await connectRuntime(runtime.websocketUrl);
      const { snapshot } = await client.events.next(
        (event): event is Extract<ServerEvent, { type: "server.welcome" }> => event.type === "server.welcome",
      );
      const conversationId = snapshot.activeConversationId!;
      const projectId = snapshot.activeProjectId!;
      const scope = { projectId, conversationId };
      const refreshed = await request(client, "git.workspace.refresh", scope);
      if (refreshed.type !== "request.result" || refreshed.result.kind !== "git.workspace.status") throw new Error("Missing Git authority");
      const authorityRef = refreshed.result.status.repositories.find((repo) => repo.repositoryPath === ".")?.authorityRef;
      expect(authorityRef).toBeTruthy();
      const checkout = { ...scope, authorityRef, repositoryPath: "." };
      const confidence = await request(client, "git.pr.confidence", checkout);
      expect(confidence).toMatchObject({ result: { confidence: {
        github: { head, number: 834 }, requiredChecks: { state: "passed" }, identity: { state: "exact" },
      } } });
      const follow = { ...checkout, action: "follow", expected: { host: "github.com", repository: "acme/widgets", number: 834, head } };
      const command = clientCommandSchema.parse({ type: "git.pr.follow", requestId: randomUUID(), payload: follow });
      const resources = { snapshot: () => snapshot } as DetachedChatRuntimePolicyResources;
      const detached = { kind: "detached-chat", conversationId, clientId: "detached" } as const;
      expect(detachedChatCommandRejection(detached, command, resources)).toBeNull();
      expect(detachedChatCommandRejection({ ...detached, conversationId: randomUUID() }, command, resources)).toBeTruthy();
      await expect(request(client, "git.pr.follow", { ...follow, authorityRef: randomUUID() })).rejects.toThrow(/rejected request/iu);
      await expect(request(client, "git.pr.follow", { ...follow, projectId: randomUUID() })).rejects.toThrow(/rejected request/iu);
      expect(await request(client, "git.pr.follow", follow)).toMatchObject({ type: "request.ok" });
      const linked = await client.events.next((event): event is Extract<ServerEvent, { type: "snapshot.updated" }> =>
        event.type === "snapshot.updated" && Boolean(event.snapshot.conversations.find((item) => item.id === conversationId)?.pullRequestFollow));
      const link = linked.snapshot.conversations.find((item) => item.id === conversationId)!.pullRequestFollow!;
      expect(link).toMatchObject({ ...follow.expected, alertId: null, required: "passed" });
      await expect(request(client, "git.pr.follow", follow)).rejects.toThrow(/Stop following/iu);
      const linkedScope = { ...scope, linkId: link.linkId };
      phase("failed");
      await request(client, "git.pr.follow", { ...linkedScope, action: "refresh" });
      const updated = await client.events.next((event): event is Extract<ServerEvent, { type: "conversation.shell.updated" }> =>
        event.type === "conversation.shell.updated" && Boolean(event.conversation.pullRequestFollow?.alertId));
      const blocker = updated.conversation.pullRequestFollow!;
      expect(blocker.alertReason).toBe("Failed · merge-ready");
      await expect(request(client, "git.pr.follow", { ...linkedScope, action: "acknowledge", alertId: randomUUID() })).rejects.toThrow(/changed/iu);
      await request(client, "git.pr.follow", { ...linkedScope, action: "acknowledge", alertId: blocker.alertId });
      phase("signed-out");
      await expect(request(client, "git.pr.follow", { ...linkedScope, action: "refresh" })).rejects.toThrow(/GitHub CLI/iu);
      const failed = await client.events.next((event): event is Extract<ServerEvent, { type: "conversation.shell.updated" }> =>
        event.type === "conversation.shell.updated" && event.conversation.pullRequestFollow?.problem === "signed-out");
      expect(failed.conversation.pullRequestFollow).toMatchObject({ required: "unknown", lastSuccessfulAt: blocker.lastSuccessfulAt, alertId: null });
      await request(client, "git.pr.follow", { ...linkedScope, action: "unfollow" });
      await expect(request(client, "git.pr.follow", { ...linkedScope, action: "refresh" })).rejects.toThrow(/changed/iu);
      const detail = await loadConversationDetail(client.socket, client.events, conversationId);
      expect(detail.messages).toEqual([]);
      expect(detail.agentTurns).toEqual([]);
    } finally {
      client?.socket.close();
      await runtime?.close();
      vi.restoreAllMocks();
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
