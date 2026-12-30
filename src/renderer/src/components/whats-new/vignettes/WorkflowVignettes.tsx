import type { ReactNode } from "react";
import {
  ArrowUp, Check, ChevronDown, CircleCheck, CircleDashed, ClipboardList, Eye, GitBranch,
  GitPullRequest, Mic, Monitor, ShieldCheck, Square, UsersRound, X,
} from "lucide-react";

import { mascotArtwork, modelImage } from "../../../mascot/assets";
import { mascotShortLabel } from "../../../mascot/copy";
import { WatcherNoteRow } from "../../response-timeline/WatcherNoteRow";
import { StatusAction, StatusItem, StatusSurface, StatusSurfaceProvider } from "../../status-surface/StatusSurface";
import { VignetteStage } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";
import "../../dictation/DictationControl.css";
import "./WorkflowVignettes.css";

type Scene = "start" | "active" | "result";

export const WORKFLOW_TIMELINE: VignetteTimeline<Scene> = {
  scenes: [["start", 1_500], ["active", 2_500], ["result", 3_000]],
  still: "result",
};

function Step({ children, done }: { children: ReactNode; done: boolean }): React.JSX.Element {
  return (
    <div className="vg-step" data-done={done}>
      {done ? <CircleCheck size={16} /> : <CircleDashed size={16} />}
      {children}
    </div>
  );
}

export function WatcherVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <VignetteStage name="watcher" scene={scene}>
      <div className="vg-sheet">
        <strong><Eye size={16} /> Reviewer <span>Live</span></strong>
        <div className="vg-field">
          <small>Working</small>
          Saving the draft when the email changes.
        </div>
        {scene !== "start" && <>
          <WatcherNoteRow id="whats-new:note" note={{
            linkId: "whats-new:link", wakeId: "whats-new:wake", watcherConversationId: "whats-new:watcher",
            watcherLabel: "Codex", providerId: "codex", preset: "reviewer", delivery: "steer", automatic: true,
          }} />
          <div className="vg-note">The password would be saved too. Keep only the email.</div>
        </>}
        {scene === "result" && <Step done>Removed the password from the draft.</Step>}
      </div>
    </VignetteStage>
  );
}

export function BriefVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <VignetteStage name="brief" scene={scene}>
      <div className="vg-sheet">
        <strong><ClipboardList size={16} /> Group brief <span>Sign-up</span></strong>
        <div className="vg-field"><small>Brief</small>Cut sign-up from five steps to three.</div>
        <div className="vg-field"><small>Decisions</small>Save a draft after each step.</div>
        <div className="vg-field">
          <small>Simplify sign-up</small>
          <div className="vg-step"><GitBranch size={14} />{scene === "start" ? "From chat" : "shorter-signup"}</div>
        </div>
        <div className="vg-options">
          {scene === "result" ? <Step done>Saved</Step> : <span className="primary-button">Save changes</span>}
        </div>
      </div>
    </VignetteStage>
  );
}

export function ReviewVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <VignetteStage name="reviews" scene={scene}>
      <div className="vg-sheet">
        <strong><UsersRound size={16} /> Review with team <span>{scene === "start" ? 0 : scene === "active" ? 1 : 2} of 2 finished</span></strong>
        <Step done={scene !== "start"}>Accessibility</Step>
        <Step done={scene === "result"}>Security</Step>
        {scene !== "start" && (
          <div className="vg-field">
            <small>src/signup/form.tsx</small>
            <div className="vg-step"><Check size={16} /> Label the email input.</div>
          </div>
        )}
        {scene === "result" && <div className="vg-options"><span className="primary-button">Draft fixes for this chat</span></div>}
      </div>
    </VignetteStage>
  );
}

function ChatStatus({ name, scene, children, draft }: {
  name: string;
  scene: Scene;
  children: ReactNode;
  draft?: string;
}): React.JSX.Element {
  return (
    <VignetteStage name={name} scene={scene}>
      <div className="vg-chat-status">
        <StatusSurfaceProvider scope={name}>
          {children}
          <StatusSurface />
        </StatusSurfaceProvider>
        <div className="vg-draft">
          <span>{draft ?? "Follow up."}</span>
          <div className="vg-options"><GitBranch size={14} /> shorter-signup <ChevronDown size={14} /><ArrowUp size={16} /></div>
        </div>
      </div>
    </VignetteStage>
  );
}

