// @inertia-test-suite portable
import { afterEach, describe, expect, it } from "vitest";

import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { createClaudeAgentSdkHarness } from "../../src/server/provider/claude-agent-sdk-harness";
import { claudeSessionNotFound, claudeSessionUnavailable, claudeStartupFailure } from "../../src/server/provider/claude-startup-failure";
import { startHarnessWithFreshSessionFallback } from "../../src/server/provider/fresh-session-fallback";
import {
  CLAUDE_PROTOCOL_SESSION_ID,
  claudeSuccessResult,
  claudeSystem,
  fixtureClaudeQuery,
} from "../helpers/claude-agent-sdk-protocol";
import { portableFixtureRoot, removePortableFixture } from "../helpers/portable-provider-fixture";
import { nativeProviderRunInput } from "./model-route-fixture";

describe("Claude startup failures", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => removePortableFixture(root)));
  });

  it("asks Claude Code for structured startup failures and explains them", async () => {
    const root = portableFixtureRoot("Claude startup failure");
    roots.push(root);
    let capturedOptions: Options | undefined;
    const harness = createClaudeAgentSdkHarness({
      createQuery: ({ options }) => {
        capturedOptions = options;
        return fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
          yield {
            type: "result",
            subtype: "error_during_execution",
            uuid: "startup-failure",
            session_id: CLAUDE_PROTOCOL_SESSION_ID,
            duration_ms: 0,
            duration_api_ms: 0,
            is_error: true,
            num_turns: 0,
            stop_reason: null,
            total_cost_usd: 0,
            usage: { input_tokens: 0, output_tokens: 0 },
            modelUsage: {},
            permission_denials: [],
            errors: [`Invalid proxy URL in HTTPS_PROXY read from ${root}/proxy.env with credential opaque-proxy-credential-99. Fix or unset HTTPS_PROXY.`],
            startup_failure_reason: "proxy_invalid",
          } as unknown as SDKMessage;
        })());
      },
    });
    const run = harness.start({
      input: nativeProviderRunInput({
        providerId: "claude",
        conversationId: "claude-startup-failure",
        cwd: root,
        prompt: "Start",
        interactionMode: "build",
        access: "supervised",
      }),
      executable: process.execPath,
      environment: { HTTPS_PROXY: "invalid", ANTHROPIC_AUTH_TOKEN: "opaque-proxy-credential-99" },
      providerNativeToolsAvailable: true,
    });

    await expect(run.result).resolves.toMatchObject({
      status: "failed",
      error: "Claude Code's proxy setting isn't a valid URL. Fix it, then try again.",
      failure: {
        terminalEvent: "result/proxy_invalid",
        technicalDetail: "Invalid proxy URL in HTTPS_PROXY read from <workspace>/proxy.env with credential [redacted]. Fix or unset HTTPS_PROXY.",
      },
    });
    expect(capturedOptions?.env).toMatchObject({
      CLAUDE_CODE_STARTUP_FAILURE_RESULTS: "1",
      CLAUDE_CODE_EAGER_FLUSH: "1",
      HTTPS_PROXY: "invalid",
    });
  });

  const savedSessionId = "3f0c7d52-1111-4222-8333-444455556666";
  function failedResult(fields: Record<string, unknown>): SDKMessage {
    return {
      type: "result",
      subtype: "error_during_execution",
      uuid: "resume-failure",
      session_id: savedSessionId,
      duration_ms: 0,
      duration_api_ms: 0,
      is_error: true,
      num_turns: 0,
      stop_reason: null,
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
      modelUsage: {},
      permission_denials: [],
      errors: [],
      ...fields,
    } as unknown as SDKMessage;
  }
  const missingSession = failedResult({
    errors: [`No conversation found with session ID: ${savedSessionId}`],
  });
  // Claude Code 2.1.334 and later: the same answer, now with a reason, written whether or not the host asked for
  // structured startup failures.
  const resumeTargetNotFound = failedResult({
    errors: [`No conversation found with session ID: ${savedSessionId}`],
    startup_failure_reason: "resume_target_not_found",
  });

  it("recognises the results Claude Code returns when it cannot resume a session", () => {
    expect(claudeSessionUnavailable(missingSession)).toBe(true);
    expect(claudeSessionUnavailable(failedResult({ startup_failure_reason: "worktree_resume_refused" }))).toBe(true);
    expect(claudeSessionUnavailable(failedResult({ errors: ["Rate limit reached"] }))).toBe(false);
    expect(claudeSessionUnavailable(failedResult({
      num_turns: 3,
      errors: [`No conversation found with session ID: ${savedSessionId}`],
    }))).toBe(false);
    expect(claudeSessionUnavailable(failedResult({ startup_failure_reason: "proxy_invalid" }))).toBe(false);
    expect(claudeSessionUnavailable(claudeSuccessResult("Done"))).toBe(false);
    expect(claudeSessionUnavailable(claudeSystem("init"))).toBe(false);
    // Only the not-found answer may come from a Claude Code that cannot see the transcript from this cwd.
    expect(claudeSessionNotFound(missingSession)).toBe(true);
    expect(claudeSessionNotFound(failedResult({ startup_failure_reason: "worktree_resume_refused",
      errors: [`No conversation found with session ID: ${savedSessionId}`] }))).toBe(false);
    expect(claudeSessionNotFound(failedResult({ num_turns: 3, errors: [`No conversation found with session ID: ${savedSessionId}`] }))).toBe(false);
  });

  it("recognises a current Claude Code's resume_target_not_found as an unavailable session", () => {
    expect(claudeSessionUnavailable(resumeTargetNotFound)).toBe(true);
    expect(claudeSessionUnavailable(failedResult({ startup_failure_reason: "resume_target_not_found", errors: [] }))).toBe(true);
    expect(claudeSessionUnavailable(failedResult({ startup_failure_reason: "resume_target_not_found", num_turns: 2,
      errors: [`No conversation found with session ID: ${savedSessionId}`] }))).toBe(false);
    expect(claudeSessionUnavailable({ ...resumeTargetNotFound, subtype: "success" } as SDKMessage)).toBe(false);
    // A current Claude Code searched beyond the cwd's project folder itself, so a transcript elsewhere explains nothing.
    expect(claudeSessionNotFound(resumeTargetNotFound)).toBe(false);
    expect(claudeStartupFailure(resumeTargetNotFound as Extract<SDKMessage, { type: "result" }>)).toEqual({
      reason: "resume_target_not_found",
      message: "Claude Code couldn't find this chat's saved session to resume. Send your message again to continue in a new Claude session.",
    });
  });

  it.each([
    ["org_signin_ended", "Your Claude Code sign-in to your organization has ended. Sign in again, for example with claude auth login in a terminal, then try again."],
    ["consumer_terms_review_in_terminal", "Anthropic has updated its Consumer Terms and Privacy Policy. Run claude in a terminal to review them, then try again."],
    ["consumer_terms_accept_on_web", "Anthropic has updated its Consumer Terms and Privacy Policy. Accept them on claude.ai at the link in the details, then try again."],
  ] as const)("explains the sign-in and terms gate %s without offering a fresh session", (reason, message) => {
    const result = failedResult({
      startup_failure_reason: reason,
      errors: ["Claude Code did not start."],
    }) as Extract<SDKMessage, { type: "result" }>;
    expect(claudeStartupFailure(result)).toEqual({ reason, message });
    expect(claudeSessionUnavailable(result)).toBe(false);
    expect(claudeSessionNotFound(result)).toBe(false);
  });

  it("shows the sign-in gate's message with Claude Code's own text kept to Technical details, as a refusal that delivered nothing", async () => {
    const root = portableFixtureRoot("Claude sign-in ended");
    roots.push(root);
    const harness = createClaudeAgentSdkHarness({
      createQuery: () => fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
        yield failedResult({
          startup_failure_reason: "consumer_terms_accept_on_web",
          errors: ["[ACTION REQUIRED] We've updated our Consumer Terms and Privacy Policy. You'll need to accept them at https://claude.ai/settings/data-privacy-controls to continue."],
        });
      })()),
    });
    const result = await harness.start({
      input: nativeProviderRunInput({ providerId: "claude", conversationId: "claude-terms-gate", cwd: root, prompt: "Continue",
        interactionMode: "build", access: "supervised", sessionId: savedSessionId }),
      executable: process.execPath,
      environment: {},
      providerNativeToolsAvailable: true,
    }).result;
    expect(result).toMatchObject({
      status: "failed",
      error: "Anthropic has updated its Consumer Terms and Privacy Policy. Accept them on claude.ai at the link in the details, then try again.",
      failure: {
        terminalEvent: "result/consumer_terms_accept_on_web",
        technicalDetail: expect.stringContaining("https://claude.ai/settings/data-privacy-controls"),
        notDelivered: true,
      },
    });
    expect(result.failure?.sessionUnavailable).toBeUndefined();
  });

  it("explains a session on an API provider that managed settings do not allow", () => {
    const result = failedResult({
      startup_failure_reason: "provider_not_allowed",
      errors: ["This machine's managed settings do not allow the customEndpoint API provider."],
    }) as Extract<SDKMessage, { type: "result" }>;
    expect(claudeStartupFailure(result)).toEqual({
      reason: "provider_not_allowed",
      message: "Your organization's Claude Code settings don't allow this chat's API provider. Choose an allowed backend or ask your administrator.",
    });
    expect(claudeSessionUnavailable(result)).toBe(false);
  });

  it.each([
    ["org_config_required_unavailable", "Claude Code couldn't load the configuration your organization requires. Check your connection and try again."],
    ["org_config_refused", "Your organization's Claude Code configuration doesn't allow this run. Ask your administrator."],
  ] as const)("explains the organization configuration gate %s", (reason, message) => {
    const result = failedResult({
      startup_failure_reason: reason,
      errors: ["Organization configuration gate"],
    }) as Extract<SDKMessage, { type: "result" }>;
    expect(claudeStartupFailure(result)).toEqual({ reason, message });
    expect(claudeSessionUnavailable(result)).toBe(false);
  });

  it("explains a required sandbox that cannot run", () => {
    const result = failedResult({
      startup_failure_reason: "sandbox_required_unavailable",
      errors: ["Sandbox is required but bubblewrap is not installed."],
    }) as Extract<SDKMessage, { type: "result" }>;
    expect(claudeStartupFailure(result)).toEqual({
      reason: "sandbox_required_unavailable",
      message: "Claude Code requires its sandbox, which can't run on this computer. Install what it needs, such as bubblewrap on Linux, or ask your administrator.",
    });
    expect(claudeSessionUnavailable(result)).toBe(false);
  });

  it.each([
    ["initialize_not_first", "Claude Code didn't receive Inertia's start request first. If Claude Code runs through a wrapper script, make sure it passes input through unchanged."],
    ["config_file_invalid", "A Claude Code configuration file isn't valid JSON. Repair the file named in the details, then try again."],
    ["managed_settings_not_delivered", "Claude Code couldn't read the managed settings Inertia sends when it starts. If Claude Code runs through a wrapper script, make sure it passes Inertia's arguments and input through unchanged."],
    ["initialize_fields_not_delivered", "Claude Code couldn't read the settings Inertia sends when it starts. If Claude Code runs through a wrapper script, make sure it passes Inertia's arguments and input through unchanged."],
    ["sideload_flags_disabled", "Your organization's Claude Code settings don't allow the tools, agents and plugins Inertia adds to a chat. Ask your administrator to allow them."],
  ] as const)("explains %s without offering a fresh session", (reason, message) => {
    const result = failedResult({
      startup_failure_reason: reason,
      errors: ["Claude Code refused to start."],
    }) as Extract<SDKMessage, { type: "result" }>;
    expect(claudeStartupFailure(result)).toEqual({ reason, message });
    expect(claudeSessionUnavailable(result)).toBe(false);
  });

  it.each([
    [savedSessionId, true],
    [undefined, false],
  ] as const)("marks a missing conversation as an unavailable session only when resuming (%s)", async (sessionId, unavailable) => {
    const root = portableFixtureRoot("Claude missing session");
    roots.push(root);
    const harness = createClaudeAgentSdkHarness({
      createQuery: () => fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
        yield missingSession;
      })()),
    });
    const result = await harness.start({
      input: nativeProviderRunInput({
        providerId: "claude",
        conversationId: "claude-missing-session",
        cwd: root,
        prompt: "Continue",
        interactionMode: "build",
        access: "supervised",
        ...(sessionId ? { sessionId } : {}),
      }),
      executable: process.execPath,
      environment: {},
      providerNativeToolsAvailable: true,
    }).result;
    expect(result).toMatchObject({
      status: "failed",
      cleanupConfirmed: true,
      failure: { terminalEvent: "result/error_during_execution" },
    });
    expect(result.failure?.sessionUnavailable).toBe(unavailable ? true : undefined);
  });

  it("answers from a fresh Claude session after the saved one is missing", async () => {
    const root = portableFixtureRoot("Claude session fallback");
    roots.push(root);
    const launches: Array<Options | undefined> = [];
    const harness = createClaudeAgentSdkHarness({
      createQuery: ({ options }) => {
        launches.push(options);
        const resumed = options?.resume !== undefined;
        return fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
          if (resumed) {
            yield missingSession;
            return;
          }
          yield claudeSystem("init");
          yield claudeSuccessResult("Answered from a fresh session");
        })());
      },
    });
    const statuses: string[] = [];
    const fallback = () => ({ prompt: "Continue with the restored history." });
    const run = startHarnessWithFreshSessionFallback(harness, {
      input: nativeProviderRunInput({
        providerId: "claude",
        conversationId: "claude-session-fallback",
        cwd: root,
        prompt: "Continue",
        interactionMode: "build",
        access: "supervised",
        sessionId: savedSessionId,
      }),
      executable: process.execPath,
      environment: {},
      providerNativeToolsAvailable: true,
      callbacks: {
        onEvent: (event) => {
          if (event.type === "status") statuses.push(event.status);
        },
      },
    }, fallback);

    await expect(run.result).resolves.toMatchObject({
      status: "completed",
      sessionId: CLAUDE_PROTOCOL_SESSION_ID,
      text: "Answered from a fresh session",
    });
    expect(launches).toHaveLength(2);
    expect(launches[0]?.resume).toBe(savedSessionId);
    expect(launches[1]?.resume).toBeUndefined();
    expect(statuses).not.toContain("failed");
    expect(statuses.filter((status) => status === "starting")).toHaveLength(1);
    expect(statuses.at(-1)).toBe("completed");
  });

  it("answers from a fresh Claude session after a current Claude Code reports resume_target_not_found", async () => {
    const root = portableFixtureRoot("Claude resume target fallback");
    roots.push(root);
    const launches: Array<Options | undefined> = [];
    const harness = createClaudeAgentSdkHarness({
      createQuery: ({ options }) => {
        launches.push(options);
        const resumed = options?.resume !== undefined;
        return fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
          if (resumed) {
            yield resumeTargetNotFound;
            return;
          }
          yield claudeSystem("init");
          yield claudeSuccessResult("Answered from a fresh session");
        })());
      },
    });
    const statuses: string[] = [];
    const priors: unknown[] = [];
    const run = startHarnessWithFreshSessionFallback(harness, {
      input: nativeProviderRunInput({
        providerId: "claude",
        conversationId: "claude-resume-target-fallback",
        cwd: root,
        prompt: "Continue",
        interactionMode: "build",
        access: "supervised",
        sessionId: savedSessionId,
      }),
      executable: process.execPath,
      environment: {},
      providerNativeToolsAvailable: true,
      callbacks: {
        onEvent: (event) => {
          if (event.type === "status") statuses.push(event.status);
        },
      },
    }, (prior) => {
      priors.push(prior);
      return { prompt: "Continue with the restored history." };
    });

    await expect(run.result).resolves.toMatchObject({
      status: "completed",
      sessionId: CLAUDE_PROTOCOL_SESSION_ID,
      text: "Answered from a fresh session",
    });
    expect(launches).toHaveLength(2);
    expect(launches[0]?.resume).toBe(savedSessionId);
    expect(launches[1]?.resume).toBeUndefined();
    expect(priors).toEqual([{ priorCleanup: "confirmed" }]);
    expect(statuses).not.toContain("failed");
    expect(statuses.at(-1)).toBe("completed");
  });

  it("keeps resume_target_not_found as the turn's failure, marked unavailable, when nothing can start fresh", async () => {
    const root = portableFixtureRoot("Claude resume target failure");
    roots.push(root);
    const harness = createClaudeAgentSdkHarness({
      createQuery: () => fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
        yield resumeTargetNotFound;
      })()),
    });
    const result = await harness.start({
      input: nativeProviderRunInput({ providerId: "claude", conversationId: "claude-resume-target-failure", cwd: root,
        prompt: "Continue", interactionMode: "build", access: "supervised", sessionId: savedSessionId }),
      executable: process.execPath,
      environment: {},
      providerNativeToolsAvailable: true,
    }).result;
    expect(result).toMatchObject({
      status: "failed",
      cleanupConfirmed: true,
      error: "Claude Code couldn't find this chat's saved session to resume. Send your message again to continue in a new Claude session.",
      failure: { terminalEvent: "result/resume_target_not_found", sessionUnavailable: true, notDelivered: true },
    });
    expect(result.failure?.sessionStoredElsewhere).toBeUndefined();
  });
});
