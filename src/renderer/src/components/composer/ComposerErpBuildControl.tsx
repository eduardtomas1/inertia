import { useContext, useEffect, useState } from "react";

import type { Conversation } from "@shared/contracts";
import type { ErpBuildControlState } from "@shared/erp-build-policy-contract";
import { createSurfaceLoader } from "../../utils/surfaceLoader";
import type { ComposerMenuController } from "./useComposerMenus";
import { ErpBuildControlContext } from "./erpBuildControlClient";

export interface ComposerErpBuildControlProps {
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

/** The chip, menu, labels and enforcement notes; loaded only for ERP chats. */
export const loadComposerErpBuildMenu = createSurfaceLoader(() => import("./ComposerErpBuildMenu"));

/**
 * Chooses who runs Etendo/Openbravo build, database update and deploy actions
 * in this chat. This eager part only reads whether the policy applies to the
 * chat; the control itself is a lazy chunk loaded for ERP workspaces or chats
 * that already carry a choice, and nothing renders until it has loaded, so
 * other chats never load it and ERP chats see no placeholder.
 */
export function ComposerErpBuildControl(props: ComposerErpBuildControlProps): React.JSX.Element | null {
  const client = useContext(ErpBuildControlContext);
  const [state, setState] = useState<ErpBuildControlState | null>(null);
  const [, setLoads] = useState(0);
  const open = props.menuController.menu === "erp";
  const conversationId = props.conversation.id;
  const current = client !== null && state !== null && state.conversationId === conversationId && state.applies
    ? state
    : null;
  const Menu = loadComposerErpBuildMenu.peek()?.ComposerErpBuildMenu ?? null;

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

  // A failed load renders nothing and is tried again on the next chat that
  // the policy applies to (the loader forgets a failed attempt).
  const loadWanted = current !== null && Menu === null;
  useEffect(() => {
    if (!loadWanted) return;
    let active = true;
    void loadComposerErpBuildMenu().then(
      () => { if (active) setLoads((loads) => loads + 1); },
      () => undefined,
    );
    return () => { active = false; };
  }, [loadWanted, conversationId]);

  if (!client || !current || !Menu) return null;
  return <Menu {...props} client={client} state={current} onState={setState} />;
}
