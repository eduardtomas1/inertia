import { useEffect, type RefObject } from "react";

export function useFocusOutDismiss(
  anchorRef: RefObject<HTMLElement | null>,
  open: boolean,
  dismiss: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const handleFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof Node && !anchorRef.current?.contains(target)) dismiss();
    };
    const handleWindowBlur = (): void => dismiss();
    document.addEventListener("focusin", handleFocusIn);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [anchorRef, dismiss, open]);
}
