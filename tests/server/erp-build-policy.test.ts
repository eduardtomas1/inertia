import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import {
  ERP_BUILD_INSTRUCTION_LABEL,
  ErpBuildInstructionDeliveries,
  ErpBuildPolicyService,
  erpBuildCommandRefusal,
  erpBuildInstructionText,
} from "../../src/server/erp/erp-build-policy-service";
import { resolveTurnErpBuildInstruction } from "../../src/server/runtime/turns/turn-erp-build-instruction";
import { detectErpWorkspace, ErpWorkspaceDetector } from "../../src/server/erp/erp-workspace-detection";
import {
  ConversationErpBuildPolicyRepository,
  MAX_ERP_BUILD_POLICY_ANCESTORS,
} from "../../src/server/persistence/conversation-erp-build-policy-repository";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-erp-build-policies";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import {
  erpBuildEnforcement,
  isErpBuildControlState,
} from "../../src/shared/erp-build-policy";

const directories: string[] = [];
const stores: RuntimeStore[] = [];

function temporaryDirectory(prefix = "inertia-erp-"): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

function write(root: string, path: string, content: string): void {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content);
}

const ETENDO_BUILD_GRADLE = "plugins {\n  id 'java'\n  id 'com.etendoerp.gradleplugin' version '2.0.0'\n}\n";
const OPENBRAVO_BUILD_XML = "<project name=\"openbravo\" default=\"compile.complete\">\n<target name=\"update.database\"/>\n</project>\n";

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("detectErpWorkspace", () => {
  it("detects an Etendo environment from its Gradle plugin", () => {
    const root = temporaryDirectory();
    write(root, "build.gradle", ETENDO_BUILD_GRADLE);
    expect(detectErpWorkspace(root)).toEqual({ kind: "etendo", markers: ["build.gradle"] });
  });

  it("detects an Openbravo source tree from its Ant build and properties template", () => {
    const root = temporaryDirectory();
    write(root, "build.xml", OPENBRAVO_BUILD_XML);
    write(root, "config/Openbravo.properties.template", "bbdd.rdbms=POSTGRE\n");
    expect(detectErpWorkspace(root)).toEqual({
      kind: "openbravo",
      markers: ["config/Openbravo.properties.template", "build.xml"],
    });
  });

  it("prefers Etendo when an Etendo source tree also carries the Openbravo Ant build", () => {
    const root = temporaryDirectory();
    write(root, "build.xml", OPENBRAVO_BUILD_XML);
    write(root, "build.gradle.kts", "plugins { id(\"com.etendoerp.gradleplugin\") }\n");
    expect(detectErpWorkspace(root)?.kind).toBe("etendo");
  });

  it("uses Gradle files to tell a configured Etendo environment from an Openbravo one", () => {
    const etendo = temporaryDirectory();
    write(etendo, "config/Openbravo.properties", "source.path=/opt/etendo\n");
    write(etendo, "gradlew", "#!/bin/sh\n");
    expect(detectErpWorkspace(etendo)).toEqual({ kind: "etendo", markers: ["config/Openbravo.properties"] });
    const openbravo = temporaryDirectory();
    write(openbravo, "config/Openbravo.properties", "source.path=/opt/openbravo\n");
    expect(detectErpWorkspace(openbravo)?.kind).toBe("openbravo");
  });

  it("detects a module directory from its module descriptor", () => {
    const module = temporaryDirectory();
    write(module, "src-db/database/sourcedata/AD_MODULE.xml", "<?xml version='1.0'?>\n<data><AD_MODULE><JAVAPACKAGE>com.example.module</JAVAPACKAGE></AD_MODULE></data>\n");
    write(module, "build.gradle", "dependencies { implementation 'org.example:lib:1.0' }\n");
    expect(detectErpWorkspace(module)).toEqual({
      kind: "etendo",
      markers: ["src-db/database/sourcedata/AD_MODULE.xml"],
    });
  });

  it("detects an environment's modules folder from a module inside it", () => {
    const environment = temporaryDirectory();
    const modules = join(environment, "modules");
    mkdirSync(join(modules, "notes"), { recursive: true });
    writeFileSync(join(modules, "README.md"), "modules\n");
    write(modules, "com.example.sales/src-db/database/sourcedata/AD_MODULE.xml", "<data><AD_MODULE/></data>\n");
    write(modules, "com.example.sales/build.gradle", "dependencies { }\n");
    expect(detectErpWorkspace(modules)).toEqual({
      kind: "etendo",
      markers: ["com.example.sales/src-db/database/sourcedata/AD_MODULE.xml"],
    });
    const openbravo = join(temporaryDirectory(), "modules_core");
    write(openbravo, "org.example.core/src-db/database/sourcedata/AD_MODULE.xml", "<data><AD_MODULE/></data>\n");
    expect(detectErpWorkspace(openbravo)?.kind).toBe("openbravo");
  });

  it("lists only a modules folder, and never follows a symlinked module out of it", () => {
    const outside = temporaryDirectory("inertia-erp-outside-");
    write(outside, "src-db/database/sourcedata/AD_MODULE.xml", "<data><AD_MODULE/></data>\n");
    const modules = join(temporaryDirectory(), "modules");
    mkdirSync(modules);
    symlinkSync(outside, join(modules, "linked"), "dir");
    expect(detectErpWorkspace(modules)).toBeNull();
    const other = join(temporaryDirectory(), "packages");
    write(other, "com.example.sales/src-db/database/sourcedata/AD_MODULE.xml", "<data><AD_MODULE/></data>\n");
    expect(detectErpWorkspace(other)).toBeNull();
    const below = join(temporaryDirectory(), "src");
    mkdirSync(below);
    expect(detectErpWorkspace(below)).toBeNull();
  });

  it("does not detect ordinary projects or near-miss markers", () => {
    const node = temporaryDirectory();
    write(node, "package.json", "{}\n");
    write(node, "build.gradle", "plugins { id 'java' }\n");
    write(node, "build.xml", "<project name=\"other\"><target name=\"update.database\"/></project>\n");
    write(node, "src-db/database/sourcedata/AD_MODULE.xml", "<data/>\n");
    expect(detectErpWorkspace(node)).toBeNull();
    expect(detectErpWorkspace(join(node, "missing"))).toBeNull();
  });

  it("never follows a symlinked marker or directory out of the workspace", () => {
    const outside = temporaryDirectory("inertia-erp-outside-");
    write(outside, "config/Openbravo.properties", "x=1\n");
    write(outside, "build.gradle", ETENDO_BUILD_GRADLE);
    const root = temporaryDirectory();
    symlinkSync(join(outside, "config"), join(root, "config"), "dir");
    symlinkSync(join(outside, "build.gradle"), join(root, "build.gradle"));
    expect(detectErpWorkspace(root)).toBeNull();
  });

  it("ignores marker files over the size bound", () => {
    const root = temporaryDirectory();
    write(root, "build.gradle", `${"//".repeat(600 * 1024)}\n${ETENDO_BUILD_GRADLE}`);
    expect(detectErpWorkspace(root)).toBeNull();
  });

  it("caches detections briefly and re-reads on request", () => {
    let now = 0;
    let calls = 0;
    const detector = new ErpWorkspaceDetector(() => {
      calls += 1;
      return { kind: "etendo", markers: [] };
    }, () => now);
    detector.detectAt("/a");
    detector.detectAt("/a");
    expect(calls).toBe(1);
    detector.detectAt("/a", { fresh: true });
    expect(calls).toBe(2);
    now = 30_000;
    detector.detectAt("/a");
    expect(calls).toBe(3);
  });
});

