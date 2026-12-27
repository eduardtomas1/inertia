import type { Conversation } from "@shared/contracts";
import type { ComposerMenuController } from "./useComposerMenus";

/** Props shared by the ERP build control's eager gate and its lazy menu. */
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
