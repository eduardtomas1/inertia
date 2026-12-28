export const GROUP_DRAFT_LIMIT = 20_000;
export const GROUP_NOTE_LIMIT = 8_000;
export const GROUP_OWNER_LIMIT = 120;
export const GROUP_BRANCH_LIMIT = 255;
export const GROUP_PR_LIMIT = 512;
export const GROUP_ASSIGNMENT_BATCH = 80;
export const GROUP_CONTEXT_MEMBERS_MAX = 200;
export const GROUP_ASSIGNMENT_FIELDS = ["owner", "branch", "pullRequestUrl"] as const;
export const GROUP_ASSIGNMENT_LABELS = {
  owner: "Owner",
  branch: "Branch",
  pullRequestUrl: "Pull request",
};

const UNSAFE_LINE = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;

export function validGroupNote(value: string): boolean {
  return value.length <= GROUP_NOTE_LIMIT && !UNSAFE_LINE.test(value.replace(/[\n\r\t]/gu, ""));
}

export function validGroupOwner(value: string): boolean {
  return value === "" || (value.length <= GROUP_OWNER_LIMIT && Boolean(value.trim()) && !UNSAFE_LINE.test(value));
}

export function validGroupBranch(value: string): boolean {
  return value === "" || (
    value.length <= GROUP_BRANCH_LIMIT && !UNSAFE_LINE.test(value)
    && !/[\s~^:?*\\[]/u.test(value) && !value.startsWith("-") && !value.endsWith(".")
    && value !== "@" && value !== "HEAD" && !value.includes("..") && !value.includes("@{")
    && value.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

export function validGroupPullRequest(value: string): boolean {
  if (value.length > GROUP_PR_LIMIT) return false;
  const match = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/pull\/([1-9]\d*)$/u.exec(value);
  return Boolean(match && ![".", ".."].includes(match[1]!) && ![".", ".."].includes(match[2]!)
    && match[1]!.length + match[2]!.length + 1 <= 256 && Number(match[3]) <= 2_147_483_647);
}