describe("ErpBuildPolicyService", () => {
  function setup(markers: (root: string) => void = (root) => write(root, "build.gradle", ETENDO_BUILD_GRADLE)) {
    const workspace = temporaryDirectory();
    markers(workspace);
    const databasePath = join(temporaryDirectory("inertia-erp-db-"), "runtime.sqlite");
    const store = new RuntimeStore(databasePath, workspace);
    stores.push(store);
    const project = store.createProject("ERP", workspace);
    const conversation = store.createConversation(project.id, "ERP chat");
    let time = Date.parse("2026-12-10T10:00:00.000Z");
    const service = new ErpBuildPolicyService(store, { now: () => new Date(time += 1_000) });
    return { store, project, conversation, service, databasePath, workspace };
  }

  it("defaults an ERP chat to telling the user what to run", () => {
    const { conversation, service } = setup();
    const state = service.state(conversation.id);
    expect(state).toEqual({
      conversationId: conversation.id,
      workspace: "etendo",
      policy: "user-runs",
      source: "default",
      applies: true,
    });
    expect(isErpBuildControlState(state)).toBe(true);
    expect(service.guardActive(conversation.id)).toBe(true);
    expect(service.refusal(conversation.id, "./gradlew smartbuild")).toContain("smartbuild");
    expect(service.refusal(conversation.id, "./gradlew test")).toBeNull();
  });

  it("persists a chat's choice and lets subagents inherit it", () => {
    const { store, project, conversation, service } = setup();
    expect(service.set(conversation.id, "agent-runs")).toMatchObject({ policy: "agent-runs", source: "conversation" });
    expect(service.guardActive(conversation.id)).toBe(false);
    const child = store.createConversation(project.id, "Subagent", {
      lineage: { parentConversationId: conversation.id, relationshipToParent: "subagent" },
    });
    expect(service.state(child.id)).toMatchObject({ policy: "agent-runs", source: "parent" });
    service.set(child.id, "user-runs");
    expect(service.state(child.id)).toMatchObject({ policy: "user-runs", source: "conversation" });
    expect(service.state(conversation.id)).toMatchObject({ policy: "agent-runs", source: "conversation" });
  });

  it("keeps the choice after a restart and removes it with the chat", () => {
    const { store, conversation, service, databasePath, workspace } = setup();
    service.set(conversation.id, "agent-runs");
    store.close();
    stores.splice(stores.indexOf(store), 1);
    const reopened = new RuntimeStore(databasePath, workspace);
    stores.push(reopened);
    expect(new ErpBuildPolicyService(reopened).state(conversation.id).policy).toBe("agent-runs");
    reopened.deleteConversation(conversation.id);
    reopened.close();
    stores.splice(stores.indexOf(reopened), 1);
    const raw = new Database(databasePath, { readonly: true });
    try {
      expect(raw.prepare("SELECT COUNT(*) FROM conversation_erp_build_policies").pluck().get()).toBe(0);
    } finally {
      raw.close();
    }
  });

  it("copies an explicit choice to a fork without overwriting the fork's own", () => {
    const { store, project, conversation } = setup();
    const other = store.createConversation(project.id, "Fork");
    store.erpBuildPolicies.copy(conversation.id, other.id, "2026-12-10T10:00:00.000Z");
    expect(store.erpBuildPolicies.resolve(other.id)).toEqual({ policy: "user-runs", source: "default" });
    store.erpBuildPolicies.set(conversation.id, "agent-runs", "2026-12-10T10:00:01.000Z");
    store.erpBuildPolicies.copy(conversation.id, other.id, "2026-12-10T10:00:02.000Z");
    expect(store.erpBuildPolicies.resolve(other.id)).toEqual({ policy: "agent-runs", source: "conversation" });
    store.erpBuildPolicies.set(other.id, "user-runs", "2026-12-10T10:00:03.000Z");
    store.erpBuildPolicies.copy(conversation.id, other.id, "2026-12-10T10:00:04.000Z");
    expect(store.erpBuildPolicies.resolve(other.id).policy).toBe("user-runs");
  });

  it("rejects an invalid policy before it reaches the database", () => {
    const { conversation, service } = setup();
    expect(() => service.set(conversation.id, "sometimes" as never)).toThrow("invalid");
  });

  it("does not apply to ordinary workspaces unless someone chose a policy", () => {
    const { conversation, service } = setup(() => undefined);
    expect(service.state(conversation.id)).toMatchObject({ workspace: null, applies: false, source: "default" });
    expect(service.refusal(conversation.id, "ant smartbuild")).toBeNull();
    service.set(conversation.id, "user-runs");
    expect(service.state(conversation.id)).toMatchObject({ workspace: null, applies: true });
    expect(service.refusal(conversation.id, "ant smartbuild")).not.toBeNull();
  });

});

