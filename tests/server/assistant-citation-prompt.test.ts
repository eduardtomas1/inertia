import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  serializeAssistantCitation,
  type AssistantCitation,
} from "../../src/shared/assistant-citations";
import { assembleTurnRequest } from "../../src/server/runtime/turns/request-context";
import { quickConversationTitle } from "../../src/server/runtime/conversation-title";
import { renderPortableHistory } from "../../src/server/orchestration-v2/portable-history";
import { entryForExcerpt } from "../../src/server/persistence/conversation-context-format";

const citation: AssistantCitation = {
  version: 1,
  conversationId: "conversation-1",
  messageId: "message-1",
  text: "Cache the parsed config per worktree.",
  comment: "Why per worktree?",
  start: 12,
  end: 49,
  prefix: "Recommendation: ",
  suffix: " It avoids rereads.",
};
const marker = serializeAssistantCitation(citation);
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("assistant citations reaching the provider", () => {
  it("keeps the stored message intact and sends the agent a bound quote with its comment", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "inertia-citation-prompt-"));
    directories.push(cwd);
    const visibleContent = `${marker}\n\nPlease apply this to the CLI too.`;
    const result = assembleTurnRequest({ cwd, visibleContent });

    expect(result.visibleContent).toBe(visibleContent);
    expect(result.executionPrompt).toMatch(/^\[assistant-quote-1\]\n\nPlease apply this to the CLI too\.\n\n<assistant_citations>\n/u);
    expect(result.executionPrompt).toContain("citation.comment is a user-authored request or comment");
    expect(result.executionPrompt).toContain('"text": "Cache the parsed config per worktree."');
    expect(result.executionPrompt).toContain('"comment": "Why per worktree?"');
    expect(result.executionPrompt).not.toContain("inertia-citation://");
    expect(JSON.stringify(result.persistence.manifest)).not.toContain("Cache the parsed config");
  });

  it("titles a chat from the quoted words instead of the citation link", () => {
    expect(quickConversationTitle(`${marker}\n\nPlease apply this.`)).toBe("Cache the parsed config per worktree");
  });

  it("replays quoted text, not citation links, in portable history and shared chat context", () => {
    const history = renderPortableHistory([{
      id: "item-1",
      threadId: "thread-1",
      runId: null,
      turnId: null,
      providerBackingId: null,
      role: "user",
      kind: "user-message",
      status: "completed",
      text: `${marker} Apply it.`,
    }], "Context");
    expect(history).toContain(`${citation.text}\nComment: ${citation.comment} Apply it.`);
    expect(history).not.toContain("inertia-citation://");

    expect(entryForExcerpt({
      sourceMessageId: "message-2",
      sourceTurnId: null,
      role: "user",
      content: `${marker} Apply it.`,
      truncated: false,
      createdAt: "2026-11-30T00:00:00.000Z",
    }, null)).toEqual(["user", `${citation.text}\nComment: ${citation.comment} Apply it.`]);
  });
});
