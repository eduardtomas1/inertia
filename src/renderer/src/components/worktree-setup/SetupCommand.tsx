import type { ProjectPreferences } from "@shared/project-preferences";
import type { WorktreeSetupApproval } from "@shared/worktree-setup";

function literal(value: string): string {
  return JSON.stringify(value).replace(/[\p{Cf}\u2028\u2029]/gu, (character) =>
    "\\u{" + character.codePointAt(0)!.toString(16) + "}");
}

export function SetupCommand({ approval, action }: {
  approval: WorktreeSetupApproval;
  action: ProjectPreferences["actions"][number];
}): React.JSX.Element {
  return <dl className="worktree-setup-command">
    <div><dt>Executable</dt><dd><code dir="ltr">{literal(approval.executable)}</code></dd></div>
    {action.args.map((arg, index) => <div key={index}>
      <dt>Argument {index + 1}</dt><dd><code dir="ltr">{literal(arg)}</code></dd>
    </div>)}
  </dl>;
}
