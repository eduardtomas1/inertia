import { describe, expect, it, vi } from "vitest";

import { groupContextIdentity, groupContextText } from "../../src/shared/conversation-group-context";
import type { GroupContext, GroupContextSelection } from "../../src/shared/conversation-group-context-schemas";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

const members = ["Morgan", "Sam", "Riley", "Unselected"].map((owner, index) => ({
  ...groupContextIdentity({
    id: "private-chat-" + index,
    projectId: "private-project-" + index,
    providerId: "codex",
    modelSelection: providerNativeModelSelection({ providerId: "codex" }),
  }),
  owner, branch: "private/branch", pullRequestUrl: "",
}));
const context: GroupContext = {
  kind: "conversation.group.context", group: { id: "group", name: "Private group" },
  revision: "a".repeat(64), brief: "Private brief", decisions: "Private decisions", members,
};
const selection: GroupContextSelection = {
  brief: false, decisions: false,
  members: members.slice(0, 3).reverse().map(({ conversationId, projectId }) => ({
    conversationId, projectId, fields: ["owner" as const],
  })),
};
const names = new Map(members.map(({ conversationId }, index) => [conversationId, [" Plan ", "Design", "Plan", "Design"][index]]));

describe("Group draft formatting", () => {
  it("numbers only repeated explicit titles in roster order without reading any unselected title", () => {
    const titleFor = vi.fn((id: string) => names.get(id));
    expect(groupContextText(context, { ...selection, includeTitles: true }, titleFor)).toBe([
      "Group notes (for reference)",
      "Chat 1 · Plan\nOwner · Morgan",
      "Chat · Design\nOwner · Sam",
      "Chat 2 · Plan\nOwner · Riley",
    ].join("\n\n"));
    expect(titleFor.mock.calls).toEqual(members.slice(0, 3).map(({ conversationId }) => [conversationId]));
  });

  it("keeps titles private by default and avoids inferring duplicates from other chats", () => {
    const titleFor = vi.fn((id: string) => names.get(id));
    expect(groupContextText(context, selection, titleFor)).toBe([
      "Group notes (for reference)",
      "Chat 1\nOwner · Morgan",
      "Chat 2\nOwner · Sam",
      "Chat 3\nOwner · Riley",
    ].join("\n\n"));
    expect(titleFor).not.toHaveBeenCalled();
    const single = { ...selection, members: [selection.members[0]!] };
    expect(groupContextText(context, single, titleFor)).toBe("Group notes (for reference)\n\nOwner · Riley");
    expect(titleFor).not.toHaveBeenCalled();
    expect(groupContextText(context, { ...single, includeTitles: true }, titleFor))
      .toBe("Group notes (for reference)\n\nChat · Plan\nOwner · Riley");
  });

  it("refuses missing, unsafe and unbound title requests", () => {
    const titled = { ...selection, includeTitles: true };
    expect(groupContextText(context, titled)).toBeNull();
    expect(groupContextText(context, titled, () => "   ")).toBeNull();
    expect(groupContextText(context, titled, () => "Hidden\u202econtrol")).toBeNull();
    expect(groupContextText(context, { ...titled, brief: true, members: [] }, () => "Private")).toBeNull();
  });
});
