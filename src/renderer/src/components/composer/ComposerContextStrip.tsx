import type { ComponentProps, RefObject } from "react";
import { CheckoutBranchSlot } from "../CheckoutBranchControl";
import type { CheckoutBranchMenuOpener } from "../checkoutBranchChip";
import { ComposerSettings } from "./ComposerSettings";
import { ProjectPicker } from "./ProjectPicker";
import type { NewChatProjectPicker } from "./types";
import "./ComposerContextStrip.css";

type RunSettingsProps = Omit<ComponentProps<typeof ComposerSettings>, "part" | "folded">;

export function ComposerContextStrip({
  settings,
  checkoutStrip,
  newChatProjectPicker,
  branch,
  worktree,
  branchMenuRef,
  fallbackAnchor,
}: {
  settings: RunSettingsProps;
  checkoutStrip: "hidden" | "branch" | "context";
  newChatProjectPicker?: NewChatProjectPicker;
  branch: string | null;
  worktree: boolean;
  branchMenuRef: RefObject<CheckoutBranchMenuOpener | null>;
  fallbackAnchor: () => HTMLButtonElement | null;
}): React.JSX.Element {
  return (
    <div
      className="composer-context-strip"
      role="group"
      aria-label="Run context"
      data-running={settings.running ? "true" : undefined}
    >
      <ComposerSettings {...settings} part="run" />
      {checkoutStrip !== "hidden" && (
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
      )}
    </div>
  );
}
