import {
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { snapshotFixture } from "../helpers/snapshot-fixture";
import { documentArchive } from "../fixtures/attachments/document-archives";

import {
  AttachmentRegistry,
  createAttachmentStorageSession,
  removeAttachmentStorageSession,
  type AttachmentRegistryLimits,
} from "../../src/main/attachment-registry";
import { cleanupOrphanedAttachments } from "../../src/main/attachment-storage-session";
import {
  validateAttachmentImportFile,
  type AttachmentImportValidationRunner,
} from "../../src/main/attachment-import-file";

const directories: string[] = [];
const handoffId = "22222222-2222-4222-8222-222222222222";
const retryHandoffId = "33333333-3333-4333-8333-333333333333";
const importBatchId = "44444444-4444-4444-8444-444444444444";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAANSURBVAiZY2BgYPgPAAEEAQB9ssjfAAAAAElFTkSuQmCC",
  "base64",
);
const alternatePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAANSURBVAiZY/j///9/AAn7A/0I0egeAAAAAElFTkSuQmCC",
  "base64",
);
const sameSizeReplacementPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAANSURBVAiZY/jPwPAfAAUAAf+rzjaJAAAAAElFTkSuQmCC",
  "base64",
);

function largeReadablePdf(payloadBytes: number, fill: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${fill.repeat(payloadBytes)}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
      + "/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let source = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(source, "ascii"));
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(source, "ascii");
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  source += offsets.map((offset) =>
    `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  source += `startxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(source, "ascii");
}

async function registry(
  limits?: AttachmentRegistryLimits,
  unlinkFile?: (path: string) => Promise<void>,
  waitForRetry?: (delayMs: number) => Promise<void>,
): Promise<{
  directory: string;
  registry: AttachmentRegistry;
}> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-attachment-registry-"));
  directories.push(directory);
  return {
    directory,
    registry: new AttachmentRegistry(
      directory,
      limits,
      unlinkFile,
      waitForRetry,
    ),
  };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })));
});

