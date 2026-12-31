import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InertiaConnection } from "../../src/renderer/src/hooks/useInertiaConnection";
import { WORK_SCOPE_STORAGE_KEY } from "../../src/renderer/src/hooks/useWorkScope";
import { buildDraftConversation, buildNewConversationPayload } from "../../src/renderer/src/lib/newConversation";
import {
  defaultSettings,
  type AppSnapshot,
  type ClientCommand,
  type ConversationShell,
  type Project,
  type ServerEvent,
} from "../../src/shared/contracts";
import { profile } from "./work-scope-fixtures";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

const harness = vi.hoisted(() => ({ useConnection: null as unknown }));

vi.mock("../../src/renderer/src/hooks/useInertiaConnection", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/renderer/src/hooks/useInertiaConnection")>(),
  useInertiaConnection: () => (harness.useConnection as () => InertiaConnection)(),
}));

const now = "2026-10-18T10:00:00.000Z";
const HOME = "11111111-1111-4111-8111-111111111111";
const WORK = "22222222-2222-4222-8222-222222222222";
const WORK_TOO = "33333333-3333-4333-8333-333333333333";
const FOLDER = "44444444-4444-4444-8444-444444444444";

function project(id: string, name: string, overrides: Partial<Project> = {}): Project {
  return {
    id, name, path: `/work/${name}`, normalizedPath: `/work/${name}`, repositoryIdentity: null, repositoryRoot: null,
    repositoryRelativePath: "", groupingMode: null, gitRepositoryLimit: 64, color: "#6366f1", status: "ready",
    createdAt: now, updatedAt: now, ...overrides,
  };
}

function chat(id: string, projectId: string, title: string): ConversationShell {
  return {
    ...buildDraftConversation(buildNewConversationPayload(projectId, defaultSettings), { id, now }),
    title, latestTurn: null, pendingApproval: false, pendingInput: false,
  };
}

const inHome = chat("a1111111-1111-4111-8111-111111111111", HOME, "Garden plan");
const alsoInHome = chat("a2222222-2222-4222-8222-222222222222", HOME, "Paint colours");
const inWorkToo = chat("a3333333-3333-4333-8333-333333333333", WORK_TOO, "Release notes");
const inFolder = chat("a4444444-4444-4444-8444-444444444444", FOLDER, "Loose question");
const LAUNCH = { id: "c0000000-0000-4000-8000-000000000001", name: "Launch" };
const client = profile("client", "Client", [WORK, WORK_TOO]);
const empty = profile("empty", "Empty", [], { position: 1 });
const loose = profile("loose", "Loose", [FOLDER], { position: 2 });

function snapshotWith(open: ConversationShell, overrides: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    projects: [
      project(HOME, "Home"), project(WORK, "Site"), project(WORK_TOO, "Docs"),
      project(FOLDER, "No project", { workspaceKind: "scratch" }),
    ],
    projectProfiles: [client, empty, loose],
    conversations: [inHome, alsoInHome, inWorkToo, inFolder],
    providers: [], backendProfiles: [], backendDefaults: [], runs: [],
    activeProjectId: open.projectId,
    activeConversationId: open.id,
    settings: defaultSettings,
    ...overrides,
  };
}

function press(chord: KeyboardEventInit): void {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...chord });
  Object.defineProperty(event, "getModifierState", { value: () => false });
  fireEvent(document.body, event);
}

const pressNewChat = (): void => press({ key: "n", code: "KeyN", metaKey: true });

async function settle(): Promise<void> {
  await act(async () => { await vi.dynamicImportSettled(); });
}

