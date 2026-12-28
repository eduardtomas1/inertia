# Computer use

Computer use lets an agent test one desktop window on the computer running Inertia. For example, with a local test build open, ask the agent to do this.

> Use the Workshop test app. Enter Ada as the display name and click Preview. Check that the preview says “Ready for Ada”. Leave the registration unsubmitted.

## Get started

1. Open **Settings → Projects**, choose a project and set **Computer use** to **On**. It starts off in every project.
2. Start a new chat so the provider can register the tools. Open a test window without private data.
3. Choose the access mode in the composer and describe the app, the steps to try and the result to check.

In **Supervised** and **Auto-accept edits**, review the request in chat. Bring the test window to the front, check its title in the sharing panel and choose **Share window**. The agent can request viewing or control. The panel asks again before actions such as submitting the form.

In **Full Access**, the agent can find apps, read window titles for a selected app, bring a window to the front and operate it without further prompts. It can submit changes immediately. Only enable this for projects you trust. **Plan** mode allows inspection only.

## Stop sharing

Select **Stop sharing**, press **Ctrl+Alt+U** on Windows or **Control+Option+U** on macOS, or switch windows. Sharing also ends when the turn finishes, the computer sleeps or locks, or five minutes pass. Turning off Computer use revokes the project's access.

Each input uses a fresh observation. If the window changes or closes during an action and Inertia cannot verify what happened, check the app before trying the action again. Stopping cannot undo an action the app already received.

## What the agent can see and do

- Inertia sends accessibility labels and control locations to the chat's provider. Supported vision models also receive a screenshot of the selected window. Inertia masks detected editable and sensitive fields and keeps password fields out of the controls. Text elsewhere in the window, including a preview of a form, can still be visible. Use test data.
- The agent can activate a control, replace a text field, move focus with Tab or Shift+Tab, activate a focused control with Enter or Space, and scroll a control into view. A screenshot point must identify one accessible control. Apps that draw their own interface without exposing controls may be unavailable.
- The same tools work through Inertia's supported provider connections. Connections without a verified tool bridge cannot use them. A text-only connection can still inspect labels and operate controls.
- macOS needs Accessibility permission and, for screenshots, Screen Recording permission. Linux does not offer computer use. Inertia's built-in Browser and manual snapshots keep their own settings.
