import { realpathSync } from "node:fs";

import type { ErpWorkspaceKind } from "../../shared/erp-build-policy";
import { readContainedFileSync } from "../contained-file-read";

/**
 * Detects an Etendo or Openbravo ERP environment at a workspace root.
 *
 * Only marker files at fixed paths under the root are read, through the
 * contained reader (realpath containment, no symlinked directories or files, a
 * size bound), so detection never reads outside the workspace. A workspace
 * opened at a module directory is detected by the module descriptor it carries.
 */
export interface ErpWorkspaceDetection {
  kind: ErpWorkspaceKind;
  markers: string[];
}

const MAX_PROPERTIES_BYTES = 1024 * 1024;
const MAX_BUILD_FILE_BYTES = 1024 * 1024;
const ETENDO_GRADLE_MARKERS = /com\.etendoerp\.gradleplugin|com\.etendoerp\.platform/u;
const OPENBRAVO_ANT_TARGET = /<target\b[^>]*\bname\s*=\s*["']update\.database["']/u;
const OPENBRAVO_MENTION = /openbravo/iu;

const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 256;

function readText(root: string, path: string, maxBytes: number): string | null {
  try {
    return readContainedFileSync(root, path, maxBytes, "ERP workspace marker").content.toString("utf8");
  } catch {
    return null;
  }
}

export function detectErpWorkspace(workspacePath: string): ErpWorkspaceDetection | null {
  let root: string;
  try {
    root = realpathSync(workspacePath);
  } catch {
    return null;
  }
  const markers: string[] = [];
  const properties = readText(root, "config/Openbravo.properties", MAX_PROPERTIES_BYTES) !== null;
  if (properties) markers.push("config/Openbravo.properties");
  const template = readText(root, "config/Openbravo.properties.template", MAX_PROPERTIES_BYTES) !== null;
  if (template) markers.push("config/Openbravo.properties.template");
  const gradle = ["build.gradle", "build.gradle.kts"].find((path) => {
    const text = readText(root, path, MAX_BUILD_FILE_BYTES);
    return text !== null && ETENDO_GRADLE_MARKERS.test(text);
  });
  if (gradle) markers.push(gradle);
  const moduleDescriptor = readText(root, "src-db/database/sourcedata/AD_MODULE.xml", MAX_PROPERTIES_BYTES);
  if (moduleDescriptor !== null && /<AD_MODULE\b/u.test(moduleDescriptor)) {
    markers.push("src-db/database/sourcedata/AD_MODULE.xml");
  }
  const buildXml = readText(root, "build.xml", MAX_BUILD_FILE_BYTES);
  const antBuild = buildXml !== null && OPENBRAVO_ANT_TARGET.test(buildXml) && OPENBRAVO_MENTION.test(buildXml);
  if (antBuild) markers.push("build.xml");
  if (markers.length === 0) return null;
  if (gradle) return { kind: "etendo", markers };
  if (antBuild) return { kind: "openbravo", markers };
  // No build marker (a configured environment or a module directory): Etendo
  // builds with Gradle, Openbravo with Ant.
  const usesGradle = ["gradlew", "gradlew.bat", "build.gradle", "build.gradle.kts"]
    .some((path) => readText(root, path, MAX_BUILD_FILE_BYTES) !== null);
  return { kind: usesGradle ? "etendo" : "openbravo", markers };
}

interface CachedDetection {
  at: number;
  detection: ErpWorkspaceDetection | null;
}

/** Bounded, short-lived cache so turn starts do not re-read the same markers. */
export class ErpWorkspaceDetector {
  private readonly entries = new Map<string, CachedDetection>();

  constructor(
    private readonly detect: (path: string) => ErpWorkspaceDetection | null = detectErpWorkspace,
    private readonly now: () => number = Date.now,
  ) {}

  detectAt(workspacePath: string, options: { fresh?: boolean } = {}): ErpWorkspaceDetection | null {
    const cached = this.entries.get(workspacePath);
    const time = this.now();
    if (!options.fresh && cached && time - cached.at >= 0 && time - cached.at < CACHE_TTL_MS) {
      return cached.detection;
    }
    const detection = this.detect(workspacePath);
    this.entries.delete(workspacePath);
    this.entries.set(workspacePath, { at: time, detection });
    while (this.entries.size > MAX_CACHE_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
    return detection;
  }
}