async function openApp(initial: AppSnapshot, scope: string | null) {
  let current = initial;
  let holdSelection: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const commands: ClientCommand[] = [];
  const show = (next: Partial<AppSnapshot>): void => {
    current = { ...current, ...next };
    act(() => listeners.forEach((listener) => listener()));
  };
  const answer = (command: ClientCommand, result: object): ServerEvent => (
    { type: "request.result", requestId: command.requestId, result } as unknown as ServerEvent
  );
  const sendCommand = async (command: ClientCommand): Promise<ServerEvent> => {
    commands.push(command);
    if (command.type === "conversation.create") {
      const created = chat(`b000000${commands.length % 10}-0000-4000-8000-000000000000`, command.payload.projectId, "Fresh chat");
      show({
        conversations: [...current.conversations, created],
        activeConversationId: created.id,
        activeProjectId: created.projectId,
      });
      return answer(command, { kind: "conversation.created", conversationId: created.id });
    }
    if (command.type === "conversation.select") {
      await holdSelection;
      const { conversationId } = command.payload;
      const projectId = current.conversations.find(({ id }) => id === conversationId)!.projectId;
      show({ activeConversationId: conversationId, activeProjectId: projectId });
      return answer(command, { kind: "ok" });
    }
    return new Promise<ServerEvent>(() => undefined);
  };
  const connection = {
    runtimeGeneration: "new-chat-project", status: "online", error: null, runtimeStopped: null,
    restartRuntime: async () => undefined, databaseRecoveryNotice: null, dismissDatabaseRecoveryNotice: () => undefined,
    clearError: () => undefined, sendCommand, subscribe: () => () => undefined, pendingInteractions: new PendingInteractionStore(),
  } satisfies Omit<InertiaConnection, "snapshot">;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  harness.useConnection = (): InertiaConnection => ({ ...connection, snapshot: useSyncExternalStore(subscribe, () => current) });
  if (scope) window.localStorage.setItem(WORK_SCOPE_STORAGE_KEY, scope);
  const { default: App } = await import("../../src/renderer/src/App");
  render(<App />);
  await settle();
  await screen.findByRole("button", { name: "New chat" }, { timeout: 20_000 });
  const sidebar = screen.getByRole("complementary", { name: "Project navigation" });
  return {
    sidebar: within(sidebar),
    created: () => commands.flatMap((command) => (command.type === "conversation.create" ? [command.payload] : [])),
    createdIn: () => commands.filter((command) => command.type === "conversation.create").map(({ payload }) => payload.projectId),
    scope: () => window.localStorage.getItem(WORK_SCOPE_STORAGE_KEY),
    holdOpening: () => {
      let release!: () => void;
      holdSelection = new Promise((resolve) => { release = resolve; });
      return async () => { await act(async () => { release(); await Promise.resolve(); }); };
    },
  };
}

type OpenApp = Awaited<ReturnType<typeof openApp>>;

async function chooseInPalette(): Promise<void> {
  press({ key: "k", code: "KeyK", metaKey: true });
  await settle();
  const palette = await screen.findByRole("dialog", { name: "Search Inertia" }, { timeout: 5_000 });
  fireEvent.click(within(palette).getAllByRole("option")
    .find((option) => option.querySelector("strong")?.textContent === "New chat")!);
}

const WAYS: readonly { way: string; start: (app: OpenApp) => void | Promise<void> }[] = [
  { way: "the shortcut", start: pressNewChat },
  { way: "the palette", start: chooseInPalette },
  { way: "the sidebar", start: (app) => { fireEvent.click(app.sidebar.getByRole("button", { name: "New chat" }), { shiftKey: true }); } },
];

function openHome(app: OpenApp): void {
  fireEvent.click(app.sidebar.getByRole("button", { name: "Start a new chat" }));
}

const PLACES = [
  { place: "a profile when the open chat is outside it", open: inHome, scope: "profile:client", target: WORK },
  { place: "a profile when the open chat is inside it", open: inWorkToo, scope: "profile:client", target: WORK_TOO },
  { place: "a profile that holds only chats without a project", open: inHome, scope: "profile:loose", target: FOLDER },
  { place: "a single chosen project", open: inHome, scope: `project:${WORK_TOO}`, target: WORK_TOO },
  { place: "all projects", open: inWorkToo, scope: null, target: WORK_TOO },
  { place: "all projects when the open chat has no project", open: inFolder, scope: null, target: FOLDER },
];

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: new Proxy({}, {
      get: (_target, key) => {
        if (key === "getPlatform") return () => "darwin";
        if (key === "getDetachedChatWindows" || key === "getPendingDetachedChatDrafts") return async () => [];
        if (typeof key === "string" && key.startsWith("on")) return () => () => undefined;
        return () => new Promise(() => undefined);
      },
    }),
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "inertia");
  window.localStorage.clear();
});

