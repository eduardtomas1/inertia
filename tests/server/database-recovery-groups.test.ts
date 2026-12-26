import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ConversationAttachmentStore } from "../../src/node/conversation-attachment-store";
import { RuntimeStore } from "../../src/server/database";
import { parseDatabaseRecoveryExport } from "../../src/server/persistence/database-export";
import { RecoveryTarWriter, streamRecoveryTarEntries } from "../../src/server/persistence/recovery-tar";
import { MAX_PROJECT_PROFILES } from "../../src/shared/project-profiles";

const directories: string[] = [];
const stores: RuntimeStore[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "inertia-recovery-groups-"));
  directories.push(directory);
  return directory;
}

function openStore(directory = temporaryDirectory()): RuntimeStore {
  const store = new RuntimeStore(join(directory, "inertia.sqlite"), directory, { recoverInterruptedRuns: false });
  stores.push(store);
  return store;
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function group(store: RuntimeStore, id: string, name: string, conversationIds: readonly string[]): void {
  for (const conversationId of conversationIds) {
    store.conversationGroups.set({ conversationId, group: { id, name } });
  }
}

function groupsOf(store: RuntimeStore): Record<string, string[]> {
  const rows = store.shellSnapshot().conversations
    .flatMap(({ title, group: membership }) => membership ? [{ title, ...membership }] : [])
    .sort((left, right) => left.order - right.order);
  const byId = new Map<string, { name: string; titles: string[] }>();
  for (const { id, name, title } of rows) {
    const entry = byId.get(id) ?? { name, titles: [] };
    expect(entry.name).toBe(name);
    entry.titles.push(title);
    byId.set(id, entry);
  }
  return Object.fromEntries([...byId.values()].map(({ name, titles }) => [name, titles]));
}

function profilesOf(store: RuntimeStore) {
  const { projects, projectProfiles = [] } = store.shellSnapshot();
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  return projectProfiles.map(({ name, color, position, projectIds }) => ({
    name,
    color,
    position,
    projects: projectIds.map((id) => names.get(id)),
  }));
}

function filledStore(directory = temporaryDirectory()): RuntimeStore {
  const store = openStore(directory);
  const [site, api, notes] = ["Site", "API", "Notes"].map((name) => store.createProject(name, temporaryDirectory()));
  const chat = (projectId: string, title: string): string => store.createConversation(projectId, title).id;
  const [design, copy, endpoint, tests] = [
    chat(site!.id, "Design"),
    chat(site!.id, "Copy"),
    chat(api!.id, "Endpoint"),
    chat(api!.id, "Tests"),
  ];
  chat(notes!.id, "Alone");
  group(store, "launch", "Launch", [endpoint!, design!, copy!]);
  group(store, "quality", "Quality", [tests!]);
  store.projectProfiles.create(randomUUID(), { name: "Work", color: "green", projectIds: [api!.id, site!.id] });
  store.projectProfiles.create(randomUUID(), { name: "Home", color: "blue", projectIds: [notes!.id] });
  store.projectProfiles.create(randomUUID(), { name: "Empty", color: "pink", projectIds: [] });
  return store;
}

const FILLED_GROUPS = { Launch: ["Endpoint", "Design", "Copy"], Quality: ["Tests"] };
const FILLED_PROFILES = [
  { name: "Work", color: "green", position: 0, projects: ["API", "Site"] },
  { name: "Home", color: "blue", position: 1, projects: ["Notes"] },
  { name: "Empty", color: "pink", position: 2, projects: [] },
];

type Archive = {
  version: number;
  projects: Array<{ name: string; conversations: Array<Record<string, unknown>> }>;
  profiles?: Array<Record<string, unknown>>;
};

function withoutGroupsAndProfiles(archive: Archive, version: number): Archive {
  const { profiles: _profiles, ...rest } = archive;
  return {
    ...rest,
    version,
    projects: archive.projects.map((project) => ({
      ...project,
      conversations: project.conversations.map(({ group: _group, ...conversation }) => conversation),
    })),
  };
}

async function bundledStore(): Promise<RuntimeStore> {
  const directory = temporaryDirectory();
  const store = filledStore(directory);
  const attachments = await ConversationAttachmentStore.open(directory);
  const bytes = Buffer.from("notes\n", "utf8");
  const id = randomUUID();
  const retentionId = randomUUID();
  const retained = await attachments.retain([{
    attachment: { id, name: "notes.txt", path: id, mimeType: "text/plain", size: bytes.byteLength },
    bytes,
  }], undefined, retentionId);
  attachments.acceptRetention(retentionId);
  const conversation = store.shellSnapshot().conversations.find(({ title }) => title === "Design")!;
  store.createMessage(conversation.id, "Read this", "user", retained);
  await attachments.close();
  return store;
}

async function bundleEntries(path: string): Promise<Map<string, Buffer>> {
  const entries = new Map<string, Buffer>();
  const bound = 16 * 1024 * 1024;
  await streamRecoveryTarEntries(
    path,
    { maxArchiveBytes: bound, maxEntries: 20, maxEntryBytes: bound, maxTotalPayloadBytes: bound },
    async (entry) => {
      const pieces: Buffer[] = [];
      for await (const chunk of entry.chunks()) pieces.push(chunk);
      entries.set(entry.name, Buffer.concat(pieces));
    },
  );
  return entries;
}

describe("recovering groups and profiles", () => {
  it("brings back every group with its order and every profile with its projects", async () => {
    const serialized = filledStore().exportRecoveryData();
    const destination = openStore();
    await expect(destination.importRecoveryData(serialized, temporaryDirectory())).resolves.toEqual({
      projects: 3,
      conversations: 5,
      messages: 0,
      alreadyImported: false,
    });
    expect(groupsOf(destination)).toEqual(FILLED_GROUPS);
    expect(profilesOf(destination)).toEqual(FILLED_PROFILES);
    const again = parseDatabaseRecoveryExport(destination.exportRecoveryData());
    expect(again.profiles.map(({ name, projects }) => [name, projects.map((index) => again.projects[index]!.name)]))
      .toEqual([["Work", ["API", "Site"]], ["Home", ["Notes"]], ["Empty", []]]);
  });

  it("adds to what is already there without touching it, and does nothing the second time", async () => {
    const source = filledStore();
    const serialized = source.exportRecoveryData();
    const root = temporaryDirectory();
    const before = source.shellSnapshot();
    const known = new Set(before.conversations.map(({ id }) => id));
    await source.importRecoveryData(serialized, root);
    const after = source.shellSnapshot();
    expect(after.conversations.filter(({ id }) => known.has(id)).map(({ id, group: membership }) => [id, membership]))
      .toEqual(expect.arrayContaining(before.conversations.map(({ id, group: membership }) => [id, membership])));
    const added = after.conversations.filter(({ id }) => !known.has(id)).flatMap((chat) => chat.group ? [chat.group.id] : []);
    expect(added).toHaveLength(4);
    expect(new Set(added).size).toBe(2);
    expect(added).not.toContain("launch");
    expect(added).not.toContain("quality");
    expect(after.projectProfiles!.slice(0, 3)).toEqual(before.projectProfiles);
    expect(profilesOf(source).slice(3)).toEqual(FILLED_PROFILES.map((profile) => ({ ...profile, position: profile.position + 3 })));
    await expect(source.importRecoveryData(serialized, root)).resolves.toMatchObject({ alreadyImported: true });
    expect(source.shellSnapshot().projectProfiles).toHaveLength(6);
  });

  it("imports the chats and says how many profiles were left out when there is no room", async () => {
    const serialized = filledStore().exportRecoveryData();
    const destination = openStore();
    for (let index = 0; index < MAX_PROJECT_PROFILES - 1; index += 1) {
      destination.projectProfiles.create(randomUUID(), { name: `Mine ${index}`, color: "blue", projectIds: [] });
    }
    await expect(destination.importRecoveryData(serialized, temporaryDirectory()))
      .resolves.toMatchObject({ conversations: 5, skippedProfiles: 2 });
    expect(groupsOf(destination)).toEqual(FILLED_GROUPS);
    expect(profilesOf(destination).at(-1)).toMatchObject({ name: "Work", projects: ["API", "Site"] });
    expect(destination.shellSnapshot().projectProfiles).toHaveLength(MAX_PROJECT_PROFILES);
  });

  it("keeps one name for a group whose members disagree about it", async () => {
    const archive = JSON.parse(filledStore().exportRecoveryData()) as Archive;
    const members = archive.projects.flatMap(({ conversations }) => conversations)
      .filter((chat) => (chat.group as { id: string } | undefined)?.id === "launch");
    members.forEach((chat, index) => { chat.group = { id: "launch", name: `Name ${index}`, order: index }; });
    const destination = openStore();
    await destination.importRecoveryData(JSON.stringify(archive), temporaryDirectory());
    expect(groupsOf(destination)).toEqual({ "Name 0": members.map(({ title }) => title), Quality: ["Tests"] });
  });

  it("puts a profile's project once when two of its folders become the same one here", async () => {
    const archive = JSON.parse(filledStore().exportRecoveryData()) as Archive;
    archive.projects = archive.projects.map((project) => ({ ...project, workspaceKind: "scratch" }));
    archive.profiles = [{ name: "Loose", color: "blue", projects: [0, 1, 2] }];
    const destination = openStore();
    await destination.importRecoveryData(JSON.stringify(archive), temporaryDirectory());
    expect(profilesOf(destination)).toEqual([{ name: "Loose", color: "blue", position: 0, projects: ["No project"] }]);
  });

  it.each<[string, (archive: Archive) => void]>([
    ["a group id with other characters", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "../x", name: "A", order: 1 }; }],
    ["a blank group name", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "a", name: "  ", order: 1 }; }],
    ["a group name on two lines", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "a", name: "A\nB", order: 1 }; }],
    ["a group name that is too long", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "a", name: "x".repeat(81), order: 1 }; }],
    ["a group without a place", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "a", name: "A" }; }],
    ["a place that is not a number", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "a", name: "A", order: null }; }],
    ["an unknown group key", ({ projects }) => { projects[0]!.conversations[0]!.group = { id: "a", name: "A", order: 1, color: "red" }; }],
    ["a grouped sub-agent chat", ({ projects }) => {
      Object.assign(projects[0]!.conversations[0]!, {
        relationshipToParent: "subagent",
        parentConversationId: "parent",
        group: { id: "a", name: "A", order: 1 },
      });
    }],
    ["missing profiles", (archive) => { delete archive.profiles; }],
    ["a profile for a project that is not there", (archive) => { archive.profiles![0]!.projects = [3]; }],
    ["a negative project", (archive) => { archive.profiles![0]!.projects = [-1]; }],
    ["a project listed twice", (archive) => { archive.profiles![0]!.projects = [0, 0]; }],
    ["an unknown profile color", (archive) => { archive.profiles![0]!.color = "url(x)"; }],
    ["a blank profile name", (archive) => { archive.profiles![0]!.name = " "; }],
    ["a profile id", (archive) => { archive.profiles![0]!.id = randomUUID(); }],
    ["too many profiles", (archive) => {
      archive.profiles = Array.from({ length: MAX_PROJECT_PROFILES + 1 }, () => ({ name: "A", color: "blue", projects: [] }));
    }],
  ])("refuses %s and changes nothing", async (_case, spoil) => {
    const archive = JSON.parse(filledStore().exportRecoveryData()) as Archive;
    spoil(archive);
    const destination = openStore();
    const root = temporaryDirectory();
    const before = destination.shellSnapshot();
    await expect(destination.importRecoveryData(JSON.stringify(archive), root)).rejects.toThrow(/supported format/u);
    expect(destination.shellSnapshot()).toEqual(before);
    expect(readdirSync(root)).toEqual([]);
  });

  it("still imports a version 3 file, and refuses groups or profiles inside one", async () => {
    const archive = JSON.parse(filledStore().exportRecoveryData()) as Archive;
    const older = withoutGroupsAndProfiles(archive, 3);
    const destination = openStore();
    await expect(destination.importRecoveryData(JSON.stringify(older), temporaryDirectory()))
      .resolves.toEqual({ projects: 3, conversations: 5, messages: 0, alreadyImported: false });
    expect(groupsOf(destination)).toEqual({});
    expect(profilesOf(destination)).toEqual([]);
    for (const mixed of [{ ...archive, version: 3 }, { ...older, profiles: [] }]) {
      expect(() => parseDatabaseRecoveryExport(JSON.stringify(mixed))).toThrow(/supported format/u);
    }
  });

  it("undoes groups and profiles when an import fails part way", async () => {
    const source = filledStore();
    source.createMessage(source.shellSnapshot().conversations[0]!.id, "Hello", "user");
    const serialized = source.exportRecoveryData();
    const destination = openStore();
    const before = destination.shellSnapshot();
    await expect(destination.importRecoveryData(serialized, temporaryDirectory(), {
      operations: { afterMessageCreate: () => { throw new Error("Interrupted"); } },
    })).rejects.toThrow("Interrupted");
    expect(destination.shellSnapshot()).toEqual(before);
  });

  it("carries groups and profiles in a bundle, and removes them when its files cannot be published", async () => {
    const path = join(temporaryDirectory(), "recovery.tar");
    await (await bundledStore()).exportRecoveryBundle(path);
    const destination = openStore();
    destination.projectProfiles.create(randomUUID(), { name: "Mine", color: "blue", projectIds: [] });
    const before = destination.shellSnapshot();
    const root = temporaryDirectory();
    await expect(destination.importRecoveryFile(path, root, {
      operations: { beforePublishAttachment: () => { throw new Error("Disk is full"); } },
    })).rejects.toThrow("Disk is full");
    expect(destination.shellSnapshot()).toEqual(before);
    await expect(destination.importRecoveryFile(path, root))
      .resolves.toMatchObject({ conversations: 5, attachments: 1, alreadyImported: false });
    expect(groupsOf(destination)).toEqual(FILLED_GROUPS);
    expect(profilesOf(destination).map(({ name }) => name)).toEqual(["Mine", "Work", "Home", "Empty"]);
  });

  it("still imports a version 4 bundle", async () => {
    const path = join(temporaryDirectory(), "recovery.tar");
    await (await bundledStore()).exportRecoveryBundle(path);
    const entries = await bundleEntries(path);
    const exported = Buffer.from(JSON.stringify(
      withoutGroupsAndProfiles(JSON.parse(entries.get("export.json")!.toString("utf8")) as Archive, 4),
    ), "utf8");
    entries.set("export.json", exported);
    entries.set("manifest.json", Buffer.from(JSON.stringify({
      ...JSON.parse(entries.get("manifest.json")!.toString("utf8")) as object,
      version: 4,
      exportSize: exported.byteLength,
      exportSha256: createHash("sha256").update(exported).digest("hex"),
    }), "utf8"));
    const olderPath = join(temporaryDirectory(), "older.tar");
    const writer = await RecoveryTarWriter.open(olderPath);
    for (const [name, bytes] of entries) await writer.writeBufferEntry(name, bytes);
    await writer.finish();
    const destination = openStore();
    await expect(destination.importRecoveryFile(olderPath, temporaryDirectory()))
      .resolves.toMatchObject({ conversations: 5, attachments: 1 });
    expect(groupsOf(destination)).toEqual({});
    expect(profilesOf(destination)).toEqual([]);
  });
});
