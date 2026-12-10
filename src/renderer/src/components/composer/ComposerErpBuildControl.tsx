import { useContext, useEffect, useState } from "react";
import clsx from "clsx";
import { Check, Hammer } from "lucide-react";

import { effectiveAccessMode } from "@shared/access-modes";
import type { Conversation } from "@shared/contracts";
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
import type { ComposerMenuController } from "./useComposerMenus";
import { ERP_BUILD_CONTROL_FAILED, ErpBuildControlContext } from "./erpBuildControlClient";

const CHIP_LABELS: Readonly<Record<ErpBuildPolicy, string>> = {
  "user-runs": "ERP: you run",
  "agent-runs": "ERP: agent runs",
};

interface ComposerErpBuildControlProps {
  conversation: Pick<Conversation, "id" | "providerId" | "modelSelection" | "accessMode" | "interactionMode">;
  disabled: boolean;
  /** The composer's shared chip chevron. */
  chevron: React.ReactNode;
  menuController: Pick<
    ComposerMenuController,
    | "menu"
    | "toggleMenu"
    | "dismissMenu"
    | "setMenuTrigger"
    | "setMenuPopover"
    | "handleComposerMenuNavigation"
    | "handleComposerMenuTriggerKeyDown"
  >;
}

/**
 * Chooses who runs Etendo/Openbravo build, database update and deploy actions
 * in this chat. Shown only for ERP workspaces or chats that already carry a
 * choice; the note says honestly how far Inertia can hold the agent to it on
 * the chat's current provider and access mode.
 */
export function ComposerErpBuildControl({
  conversation,
  disabled,
  chevron,
  menuController,
}: ComposerErpBuildControlProps): React.JSX.Element | null {
  const client = useContext(ErpBuildControlContext);
  const {
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    handleComposerMenuNavigation,
    handleComposerMenuTriggerKeyDown,
  } = menuController;
  const [state, setState] = useState<ErpBuildControlState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = menu === "erp";
  const conversationId = conversation.id;

  // Read on chat change from the runtime's short detection cache, and again
  // with fresh workspace markers when the menu opens (only in ERP chats), so
  // a choice made in another window shows up without re-reading on every
  // chat switch.
  useEffect(() => {
    if (!client) return;
    let active = true;
    client.read(conversationId).then(
      (next) => { if (active) setState(next); },
      () => undefined,
    );
    return () => { active = false; };
  }, [client, conversationId]);
  useEffect(() => {
    if (!client || !open) return;
    let active = true;
    client.read(conversationId, { fresh: true }).then(
      (next) => { if (active) setState(next); },
      () => undefined,
    );
    return () => { active = false; };
  }, [client, conversationId, open]);

  useEffect(() => { setError(null); }, [conversationId, open]);

  if (!client || !state || state.conversationId !== conversationId || !state.applies) return null;

  const choose = (policy: ErpBuildPolicy): void => {
    if (policy === state.policy && state.source === "conversation") {
      dismissMenu("selection");
      return;
    }
    setPending(true);
    setError(null);
    client.set(conversationId, policy).then(
      (next) => {
        setState(next);
        setPending(false);
        dismissMenu("selection");
      },
      () => {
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
      <button
        ref={(node) => setMenuTrigger("erp", node)}
        type="button"
        className={clsx("composer-pill composer-setting-trigger composer-chip", open && "is-active")}
        aria-label={`Choose who runs ${environment} builds and deploys. Current: ${current}.`}
        aria-haspopup="menu"
        aria-controls={menuId("erp")}
        aria-expanded={open}
        disabled={disabled || pending}
        data-composer-setting="erp-builds"
        onClick={() => toggleMenu("erp")}
        onKeyDown={(event) => handleComposerMenuTriggerKeyDown("erp", event)}
      >
        <Hammer className="composer-setting-icon" size={16} aria-hidden="true" />
        <span className="composer-setting-value">{CHIP_LABELS[state.policy]}</span>
        {chevron}
      </button>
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
