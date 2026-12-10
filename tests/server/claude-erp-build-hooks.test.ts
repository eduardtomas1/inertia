// @inertia-test-suite portable
import { afterEach, describe, expect, it } from "vitest";

import type { HookCallbackMatcher, Options as ClaudeOptions, SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { createClaudeAgentSdkHarness } from "../../src/server/provider/claude-agent-sdk-harness";
import {
  CLAUDE_CREDENTIAL_COMMAND_HOOK_MATCHER,
  claudeCredentialCommandHooks,
} from "../../src/server/provider/claude-credential-commands";
import { claudeErpBuildCommandHooks, mergeClaudeHooks } from "../../src/server/provider/claude-erp-build-hooks";
import { AgentHarnessRegistry, ProviderManager } from "../../src/server/providers";
import { claudeSuccessResult, fixtureClaudeQuery } from "../helpers/claude-agent-sdk-protocol";
import { portableFixtureRoot, removePortableFixture } from "../helpers/portable-provider-fixture";
import { nativeProviderRunInput } from "./model-route-fixture";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(async (root) => await removePortableFixture(root)));
});

async function callHook(matcher: HookCallbackMatcher, toolName: string, toolInput: unknown): Promise<unknown> {
  return await matcher.hooks[0]!({
    hook_event_name: "PreToolUse",
    session_id: "session",
    transcript_path: "/tmp/transcript.jsonl",
    cwd: "/srv/etendo",
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: "tool-1",
  } as never, "tool-1", { signal: new AbortController().signal });
}

describe("claudeErpBuildCommandHooks", () => {
  const matcher = claudeErpBuildCommandHooks().PreToolUse![0]!;

  it("denies build, database update and deploy commands in every shell tool with the refusal reason", async () => {
    expect(matcher.matcher).toBe(CLAUDE_CREDENTIAL_COMMAND_HOOK_MATCHER);
    for (const [tool, command] of [
      ["Bash", "cd /srv/etendo && ./gradlew update.database"],
      ["PowerShell", "& .\\gradlew.bat smartbuild"],
      ["Monitor", "ant compile.complete.deploy"],
    ] as const) {
      const output = await callHook(matcher, tool, { command }) as {
        hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string; hookEventName: string };
      };
      expect(output.hookSpecificOutput.hookEventName).toBe("PreToolUse");
      expect(output.hookSpecificOutput.permissionDecision).toBe("deny");
      expect(output.hookSpecificOutput.permissionDecisionReason).toContain("Do not retry it or work around this");
    }
  });

  it("lets other commands, other tools and malformed input through", async () => {
    expect(await callHook(matcher, "Bash", { command: "./gradlew test" })).toEqual({});
    expect(await callHook(matcher, "Bash", { command: "grep -rn smartbuild build.xml" })).toEqual({});
    expect(await callHook(matcher, "Read", { command: "ant smartbuild" })).toEqual({});
    expect(await callHook(matcher, "Bash", null)).toEqual({});
    expect(await callHook(matcher, "Bash", { command: 42 })).toEqual({});
    expect(await matcher.hooks[0]!({ hook_event_name: "PostToolUse" } as never, undefined, {
      signal: new AbortController().signal,
    })).toEqual({});
  });
});

describe("mergeClaudeHooks", () => {
  it("keeps every matcher for an event and returns nothing when no map has any", () => {
    expect(mergeClaudeHooks(undefined, {})).toBeUndefined();
    const merged = mergeClaudeHooks(claudeCredentialCommandHooks(), undefined, claudeErpBuildCommandHooks());
    expect(merged?.PreToolUse).toHaveLength(2);
    expect(mergeClaudeHooks(claudeErpBuildCommandHooks())?.PreToolUse).toHaveLength(1);
  });
});

describe("Claude Agent SDK harness ERP build guard", () => {
  async function launch(erpBuildGuard: boolean, access: "full" | "supervised"): Promise<ClaudeOptions | undefined> {
    const root = portableFixtureRoot(`Claude ERP build guard ${erpBuildGuard} ${access}`);
    roots.push(root);
    let captured: ClaudeOptions | undefined;
    const harness = createClaudeAgentSdkHarness({
      createQuery: ({ options }) => {
        captured = options;
        return fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
          yield claudeSuccessResult("Done");
        })());
      },
    });
    const manager = ProviderManager.createForTests(
      { commands: { claude: process.execPath } },
      new AgentHarnessRegistry([harness]),
    );
    try {
      await manager.run(nativeProviderRunInput({
        providerId: "claude",
        conversationId: `claude-erp-guard-${erpBuildGuard}-${access}`,
        cwd: root,
        prompt: "Finish",
        interactionMode: "build",
        access,
        ...(erpBuildGuard ? { erpBuildGuard: true as const } : {}),
      }));
    } finally {
      await manager.disposeAll();
    }
    return captured;
  }

  it("registers the deny hook even when Claude Code bypasses permission prompts", async () => {
    const options = await launch(true, "full");
    expect(options?.permissionMode).toBe("bypassPermissions");
    const matcher = options?.hooks?.PreToolUse?.[0];
    expect(options?.hooks?.PreToolUse).toHaveLength(1);
    expect(await callHook(matcher!, "Bash", { command: "./gradlew smartbuild" }))
      .toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it("registers no hook when the chat lets the agent run builds", async () => {
    expect((await launch(false, "supervised"))?.hooks).toBeUndefined();
  });
});
