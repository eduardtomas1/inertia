export function sameInstant(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return !left && !right;
  return Date.parse(left) === Date.parse(right);
}

export function stillAhead(until: string | null | undefined): string | null {
  return until && Date.parse(until) > Date.now() ? until : null;
}