describe("PersistConversationErpBuildPolicies migration (137)", () => {
  function databaseAt136(): Database.Database {
    const path = join(temporaryDirectory("inertia-erp-migration-"), "runtime.sqlite");
    copyFileSync(resolve("tests/fixtures/database/v0.0.6.sqlite"), path);
    const database = new Database(path);
    database.pragma("foreign_keys = ON");
    migrateRuntimeDatabase(database, CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION - 1);
    return database;
  }

  it("upgrades an older database, keeps its chats on the default, and enforces the table's constraints", () => {
    expect(CURRENT_DATABASE_SCHEMA_VERSION).toBeGreaterThanOrEqual(CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION);
    const database = databaseAt136();
    try {
      const tableExists = () => database
        .prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'conversation_erp_build_policies'")
        .pluck().get();
      expect(tableExists()).toBe(0);
      migrateRuntimeDatabase(database, CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION);
      expect(tableExists()).toBe(1);
      const conversationId = (database.prepare("SELECT id FROM conversations ORDER BY rowid LIMIT 1").pluck().get()) as string;
      const repository = new ConversationErpBuildPolicyRepository(() => database);
      expect(repository.resolve(conversationId)).toEqual({ policy: "user-runs", source: "default" });
      const insert = database.prepare(
        "INSERT INTO conversation_erp_build_policies (conversation_id, policy, updated_at) VALUES (?, ?, ?)",
      );
      expect(() => insert.run(conversationId, "sometimes", "2026-12-10T10:00:00.000Z")).toThrow(/CHECK/u);
      expect(() => insert.run("no-such-chat", "user-runs", "2026-12-10T10:00:00.000Z")).toThrow(/FOREIGN KEY/u);
      expect(() => insert.run(conversationId, "user-runs", "")).toThrow(/CHECK/u);
      repository.set(conversationId, "agent-runs", "2026-12-10T10:00:00.000Z");
      expect(repository.resolve(conversationId)).toEqual({ policy: "agent-runs", source: "conversation" });
      expect(() => repository.set(conversationId, "sometimes" as never, "2026-12-10T10:00:00.000Z")).toThrow("invalid");
    } finally {
      database.close();
    }
  });

  it("stops at a bounded depth when corrupted lineage forms a cycle", () => {
    const database = databaseAt136();
    try {
      migrateRuntimeDatabase(database, CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION);
      const columns = (database.pragma('table_info("conversations")') as { name: string }[])
        .map(({ name }) => name)
        .filter((name) => !["id", "parent_conversation_id", "relationship_to_parent"].includes(name))
        .map((name) => `"${name}"`).join(", ");
      const template = database.prepare("SELECT id FROM conversations ORDER BY rowid LIMIT 1").pluck().get() as string;
      const ids = Array.from({ length: MAX_ERP_BUILD_POLICY_ANCESTORS + 3 }, (_, index) => `chain-${index}`);
      // Lineage is immutable once written, so the corrupted cycle is inserted
      // directly with foreign keys off.
      database.pragma("foreign_keys = OFF");
      for (const [index, id] of ids.entries()) {
        database.prepare(`
          INSERT INTO conversations (id, parent_conversation_id, relationship_to_parent, ${columns})
          SELECT ?, ?, 'subagent', ${columns} FROM conversations WHERE id = ?
        `).run(id, ids[(index + 1) % ids.length], template);
      }
      database.pragma("foreign_keys = ON");
      const repository = new ConversationErpBuildPolicyRepository(() => database);
      // The policy sits on the last chat in the cycle, beyond the bound from chain-0.
      repository.set(ids.at(-1)!, "agent-runs", "2026-12-10T10:00:00.000Z");
      expect(repository.resolve(ids[0]!)).toEqual({ policy: "user-runs", source: "default" });
      expect(repository.resolve(ids.at(-2)!)).toEqual({ policy: "agent-runs", source: "parent" });
    } finally {
      database.close();
    }
  });
});

