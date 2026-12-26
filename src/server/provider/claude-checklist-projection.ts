import { MAX_AGENT_PLAN_STEPS } from "../../shared/agent-plan";
import { clipCodeUnits } from "../../shared/code-units";
import type { AgentHarnessEmitter } from "./agent-harness";
import {
  boundedClaudeIdentifier as boundedIdentifier,
  MAX_CLAUDE_TRACKED_MESSAGE_IDS as MAX_TRACKED_MESSAGE_IDS,
} from "./claude-message-projector-support";
import type { AgentPlanStep } from "./interactions";
import { plainObjectOrNull } from "../../shared/plain-object";

const MAX_CLAUDE_CHECKLIST_STEP_CHARS = 1_000;
const MAX_CLAUDE_CHECKLIST_SESSIONS = 64;
const CLAUDE_CHECKLIST_TOOLS: ReadonlySet<string> = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList"]);

type ClaudeChecklistStatus = Exclude<AgentPlanStep["status"], "cancelled">;
export interface ClaudeChecklistTasks {
  readonly steps: Map<string, AgentPlanStep>;
  listed: boolean;
}

interface ClaudeChecklistCall {
  name: string;
  input: Record<string, unknown>;
}

function checklistStatus(value: unknown): ClaudeChecklistStatus | null {
  if (value === "pending" || value === "completed") return value;
  return value === "in_progress" ? "inProgress" : null;
}

function checklistText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? clipCodeUnits(text, MAX_CLAUDE_CHECKLIST_STEP_CHARS) : null;
}

function checklistTask(value: unknown): { id: string; step: AgentPlanStep } | null {
  const task = plainObjectOrNull(value);
  const id = boundedIdentifier(task?.id);
  const step = checklistText(task?.subject);
  const status = checklistStatus(task?.status);
  return id && step && status ? { id, step: { step, status } } : null;
}

function checklistTodo(value: unknown): AgentPlanStep | null {
  const todo = plainObjectOrNull(value);
  const step = checklistText(todo?.content);
  const status = checklistStatus(todo?.status);
  return step && status ? { step, status } : null;
}

export class ClaudeChecklistSessions {
  private readonly sessions = new Map<string, ClaudeChecklistTasks>();

  tasks(sessionId: string | undefined, resumed = false): ClaudeChecklistTasks {
    if (!sessionId) return { steps: new Map(), listed: true };
    const tasks = this.sessions.get(sessionId) ?? { steps: new Map(), listed: !resumed };
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, tasks);
    if (this.sessions.size > MAX_CLAUDE_CHECKLIST_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (typeof oldest === "string") this.sessions.delete(oldest);
    }
    return tasks;
  }
}

export class ClaudeChecklistProjection {
  private readonly calls = new Map<string, ClaudeChecklistCall>();

  constructor(
    private readonly emitter: AgentHarnessEmitter,
    private readonly tasks: () => ClaudeChecklistTasks,
  ) {}

  start(
    name: string,
    activityId: string | undefined,
    input: Record<string, unknown> | null,
  ): void {
    if (!activityId || !input || !CLAUDE_CHECKLIST_TOOLS.has(name)) return;
    this.calls.delete(activityId);
    this.calls.set(activityId, { name, input });
    if (this.calls.size <= MAX_TRACKED_MESSAGE_IDS) return;
    const oldest = this.calls.keys().next().value;
    if (typeof oldest === "string") this.calls.delete(oldest);
  }

  result(activityId: string, failed: boolean, output: unknown): void {
    const call = this.calls.get(activityId);
    if (!call) return;
    this.calls.delete(activityId);
    const record = plainObjectOrNull(output);
    if (failed || !record) return;
    if (call.name === "TodoWrite") {
      this.todoWrite(record.newTodos);
      return;
    }
    const tasks = this.tasks();
    if (call.name !== "TaskList" && !tasks.listed) return;
    const steps = tasks.steps;
    if (call.name === "TaskCreate") {
      const task = plainObjectOrNull(record.task);
      const id = boundedIdentifier(task?.id);
      const step = checklistText(task?.subject) ?? checklistText(call.input.subject);
      if (!id || !step) return;
      if (!steps.has(id) && steps.size >= MAX_AGENT_PLAN_STEPS) return;
      steps.set(id, { step, status: "pending" });
    } else if (call.name === "TaskUpdate") {
      const id = boundedIdentifier(call.input.taskId);
      const task = id ? steps.get(id) : undefined;
      if (record.success !== true || !id || !task) return;
      if (call.input.status === "deleted") {
        steps.delete(id);
      } else {
        const status = checklistStatus(call.input.status);
        const step = checklistText(call.input.subject);
        if (!status && !step) return;
        steps.set(id, { step: step ?? task.step, status: status ?? task.status });
      }
    } else {
      if (!Array.isArray(record.tasks)) return;
      const listed = record.tasks.slice(0, MAX_AGENT_PLAN_STEPS).flatMap((value) => {
        const task = checklistTask(value);
        return task ? [task] : [];
      });
      if (record.tasks.length > 0 && listed.length === 0) return;
      steps.clear();
      for (const { id, step } of listed) steps.set(id, step);
      tasks.listed = true;
    }
    this.emitter.rich({ type: "plan", explanation: null, steps: [...steps.values()] });
  }

  private todoWrite(todos: unknown): void {
    if (!Array.isArray(todos)) return;
    const steps = todos.slice(0, MAX_AGENT_PLAN_STEPS).flatMap((value) => {
      const step = checklistTodo(value);
      return step ? [step] : [];
    });
    if (todos.length > 0 && steps.length === 0) return;
    this.emitter.rich({ type: "plan", explanation: null, steps });
  }
}
