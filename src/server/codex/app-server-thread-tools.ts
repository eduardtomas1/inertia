import type {
  ProviderHostToolBridge,
  ProviderHostToolDefinition,
} from "../provider/contracts";
import { isDeferredProxyBridge } from "../provider/host-tool-exposure";
import {
  harnessCapabilityPacksOf,
  harnessCapabilityThreadRegistrationsOf,
  harnessCapabilityWithheldToolNamesOf,
  registeredOnThreadStart,
} from "../runtime/harness-capabilities";
import {
  cachedThreadToolRegistrationsFor,
  CachedThreadToolRegistrations,
  type ThreadToolRegistrations,
} from "../runtime/thread-tool-registrations";
import type { HiddenProviderInstruction } from "../runtime/turns/request-context";

/**
 * Registrations of threads whose bridge carries no durable record: a thread
 * started without host tools, or by a bridge a capability registry did not
 * build. They last for this runtime only.
 */
const unscopedRegistrations = new CachedThreadToolRegistrations();

function registrationsOf(bridge: ProviderHostToolBridge | undefined): ThreadToolRegistrations {
  return (bridge && harnessCapabilityThreadRegistrationsOf(bridge)) ?? unscopedRegistrations;
}

export function codexThreadStartTools(
  bridge: ProviderHostToolBridge,
): readonly ProviderHostToolDefinition[] {
  if (isDeferredProxyBridge(bridge)) return bridge.definitions;
  const packs = harnessCapabilityPacksOf(bridge);
  if (!packs) return bridge.definitions;
  const withheldToolNames = harnessCapabilityWithheldToolNamesOf(bridge);
  const definitions = packs
    .filter(registeredOnThreadStart)
    .flatMap(({ definitions: packDefinitions }) => packDefinitions);
  return withheldToolNames && withheldToolNames.size > 0
    ? definitions.filter(({ name }) => !withheldToolNames.has(name))
    : definitions;
}

export const CODEX_DEFERRED_TOOL_NAMESPACE = "inertia";

const CODEX_DEFERRED_TOOL_NAMESPACE_DESCRIPTION =
  "Inertia host tools loaded on demand: browser, files, projects, chats, schedules and more.";

export function codexDynamicToolSpecs(
  definitions: readonly ProviderHostToolDefinition[],
): Array<Record<string, unknown>> {
  const deferred = definitions.filter(({ exposure }) => exposure === "deferred");
  if (deferred.length === 0) {
    return definitions.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  }
  const functionSpec = ({ name, description, inputSchema }: ProviderHostToolDefinition, deferLoading: boolean) => ({
    type: "function",
    name,
    description,
    inputSchema,
    ...(deferLoading ? { deferLoading: true } : {}),
  });
  return [
    ...definitions.filter(({ exposure }) => exposure !== "deferred").map((definition) => functionSpec(definition, false)),
    {
      type: "namespace",
      name: CODEX_DEFERRED_TOOL_NAMESPACE,
      description: CODEX_DEFERRED_TOOL_NAMESPACE_DESCRIPTION,
      tools: deferred.map((definition) => functionSpec(definition, true)),
    },
  ];
}

/**
 * Records the packs a new thread registered at `thread/start`, by pack id and
 * definition digest. Codex keeps those dynamic tools for the thread's lifetime
 * and accepts no registration on `thread/resume`. A bridge from a capability
 * registry with a durable store keeps the record across runtime restarts; a
 * thread without a bridge registered no packs.
 */
export function recordCodexThreadRegistration(
  threadId: string,
  bridge: ProviderHostToolBridge | undefined,
): void {
  const packs = (bridge ? harnessCapabilityPacksOf(bridge) ?? [] : []).filter(registeredOnThreadStart);
  registrationsOf(bridge).record(threadId, new Map(packs.map(({ id, digest }) => [id, digest])));
}

/**
 * Whether a Codex thread's recorded registration matches `packId` at
 * `expectedDigest` (checked in the durable store when provided, falling back to
 * this runtime's unscoped memory cache). Uses the same exact-digest rule as
 * `codexResumedThreadWithheldInstructions`.
 */
export function codexThreadRegisteredPack(
  threadId: string,
  packId: string,
  expectedDigest: string,
  registrations?: ThreadToolRegistrations,
): boolean {
  let registered = null;
  try {
    registered = (registrations ? cachedThreadToolRegistrationsFor(registrations) : undefined)?.read(threadId) ?? null;
  } catch {
    registered = null;
  }
  registered ??= unscopedRegistrations.read(threadId);
  return registered?.get(packId) === expectedDigest;
}

/**
 * The offered instructions a resumed thread must not receive: a pack's
 * instructions stay only when the thread registered that exact pack. A thread
 * without a recorded registration keeps only packs every resumable thread
 * registered, so it keeps the Browser instructions and the `inertia-chat` line.
 * The caller removes them from both the session's `developerInstructions` and
 * the prompt.
 */
export function codexResumedThreadWithheldInstructions(
  threadId: string,
  bridge: ProviderHostToolBridge | undefined,
): readonly HiddenProviderInstruction[] {
  const packs = bridge ? harnessCapabilityPacksOf(bridge) : undefined;
  if (!packs) return [];
  const registered = registrationsOf(bridge).read(threadId) ?? unscopedRegistrations.read(threadId);
  return packs
    .filter((pack) => pack.offered && pack.instructions.length > 0)
    .filter((pack) => registered
      ? registered.get(pack.id) !== pack.digest
      : !pack.registeredOnEveryResumableThread)
    .flatMap(({ instructions }) => instructions);
}
