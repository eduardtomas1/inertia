import { worktreeActionOutcomeSchema, worktreeListSchema } from "../worktrees";
import { worktreeSetupApprovalSchema } from "../worktree-setup";

export const worktreeResultValidators = {
  "worktree.setup.preview": (value: Record<string, unknown>) => worktreeSetupApprovalSchema.safeParse(value.approval).success,
  "worktree.list": (value: Record<string, unknown>) => worktreeListSchema.safeParse(value.list).success,
  "worktree.action": (value: Record<string, unknown>) => worktreeActionOutcomeSchema.safeParse(value.outcome).success,
};
