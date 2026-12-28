# Computer use

Computer use lets an agent test one desktop window on the computer running Inertia. For example, with a local test build open, ask the agent to do this.

> Use the Workshop test app. Enter Ada as the display name and click Preview. Check that the preview says “Ready for Ada”. Leave the registration unsubmitted.

## Get started

1. Open **Settings → Projects**, choose a project and set **Computer use** to **On**. It starts off in every project.
2. Open a test window without private data. The setting takes effect on the next turn. If an existing Codex chat cannot find the tools, start a new chat.
3. Choose the access mode in the composer and describe the app, the steps to try and the result to check.

In **Supervised** and **Auto-accept edits**, review the request in chat. Bring the test window to the front, check its title in the sharing panel and choose **Share window**. The agent can request viewing or control. The panel asks again before actions such as submitting the form.

In **Full Access**, the agent can find apps, read window titles for a selected app, bring a window to the front and operate it without further prompts. It can submit changes immediately. Only enable this for projects you trust. **Plan** mode allows inspection only.

## Stop sharing

Select **Stop sharing**, press **Ctrl+Shift+U** on Windows or **Control+Shift+U** on macOS, or switch windows. Sharing also ends when the turn finishes, the computer sleeps or locks, or five minutes pass. Turning off Computer use revokes the project's access.

Drag the panel by its header if it covers the app. When the panel shows **Ctrl+Shift+Y** or **⌃⇧Y**, that shortcut approves the window or action currently shown.

Each input uses a fresh observation. If the window changes or closes during an action and Inertia cannot verify what happened, check the app before trying the action again. Stopping cannot undo an action the app already received.

## What the agent can see and do

- Inertia sends accessibility labels and control locations to the chat's provider. Supported vision models also receive a screenshot of the selected window. Inertia masks detected editable and sensitive fields and keeps password fields out of the controls. Text elsewhere in the window, including a preview of a form, can still be visible. Use test data.
- Computer use returns images as tool results without creating chat attachments. The provider may retain tool results. On macOS, Inertia removes the temporary capture file after reading it.
- The agent can activate a control, replace a text field and scroll a control into view. Tab and Shift+Tab follow the accessibility tree. Enter and Space activate the focused control. These actions cannot verify raw keyboard handling or native tab order. A screenshot point must identify one accessible control.
- Each turn can share one window for up to 60 calls. Opening another window or a separate dialog ends sharing. Start another turn to choose a different window. Inertia excludes its own windows and recognized password managers, terminals and system security prompts.
- Very large, rapidly changing or custom-drawn interfaces may provide only partial control lists. Inertia withholds an observation if it cannot inspect the window safely.
- The same tools work through Inertia's supported provider connections. Connections without a verified tool bridge cannot use them. A text-only connection can still inspect labels and operate controls.
- On macOS, grant Inertia Accessibility permission in **System Settings → Privacy & Security**. For screenshots, also allow Screen & System Audio Recording. Linux does not offer computer use. Inertia's built-in Browser and manual snapshots keep their own settings.
