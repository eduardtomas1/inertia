import * as hostPaths from "node:path";

type PathRules = Pick<typeof hostPaths, "isAbsolute" | "relative" | "sep">;

function staysBelow(child: string, paths: PathRules): boolean {
  return child !== ".." && !child.startsWith(`..${paths.sep}`) && !paths.isAbsolute(child);
}

export function isInsideOrEqual(root: string, target: string, paths: PathRules = hostPaths): boolean {
  return staysBelow(paths.relative(root, target), paths);
}

export function isStrictlyInside(root: string, target: string, paths: PathRules = hostPaths): boolean {
  const child = paths.relative(root, target);
  return child !== "" && staysBelow(child, paths);
}