describe("ERP build instructions", () => {
  it("names the environment's own commands and supersedes the other policy", () => {
    expect(erpBuildInstructionText("user-runs", "etendo")).toContain("./gradlew update.database");
    expect(erpBuildInstructionText("user-runs", "openbravo")).toContain("ant compile.complete.deploy");
    expect(erpBuildInstructionText("user-runs", "openbravo")).toContain("`ant core.lib`, `ant wad.lib`, `ant trl.lib`");
    expect(erpBuildInstructionText("user-runs", "etendo")).toContain("tell the user exactly which command to run");
    expect(erpBuildInstructionText("agent-runs", "openbravo")).toContain("no longer applies");
    expect(erpBuildInstructionText("user-runs", null)).toContain("ant update.database");
    expect(ERP_BUILD_INSTRUCTION_LABEL).toMatch(/^[a-z-]+$/u);
  });

  it("tells a refused agent not to work around the refusal", () => {
    const text = erpBuildCommandRefusal({ tool: "gradle", tasks: ["update.database"] });
    expect(text).toContain("update.database");
    expect(text).toContain("Do not retry it or work around this");
    expect(erpBuildCommandRefusal({ tool: "ant", tasks: [], uninspected: true })).toContain("an ERP build action");
  });

  it("sends the instruction again only when the session may not know the current policy", () => {
    const deliveries = new ErpBuildInstructionDeliveries(2);
    const base = { conversationId: "c1", policy: "user-runs" as const, latestTurnId: "t1", sessionHeldLatestTurn: true };
    expect(deliveries.due(base)).toBe(true);
    deliveries.record("c1", "t1", "user-runs");
    expect(deliveries.due(base)).toBe(false);
    expect(deliveries.due({ ...base, sessionHeldLatestTurn: false })).toBe(true);
    expect(deliveries.due({ ...base, policy: "agent-runs" })).toBe(true);
    expect(deliveries.due({ ...base, latestTurnId: "t2" })).toBe(true);
    expect(deliveries.due({ ...base, latestTurnId: null })).toBe(true);
    // Flipping back after a turn on the other policy is sent again.
    deliveries.record("c1", "t2", "agent-runs");
    expect(deliveries.due({ ...base, latestTurnId: "t2" })).toBe(true);
    deliveries.record("c2", "x", "user-runs");
    deliveries.record("c3", "y", "user-runs");
    expect(deliveries.due({ ...base, latestTurnId: "t2", policy: "agent-runs" })).toBe(true);
  });
});

