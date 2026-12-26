import { createSurfaceLoader } from "../utils/surfaceLoader";

export const loadWhatsNew = createSurfaceLoader(() => import("./whats-new/WhatsNew"));
