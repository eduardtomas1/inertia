import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { inProcessAttachmentImportValidationRunner } from "../../src/main/attachment-import-file";
import { createAttachmentStorageSession } from "../../src/main/attachment-registry";
import { TemporaryAttachmentStorage } from "../../src/main/temporary-attachment-storage";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function storage(): TemporaryAttachmentStorage {
  return new TemporaryAttachmentStorage({
    validationRunner: inProcessAttachmentImportValidationRunner,
    validationDelayMs: 0,
    commitResponseDelayMs: 0,
  });
}

async function session() {
  const parent = await mkdtemp(join(tmpdir(), "inertia-temporary-attachments-"));
  directories.push(parent);
  return await createAttachmentStorageSession(join(parent, "attachments"));
}

describe("temporary attachment storage", () => {
  it("refuses to open a registry before a storage session is adopted", () => {
    const attachments = storage();

    expect(() => attachments.directory()).toThrow("Temporary attachment storage is not initialized.");
    expect(() => attachments.registry()).toThrow("Temporary attachment storage is not initialized.");
    expect(attachments.currentRegistry()).toBeNull();
    expect(attachments.usedBytes()).toBe(0);
  });

  it("opens one registry lazily in the adopted session", async () => {
    const attachments = storage();
    const adopted = await session();
    attachments.adopt(adopted);

    expect(attachments.directory()).toBe(adopted.directory);
    expect(attachments.currentRegistry()).toBeNull();
    const registry = attachments.registry();
    expect(attachments.registry()).toBe(registry);
    expect(attachments.currentRegistry()).toBe(registry);

    await attachments.dispose();
  });

  it("carries the orphan reservation into the usage it reports", async () => {
    const attachments = storage();
    const adopted = await session();
    attachments.adopt({ directory: adopted.directory, reservation: { records: 4, bytes: 2_048 } });

    expect(attachments.usedBytes()).toBe(2_048);
    expect(attachments.registry().usage()).toEqual({ records: 4, bytes: 2_048 });
    expect(attachments.usedBytes()).toBe(2_048);

    await attachments.dispose();
  });

  it("removes the session on disposal and needs a new session afterwards", async () => {
    const attachments = storage();
    const adopted = await session();
    attachments.adopt(adopted);
    attachments.registry();

    await attachments.dispose();

    expect(existsSync(adopted.directory)).toBe(false);
    expect(attachments.currentRegistry()).toBeNull();
    expect(() => attachments.directory()).toThrow("Temporary attachment storage is not initialized.");
    await expect(attachments.dispose()).resolves.toBeUndefined();
  });

  it("disposes cleanly when nothing was adopted", async () => {
    await expect(storage().dispose()).resolves.toBeUndefined();
  });
});
