import { GitPullRequest, ShieldCheck } from "lucide-react";
import { Suspense, useEffect, useState } from "react";

import type { CommandWithoutId } from "../lib/runtimeCommands";
import type { GitForge, ServerEvent } from "@shared/contracts";
import { PreMergeConfidenceDialog } from "./PreMergeConfidenceDialog";
import { lazySurface } from "./lazySurface";
import { failedDialog } from "./surfaceFailure";
import { confidenceTitle } from "./RepositoryScopeActions";
import { HintButton } from "./HintButton";

const PullRequestDialog = lazySurface(() => import("./PullRequestDialog"), failedDialog("The pull request form"));

interface PreMergeConfidenceLauncherProps {
  projectId: string;
  conversationId?: string;
  pullRequestFollow?: import("@shared/pull-request-follow").PullRequestFollow;
  repositoryPath: string;
  authorityRef?: string;
  forge?: GitForge;
  initialTitle: string;
  pullRequestRevision?: string;
  pullRequestBusy: boolean;
  pullRequestDisabled: boolean;
  pullRequestDetail?: string;
  run: (key: string, command: CommandWithoutId) => Promise<ServerEvent>;
  buttons?: boolean;
  openRequest?: { kind: "confidence" | "pull-request"; id: number } | null;
}

export function PreMergeConfidenceLauncher({
  projectId,
  conversationId,
  pullRequestFollow,
  repositoryPath,
  authorityRef,
  forge,
  initialTitle,
  pullRequestRevision,
  pullRequestBusy,
  pullRequestDisabled,
  pullRequestDetail,
  run,
  buttons = true,
  openRequest = null,
}: PreMergeConfidenceLauncherProps): React.JSX.Element {
  const [open, setOpen] = useState<
    | { kind: "confidence" }
    | { kind: "pull-request"; authorityRef: string; forge?: GitForge }
    | null
  >(null);
  const confidenceEnabled = Boolean(authorityRef) && forge === "github";
  const [handledRequest, setHandledRequest] = useState(openRequest?.id ?? 0);
  useEffect(() => {
    if (!openRequest || openRequest.id === handledRequest) return;
    setHandledRequest(openRequest.id);
    if (openRequest.kind === "confidence" && confidenceEnabled) setOpen({ kind: "confidence" });
    if (openRequest.kind === "pull-request" && authorityRef && !pullRequestDisabled) {
      setOpen({ kind: "pull-request", authorityRef, forge });
    }
  }, [authorityRef, confidenceEnabled, forge, handledRequest, openRequest, pullRequestDisabled]);
  return <>
    {buttons && <>
      <HintButton
        disabled={!confidenceEnabled}
        hint={confidenceTitle(authorityRef, forge)}
        onClick={() => {
          if (authorityRef) setOpen({ kind: "confidence" });
        }}
      >
        <ShieldCheck size={14} aria-hidden="true" /><span>Confidence</span>
      </HintButton>
      <HintButton
        disabled={!authorityRef || pullRequestDisabled}
        hint={!authorityRef ? "Refresh this repository before changing it." : pullRequestDetail}
        onClick={() => {
          if (authorityRef) setOpen({ kind: "pull-request", authorityRef, forge });
        }}
      >
        <GitPullRequest size={14} aria-hidden="true" /><span>PR</span>
      </HintButton>
    </>}
    {open?.kind === "confidence" && authorityRef && (
      <PreMergeConfidenceDialog
        open
        projectId={projectId}
        conversationId={conversationId}
        pullRequestFollow={pullRequestFollow}
        repositoryPath={repositoryPath}
        authorityRef={authorityRef}
        run={run}
        onClose={() => setOpen(null)}
      />
    )}
    {open?.kind === "pull-request" && (
      <Suspense fallback={null}>
        <PullRequestDialog
          open
          initialTitle={initialTitle}
          revision={pullRequestRevision}
          busy={pullRequestBusy}
          projectId={projectId}
          conversationId={conversationId}
          repositoryPath={repositoryPath}
          authorityRef={authorityRef && open.authorityRef}
          forge={open.forge}
          run={run}
          onClose={() => setOpen(null)}
        />
      </Suspense>
    )}
  </>;
}
