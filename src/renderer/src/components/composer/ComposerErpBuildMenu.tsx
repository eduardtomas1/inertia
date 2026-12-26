import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Check, Hammer } from "lucide-react";

import { effectiveAccessMode } from "@shared/access-modes";
import {
  ERP_BUILD_POLICIES,
  ERP_BUILD_POLICY_LABELS,
  ERP_WORKSPACE_LABELS,
  erpBuildEnforcement,
  erpBuildEnforcementText,
  erpBuildPolicyDescription,
  type ErpBuildControlState,
  type ErpBuildPolicy,
} from "@shared/erp-build-policy";
import { BACKEND_SETTINGS_PROVIDER_NAMES } from "../../utils/backendSettingsModel";
import { menuId } from "./config";
import { TooltipButton } from "../TooltipButton";
import type { ComposerErpBuildControlProps } from "./erpBuildControlTypes";
import { ERP_BUILD_CONTROL_FAILED, type ErpBuildControlClient } from "./erpBuildControlClient";

const CHIP_LABELS: Readonly<Record<ErpBuildPolicy, string>> = {
  "user-runs": "ERP: you run",
  "agent-runs": "ERP: agent runs",
};

interface ComposerErpBuildMenuProps extends ComposerErpBuildControlProps {
  client: ErpBuildControlClient;
  /** The chat's current state; only rendered when it applies. */
  state: ErpBuildControlState;
  onState: (state: ErpBuildControlState) => void;
}

/**
 * The chip and menu of the ERP build control, loaded lazily by
 * `ComposerErpBuildControl` only for chats the policy applies to. The note
 * says honestly how far Inertia can hold the agent to the choice on the chat's
 * current provider and access mode.
 */
export function ComposerErpBuildMenu({
  conversation,
  disabled,
  compact,
  menuController,
  client,
  state,
  onState: setState,
}: ComposerErpBuildMenuProps): React.JSX.Element {
  const {
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    handleComposerMenuNavigation,
    handleComposerMenuTriggerKeyDown,
  } = menuController;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = menu === "erp";
  const conversationId = conversation.id;

  // Identifies the save the menu is waiting for. Switching chats (or the menu
  // unmounting while the next chat loads) abandons it: a save that finishes
  // afterwards still reports its chat's state, which the parent keeps only for
  // that chat, but must not close, unlock or mark an error on the menu of the
  // chat now shown.
  const saveRef = useRef(0);

  useEffect(() => { setError(null); }, [conversationId, open]);
  useEffect(() => {
    setPending(false);
    return () => { saveRef.current += 1; };
  }, [conversationId]);

  const choose = (policy: ErpBuildPolicy): void => {
    if (policy === state.policy && state.source === "conversation") {
      dismissMenu("selection");
      return;
    }
    const save = (saveRef.current += 1);
    setPending(true);
    setError(null);
    client.set(conversationId, policy).then(
      (next) => {
        setState(next);
        if (saveRef.current !== save) return;
        setPending(false);
        dismissMenu("selection");
      },
      () => {
        if (saveRef.current !== save) return;
        setPending(false);
        setError(ERP_BUILD_CONTROL_FAILED);
      },
    );
  };

  const providerName = BACKEND_SETTINGS_PROVIDER_NAMES[conversation.providerId];
  const enforcement = erpBuildEnforcement(
    conversation.modelSelection.harnessId,
    effectiveAccessMode(conversation.providerId, conversation.accessMode),
    conversation.interactionMode,
  );
  const environment = state.workspace ? ERP_WORKSPACE_LABELS[state.workspace] : "Etendo/Openbravo";
  const current = ERP_BUILD_POLICY_LABELS[state.policy];

  return (
    <div className="popover-anchor composer-setting-control composer-erp-build-control">
      <TooltipButton
        ref={(node) => setMenuTrigger("erp", node)}
        type="button"
        className={clsx("composer-pill composer-setting-trigger composer-chip", open && "is-active")}
        aria-label={`Choose who runs ${environment} builds and deploys. Current: ${current}.`}
        aria-haspopup="menu"
        aria-controls={menuId("erp")}
        aria-expanded={open}
        disabled={disabled || pending}
        tooltip={compact ? CHIP_LABELS[state.policy] : ""}
        describeTooltip={false}
        data-composer-setting="erp-builds"
        onClick={() => toggleMenu("erp")}
        onKeyDown={(event) => handleComposerMenuTriggerKeyDown("erp", event)}
      >
        <Hammer className="composer-setting-icon" size={14} aria-hidden="true" />
        <span className="composer-setting-value">{CHIP_LABELS[state.policy]}</span>
      </TooltipButton>
      {open && (
        <div
          ref={(node) => setMenuPopover("erp", node)}
          id={menuId("erp")}
          className="composer-popover composer-setting-popover access-popover composer-erp-build-popover"
          role="menu"
          aria-label={`${environment} builds and deploys`}
          onKeyDown={handleComposerMenuNavigation}
        >
          {ERP_BUILD_POLICIES.map((policy) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={state.policy === policy}
              key={policy}
              disabled={pending}
              onClick={() => choose(policy)}
            >
              <span>
                <strong>{ERP_BUILD_POLICY_LABELS[policy]}</strong>
                <small>{erpBuildPolicyDescription(policy)}</small>
              </span>
              {state.policy === policy && <Check className="composer-option-check" size={14} aria-hidden="true" />}
            </button>
          ))}
          {state.policy === "user-runs" && <p>{erpBuildEnforcementText(providerName, enforcement)}</p>}
          {state.source === "parent" && <p>Follows the chat that started this one until you choose here.</p>}
          <p>A change applies from the next message.</p>
          {error && <p className="composer-control-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