export function FollowVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <ChatStatus name="follow" scene={scene} draft={scene === "result" ? "Please investigate the failing check on PR #42." : undefined}>
      {scene === "start" ? (
        <StatusItem id="checks" kind="activity" icon={<GitPullRequest size={14} />} title="PR #42 · Checks running" />
      ) : (
        <StatusItem id="blocked" kind="notice" tone="attention" icon={<GitPullRequest size={14} />}
          title="PR #42 · Required check failed" actions={<>
            <StatusAction>View evidence</StatusAction>
            <StatusAction emphasis="quiet">Draft request</StatusAction>
          </>} />
      )}
    </ChatStatus>
  );
}

export function WorktreeVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <VignetteStage name="worktree" scene={scene}>
      <div className="vg-sheet">
        <strong><GitBranch size={16} /> shorter-signup</strong>
        <Step done={scene !== "start"}>Create worktree</Step>
        <Step done={scene === "result"}>Install dependencies</Step>
        <div className="vg-field">
          <small>Command</small>
          <code>npm ci</code>
        </div>
        <div className="vg-field" key={scene}>
          <small>{scene === "result" ? "Working" : "Queued"}</small>
          Add a test for the sign-up form.
        </div>
      </div>
    </VignetteStage>
  );
}

const LEVELS = [0.2, 0.4, 0.8, 0.5, 0.3, 0.1, 0.4, 0.9, 0.7, 0.3, 0.1, 0.2, 0.6, 1, 0.6, 0.3, 0.4, 0.15];

export function DictationVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <VignetteStage name="dictation" scene={scene}>
      <div className="vg-draft">
        {scene !== "result" && (
          <div className="dictation-strip">
            <span className="dictation-live">Recording</span>
            <span className="dictation-time">{scene === "start" ? "0:01" : "0:03"}</span>
            <div className="dictation-levels">
              {LEVELS.map((level, index) => (
                <i key={index} style={{ transform: `scaleY(${scene === "start" ? level * 0.4 : level})` }} />
              ))}
            </div>
            <button type="button" className="dictation-finish">Finish</button>
            <X size={14} />
          </div>
        )}
        <span>{scene === "result" ? "Check that the draft survives a refresh." : "Follow up."}</span>
        <div className="vg-options">
          {scene === "result" ? <Mic size={16} /> : <Square size={14} fill="currentColor" />}
          <ArrowUp size={16} />
        </div>
      </div>
    </VignetteStage>
  );
}

export function ComputerUseVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  return (
    <ChatStatus name="computer-use" scene={scene}>
      {scene === "start" ? (
        <StatusItem id="request" kind="activity" icon={<Monitor size={14} />} title="Checking the sign-up form" />
      ) : (
        <StatusItem id="permission" kind="approval" tone="approval" icon={<ShieldCheck size={14} />}
          title="Computer use" detail="Allow control of your desktop?" defaultExpanded={scene === "result"}
          footer={<div className="status-panel-actions">
            <StatusAction>Decline</StatusAction>
            <StatusAction>Allow for this turn</StatusAction>
          </div>}>
          <div className="status-approval">
            <p className="status-panel-title">Allow control of your desktop?</p>
            <p className="status-panel-text">Codex can see and control your desktop. Hide anything private first.</p>
          </div>
        </StatusItem>
      )}
    </ChatStatus>
  );
}

export function MascotVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(WORKFLOW_TIMELINE, playing);
  const phase = scene === "start" ? "running" : scene === "active" ? "waiting-for-input" : "completed";
  const character = scene === "start" ? "orbit" : scene === "active" ? "sprout" : "ember";
  return (
    <VignetteStage name="mascot" scene={scene}>
      <div className="vg-companion">
        <span className="vg-bubble">{mascotShortLabel[phase]}</span>
        <img key={character} src={modelImage(character, mascotArtwork(phase))} width={156} height={156} alt="" />
      </div>
    </VignetteStage>
  );
}
