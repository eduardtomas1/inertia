import type { RefObject } from "react";
import { CheckoutBranchSlot } from "../CheckoutBranchControl";
import type { CheckoutBranchMenuOpener } from "../checkoutBranchChip";
import { ProjectPicker } from "./ProjectPicker";
import type { NewChatProjectPicker } from "./types";

export function ComposerCheckoutContext({
  checkoutStrip,
  newChatProjectPicker,
  branch,
  worktree,
  branchMenuRef,
  fallbackAnchor,
}: {
  checkoutStrip: "hidden" | "branch" | "context";
  newChatProjectPicker?: NewChatProjectPicker;
  branch: string | null;
  worktree: boolean;
  branchMenuRef: RefObject<CheckoutBranchMenuOpener | null>;
  fallbackAnchor: () => HTMLButtonElement | null;
}): React.JSX.Element | null {
  if (checkoutStrip === "hidden") return null;
  return (
    <div
      className="composer-checkout-context"
      role="group"
      aria-label="Chat checkout context"
      data-checkout-context={checkoutStrip}
    >
      {newChatProjectPicker ? <ProjectPicker picker={newChatProjectPicker} /> : null}
      {branch !== null && (
        <div className="composer-branch-control">
          <CheckoutBranchSlot
            branch={branch}
            worktree={worktree}
            menuRef={branchMenuRef}
            fallbackAnchor={fallbackAnchor}
          />
        </div>
      )}
    </div>
  );
}
