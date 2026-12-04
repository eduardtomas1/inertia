import clsx from "clsx";
import { FolderGit2 } from "lucide-react";
import type { Project } from "@shared/contracts";
import { useProjectColorRevision } from "../../lib/projectColorTints";
import { ProjectIcon, projectTintStyle } from "../ProjectIcon";
import "./project-mark.css";

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

function initial(word: string | undefined): string {
  const glyph = word ? Array.from(word)[0] : undefined;
  return glyph ? Array.from(glyph.toLocaleUpperCase())[0] ?? glyph : "";
}

export function projectMonogram(name: string): string {
  const words = name.normalize("NFKC").trim().match(WORD) ?? [];
  const first = words[0];
  if (!first) return "P";
  const glyphs = Array.from(first);
  const digit = glyphs.slice(1).find((glyph) => /\p{N}/u.test(glyph));
  const second = digit ?? (words.length > 1 ? initial(words.at(-1)) : initial(glyphs[1]));
  return `${initial(first)}${second}`;
}

type ProjectMarkSource = Pick<Project, "name" | "preferences" | "workspaceKind">;

export function ProjectMark({ project, size = 14 }: {
  project: ProjectMarkSource | null | undefined;
  size?: number;
}): React.JSX.Element {
  useProjectColorRevision();
  if (!project) return <FolderGit2 size={size} aria-hidden="true" />;
  if (project.workspaceKind === "scratch" || project.preferences?.icon) {
    return <ProjectIcon project={project} size={size} />;
  }
  const tint = projectTintStyle(project);
  return (
    <span
      aria-hidden="true"
      className={clsx("project-monogram", tint && "has-project-tint")}
      data-project-tinted={tint ? "true" : undefined}
      style={{ ...tint, "--project-monogram-size": `${size}px` } as React.CSSProperties}
    >
      {projectMonogram(project.name)}
    </span>
  );
}