describe("erpBuildEnforcement", () => {
  it.each([
    ["claude-agent-sdk", "full", "build", "blocked"],
    ["claude-agent-sdk", "supervised", "plan", "blocked"],
    ["cursor-acp", "full", "build", "blocked"],
    ["kimi-acp", "full", "build", "blocked"],
    ["grok-acp", "full", "build", "instruction-only"],
    ["grok-acp", "full", "plan", "blocked"],
    ["grok-acp", "auto-edit", "build", "blocked"],
    ["antigravity-acp", "full", "build", "instruction-only"],
    ["antigravity-acp", "supervised", "build", "blocked"],
    ["codex-app-server", "full", "build", "instruction-only"],
    ["codex-app-server", "auto-edit", "build", "blocked"],
    ["opencode-sdk", "full", "build", "instruction-only"],
    ["opencode-sdk", "supervised", "build", "blocked"],
    ["cursor-sdk", "full", "build", "instruction-only"],
    ["cursor-sdk", "auto-edit", "build", "no-shell"],
    ["pi-rpc", "supervised", "build", "instruction-only"],
    ["unknown", "supervised", "build", "instruction-only"],
  ] as const)("%s with %s access in %s mode is %s", (harness, access, mode, expected) => {
    expect(erpBuildEnforcement(harness, access, mode)).toBe(expected);
  });
});

