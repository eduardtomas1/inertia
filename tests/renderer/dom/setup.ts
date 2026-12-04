import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { clearTurnFoldChoices } from "../../../src/renderer/src/components/response-timeline/turn-fold-store";
import { forgetExpandedFolders } from "../../../src/renderer/src/utils/filesPanelExpandedFolders";
import { setSmoothStreamingEnabled } from "../../../src/renderer/src/hooks/useSmoothStreamedText";

setSmoothStreamingEnabled(false);

if (!window.localStorage) {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() { return values.size; },
    clear: () => { values.clear(); },
    getItem: (key) => values.get(String(key)) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(String(key)); },
    setItem: (key, value) => { values.set(String(key), String(value)); },
  };
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

afterEach(() => {
  cleanup();
  forgetExpandedFolders();
  clearTurnFoldChoices();
});
