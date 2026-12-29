import { z } from "zod";

export const worktreeSetupDigestSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const worktreeSetupApprovalSchema = z.strictObject({
  actionId: z.string().uuid(),
  executable: z.string().min(1).max(4_096).refine((value) => !/[\0\r\n]/u.test(value)),
  includeAgents: z.boolean(),
  digest: worktreeSetupDigestSchema,
});

export const worktreeSetupFailures = {
  interrupted: "Inertia closed during setup. Some steps may have run.",
  cancelled: "Setup was stopped. Some steps may have run.",
  timeout: "Setup exceeded the five-minute limit.",
  "output-limit": "Setup produced more than 1 MB of output.",
  unavailable: "The approved executable could not be started.",
  failed: "The action exited unsuccessfully.",
  changed: "The action, executable or approval changed. Review it in Project settings.",
  identity: "Inertia could not verify the original worktree, branch and commit.",
  busy: "The checkout or setup service was busy. Wait for other work to finish before retrying.",
  cleanup: "Inertia could not confirm that all setup processes stopped. Check them before continuing.",
} as const;

export const worktreeSetupStatusSchema = z.strictObject({
  digest: worktreeSetupDigestSchema,
  attempt: z.number().int().nonnegative(),
  state: z.enum(["pending", "running", "failed"]),
  failure: z.enum(Object.keys(worktreeSetupFailures) as Array<keyof typeof worktreeSetupFailures>).nullable(),
});

export type WorktreeSetupApproval = z.infer<typeof worktreeSetupApprovalSchema>;
export type WorktreeSetupStatus = z.infer<typeof worktreeSetupStatusSchema>;
export type WorktreeSetupFailure = keyof typeof worktreeSetupFailures;
