import type { SDKMessage, SDKStartupFailureReason } from "@anthropic-ai/claude-agent-sdk";

import { providerProcessExitGuidance } from "./process-exit-guidance";

export const CLAUDE_STARTUP_FAILURE_RESULTS = {
  CLAUDE_CODE_STARTUP_FAILURE_RESULTS: "1",
} as const;

export const CLAUDE_TRANSCRIPT_FLUSH = {
  CLAUDE_CODE_EAGER_FLUSH: "1",
} as const;

const STARTUP_FAILURE_MESSAGES: Record<SDKStartupFailureReason, string> = {
  org_pin_api_key_conflict: "Claude Code's API key conflicts with your organization's sign-in policy. Remove the key or sign in with your organization account.",
  provider_not_allowed: "Your organization's Claude Code settings don't allow this chat's API provider. Choose an allowed backend or ask your administrator.",
  org_verify_failed: "Claude Code couldn't verify your organization. Check your connection and sign in again.",
  org_pin_mismatch: "This Claude account isn't in the organization Claude Code requires. Sign in with the right account.",
  managed_settings_invalid: "Claude Code's managed settings are invalid. Ask your administrator to fix them.",
  remote_settings_required_unavailable: "Claude Code couldn't load the settings your organization requires. Check your connection and try again.",
  gateway_signin_required: "Sign in to your Claude gateway, then try again.",
  gateway_access_denied: "Your Claude gateway denied access for this account.",
  proxy_invalid: "Claude Code's proxy setting isn't a valid URL. Fix it, then try again.",
  temp_dir_unusable: "Claude Code can't write to the temporary folder. Check its permissions and free space.",
  cwd_unavailable: "Claude Code can't open this project's folder. Check that it still exists.",
  shell_tool_missing: "Claude Code couldn't find a shell to run commands.",
  session_held_by_background: "This Claude session is still busy with background work. Wait for it to finish or start a new chat.",
  worktree_resume_refused: "Claude Code wouldn't resume this chat's session here. Start a new chat to continue.",
  worktree_unverified: "Claude Code couldn't verify the worktree for this chat. Start a new chat to continue.",
  cli_version_too_old: "This Claude Code version is too old. Update Claude Code, then try again.",
  bypass_root: "Claude Code won't run with full access as the root user. Choose another access mode.",
  org_config_required_unavailable: "Claude Code couldn't load the configuration your organization requires. Check your connection and try again.",
  org_config_refused: "Your organization's Claude Code configuration doesn't allow this run. Ask your administrator.",
  sandbox_required_unavailable: "Claude Code requires its sandbox, which can't run on this computer. Install what it needs, such as bubblewrap on Linux, or ask your administrator.",
  initialize_not_first: "Claude Code didn't receive Inertia's start request first. If Claude Code runs through a wrapper script, make sure it passes input through unchanged.",
  config_file_invalid: "A Claude Code configuration file isn't valid JSON. Repair the file named in the details, then try again.",
  managed_settings_not_delivered: "Claude Code couldn't read the managed settings Inertia sends when it starts. If Claude Code runs through a wrapper script, make sure it passes Inertia's arguments and input through unchanged.",
  initialize_fields_not_delivered: "Claude Code couldn't read the settings Inertia sends when it starts. If Claude Code runs through a wrapper script, make sure it passes Inertia's arguments and input through unchanged.",
  sideload_flags_disabled: "Your organization's Claude Code settings don't allow the tools, agents and plugins Inertia adds to a chat. Ask your administrator to allow them.",
  resume_target_not_found: "Claude Code couldn't find this chat's saved session to resume. Send your message again to continue in a new Claude session.",
  consumer_terms_review_in_terminal: "Anthropic has updated its Consumer Terms and Privacy Policy. Run claude in a terminal to review them, then try again.",
  consumer_terms_accept_on_web: "Anthropic has updated its Consumer Terms and Privacy Policy. Accept them on claude.ai at the link in the details, then try again.",
  org_signin_ended: "Your Claude Code sign-in to your organization has ended. Sign in again, for example with claude auth login in a terminal, then try again.",
};

export function claudeSessionUnavailable(message: SDKMessage): boolean {
  if (message.type !== "result" || message.subtype === "success") return false;
  return message.startup_failure_reason === "worktree_resume_refused"
    || (message.startup_failure_reason === "resume_target_not_found" && message.num_turns === 0)
    || claudeSessionNotFound(message);
}

/**
 * An older Claude Code did not find the session to resume ("No conversation found with session ID", with no
 * startup failure reason), as opposed to a deliberate refusal such as `worktree_resume_refused`. Only this
 * answer can come from a Claude Code that looks for transcripts in the cwd's project folder alone. A current
 * Claude Code reports the same miss as `resume_target_not_found` after its own search beyond the cwd's folder,
 * so a transcript Inertia finds elsewhere does not explain it; `claudeSessionUnavailable` covers that reason.
 */
export function claudeSessionNotFound(message: SDKMessage): boolean {
  if (message.type !== "result" || message.subtype === "success" || message.startup_failure_reason !== undefined) return false;
  return message.num_turns === 0 && message.errors.some((error) =>
    typeof error === "string" && error.startsWith("No conversation found with session ID"));
}

export function claudeStartupFailure(
  result: Extract<SDKMessage, { type: "result" }>,
): { reason: SDKStartupFailureReason; message: string } | undefined {
  if (result.subtype === "success" || !result.startup_failure_reason) return undefined;
  const message = STARTUP_FAILURE_MESSAGES[result.startup_failure_reason];
  return message ? { reason: result.startup_failure_reason, message } : undefined;
}

const CLAUDE_PROCESS_EXIT_ERROR_CLASSES: ReadonlySet<unknown> = new Set([
  "process_killed_by_signal",
  "process_exited_nonzero",
]);

/**
 * The exit status of a Claude Code process that ended before it answered,
 * such as "Claude Code process exited with code 1". The SDK's exit Error can
 * append Claude's stderr tail to `message`; `telemetryMessage` omits it.
 */
function claudeProcessExitStatus(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { errorClass, telemetryMessage } = error as Record<string, unknown>;
  return typeof errorClass === "string"
    && CLAUDE_PROCESS_EXIT_ERROR_CLASSES.has(errorClass)
    && typeof telemetryMessage === "string"
    ? telemetryMessage
    : undefined;
}

/**
 * The failure message for a Claude Code process that exited before its first
 * message. The stderr tail only selects the guidance; it never enters the
 * message, which is always visible.
 */
export function claudeStartupExitMessage(error: unknown, stderrTail: string): string | undefined {
  const status = claudeProcessExitStatus(error);
  return status === undefined
    ? undefined
    : `${status} before it started. ${providerProcessExitGuidance(stderrTail)}`;
}
