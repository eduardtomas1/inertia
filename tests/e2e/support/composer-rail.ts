import type { Locator } from "@playwright/test";

export const measureComposerRail = async (composer: Locator): Promise<{
  dockWidth: number;
  columnWidth: number;
  containerType: string;
  toolbarFits: boolean;
  groupsContained: boolean;
  groupGaps: number[];
  railGap: number;
  attachmentBeforeMessage: boolean | null;
}> => composer.evaluate((dock) => {
  const toolbar = dock.querySelector<HTMLElement>(".composer-toolbar");
  const shell = dock.closest<HTMLElement>(".composer-shell");
  const shellStyle = shell ? getComputedStyle(shell) : null;
  const groups = [
    dock.querySelector<HTMLElement>(".composer-options"),
    dock.querySelector<HTMLElement>(".composer-actions"),
    dock.querySelector<HTMLElement>(".composer-tools"),
  ].flatMap((group) => group ? [group.getBoundingClientRect()] : []);
  const toolbarBounds = toolbar?.getBoundingClientRect();
  const attachmentBounds = dock.querySelector<HTMLElement>(
    ".composer-attachments",
  )?.getBoundingClientRect();
  const textareaBounds = dock.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Message"]',
  )?.getBoundingClientRect();
  return {
    dockWidth: dock.getBoundingClientRect().width,
    columnWidth: shell && shellStyle
      ? shell.getBoundingClientRect().width
        - Number.parseFloat(shellStyle.paddingLeft)
        - Number.parseFloat(shellStyle.paddingRight)
      : Number.NaN,
    containerType: getComputedStyle(dock).containerType,
    toolbarFits: Boolean(
      toolbar
      && toolbar.scrollWidth <= toolbar.clientWidth + 1
    ),
    groupsContained: Boolean(
      toolbarBounds
      && groups.length === 3
      && groups.every((bounds) =>
        bounds.left >= toolbarBounds.left - 1
        && bounds.right <= toolbarBounds.right + 1),
    ),
    groupGaps: groups.slice(1).map((bounds, index) =>
      bounds.left - groups[index]!.right),
    railGap: Number.parseFloat(getComputedStyle(dock.querySelector(".composer-primary-rail")!).columnGap),
    attachmentBeforeMessage: attachmentBounds && textareaBounds
      ? attachmentBounds.bottom <= textareaBounds.top
      : null,
  };
});
