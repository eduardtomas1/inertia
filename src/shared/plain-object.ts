export function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function plainObjectOrNull(value: unknown): Record<string, unknown> | null {
  return plainObject(value) ? value : null;
}
