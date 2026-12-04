import { composerFocusRestorer } from "../../utils/composerFocusRestore";

export async function runRequestResponse(
  origin: HTMLElement | null,
  setBusy: (busy: boolean) => void,
  respond: () => Promise<void>,
): Promise<boolean> {
  const restoreFocus = composerFocusRestorer(origin);
  setBusy(true);
  try {
    await respond();
  } catch {
    return false;
  } finally {
    setBusy(false);
  }
  restoreFocus();
  return true;
}
