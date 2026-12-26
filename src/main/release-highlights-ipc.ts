import type { IpcMain, IpcMainInvokeEvent } from "electron";

import { DESKTOP_IPC } from "../shared/desktop-ipc.js";
import {
  RELEASE_HIGHLIGHT_VERSIONS,
  type ReleaseHighlightsStatus,
} from "../shared/release-highlights.js";
import { releasePageUrl, type InertiaReleaseChannel } from "./release-channel.js";
import { openReleaseHighlightsLedger } from "./release-highlights-ledger.js";

interface ReleaseHighlightsIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  assertTrusted(
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments?: number,
  ): void;
  channel: InertiaReleaseChannel;
  currentVersion: string;
  directory: string;
  earlierSessionMarker: string;
  defer?: (task: () => void) => void;
}

export function registerReleaseHighlightsIpc(options: ReleaseHighlightsIpcOptions): void {
  const { ipcMain, assertTrusted, channel, currentVersion } = options;
  const ledger = openReleaseHighlightsLedger({
    directory: options.directory,
    earlierSessionMarker: options.earlierSessionMarker,
    currentVersion,
    defer: options.defer ?? setImmediate,
    onPersistFailure: (error) => console.error("Unable to save the release highlights state.", error),
  });
  const releasePages = RELEASE_HIGHLIGHT_VERSIONS.map((version) => ({
    version,
    url: releasePageUrl(channel, version),
  }));
  const status = (): ReleaseHighlightsStatus => ({
    channel,
    currentVersion,
    pendingVersion: ledger.pendingVersion(),
    releasePages,
  });
  ipcMain.handle(DESKTOP_IPC.getReleaseHighlights, (event, ...arguments_) => {
    assertTrusted(event, arguments_.length);
    return status();
  });
  ipcMain.handle(DESKTOP_IPC.acknowledgeReleaseHighlights, (event, ...arguments_) => {
    assertTrusted(event, arguments_.length);
    ledger.acknowledge();
    return status();
  });
}
