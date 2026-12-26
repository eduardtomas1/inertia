export function useAnchoredDetailsToggle(
  onBeforeToggle?: () => void,
  onAfterToggle?: () => void,
): {
  onClickCapture: () => void;
  onClick: () => void;
} {
  return {
    // Claim navigation before the native toggle, but after pointer release.
    // Doing this on press can move the summary out from under the pointer.
    onClickCapture: () => onBeforeToggle?.(),
    onClick: () => {
      window.requestAnimationFrame(() => {
        onAfterToggle?.();
      });
    },
  };
}
