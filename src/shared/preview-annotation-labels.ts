import type { PreviewAnnotation } from "./preview-annotation";

export function shortPreviewAnnotationSelector(selector: string): string {
  const segments = selector.split(/\s*>>>\s*/u);
  const leaf = (segments[segments.length - 1] ?? selector).trim();
  const parts = leaf.split(/\s*>\s*/u);
  const last = (parts[parts.length - 1] ?? leaf).trim();
  return last.length > 48 ? `${last.slice(0, 47)}…` : last;
}

export function previewAnnotationChipLabel(annotation: PreviewAnnotation): {
  title: string;
  subtitle: string;
} {
  const target = annotation.name.trim()
    || shortPreviewAnnotationSelector(annotation.selector)
    || annotation.role.trim()
    || annotation.tagName?.trim()
    || "Page element";
  const subtitle = annotation.comment.trim() || annotation.selector;
  return { title: target, subtitle };
}

export function previewAnnotationContextLabel(annotation: PreviewAnnotation): string {
  const { title } = previewAnnotationChipLabel(annotation);
  return `Page annotation · ${title}`.slice(0, 200);
}
