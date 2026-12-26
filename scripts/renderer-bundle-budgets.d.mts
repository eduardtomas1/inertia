export const CEILING_HEADROOM_BYTES: number;
export const CEILINGS_FILE: string;
export const ACCEPT_GROWTH_COMMAND: string;

export type ClosureBytes = Record<string, number>;

export interface BudgetOptions {
  write: boolean;
  jsonPath: string | null;
}

export interface BudgetRow {
  name: string;
  measured: number | null;
  ceiling: number | null;
  headroom: number | null;
  status: "within" | "over" | "unbudgeted" | "unmeasured";
}

export interface BudgetReport {
  rows: BudgetRow[];
  ok: boolean;
}

export function parseBudgetArguments(argv: readonly string[]): BudgetOptions;
export function ceilingsFor(measurements: ClosureBytes): ClosureBytes;
export function parseCeilings(text: string): ClosureBytes;
export function serializeCeilings(ceilings: ClosureBytes): string;
export function compareBudgets(measurements: ClosureBytes, ceilings: ClosureBytes): BudgetReport;
export function budgetSnapshot(report: BudgetReport): { measured: ClosureBytes; ceilings: ClosureBytes };
export function budgetTable(report: BudgetReport): string;
export function budgetFailures(report: BudgetReport): string[];
export function failureReport(report: BudgetReport): string;
export function failureSummary(report: BudgetReport): string;
export function enforceRendererBundleBudgets(input: {
  measurements: ClosureBytes;
  options: BudgetOptions;
  ceilingsPath: string;
  summaryPath?: string;
  print: (text: string) => void;
  printError: (text: string) => void;
}): Promise<boolean>;
