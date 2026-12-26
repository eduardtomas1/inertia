import type { CSSProperties } from "react";

import { PROJECT_COLOR_PALETTE } from "@shared/project-colors";
import type { ProjectProfile, ProjectProfileDraft } from "@shared/project-profiles";

export interface ProfileActions {
  create: (profileId: string, draft: ProjectProfileDraft) => void;
  update: (profileId: string, update: Partial<ProjectProfileDraft>) => void;
  remove: (profileId: string) => void;
  reorder: (profileIds: readonly string[]) => void;
}

export function profileTintStyle(color: ProjectProfile["color"]): CSSProperties {
  const tints = PROJECT_COLOR_PALETTE[color];
  return { "--project-tint-light": tints.light, "--project-tint-dark": tints.dark } as CSSProperties;
}
