import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";

import { RuntimeStore } from "../../../src/server/database";
import {
  activity,
  at,
  beginTurn,
  HOUR,
  MINUTE,
  SECOND,
  settleTurn,
  type VisualChat,
} from "./visual-evidence-fixture";

export const STRUCTURE_TITLES = {
  longTitle: "Reconcile the invoice export schema with the billing contract, the analytics loaders and the archived CSV jobs",
  parent: "Split the billing service test suite",
  child: "Sort the integration tests by runtime",
  stopped: "Backfill the invoice currency codes",
  settled: "Retire the legacy sitemap",
  snoozed: "Review the CDN cache rules",
  secondRunning: "Draft the v2 changelog",
} as const;

export type StructureChat = keyof typeof STRUCTURE_TITLES;

const SNOOZED_UNTIL = "2031-01-01T09:00:00.000Z";

export interface StructureHistory {
  conversations: Partial<Record<StructureChat, string>>;
  projects: { inertia: string; billing: string; docs: string };
}

interface StructureSeedInput {
  testDirectory: string;
  workspaceDirectory: string;
  conversations: Record<VisualChat, string>;
}

function openStore(input: StructureSeedInput): RuntimeStore {
  return new RuntimeStore(join(input.testDirectory, "data", "inertia.sqlite"), input.workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
}

function pinTimes(testDirectory: string, entries: ReadonlyArray<readonly [string, number]>): void {
  const database = new Database(join(testDirectory, "data", "inertia.sqlite"));
  try {
    const update = database.prepare("UPDATE conversations SET created_at = ?, updated_at = ?, last_viewed_at = ? WHERE id = ?");
    database.transaction(() => {
      for (const [id, offset] of entries) update.run(at(offset + 10 * MINUTE), at(offset), at(offset), id);
    })();
  } finally {
    database.close();
  }
}

function finishedAnswerMessageId(testDirectory: string): string | null {
  const database = new Database(join(testDirectory, "data", "inertia.sqlite"), { readonly: true });
  try {
    const row = database.prepare("SELECT terminal_assistant_message_id AS id FROM agent_turns WHERE id = ?")
      .get("visual-finished") as { id: string | null } | undefined;
    return row?.id ?? null;
  } finally {
    database.close();
  }
}

export function seedStructureHistory(input: StructureSeedInput): StructureHistory {
  const savedMessageId = finishedAnswerMessageId(input.testDirectory);
  const store = openStore(input);
  const conversations: Partial<Record<StructureChat, string>> = {};
  let projects!: StructureHistory["projects"];
  try {
    const listed = store.shellSnapshot().projects;
    const projectId = (name: string) => listed.find((project) => project.name === name)!.id;
    projects = { inertia: projectId("Inertia"), billing: projectId("billing-service"), docs: projectId("docs-site") };
    const create = (chat: StructureChat, projectKey: keyof StructureHistory["projects"]) => {
      conversations[chat] = store.createConversation(projects[projectKey], STRUCTURE_TITLES[chat], {
        providerId: "codex",
        activate: false,
      }).id;
      return conversations[chat];
    };

    const longTitle = create("longTitle", "inertia");
    const longTurn = beginTurn(store, {
      id: "structure-long-title",
      conversationId: longTitle,
      prompt: "Line up the export schema with every consumer before we change the billing contract.",
      requestedAt: 40 * MINUTE,
    });
    activity(store, longTitle, longTurn.turn, 40 * MINUTE - 6 * SECOND, "command", "rg -n \"InvoiceExport\" src analytics jobs");
    settleTurn(store, longTitle, longTurn, "All four consumers read the same five fields. Only the archived CSV job still expects `amount` as a float, so it needs a conversion step before the contract changes.", 50 * SECOND);

    const parent = create("parent", "billing");
    const parentTurn = beginTurn(store, {
      id: "structure-parent",
      conversationId: parent,
      prompt: "Split the billing service test suite so the slow integration tests run on their own.",
      requestedAt: 15 * MINUTE,
    });
    activity(store, parent, parentTurn.turn, 15 * MINUTE - 5 * SECOND, "tool", "Read tests/integration/README.md");
    settleTurn(store, parent, parentTurn, "I moved the unit tests into their own job and handed the integration tests to a helper that is sorting them by runtime. I will pick the split point once it reports back.", 70 * SECOND);

    const stopped = create("stopped", "billing");
    const stoppedTurn = beginTurn(store, {
      id: "structure-stopped",
      conversationId: stopped,
      prompt: "Backfill the missing currency codes on old invoices from the customer billing country.",
      requestedAt: 18 * MINUTE,
    });
    activity(store, stopped, stoppedTurn.turn, 18 * MINUTE - 4 * SECOND, "tool", "Read migrations/0042_invoice_schema.sql");
    activity(store, stopped, stoppedTurn.turn, 18 * MINUTE - 9 * SECOND, "command", "npm run invoices:backfill -- --field currency --dry-run");
    activity(store, stopped, stoppedTurn.turn, 18 * MINUTE - 31 * SECOND, "command", "npm run invoices:backfill -- --field currency");
    const stoppedAt = at(stoppedTurn.startedAt - 64 * SECOND);
    const partial = store.createMessage(stopped,
      "I had backfilled 1,204 of 3,880 invoices when you stopped me. The rest still have no currency code, and nothing else changed.",
      "assistant", [], stoppedTurn.turn.id, stoppedAt);
    store.updateAgentTurnLifecycle(stoppedTurn.turn.id, {
      status: "cancelled",
      completedAt: stoppedAt,
      updatedAt: stoppedAt,
      terminalAssistantMessageId: partial.id,
      terminalReason: "user-cancelled",
    });
    store.updateConversation(stopped, { status: "idle" });

    const settled = create("settled", "docs");
    const settledTurn = beginTurn(store, {
      id: "structure-settled",
      conversationId: settled,
      prompt: "Remove the legacy sitemap and redirect its URL to the generated one.",
      requestedAt: 5 * HOUR,
    });
    settleTurn(store, settled, settledTurn, "The legacy sitemap is gone and `/sitemap-old.xml` now redirects to `/sitemap.xml`.", 40 * SECOND);
    store.settleConversation(settled, true);

    const snoozed = create("snoozed", "docs");
    const snoozedTurn = beginTurn(store, {
      id: "structure-snoozed",
      conversationId: snoozed,
      prompt: "Check which cache rules still apply once the docs move to the new host.",
      requestedAt: 7 * HOUR,
    });
    settleTurn(store, snoozed, snoozedTurn, "Three of the five rules still apply. The two for `/legacy/*` can go once the redirects ship.", 35 * SECOND);
    store.updateConversation(snoozed, { snoozedUntil: SNOOZED_UNTIL });

    if (savedMessageId) {
      store.library.saveAnswer({
        conversationId: input.conversations.finished,
        turnId: "visual-finished",
        messageId: savedMessageId,
        categoryId: null,
        title: "Invoice export record layout",
      });
    }
  } finally {
    store.close();
  }
  pinTimes(input.testDirectory, [
    [conversations.longTitle!, 40 * MINUTE - 52 * SECOND],
    [conversations.parent!, 15 * MINUTE - 72 * SECOND],
    [conversations.stopped!, 18 * MINUTE - 66 * SECOND],
    [conversations.settled!, 5 * HOUR - 42 * SECOND],
    [conversations.snoozed!, 7 * HOUR - 37 * SECOND],
  ]);
  return { conversations, projects };
}

export function seedStructureLive(input: StructureSeedInput, history: StructureHistory): void {
  const store = openStore(input);
  try {
    const second = store.createConversation(history.projects.docs, STRUCTURE_TITLES.secondRunning, {
      providerId: "codex",
      activate: false,
    }).id;
    history.conversations.secondRunning = second;
    const secondTurn = beginTurn(store, {
      id: "structure-second-running",
      conversationId: second,
      prompt: "Draft the v2 changelog from the merged pull requests since the last tag.",
      requestedAt: MINUTE + 40 * SECOND,
    });
    activity(store, second, secondTurn.turn, MINUTE + 34 * SECOND, "command", "git log --merges v1.9.0..HEAD --oneline");
    activity(store, second, secondTurn.turn, MINUTE + 20 * SECOND, "file", "Editing CHANGELOG.md", "running");
    store.updateConversation(second, { status: "running" });

    const child = store.createConversation(history.projects.billing, STRUCTURE_TITLES.child, {
      providerId: "codex",
      activate: false,
      lineage: { parentConversationId: history.conversations.parent!, relationshipToParent: "subagent" },
    }).id;
    history.conversations.child = child;
    const childTurn = beginTurn(store, {
      id: "structure-child",
      conversationId: child,
      prompt: "Time every integration test and list them slowest first.",
      requestedAt: 13 * MINUTE,
    });
    activity(store, child, childTurn.turn, 13 * MINUTE - 8 * SECOND, "command", "npx vitest run tests/integration --reporter=json", "running");
    store.updateConversation(child, { status: "running" });
    store.selectConversation(input.conversations.finished);
  } finally {
    store.close();
  }
  pinTimes(input.testDirectory, [
    [history.conversations.secondRunning!, MINUTE + 40 * SECOND],
    [history.conversations.child!, 13 * MINUTE],
  ]);
}

export async function prepareFakeEditors(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-visual-editors-"));
  for (const command of ["code", "codium"]) {
    const path = join(directory, command);
    await writeFile(path, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(path, 0o755);
  }
  return directory;
}
