import { useId } from "react";
import { Lock } from "lucide-react";
import {
  SECRET_REQUEST_LABEL,
  SECRET_REQUEST_READ_ONLY,
  secretStatusId,
  type SecretRequestCommandRunner,
  type SecretRequestMessage,
} from "../../utils/response-timeline/secretRequests";
import { PendingSecretForm } from "./PendingSecretForm";
import { StatusItem } from "./StatusSurface";

function bridgeSave(): typeof window.inertia.saveAgentSecret | null {
  const save = (window as Partial<Window>).inertia?.saveAgentSecret;
  return typeof save === "function" ? save : null;
}

export function secretRequestAnswerable(onCommand: SecretRequestCommandRunner | undefined): boolean {
  return Boolean(onCommand) && bridgeSave() !== null;
}

export function SecretStatus({
  message,
  onCommand,
}: {
  message: SecretRequestMessage;
  onCommand?: SecretRequestCommandRunner;
}): React.JSX.Element {
  const reference = message.secretRequest;
  const titleId = useId();
  const save = bridgeSave();
  const attributes = { "data-secret-request-status": reference.requestId } as const;
  if (!onCommand || !save) {
    return (
      <StatusItem
        id={secretStatusId(reference.requestId)}
        kind="secret"
        tone="attention"
        icon={<Lock size={16} />}
        title="Secret needed"
        detail={SECRET_REQUEST_READ_ONLY}
        attributes={{ ...attributes, "data-secret-request-mode": "read-only" }}
      />
    );
  }
  return (
    <StatusItem
      id={secretStatusId(reference.requestId)}
      kind="secret"
      tone="attention"
      icon={<Lock size={16} />}
      title="Secret needed"
      detail={reference.title}
      announcement={`${SECRET_REQUEST_LABEL}: ${reference.title}`}
      defaultExpanded
      attributes={attributes}
    >
      <div className="status-panel-heading">
        <h3 id={titleId} className="status-panel-title">{reference.title}</h3>
        <span className="status-panel-note">{SECRET_REQUEST_LABEL}</span>
      </div>
      <PendingSecretForm
        key={reference.requestId}
        reference={reference}
        conversationId={message.conversationId}
        titleId={titleId}
        save={save}
        onDecline={async () => {
          await onCommand("secret-request.decline", {
            type: "secret-request.decline",
            payload: { conversationId: message.conversationId, requestId: reference.requestId },
          });
        }}
      />
    </StatusItem>
  );
}
