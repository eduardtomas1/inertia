import {
  parseWindowsUpdateTerminalReceipt,
  windowsUpdateTerminalAuthenticationTag,
  type WindowsUpdateTerminalReceipt,
} from "../../src/main/windows-update-terminal-receipt";

export function createWindowsUpdateTerminalReceipt(
  payload: Omit<WindowsUpdateTerminalReceipt, "authenticationTag">,
  handoffToken: string,
): WindowsUpdateTerminalReceipt {
  const authenticationTag = windowsUpdateTerminalAuthenticationTag(
    payload,
    handoffToken,
  );
  if (!authenticationTag) {
    throw new Error("The Windows update terminal receipt is invalid.");
  }
  return Object.freeze({ ...payload, authenticationTag });
}

export function serializeWindowsUpdateTerminalReceipt(
  receipt: WindowsUpdateTerminalReceipt,
): Buffer {
  const bytes = Buffer.from(JSON.stringify(receipt), "utf8");
  if (!parseWindowsUpdateTerminalReceipt(bytes)) {
    throw new Error("The Windows update terminal receipt is invalid.");
  }
  return bytes;
}
