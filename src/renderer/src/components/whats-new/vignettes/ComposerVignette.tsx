import clsx from "clsx";
import { ArrowUp, Box, Gauge, GitBranch, Lock, MessageCircleQuestion, Mic, Plus } from "lucide-react";

import { VignetteKey, VignettePill, VignetteStage, VignetteSurface } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";

type ComposerControl = "branch" | "model" | "reasoning" | "access";

type ComposerScene =
  | "idle"
  | ComposerControl
  | "typed"
  | "working-1"
  | "working-2"
  | "working-3"
  | "question"
  | "answer"
  | "dictation"
  | "reset";

interface ComposerState {
  focus?: ComposerControl;
  draft?: string;
  workingSeconds?: number;
  question?: "waiting" | "answered";
  dictating?: boolean;
}

const STATES: Record<ComposerScene, ComposerState> = {
  idle: {},
  branch: { focus: "branch" },
  model: { focus: "model" },
  reasoning: { focus: "reasoning" },
  access: { focus: "access" },
  typed: { draft: "Fix the flaky sign-in test" },
  "working-1": { workingSeconds: 1 },
  "working-2": { workingSeconds: 2 },
  "working-3": { workingSeconds: 3 },
  question: { workingSeconds: 3, question: "waiting" },
  answer: { workingSeconds: 3, question: "answered" },
  dictation: { dictating: true, draft: "Add a dark mode toggle" },
  reset: {},
};

export const COMPOSER_TIMELINE: VignetteTimeline<ComposerScene> = {
  scenes: [
    ["idle", 1_000],
    ["branch", 480],
    ["model", 480],
    ["reasoning", 480],
    ["access", 480],
    ["typed", 900],
    ["working-1", 1_000],
    ["working-2", 1_000],
    ["working-3", 1_000],
    ["question", 1_400],
    ["answer", 1_000],
    ["dictation", 2_000],
    ["reset", 480],
  ],
  still: "question",
};

const CONTROLS: readonly { id: ComposerControl; icon: React.JSX.Element; label: string }[] = [
  { id: "model", icon: <Box size={14} />, label: "Model" },
  { id: "reasoning", icon: <Gauge size={14} />, label: "High" },
  { id: "access", icon: <Lock size={14} />, label: "Supervised" },
];

const ANSWERS = ["This checkout", "A new worktree"] as const;
const CHOSEN_ANSWER = 1;
const WAVEFORM_BARS = 21;

export function ComposerVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(COMPOSER_TIMELINE, playing);
  const state = STATES[scene];
  const working = state.workingSeconds !== undefined;
  const answered = state.question === "answered";
  return (
    <VignetteStage name="composer" scene={scene}>
      <div className="vg-reel">
        <div className="vg-composer-status">
          <span className={clsx("vg-question", state.question && "is-shown")}>
            <b>Where should the tests run?</b>
            {ANSWERS.map((answer, index) => (
              <span key={answer} className={clsx("vg-question-option", answered && index === CHOSEN_ANSWER && "is-chosen")}>
                <i />
                {answer}
                <VignetteKey pressed={answered && index === CHOSEN_ANSWER}>{index + 1}</VignetteKey>
              </span>
            ))}
            <span className="vg-question-foot"><MessageCircleQuestion size={14} />Question waiting</span>
          </span>
          <VignettePill
            className="vg-composer-pill"
            shown={working && !state.question}
            icon={<i className="vg-status is-working" />}
            title="Working"
            detail={`${state.workingSeconds ?? 0}s`}
          />
          <VignettePill className="vg-composer-pill" shown={Boolean(state.dictating)}>
            <span className="vg-waveform">
              {Array.from({ length: WAVEFORM_BARS }, (_, bar) => (
                <i key={bar} style={{ animationDelay: `${(bar * 137) % 900 - 900}ms` }} />
              ))}
            </span>
          </VignettePill>
        </div>
        <VignetteSurface className="vg-composer">
          <div className="vg-composer-input">
            <Plus size={16} />
            <span className={clsx("vg-composer-text", state.draft && "is-draft")}>
              {state.draft ?? "Ask anything"}
            </span>
            <span className="vg-composer-controls">
              <span className={clsx("vg-composer-mic", state.dictating && "is-recording")}>
                {state.dictating ? <i /> : <Mic size={14} />}
              </span>
              <span className={clsx("vg-composer-send", working && "is-stop", (state.draft || state.dictating) && "is-ready")}>
                {working ? <i /> : <ArrowUp size={14} />}
              </span>
            </span>
          </div>
          <div className="vg-composer-footer">
            <span className={clsx("vg-composer-chip", state.focus === "branch" && "is-focus")}>
              <GitBranch size={14} />main
            </span>
            <span className="vg-composer-footer-end">
              {CONTROLS.map((control) => (
                <span key={control.id} className={clsx("vg-composer-chip", state.focus === control.id && "is-focus")}>
                  {control.icon}{control.label}
                </span>
              ))}
            </span>
          </div>
        </VignetteSurface>
      </div>
    </VignetteStage>
  );
}