describe("the project a new chat goes to", () => {
  describe.each(PLACES)("in $place", ({ open, scope, target }) => {
    it.each(WAYS)("is the same from $way, and the view stays", async ({ start }) => {
      const app = await openApp(snapshotWith(open), scope);
      await start(app);
      await waitFor(() => expect(app.createdIn()).toEqual([target]));
      await settle();
      expect(app.scope()).toBe(scope);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it.each([...WAYS, { way: "home", start: openHome }])("is asked for from $way when the profile has no projects", async ({ start }) => {
    const app = await openApp(snapshotWith(inHome), "profile:empty");
    await start(app);
    await settle();
    const chooser = await screen.findByRole("dialog", { name: "New chat in project" }, { timeout: 5_000 });
    expect(app.createdIn()).toEqual([]);
    expect(app.scope()).toBe("profile:empty");
    fireEvent.click(within(chooser).getByRole("option", { name: /^Docs/u }));
    await waitFor(() => expect(app.createdIn()).toEqual([WORK_TOO]));
  });

  it("is where the profile chosen a moment before the shortcut keeps its work", async () => {
    const app = await openApp(snapshotWith(inHome), null);
    press({ key: "2", code: "Digit2", ctrlKey: true });
    pressNewChat();
    await waitFor(() => expect(app.createdIn()).toEqual([WORK]));
    await settle();
    expect(app.scope()).toBe("profile:client");
  });

  it("stays in the chosen profile while a chat opened earlier elsewhere is still on its way", async () => {
    const app = await openApp(snapshotWith(inHome), null);
    const arrive = app.holdOpening();
    fireEvent.click(app.sidebar.getByRole("button", { name: /^Paint colours,/u }));
    press({ key: "2", code: "Digit2", ctrlKey: true });
    pressNewChat();
    await arrive();
    await waitFor(() => expect(app.createdIn()).toEqual([WORK]));
    await settle();
    expect(app.scope()).toBe("profile:client");
  });

  it("starts the home composer in the profile", async () => {
    const app = await openApp(snapshotWith(inHome), "profile:client");
    openHome(app);
    await settle();
    expect(await screen.findByRole("heading", { name: "What should we build in Site?" }, { timeout: 5_000 })).toBeInTheDocument();
    expect(app.scope()).toBe("profile:client");
  });

  it("follows the project chosen in the home composer", async () => {
    const app = await openApp(snapshotWith(inHome), null);
    openHome(app);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /^Switch project, /u }, { timeout: 5_000 }));
    fireEvent.click(await screen.findByRole("option", { name: /^Docs/u }, { timeout: 5_000 }));
    await settle();
    pressNewChat();
    await waitFor(() => expect(app.createdIn()).toEqual([WORK_TOO]));
  });

  it("is the group's own project from the group menu, and the profile that holds it stays", async () => {
    const grouped = { ...inWorkToo, group: { ...LAUNCH, order: 1 } };
    const app = await openApp(snapshotWith(inHome, { conversations: [inHome, grouped] }), "profile:client");
    fireEvent.click(app.sidebar.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New chat in group" }, { timeout: 5_000 }));
    await waitFor(() => expect(app.createdIn()).toEqual([WORK_TOO]));
    expect(app.created()[0]!.group).toEqual(LAUNCH);
    await settle();
    expect(app.scope()).toBe("profile:client");
  });

  it("is the project named in the menu of a group that reaches outside the profile, and all projects show it", async () => {
    const conversations = [
      { ...inHome, group: { ...LAUNCH, order: 1 } },
      { ...inWorkToo, group: { ...LAUNCH, order: 2 } },
    ];
    const app = await openApp(snapshotWith(inWorkToo, { conversations }), "profile:client");
    fireEvent.click(app.sidebar.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New chat in group" }, { timeout: 5_000 }));
    fireEvent.click(within(screen.getByRole("menu", { name: "New chat in group" })).getByRole("menuitem", { name: "Home" }));
    await waitFor(() => expect(app.createdIn()).toEqual([HOME]));
    expect(app.created()[0]!.group).toEqual(LAUNCH);
    await waitFor(() => expect(app.sidebar.getByRole("button", { name: /^Fresh chat,/u })).toBeVisible());
    expect(app.scope()).toBe("all");
  });

  it("is the named project from the header, whatever the sidebar shows", async () => {
    const app = await openApp(snapshotWith(inHome), "profile:client");
    fireEvent.click(await screen.findByRole("button", { name: "New chat in Home" }, { timeout: 5_000 }));
    await waitFor(() => expect(app.createdIn()).toEqual([HOME]));
  });
});
