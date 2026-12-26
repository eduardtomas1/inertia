import type { RuntimeDatabaseStartupRecoveryReport } from "../node/runtime-process-protocol.js";
import type {
  RuntimeProcessRecord,
  RuntimeSupervisorPhase,
  RuntimeSupervisorSnapshot,
} from "./runtime-supervisor-types.js";

export interface RuntimeSupervisorState {
  current: RuntimeProcessRecord | null;
  readonly quarantined: Set<RuntimeProcessRecord>;
  phase: RuntimeSupervisorPhase;
  generation: number;
  websocketUrl: string | null;
  restartAttempt: number;
  lastError: string | null;
  startupBlockerCode: RuntimeSupervisorSnapshot["startupBlockerCode"];
  databaseRecoveryReport: RuntimeDatabaseStartupRecoveryReport | null;
  databaseRecoveryNoticePending: boolean;
  desiredRunning: boolean;
  lifecycle: "unused" | "started" | "closed";
  restartBlocked: boolean;
  liveModernDarwinRecoveryEligible: boolean;
  unconfirmedRestarts: number;
  priorGenerationsUnrecovered: boolean;
  resolveStop: ((confirmed: boolean) => void) | null;
}

export function createRuntimeSupervisorState(): RuntimeSupervisorState {
  return {
    current: null,
    quarantined: new Set(),
    phase: "idle",
    generation: 0,
    websocketUrl: null,
    restartAttempt: 0,
    lastError: null,
    startupBlockerCode: null,
    databaseRecoveryReport: null,
    databaseRecoveryNoticePending: false,
    desiredRunning: false,
    lifecycle: "unused",
    restartBlocked: false,
    liveModernDarwinRecoveryEligible: false,
    unconfirmedRestarts: 0,
    priorGenerationsUnrecovered: false,
    resolveStop: null,
  };
}
