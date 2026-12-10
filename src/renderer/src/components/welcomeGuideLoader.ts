import { createSurfaceLoader } from "../utils/surfaceLoader";

/**
 * The welcome guide chunk, which also holds the Help guide and surface help.
 * It lives apart from lazySurfaceLoaders so surfaces those loaders import,
 * such as the Changes toolbar, can offer help without an import cycle.
 */
export const loadWelcomeGuide = createSurfaceLoader(() => import("./welcome-guide/WelcomeGuide"));
