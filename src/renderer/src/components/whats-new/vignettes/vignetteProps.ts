import type { ComponentType } from "react";

export interface VignetteProps {
  playing: boolean;
}

export type Vignette = ComponentType<VignetteProps>;
