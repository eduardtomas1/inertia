export type WorkOpening = `conversation:${string}` | `project:${string}` | "new-project";

interface PendingOpening {
  opening: WorkOpening;
  overruled: boolean;
}

let pending: PendingOpening[] = [];

export function withWorkOpening<Result>(
  opening: WorkOpening | null,
  dispatch: () => Promise<Result>,
): Promise<Result> {
  if (!opening) return dispatch();
  const entry = { opening, overruled: false };
  pending.push(entry);
  return dispatch().catch((error: unknown) => {
    pending = pending.filter((candidate) => candidate !== entry);
    throw error;
  });
}

export function overruleWorkOpenings(): void {
  for (const entry of pending) entry.overruled = true;
}

export function settleWorkOpening(...openings: WorkOpening[]): { overruled: boolean } {
  for (const opening of openings) {
    const index = pending.map((entry) => entry.opening).lastIndexOf(opening);
    if (index < 0) continue;
    const { overruled } = pending[index]!;
    pending = pending.slice(index + 1);
    return { overruled };
  }
  return { overruled: false };
}