describe("resolveTurnErpBuildInstruction", () => {
  const userRuns = {
    conversationId: "c1", workspace: "etendo" as const, policy: "user-runs" as const, source: "default" as const, applies: true,
  };
  const base = {
    hooks: { erpBuildPolicyForTurn: () => userRuns },
    deliveries: undefined,
    conversationId: "c1",
    watcherTurn: false,
    instructionAllowed: true,
    latestTurnId: "t1",
    sessionHeldLatestTurn: () => true,
  };

  it("guards and instructs an ordinary turn, and only guards a goal start or provider command", () => {
    const ordinary = resolveTurnErpBuildInstruction(base);
    expect(ordinary.due.map(({ label }) => label)).toEqual([ERP_BUILD_INSTRUCTION_LABEL]);
    expect(ordinary.freshSession).toEqual([]);
    expect(ordinary.providerInput).toEqual({ erpBuildGuard: true });
    const command = resolveTurnErpBuildInstruction({ ...base, instructionAllowed: false });
    expect(command.due).toEqual([]);
    expect(command.freshSession).toEqual([]);
    expect(command.providerInput).toEqual({ erpBuildGuard: true });
  });

  it("keeps a delivered policy for a fresh session only and records what was sent", () => {
    const deliveries = new ErpBuildInstructionDeliveries();
    deliveries.record("c1", "t1", "user-runs");
    const held = resolveTurnErpBuildInstruction({ ...base, deliveries });
    expect(held.due).toEqual([]);
    expect(held.freshSession).toHaveLength(1);
    const agentRuns = resolveTurnErpBuildInstruction({
      ...base, deliveries, hooks: { erpBuildPolicyForTurn: () => ({ ...userRuns, policy: "agent-runs" as const }) },
    });
    expect(agentRuns.due).toHaveLength(1);
    expect(agentRuns.providerInput).toEqual({});
    agentRuns.record("t2");
    expect(deliveries.due({ conversationId: "c1", policy: "agent-runs", latestTurnId: "t2", sessionHeldLatestTurn: true })).toBe(false);
  });

  it("does not read the session ledger unless an ERP instruction could be sent", () => {
    for (const input of [
      { ...base, hooks: { erpBuildPolicyForTurn: () => null } },
      { ...base, hooks: {} },
      { ...base, watcherTurn: true },
      { ...base, instructionAllowed: false },
      { ...base, latestTurnId: null, deliveries: new ErpBuildInstructionDeliveries() },
    ]) {
      const sessionHeldLatestTurn = vi.fn(() => true);
      resolveTurnErpBuildInstruction({ ...input, sessionHeldLatestTurn });
      expect(sessionHeldLatestTurn).not.toHaveBeenCalled();
    }
  });

  it("carries nothing for watcher turns, unrelated chats or a failing read", () => {
    for (const input of [
      { ...base, watcherTurn: true },
      { ...base, hooks: { erpBuildPolicyForTurn: () => ({ ...userRuns, workspace: null, applies: false }) } },
      { ...base, hooks: { erpBuildPolicyForTurn: () => null } },
      { ...base, hooks: {} },
      { ...base, hooks: { erpBuildPolicyForTurn: () => { throw new Error("unavailable"); } } },
    ]) {
      const result = resolveTurnErpBuildInstruction(input);
      expect(result).toMatchObject({ due: [], freshSession: [], providerInput: {} });
    }
  });
});