describe("main-owned attachment registry", () => {
  it("decodes imports in process without scanning system fonts, like the import utility", async () => {
    expect(process.env.DISABLE_SYSTEM_FONTS_LOAD).toBe("1");
    const { GlobalFonts } = await import("@napi-rs/canvas");
    expect(GlobalFonts.families).toHaveLength(0);
  });

  it.each([
    ["directory", "import"], ["directory", "release"], ["directory", "dispose"],
    ["link", "import"], ["link", "release"], ["link", "dispose"],
  ] as const)("rejects a %s root replacement during %s", async (replacement, operation) => {
    const { directory, registry: attachments } = await registry();
    const [attachment] = await attachments.import([{ name: "owned.png", mimeType: "image/png", data: png }]);
    const original = `${directory}-original`;
    const foreign = replacement === "directory" ? directory : `${directory}-foreign`;
    directories.push(original);
    if (replacement === "link") directories.push(foreign);
    await rename(directory, original);
    await mkdir(foreign, { mode: 0o700 });
    if (replacement === "link") {
      await symlink(foreign, directory, process.platform === "win32" ? "junction" : "dir");
    }
    const name = `${attachment!.id}.png`;
    await writeFile(join(foreign, name), "unrelated content");
    const action = operation === "import"
      ? attachments.import([{ name: "next.png", mimeType: "image/png", data: alternatePng }])
      : operation === "release"
        ? attachments.release(attachment!.id)
        : attachments.dispose();
    await expect(action).rejects.toThrow("storage could not be verified safely");
    expect(await readFile(join(foreign, name), "utf8")).toBe("unrelated content");
    expect(await readdir(foreign)).toEqual([name]);
    expect(await readFile(join(original, name))).toEqual(png);
    expect(attachments.usage()).toEqual({ bytes: png.length, records: 1 });
  });

  it("preserves only validated main-owned snapshot context with its image capability", async () => {
    const { registry: attachments } = await registry();
    const [image] = await attachments.import([{ name: "snapshot.png", mimeType: "image/png", data: png }]);
    const source = snapshotFixture();
    const descriptor = attachments.setSnapshotSource(image!.id, source);
    expect(descriptor.path).toBe(image!.id);
    expect((await attachments.resolve(image!.id))?.snapshot).toEqual(source);
    expect(() => attachments.setSnapshotSource(image!.id, { ...source, width: 9000 })).toThrow();
    await attachments.dispose();
    await expect(attachments.resolve(image!.id)).resolves.toBeNull();
  });

  it("uses an unpredictable private session directory and removes it cleanly", async () => {
    const parent = await mkdtemp(join(tmpdir(), "inertia-attachment-storage-"));
    directories.push(parent);
    const root = join(parent, "attachments");
    const storage = await createAttachmentStorageSession(root);

    expect(dirname(storage.directory)).toBe(await realpath(root));
    expect(basename(storage.directory)).toMatch(/^session-[A-Za-z0-9_-]{6}$/u);
    expect(storage.reservation).toEqual({ records: 0, bytes: 0 });
    if (process.platform !== "win32") {
      expect((await lstat(root)).mode & 0o777).toBe(0o700);
      expect((await lstat(storage.directory)).mode & 0o777).toBe(0o700);
    }
    if (typeof process.getuid === "function") {
      expect((await lstat(storage.directory)).uid).toBe(process.getuid());
    }

    const attachments = new AttachmentRegistry(storage.directory);
    await attachments.import([{
      name: "private.png",
      mimeType: "image/png",
      data: png,
    }]);
    await attachments.dispose();
    await removeAttachmentStorageSession(storage.directory);
    await expect(removeAttachmentStorageSession(storage.directory))
      .resolves.toBeUndefined();
    await expect(readdir(root)).resolves.toEqual([]);
  });

  it("rejects a pre-created symbolic-link storage root", async () => {
    const parent = await mkdtemp(join(tmpdir(), "inertia-attachment-storage-"));
    directories.push(parent);
    const outside = join(parent, "outside");
    const root = join(parent, "attachments");
    await mkdir(outside);
    await symlink(
      outside,
      root,
      process.platform === "win32" ? "junction" : "dir",
    );

    await expect(createAttachmentStorageSession(root)).rejects.toThrow(
      /safe directory/u,
    );
    await expect(readdir(outside)).resolves.toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "repairs an owned storage root to private permissions before use",
    async () => {
      const parent = await mkdtemp(
        join(tmpdir(), "inertia-attachment-storage-"),
      );
      directories.push(parent);
      const root = join(parent, "attachments");
      await mkdir(root);
      await chmod(root, 0o777);

      const storage = await createAttachmentStorageSession(root);

      expect((await lstat(root)).mode & 0o777).toBe(0o700);
      expect((await lstat(storage.directory)).mode & 0o777).toBe(0o700);
      await removeAttachmentStorageSession(storage.directory);
    },
  );

  it.skipIf(process.platform === "win32")(
    "pins the inspected directory before repairing its permissions",
    async () => {
      const parent = await mkdtemp(
        join(tmpdir(), "inertia-attachment-storage-"),
      );
      directories.push(parent);
      const root = join(parent, "attachments");
      const displaced = join(parent, "displaced-attachments");
      const outside = join(parent, "outside");
      await Promise.all([
        mkdir(root),
        mkdir(outside),
      ]);
      await Promise.all([
        chmod(root, 0o777),
        chmod(outside, 0o777),
      ]);
      let swapped = false;

      await expect(createAttachmentStorageSession(root, {
        chmodDirectory: async (directory, mode) => {
          if (!swapped) {
            swapped = true;
            await rename(root, displaced);
            await symlink(outside, root, "dir");
          }
          await directory.chmod(mode);
        },
      })).rejects.toThrow(/could not be secured/u);

      expect(swapped).toBe(true);
      expect((await lstat(displaced)).mode & 0o777).toBe(0o700);
      expect((await lstat(outside)).mode & 0o777).toBe(0o777);
    },
  );

  it("cleans a prior private session before creating the next one", async () => {
    const parent = await mkdtemp(join(tmpdir(), "inertia-attachment-storage-"));
    directories.push(parent);
    const root = join(parent, "attachments");
    const previous = await createAttachmentStorageSession(root);
    const attachments = new AttachmentRegistry(previous.directory);
    const [attachment] = await attachments.import([{
      name: "orphan.png",
      mimeType: "image/png",
      data: png,
    }]);
    const attachmentPath = (await attachments.resolve(attachment!.id))!.path;

    const current = await createAttachmentStorageSession(root);

    await expect(lstat(attachmentPath)).rejects.toThrow();
    await expect(lstat(previous.directory)).rejects.toThrow();
    expect(current.reservation).toEqual({ records: 0, bytes: 0 });
    await removeAttachmentStorageSession(current.directory);
  });

  it("materializes an opaque capability and revalidates its exact bytes", async () => {
    const { directory, registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "preview.png",
      mimeType: "image/png",
      data: png,
    }]);

    expect(imported).toMatchObject({
      name: "preview.png",
      mimeType: "image/png",
      size: png.length,
    });
    expect(imported?.id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(imported?.path).toBe(imported?.id);
    expect(imported?.path).not.toContain(directory);
    const resolved = await attachments.resolve(imported!.id);
    expect(resolved).toMatchObject({
      id: imported!.id,
      name: imported!.name,
      mimeType: imported!.mimeType,
      size: imported!.size,
    });
    expect(resolved?.digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(await readFile(resolved!.path)).toEqual(png);
    await expect(attachments.preview(imported!.id)).resolves.toMatchObject({
      bytes: png,
      mimeType: "image/png",
      size: png.length,
    });
  });

  it("keeps renderer-batch capabilities unusable until exact subset adoption", async () => {
    const { registry: attachments } = await registry();
    const [adopted] = await attachments.import([{
      name: "adopted.png",
      mimeType: "image/png",
      data: png,
    }]);
    const [rejected] = await attachments.import([{
      name: "rejected.png",
      mimeType: "image/png",
      data: alternatePng,
    }]);
    attachments.rendererImports.hold(importBatchId, [adopted!.id]);
    attachments.rendererImports.hold(importBatchId, [rejected!.id]);

    await expect(attachments.preview(adopted!.id)).resolves.toBeNull();
    await expect(attachments.resolve(adopted!.id)).resolves.toBeNull();
    await expect(attachments.releaseFromRenderer(adopted!.id)).resolves.toBe(false);
    await expect(attachments.prepareHandoff(
      handoffId,
      [adopted!.id],
      () => false,
    )).rejects.toThrow("handoff is unavailable");
    await expect(attachments.resolveForRuntime(
      adopted!.id,
      handoffId,
    )).resolves.toBeNull();

    await attachments.rendererImports.commit(
      importBatchId,
      [adopted!.id],
      async (id) => await attachments.rollback(id),
    );

    await expect(attachments.resolve(adopted!.id)).resolves.toMatchObject({
      id: adopted!.id,
    });
    await expect(attachments.resolve(rejected!.id)).resolves.toBeNull();
    await expect(attachments.release(adopted!.id)).resolves.toBe(true);
  });

  it("linearizes batch cancellation ahead of concurrent handoff and runtime claims", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "cancelled.png",
      mimeType: "image/png",
      data: png,
    }]);
    attachments.rendererImports.hold(importBatchId, [imported!.id]);

    const cancelling = attachments.rendererImports.rollback(
      importBatchId,
      async (id) => await attachments.rollback(id),
    );
    const handoff = attachments.prepareHandoff(
      handoffId,
      [imported!.id],
      () => false,
    );

    await expect(handoff).rejects.toThrow("handoff is unavailable");
    await cancelling;
    await expect(attachments.resolveForRuntime(
      imported!.id,
      handoffId,
    )).resolves.toBeNull();
    await expect(attachments.resolve(imported!.id)).resolves.toBeNull();
  });

  it("enforces the authoritative cumulative count across one-file imports", async () => {
    const { registry: attachments } = await registry();
    for (let index = 0; index < 100; index += 1) {
      const [imported] = await attachments.import([{
        name: `accepted-${index}.png`,
        mimeType: "image/png",
        data: index % 2 === 0 ? png : alternatePng,
      }]);
      attachments.rendererImports.hold(importBatchId, [imported!.id]);
    }
    const [overflow] = await attachments.import([{
      name: "overflow.png",
      mimeType: "image/png",
      data: png,
    }]);

    expect(() => attachments.rendererImports.hold(importBatchId, [overflow!.id]))
      .toThrow("batch is unavailable");
    await attachments.rollback(overflow!.id);
    await attachments.rendererImports.rollback(
      importBatchId,
      async (id) => await attachments.rollback(id),
    );
    expect(attachments.usage()).toEqual({ records: 0, bytes: 0 });
  });

  it("retains multiple files beyond the former 20 MiB aggregate cap", async () => {
    const { registry: attachments } = await registry();
    const chunks = [
      largeReadablePdf(8 * 1024 * 1024, "a"),
      largeReadablePdf(8 * 1024 * 1024, "b"),
      largeReadablePdf(5 * 1024 * 1024, "c"),
    ];
    const heldIds: string[] = [];
    for (let index = 0; index < chunks.length; index += 1) {
      const [imported] = await attachments.import([{
        name: `chunk-${index}.pdf`,
        mimeType: "application/pdf",
        data: chunks[index],
      }]);
      attachments.rendererImports.hold(importBatchId, [imported!.id]);
      heldIds.push(imported!.id);
    }

    expect(heldIds).toHaveLength(3);
    await attachments.rendererImports.rollback(
      importBatchId,
      async (id) => await attachments.rollback(id),
    );
    expect(attachments.usage()).toEqual({ records: 0, bytes: 0 });
  });

  it("retires an unpublished duplicate when cleanup is blocked", async () => {
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValue(Object.assign(
        new Error("file remains locked"),
        { code: "EPERM" },
      ));
    const { directory, registry: attachments } = await registry({
      maxRecords: 2,
      maxBytes: png.length * 2,
    }, unlinkFile, async () => undefined);

    const imported = await attachments.import([
      {
        name: "first.png",
        mimeType: "image/png",
        data: png,
      },
      {
        name: "renamed-duplicate.png",
        mimeType: "image/png",
        data: png,
      },
    ]);

    expect(imported).toHaveLength(1);
    expect(unlinkFile).toHaveBeenCalledTimes(3);
    const names = await readdir(directory);
    expect(names).toHaveLength(2);
    const hiddenName = names.find((name) =>
      !name.startsWith(imported[0]!.id));
    expect(hiddenName).toMatch(/^[0-9a-f-]{36}\.png$/u);
    await expect(attachments.preview(hiddenName!.slice(0, -4)))
      .resolves.toBeNull();
    expect(attachments.usage()).toEqual({
      records: 2,
      bytes: png.length * 2,
    });
    await expect(attachments.import([{
      name: "blocked-by-retired-duplicate.png",
      mimeType: "image/png",
      data: alternatePng,
    }])).rejects.toThrow(/storage is full/u);
    await attachments.dispose();
    await expect(readdir(directory)).resolves.toEqual([]);
  });

  it("rejects content or metadata that changed after privileged import", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "preview.png",
      mimeType: "image/png",
      data: png,
    }]);
    const importedPath = (await attachments.resolve(imported!.id))!.path;
    await writeFile(importedPath, Buffer.from("tampered", "utf8"));

    await expect(attachments.resolve(imported!.id)).rejects.toThrow(
      /changed|metadata|content/u,
    );
  });

  it("rejects same-size image replacement when obtaining preview bytes", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "preview.png",
      mimeType: "image/png",
      data: alternatePng,
    }]);
    const importedPath = (await attachments.resolve(imported!.id))!.path;

    await writeFile(importedPath, sameSizeReplacementPng);

    await expect(attachments.preview(imported!.id)).rejects.toThrow(
      /metadata|content/u,
    );
  });

  it("releases unsent capabilities and their private copies", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "preview.png",
      mimeType: "image/png",
      data: png,
    }]);
    const importedPath = (await attachments.resolve(imported!.id))!.path;

    await expect(attachments.release(imported!.id)).resolves.toBe(true);
    await expect(attachments.release(imported!.id)).resolves.toBe(false);
    await expect(attachments.resolve(imported!.id)).resolves.toBeNull();
    await expect(readFile(importedPath)).rejects.toThrow();
  });

  it("lets a submitted attachment resolve across a racing renderer release", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "submitted.png",
      mimeType: "image/png",
      data: png,
    }]);

    await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
    const rendererRelease = attachments.releaseFromRenderer(imported!.id);
    await expect(attachments.resolveForRuntime(
      imported!.id,
      handoffId,
    )).resolves.toMatchObject({
      id: imported!.id,
      name: "submitted.png",
    });
    await expect(rendererRelease).resolves.toBe(false);
    await expect(attachments.preview(imported!.id)).resolves.toMatchObject({
      bytes: png,
      mimeType: "image/png",
    });
    await expect(attachments.release(imported!.id)).resolves.toBe(true);
  });

  it("does not expire a prepared send at the former renderer grace boundary", async () => {
    vi.useFakeTimers();
    try {
      const { registry: attachments } = await registry();
      const [imported] = await attachments.import([{
        name: "delayed-send.png",
        mimeType: "image/png",
        data: png,
      }]);
      const importedPath = (await attachments.resolve(imported!.id))!.path;

      await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
      const rendererRelease = attachments.releaseFromRenderer(imported!.id);
      await vi.advanceTimersByTimeAsync(250);
      await expect(readFile(importedPath)).resolves.toEqual(png);
      await vi.advanceTimersByTimeAsync(9_750);

      await expect(attachments.resolveForRuntime(
        imported!.id,
        handoffId,
      )).resolves.toMatchObject({ id: imported!.id });
      await expect(rendererRelease).resolves.toBe(false);
      await expect(attachments.release(imported!.id)).resolves.toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds an abandoned handoff only after the full send timeout window", async () => {
    vi.useFakeTimers();
    try {
      const { registry: attachments } = await registry();
      const [imported] = await attachments.import([{
        name: "abandoned-send.png",
        mimeType: "image/png",
        data: png,
      }]);
      const importedPath = (await attachments.resolve(imported!.id))!.path;

      await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
      const rendererRelease = attachments.releaseFromRenderer(imported!.id);
      await vi.advanceTimersByTimeAsync(209_999);
      await expect(readFile(importedPath)).resolves.toEqual(png);
      await vi.advanceTimersByTimeAsync(1);

      await expect(rendererRelease).resolves.toBe(true);
      await expect(readFile(importedPath)).rejects.toThrow();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("supersedes an unconsumed ambiguous handoff for an explicit retry", async () => {
    vi.useFakeTimers();
    try {
      const { registry: attachments } = await registry();
      const [imported] = await attachments.import([{
        name: "retry.png",
        mimeType: "image/png",
        data: png,
      }]);

      await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
      expect(vi.getTimerCount()).toBe(1);
      await attachments.prepareHandoff(
        retryHandoffId,
        [imported!.id],
        () => false,
      );
      expect(vi.getTimerCount()).toBe(1);

      await expect(attachments.resolveForRuntime(
        imported!.id,
        handoffId,
      )).resolves.toBeNull();
      await expect(attachments.resolveForRuntime(
        imported!.id,
        retryHandoffId,
      )).resolves.toMatchObject({ id: imported!.id });
      expect(vi.getTimerCount()).toBe(0);
      await expect(attachments.release(imported!.id)).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retires an entire old handoff when a subset is released and retried", async () => {
    const { registry: attachments } = await registry();
    const [first, second] = await attachments.import([{
      name: "retry.png",
      mimeType: "image/png",
      data: png,
    }, {
      name: "discarded.png",
      mimeType: "image/png",
      data: alternatePng,
    }]);

    await attachments.prepareHandoff(
      handoffId,
      [first!.id, second!.id],
      () => false,
    );
    const secondRelease = attachments.releaseFromRenderer(second!.id);
    await attachments.prepareHandoff(retryHandoffId, [first!.id], () => false);
    await expect(secondRelease).resolves.toBe(true);

    await expect(attachments.resolveForRuntime(
      first!.id,
      handoffId,
    )).resolves.toBeNull();
    await expect(attachments.resolveForRuntime(
      second!.id,
      handoffId,
    )).resolves.toBeNull();
    await expect(attachments.resolveForRuntime(
      first!.id,
      retryHandoffId,
    )).resolves.toMatchObject({ id: first!.id });
    await expect(attachments.resolve(second!.id)).resolves.toBeNull();
    await expect(attachments.release(first!.id)).resolves.toBe(true);
  });

  it("rejects a retry while the runtime owns the earlier send", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "already-claimed.png",
      mimeType: "image/png",
      data: png,
    }]);

    await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
    await expect(attachments.resolveForRuntime(
      imported!.id,
      handoffId,
    )).resolves.toMatchObject({ id: imported!.id });

    await expect(attachments.prepareHandoff(
      retryHandoffId,
      [imported!.id],
      (id) => id === imported!.id,
    )).rejects.toThrow("Attachment handoff is unavailable.");
    await expect(attachments.resolve(imported!.id)).resolves.toMatchObject({
      id: imported!.id,
    });
    await expect(attachments.release(imported!.id)).resolves.toBe(true);
  });

  it("does not supersede another claimed member of the old handoff", async () => {
    const { registry: attachments } = await registry();
    const [first, second] = await attachments.import([{
      name: "retry.png",
      mimeType: "image/png",
      data: png,
    }, {
      name: "claimed.png",
      mimeType: "image/png",
      data: alternatePng,
    }]);

    await attachments.prepareHandoff(
      handoffId,
      [first!.id, second!.id],
      () => false,
    );
    await expect(attachments.prepareHandoff(
      retryHandoffId,
      [first!.id],
      (id) => id === second!.id,
    )).rejects.toThrow("Attachment handoff is unavailable.");

    await expect(attachments.resolveForRuntime(
      first!.id,
      handoffId,
    )).resolves.toMatchObject({ id: first!.id });
    await expect(attachments.resolveForRuntime(
      second!.id,
      handoffId,
    )).resolves.toMatchObject({ id: second!.id });
    await Promise.all([
      attachments.release(first!.id),
      attachments.release(second!.id),
    ]);
  });

  it("finishes an unused handoff into its pending renderer deletion", async () => {
    const { registry: attachments } = await registry();
    const [imported] = await attachments.import([{
      name: "abandoned-send.png",
      mimeType: "image/png",
      data: png,
    }]);

    await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
    const rendererRelease = attachments.releaseFromRenderer(imported!.id);
    attachments.finishHandoff(handoffId);
    await expect(rendererRelease).resolves.toBe(true);
    await expect(attachments.resolve(imported!.id)).resolves.toBeNull();
  });

  it("cannot revive a renderer deletion after unlink has started", async () => {
    let finishUnlink!: () => void;
    const unlinkFile = vi.fn<(path: string) => Promise<void>>(
      () => new Promise<void>((resolveUnlink) => {
        finishUnlink = resolveUnlink;
      }),
    );
    const { registry: attachments } = await registry(undefined, unlinkFile);
    const [imported] = await attachments.import([{
      name: "deleting.png",
      mimeType: "image/png",
      data: png,
    }]);

    await attachments.prepareHandoff(handoffId, [imported!.id], () => false);
    const rendererRelease = attachments.releaseFromRenderer(imported!.id);
    attachments.finishHandoff(handoffId);
    await vi.waitFor(() => expect(unlinkFile).toHaveBeenCalledOnce());
    await expect(attachments.prepareHandoff(
      retryHandoffId,
      [imported!.id],
      () => false,
    )).rejects.toThrow("Attachment handoff is unavailable.");
    await expect(attachments.resolveForRuntime(
      imported!.id,
      handoffId,
    )).resolves.toBeNull();
    finishUnlink();

    await expect(rendererRelease).resolves.toBe(true);
  });

  it("disposes every live capability and its private file", async () => {
    const { directory, registry: attachments } = await registry();
    await attachments.import([
      {
        name: "first.png",
        mimeType: "image/png",
        data: png,
      },
      {
        name: "second.png",
        mimeType: "image/png",
        data: alternatePng,
      },
    ]);

    const firstDisposal = attachments.dispose();
    const secondDisposal = attachments.dispose();
    expect(secondDisposal).toBe(firstDisposal);
    await Promise.all([firstDisposal, secondDisposal]);

    await expect(readdir(directory)).resolves.toEqual([]);
    await expect(attachments.import([{
      name: "later.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/no longer available/u);
  });

  it("removes the current staged file after a partial writer failure", async () => {
    const { directory, registry: attachments } = await registry();

    await expect(attachments.importFromWriter({
      name: "partial.png",
      mimeType: "image/png",
      size: png.length,
      write: async (destination) => {
        await destination.write(png.subarray(0, 12));
        throw new Error("synthetic staged write failure");
      },
    })).rejects.toThrow("synthetic staged write failure");

    await expect(readdir(directory)).resolves.toEqual([]);
    expect(attachments.usage()).toEqual({ records: 0, bytes: 0 });
  });

  it("accounts for a staged file when partial-failure cleanup is blocked", async () => {
    const persistentError = Object.assign(
      new Error("file remains locked"),
      { code: "EPERM" },
    );
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValue(persistentError);
    const { directory, registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: png.length,
    }, unlinkFile, async () => undefined);

    await expect(attachments.importFromWriter({
      name: "stranded.png",
      mimeType: "image/png",
      size: png.length,
      write: async (destination) => {
        await destination.write(png.subarray(0, 12));
        throw new Error("synthetic staged write failure");
      },
    })).rejects.toThrow("synthetic staged write failure");

    expect(unlinkFile).toHaveBeenCalledTimes(3);
    await expect(readdir(directory)).resolves.toHaveLength(1);
    expect(attachments.usage()).toEqual({
      records: 1,
      bytes: png.length,
    });
    await expect(attachments.import([{
      name: "blocked-by-stranded-file.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);
    await attachments.dispose();
    await expect(readdir(directory)).resolves.toEqual([]);
  });

  it("retires an unpublished record when batch rollback cleanup is blocked", async () => {
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValue(Object.assign(
        new Error("file remains locked"),
        { code: "EPERM" },
      ));
    const { directory, registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: png.length + alternatePng.length,
    }, unlinkFile, async () => undefined);

    await expect(attachments.import([
      {
        name: "registered-before-failure.png",
        mimeType: "image/png",
        data: png,
      },
      {
        name: "blocked-by-record-cap.png",
        mimeType: "image/png",
        data: alternatePng,
      },
    ])).rejects.toThrow(/storage is full/u);

    expect(unlinkFile).toHaveBeenCalledTimes(3);
    const [strandedName] = await readdir(directory);
    expect(strandedName).toMatch(/^[0-9a-f-]{36}\.png$/u);
    const strandedId = strandedName!.slice(0, -4);
    await expect(attachments.preview(strandedId)).resolves.toBeNull();
    expect(attachments.usage()).toEqual({
      records: 1,
      bytes: png.length,
    });
    await expect(attachments.import([{
      name: "blocked-by-retired-file.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);
    await attachments.dispose();
    await expect(readdir(directory)).resolves.toEqual([]);
  });

  it("retires a renderer release when unlink retries are exhausted", async () => {
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValue(Object.assign(
        new Error("file remains locked"),
        { code: "EPERM" },
      ));
    const { directory, registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: png.length,
    }, unlinkFile, async () => undefined);
    const [attachment] = await attachments.import([{
      name: "renderer-owned.png",
      mimeType: "image/png",
      data: png,
    }]);

    await expect(attachments.releaseFromRenderer(attachment!.id))
      .rejects.toThrow("file remains locked");

    expect(unlinkFile).toHaveBeenCalledTimes(3);
    await expect(attachments.preview(attachment!.id)).resolves.toBeNull();
    expect(attachments.usage()).toEqual({
      records: 1,
      bytes: png.length,
    });
    await expect(attachments.import([{
      name: "blocked-after-renderer-release.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);
    await attachments.dispose();
    await expect(readdir(directory)).resolves.toEqual([]);
  });

  it("cancels validation and removes its unpublished staged file", async () => {
    const { directory, registry: attachments } = await registry({
      validationDelayMs: 5_000,
    });
    const controller = new AbortController();
    const importing = attachments.importFromWriter({
      name: "cancelled.png",
      mimeType: "image/png",
      size: png.length,
      write: async (destination) => {
        await destination.writeFile(png);
      },
    }, controller.signal);
    await vi.waitFor(async () => {
      expect(await readdir(directory)).toHaveLength(1);
    });
    controller.abort();

    await expect(importing).rejects.toThrow(/abort/u);
    await expect(readdir(directory)).resolves.toEqual([]);
    expect(attachments.usage()).toEqual({ records: 0, bytes: 0 });
  });

  it("rejects a staged inode changed before the worker's exact exit", async () => {
    expect(sameSizeReplacementPng).toHaveLength(png.length);
    const validationRunner: AttachmentImportValidationRunner = (
      operation,
      signal,
    ) => {
      const result = validateAttachmentImportFile(operation, { signal });
      return {
        result,
        stopped: result.then(async () => {
          await writeFile(
            join(operation.root, operation.fileName),
            sameSizeReplacementPng,
            { mode: 0o600 },
          );
        }),
      };
    };
    const { directory, registry: attachments } = await registry({
      validationRunner,
    });

    await expect(attachments.import([{
      name: "changed-before-exit.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/could not be verified safely/u);

    await expect(readdir(directory)).resolves.toEqual([]);
    expect(attachments.usage()).toEqual({ records: 0, bytes: 0 });
  });

  it("rejects a stable staged file whose worker receipt has the wrong digest", async () => {
    const validationRunner: AttachmentImportValidationRunner = (
      operation,
      signal,
    ) => {
      const validated = validateAttachmentImportFile(operation, { signal });
      return {
        result: validated.then((receipt) => ({
          ...receipt,
          digest: `${receipt.digest.startsWith("0") ? "1" : "0"}${
            receipt.digest.slice(1)
          }`,
        })),
        stopped: validated.then(
          () => undefined,
          () => undefined,
        ),
      };
    };
    const { directory, registry: attachments } = await registry({
      validationRunner,
    });

    await expect(attachments.import([{
      name: "wrong-worker-digest.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/could not be verified safely/u);

    await expect(readdir(directory)).resolves.toEqual([]);
    expect(attachments.usage()).toEqual({ records: 0, bytes: 0 });
  });

  it("removes prior-process orphans before a new registry starts", async () => {
    const { directory, registry: previousProcess } = await registry({
      maxRecords: 1,
      maxBytes: png.length,
    });
    const [orphan] = await previousProcess.import([{
      name: "orphan.png",
      mimeType: "image/png",
      data: png,
    }]);
    const orphanPath = (await previousProcess.resolve(orphan!.id))!.path;
    await writeFile(join(directory, "keep-me.txt"), "unrelated");

    await cleanupOrphanedAttachments(directory);

    await expect(readFile(orphanPath)).rejects.toThrow();
    await expect(readFile(join(directory, "keep-me.txt"), "utf8"))
      .resolves.toBe("unrelated");
    const restarted = new AttachmentRegistry(directory, {
      maxRecords: 1,
      maxBytes: png.length,
    });
    await expect(restarted.import([{
      name: "new.png",
      mimeType: "image/png",
      data: png,
    }])).resolves.toHaveLength(1);
  });

  it.skipIf(process.platform === "win32")(
    "removes an orphan symlink session without touching its target",
    async () => {
      const parent = await mkdtemp(join(tmpdir(), "inertia-attachment-storage-"));
      directories.push(parent);
      const root = join(parent, "attachments");
      const previous = join(root, "session-Abc123");
      const outside = join(parent, "outside-attachment.txt");
      const link = join(
        previous,
        "00000000-0000-4000-8000-000000000000.txt",
      );
      await mkdir(previous, { recursive: true });
      await writeFile(outside, "outside");
      await symlink(outside, link);

      const storage = await createAttachmentStorageSession(root);

      expect(storage.reservation).toEqual({ records: 0, bytes: 0 });
      await expect(lstat(link)).rejects.toThrow();
      await expect(lstat(previous)).rejects.toThrow();
      await expect(readFile(outside, "utf8")).resolves.toBe("outside");
      await removeAttachmentStorageSession(storage.directory);
    },
  );

  it.skipIf(process.platform === "win32")(
    "preserves an orphan symlink session and reserves full capacity",
    async () => {
      const parent = await mkdtemp(join(tmpdir(), "inertia-attachment-storage-"));
      directories.push(parent);
      const root = join(parent, "attachments");
      const previous = join(root, "session-Abc123");
      const outside = join(parent, "retained-attachment.txt");
      const link = join(
        previous,
        "00000000-0000-4000-8000-000000000000.txt",
      );
      await mkdir(previous, { recursive: true });
      await writeFile(outside, "retained");
      await symlink(outside, link);

      const storage = await createAttachmentStorageSession(root, {
        preserveExisting: true,
      });

      expect(storage.reservation).toEqual({
        records: 1_024,
        bytes: 16 * 1024 * 1024 * 1024,
      });
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect((await lstat(previous)).isDirectory()).toBe(true);
      await expect(readFile(outside, "utf8")).resolves.toBe("retained");
      await removeAttachmentStorageSession(storage.directory);
    },
  );

  it("reserves full capacity while an unconfirmed prior session can still grow", async () => {
    const parent = await mkdtemp(join(tmpdir(), "inertia-attachment-storage-"));
    directories.push(parent);
    const root = join(parent, "attachments");
    const previous = join(root, "session-Abc123");
    const owned = join(
      previous,
      "00000000-0000-4000-8000-000000000000.png",
    );
    const foreign = join(previous, "foreign-entry.bin");
    await mkdir(previous, { recursive: true });
    await writeFile(owned, png);
    await writeFile(foreign, "prior-runtime-owned");

    const storage = await createAttachmentStorageSession(root, {
      preserveExisting: true,
    });
    await writeFile(owned, Buffer.alloc(1_024 * 1_024));

    expect(storage.reservation).toEqual({
      records: 1_024,
      bytes: 16 * 1024 * 1024 * 1024,
    });
    const registry = new AttachmentRegistry(storage.directory, {
      reservedRecords: storage.reservation.records,
      reservedBytes: storage.reservation.bytes,
    });
    await expect(registry.import([{
      name: "must-wait-for-confirmed-cleanup.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);
    await expect(readFile(foreign, "utf8")).resolves.toBe("prior-runtime-owned");
  });

  it("retries transient startup orphan deletion before reserving capacity", async () => {
    const { directory, registry: previousProcess } = await registry();
    const [orphan] = await previousProcess.import([{
      name: "transient-orphan.png",
      mimeType: "image/png",
      data: png,
    }]);
    const orphanPath = (await previousProcess.resolve(orphan!.id))!.path;
    const waits: number[] = [];
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValueOnce(Object.assign(new Error("locked"), {
        code: "EPERM",
      }))
      .mockRejectedValueOnce(Object.assign(new Error("busy"), {
        code: "EBUSY",
      }))
      .mockImplementation(async (path) => {
        await rm(path, { force: true });
      });

    await expect(cleanupOrphanedAttachments(directory, {
      unlinkFile,
      waitForRetry: async (delayMs) => {
        waits.push(delayMs);
      },
    })).resolves.toEqual({ records: 0, bytes: 0 });
    expect(unlinkFile).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([25, 50]);
    await expect(readFile(orphanPath)).rejects.toThrow();
  });

  it("reserves capacity for persistently locked startup orphans", async () => {
    const { directory, registry: previousProcess } = await registry();
    const [orphan] = await previousProcess.import([{
      name: "locked-orphan.png",
      mimeType: "image/png",
      data: png,
    }]);
    const reservation = await cleanupOrphanedAttachments(directory, {
      unlinkFile: vi.fn(async () => {
        throw Object.assign(new Error("still locked"), { code: "EPERM" });
      }),
      waitForRetry: async () => undefined,
    });
    expect(reservation).toEqual({ records: 1, bytes: png.length });

    const restarted = new AttachmentRegistry(directory, {
      maxRecords: 1,
      maxBytes: png.length,
      reservedRecords: reservation.records,
      reservedBytes: reservation.bytes,
    });
    await expect(restarted.resolve(orphan!.id)).resolves.toBeNull();
    await expect(restarted.import([{
      name: "must-not-bypass-orphan.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);
  });

  it("reserves the full ceiling when startup inventory cannot be inspected", async () => {
    const { directory } = await registry();
    const reservation = await cleanupOrphanedAttachments(directory, {
      readDirectory: vi.fn(async () => {
        throw Object.assign(new Error("inventory unavailable"), {
          code: "EACCES",
        });
      }),
    });
    const restarted = new AttachmentRegistry(directory, {
      reservedRecords: reservation.records,
      reservedBytes: reservation.bytes,
    });

    await expect(restarted.import([{
      name: "unaccounted-bypass.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);
  });

  it("serializes concurrent imports so they cannot race past the session cap", async () => {
    const { directory, registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: png.length + alternatePng.length,
    });
    const results = await Promise.allSettled([
      attachments.import([{
        name: "first.png",
        mimeType: "image/png",
        data: png,
      }]),
      attachments.import([{
        name: "second.png",
        mimeType: "image/png",
        data: alternatePng,
      }]),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(await readdir(directory)).toHaveLength(1);
  });

  it("reuses record and byte capacity after an attachment is released", async () => {
    const { registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: alternatePng.length,
    });
    const [first] = await attachments.import([{
      name: "first.png",
      mimeType: "image/png",
      data: alternatePng,
    }]);

    await attachments.release(first!.id);
    await expect(attachments.import([{
      name: "second.png",
      mimeType: "image/png",
      data: alternatePng,
    }])).resolves.toHaveLength(1);
  });

  it("retries transient unlink failures with bounded backoff", async () => {
    const waits: number[] = [];
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValueOnce(Object.assign(
        new Error("file is still in use"),
        { code: "EPERM" },
      ))
      .mockRejectedValueOnce(Object.assign(
        new Error("file is still busy"),
        { code: "EBUSY" },
      ))
      .mockImplementation(async (path) => {
        await rm(path, { force: true });
      });
    const { registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: png.length,
    }, unlinkFile, async (delayMs) => {
      waits.push(delayMs);
    });
    const [first] = await attachments.import([{
      name: "locked.png",
      mimeType: "image/png",
      data: png,
    }]);

    await expect(attachments.release(first!.id)).resolves.toBe(true);
    await expect(attachments.import([{
      name: "after-retry.png",
      mimeType: "image/png",
      data: png,
    }])).resolves.toHaveLength(1);
    expect(unlinkFile).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([25, 50]);
  });

  it("retains records and accounting after transient unlink retries exhaust", async () => {
    const waits: number[] = [];
    const persistentError = Object.assign(
      new Error("file remains locked"),
      { code: "EPERM" },
    );
    const unlinkFile = vi.fn<(path: string) => Promise<void>>()
      .mockRejectedValue(persistentError);
    const { registry: attachments } = await registry({
      maxRecords: 1,
      maxBytes: png.length,
    }, unlinkFile, async (delayMs) => {
      waits.push(delayMs);
    });
    const [first] = await attachments.import([{
      name: "persistently-locked.png",
      mimeType: "image/png",
      data: png,
    }]);

    await expect(attachments.release(first!.id)).rejects.toThrow(
      "file remains locked",
    );
    expect(unlinkFile).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([25, 50]);
    await expect(attachments.preview(first!.id)).resolves.toBeNull();
    await expect(attachments.resolve(first!.id)).resolves.toBeNull();
    await expect(attachments.import([{
      name: "blocked-by-accounting.png",
      mimeType: "image/png",
      data: png,
    }])).rejects.toThrow(/storage is full/u);

    unlinkFile.mockImplementation(async (path) => {
      await rm(path, { force: true });
    });
    await expect(attachments.release(first!.id)).resolves.toBe(true);
    await expect(attachments.import([{
      name: "after-explicit-retry.png",
      mimeType: "image/png",
      data: png,
    }])).resolves.toHaveLength(1);
  });

  it("coalesces concurrent release attempts without double-unlinking", async () => {
    let finishUnlink!: () => void;
    const unlinkFile = vi.fn<(path: string) => Promise<void>>(
      () => new Promise<void>((resolve) => {
        finishUnlink = resolve;
      }),
    );
    const { registry: attachments } = await registry(undefined, unlinkFile);
    const [attachment] = await attachments.import([{
      name: "concurrent.png",
      mimeType: "image/png",
      data: png,
    }]);

    const first = attachments.release(attachment!.id);
    const second = attachments.release(attachment!.id);
    await vi.waitFor(() => expect(unlinkFile).toHaveBeenCalledOnce());
    finishUnlink();

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    await expect(attachments.resolve(attachment!.id)).resolves.toBeNull();
  });

  it("fails closed when a new generation resolves during a slow release", async () => {
    let finishUnlink!: () => void;
    const unlinkFile = vi.fn<(path: string) => Promise<void>>(
      () => new Promise<void>((resolveUnlink) => {
        finishUnlink = resolveUnlink;
      }),
    );
    const { registry: attachments } = await registry(undefined, unlinkFile);
    const [attachment] = await attachments.import([{
      name: "cross-generation.png",
      mimeType: "image/png",
      data: png,
    }]);

    const release = attachments.release(attachment!.id);
    await vi.waitFor(() => expect(unlinkFile).toHaveBeenCalledOnce());
    await expect(attachments.resolve(attachment!.id)).resolves.toBeNull();
    finishUnlink();
    await expect(release).resolves.toBe(true);
  });

  it("rejects an over-cap batch before creating records or files", async () => {
    const { directory, registry: attachments } = await registry({
      maxRecords: 8,
      maxBytes: png.length,
    });

    await expect(attachments.import([
      {
        name: "first.png",
        mimeType: "image/png",
        data: png,
      },
      {
        name: "second.png",
        mimeType: "image/png",
        data: alternatePng,
      },
    ])).rejects.toThrow(/storage is full/u);
    await expect(readdir(directory)).resolves.toEqual([]);

    await expect(attachments.import([{
      name: "fits.png",
      mimeType: "image/png",
      data: png,
    }])).resolves.toHaveLength(1);
  });
});

describe("structured document previews", () => {
  it("imports a Word document and previews its extracted text, not its archive bytes", async () => {
    const { registry: attachments } = await registry();
    const data = documentArchive({
      "word/document.xml": '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Quarterly plan</w:t></w:r></w:p></w:body></w:document>',
    });
    const [imported] = await attachments.import([{
      name: "plan.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      data,
    }]);
    expect(imported).toMatchObject({
      name: "plan.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: data.length,
    });
    await expect(attachments.preview(imported!.id)).resolves.toEqual({
      bytes: Buffer.from("Quarterly plan", "utf8"),
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: data.length,
      truncated: false,
    });
  });

  it("refuses an unreadable document at import with a specific message", async () => {
    const { registry: attachments } = await registry();
    await expect(attachments.import([{
      name: "broken.epub",
      mimeType: "application/epub+zip",
      data: documentArchive({ "META-INF/container.xml": "<container/>" }),
    }])).rejects.toThrow("The document is corrupt or unreadable.");
  });
});

describe("temporary storage of structured documents", () => {
  it("accounts for and removes orphaned document files of every new type", async () => {
    const directory = await mkdtemp(join(tmpdir(), "inertia-attachment-orphans-"));
    directories.push(directory);
    const extensions = ["docx", "pptx", "rtf", "odt", "ods", "odp", "ipynb", "epub"];
    const names = extensions.map((extension, index) =>
      `${String(index + 1).padStart(8, "0")}-1111-4111-8111-111111111111.${extension}`);
    for (const name of names) await writeFile(join(directory, name), "orphan");
    await writeFile(join(directory, "11111111-1111-4111-8111-111111111111.exe"), "unrelated");

    await expect(cleanupOrphanedAttachments(directory, { preserveExisting: true }))
      .resolves.toEqual({ records: extensions.length, bytes: extensions.length * 6 });
    await cleanupOrphanedAttachments(directory);
    for (const name of names) await expect(readFile(join(directory, name))).rejects.toThrow();
    await expect(readFile(join(directory, "11111111-1111-4111-8111-111111111111.exe"), "utf8"))
      .resolves.toBe("unrelated");
  });
});
