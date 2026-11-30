// @inertia-test-suite portable
import { MessageChannel } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";

import { AcpInboundUpdates } from "../../src/server/provider/acp-inbound-settle";

const pendingTasks: Array<() => void> = [];
const taskChannel = new MessageChannel();
taskChannel.port1.on("message", () => pendingTasks.shift()?.());
taskChannel.port1.unref();
const nextTask = (): Promise<void> => new Promise((resolve) => {
  pendingTasks.push(resolve);
  taskChannel.port2.postMessage(null);
});

describe("ACP inbound update settling", () => {
  it("returns once no update arrives for a few event-loop tasks", async () => {
    const updates = new AcpInboundUpdates();
    await expect(updates.settle()).resolves.toBeUndefined();
  });

  it("keeps waiting while updates are still being dispatched", async () => {
    const updates = new AcpInboundUpdates();
    let delivered = 0;
    const deliver = async (): Promise<void> => {
      for (let index = 0; index < 5; index += 1) {
        await nextTask();
        updates.note();
        delivered += 1;
      }
    };
    const delivering = deliver();
    await updates.settle();
    expect(delivered).toBe(5);
    await delivering;
  });

  it("stops waiting for an agent that never goes quiet", async () => {
    const updates = new AcpInboundUpdates();
    let streaming = true;
    const stream = async (): Promise<void> => {
      while (streaming) {
        updates.note();
        await nextTask();
      }
    };
    const streamed = stream();
    await updates.settle();
    streaming = false;
    await streamed;
  });

  it("is not held back by fake timers", async () => {
    vi.useFakeTimers();
    try {
      const updates = new AcpInboundUpdates();
      await expect(updates.settle()).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("completes from the stored response only after a clean close of a healthy turn", async () => {
    const updates = new AcpInboundUpdates<{ stopReason: string }>();
    const complete = (response: { stopReason: string }) => response.stopReason;
    const closed = new Error("ACP connection closed");
    expect(updates.afterCleanClose(closed, true, complete)).toBeUndefined();
    await expect(updates.finish({ stopReason: "end_turn" }, false, complete)).resolves.toBe("end_turn");
    expect(updates.afterCleanClose(closed, true, complete)).toBe("end_turn");
    expect(updates.afterCleanClose(closed, false, complete)).toBeUndefined();
    expect(updates.afterCleanClose(new Error("read failed"), true, complete)).toBeUndefined();
    expect(updates.afterCleanClose(new TypeError("ACP connection closed"), true, complete)).toBeUndefined();
  });
});
