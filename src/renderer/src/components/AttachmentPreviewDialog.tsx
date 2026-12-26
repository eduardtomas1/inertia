import { Suspense } from "react";

import type { AttachmentPreviewSource } from "../utils/composerAttachments";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { lazySurface } from "./lazySurface";
import { failedDialog } from "./surfaceFailure";

const DeferredAttachmentPreviewDialog = lazySurface(async () => ({
  default: (await import("./DocumentAttachmentPreview"))
    .AttachmentPreviewDialog,
}), failedDialog("The attachment preview"));

type AttachmentPreviewDialogProps = {
  attachment: AttachmentPreviewSource;
  onClose: () => void;
};

export function AttachmentPreviewDialog(
  props: AttachmentPreviewDialogProps,
): React.JSX.Element {
  // Reserve the trusted overlay before the deferred document viewer arrives.
  useNativePreviewSuspension(true);
  return (
    <Suspense fallback={null}>
      <DeferredAttachmentPreviewDialog {...props} />
    </Suspense>
  );
}
