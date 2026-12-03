export type ChangeTier =
  | "docs"
  | "gate_only"
  | "renderer"
  | "provider"
  | "cad"
  | "os_packaging"
  | "primary"
  | "native";

export type OsPackagingTarget = "linux" | "windows" | "macos";

export interface ClassifyChangedPathsOptions {
  versionOnlyPackageFiles?: Iterable<string>;
}

export interface ChangeClassification {
  tier: ChangeTier;
  fullCertification: boolean;
  nativeArchitecture: boolean;
  documentationOnly: boolean;
  cad: boolean;
  provider: boolean;
  renderer: boolean;
  userDocs: boolean;
  performanceSmoke: boolean;
  osPackaging: OsPackagingTarget[];
  reasons: string[];
}

export const CHANGE_TIERS: readonly ChangeTier[];

export function classifyChangedPaths(
  inputPaths: readonly string[],
  options?: ClassifyChangedPathsOptions,
): ChangeClassification;
