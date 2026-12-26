export function loadRequestStatuses(): Promise<typeof import("./RequestStatuses")> {
  return import("./RequestStatuses");
}

export function loadLimitResetStatus(): Promise<typeof import("./LimitResetStatus")> {
  return import("./LimitResetStatus");
}
