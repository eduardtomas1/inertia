import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useDismissibleMenu } from "../../hooks/useDismissibleMenu";
import { menuId } from "./config";
import type { ComposerMenu } from "./types";
import { navigateMenuItems } from "../../utils/menuKeyboard";

export interface ComposerMenuController {
  menu: ComposerMenu | null;
  toggleMenu: (menu: ComposerMenu) => void;
  dismissMenu: (reason: "escape" | "selection" | "context-change") => void;
  setMenuTrigger: (menu: ComposerMenu, node: HTMLButtonElement | HTMLTextAreaElement | null) => void;
  setMenuPopover: (menu: ComposerMenu, node: HTMLDivElement | null) => void;
  handleNestedMenuNavigation: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  handleComposerMenuNavigation: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  handleComposerMenuTriggerKeyDown: (
    menuName: ComposerMenu,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => void;
}

export function useComposerMenus(): ComposerMenuController {
  const {
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger: setDismissibleMenuTrigger,
    setMenuPopover: setDismissibleMenuPopover,
  } = useDismissibleMenu<ComposerMenu>();
  const menuTriggerRefs = useRef(new Map<ComposerMenu, HTMLButtonElement | HTMLTextAreaElement>());
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);

  const menuRef = useRef(menu);
  menuRef.current = menu;

  const setMenuTrigger = useCallback((
    name: ComposerMenu,
    node: HTMLButtonElement | HTMLTextAreaElement | null,
  ): void => {
    setDismissibleMenuTrigger(name, node);
    if (node) menuTriggerRefs.current.set(name, node);
    else menuTriggerRefs.current.delete(name);
  }, [setDismissibleMenuTrigger]);

  const setMenuPopover = useCallback((
    name: ComposerMenu,
    node: HTMLDivElement | null,
  ): void => {
    setDismissibleMenuPopover(name, node);
    if (node) {
      menuPopoverRef.current = node;
    } else menuPopoverRef.current = null;
  }, [setDismissibleMenuPopover]);

  useLayoutEffect(() => {
    if (!menu) return;
    const popover = menuPopoverRef.current;
    const trigger = menuTriggerRefs.current.get(menu);
    if (!trigger || !popover) return;
    let active = true;
    let stopObserving: (() => void) | null = null;
    void import("../../utils/composerPopoverPlacement").then((module) => {
      if (!active) return;
      stopObserving = module.observeComposerPopover(trigger, popover);
    });
    return () => {
      active = false;
      stopObserving?.();
    };
  }, [menu]);

  const handleNestedMenuNavigation = useCallback((
    event: React.KeyboardEvent<HTMLDivElement>,
  ): void => navigateMenuItems(event, "button:not(:disabled)"), []);

  const handleComposerMenuNavigation = useCallback((
    event: React.KeyboardEvent<HTMLDivElement>,
  ): void => navigateMenuItems(event, ":scope > button:not(:disabled)"), []);

  const handleComposerMenuTriggerKeyDown = useCallback((
    menuName: ComposerMenu,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ): void => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (menuRef.current !== menuName) toggleMenu(menuName);
    const edge = event.key === "ArrowUp" ? "last" : "first";
    void import("../../utils/composerPopoverPlacement").then((module) =>
      module.focusComposerPopoverEdge(menuId(menuName), edge));
  }, [toggleMenu]);

  return useMemo(() => ({
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    handleNestedMenuNavigation,
    handleComposerMenuNavigation,
    handleComposerMenuTriggerKeyDown,
  }), [
    dismissMenu,
    handleNestedMenuNavigation,
    handleComposerMenuNavigation,
    handleComposerMenuTriggerKeyDown,
    menu,
    setMenuPopover,
    setMenuTrigger,
    toggleMenu,
  ]);
}
