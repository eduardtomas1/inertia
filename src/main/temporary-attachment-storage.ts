import type { AttachmentImportValidationRunner } from "./attachment-import-file.js";
import { RendererAttachmentImportCoordinator } from "./attachment-import-ipc.js";
import {
  AttachmentRegistry,
  removeAttachmentStorageSession,
  type AttachmentStorageReservation,
} from "./attachment-registry.js";

interface TemporaryAttachmentStorageOptions {
  validationRunner: AttachmentImportValidationRunner;
  validationDelayMs: number;
  commitResponseDelayMs: number;
}

interface TemporaryAttachmentSession {
  readonly directory: string;
  readonly reservation: AttachmentStorageReservation;
}

export class TemporaryAttachmentStorage {
  readonly imports: RendererAttachmentImportCoordinator;
  private openRegistry: AttachmentRegistry | null = null;
  private sessionDirectory: string | null = null;
  private reservation: AttachmentStorageReservation = { records: 0, bytes: 0 };
  private cleanup: Promise<void> = Promise.resolve();

  constructor(private readonly options: TemporaryAttachmentStorageOptions) {
    this.imports = new RendererAttachmentImportCoordinator(
      this.registry,
      options.commitResponseDelayMs,
    );
  }

  adopt(session: TemporaryAttachmentSession): void {
    this.sessionDirectory = session.directory;
    this.reservation = session.reservation;
  }

  directory(): string {
    if (!this.sessionDirectory) {
      throw new Error("Temporary attachment storage is not initialized.");
    }
    return this.sessionDirectory;
  }

  readonly registry = (): AttachmentRegistry => {
    this.openRegistry ??= new AttachmentRegistry(this.directory(), {
      reservedRecords: this.reservation.records,
      reservedBytes: this.reservation.bytes,
      validationRunner: this.options.validationRunner,
      validationDelayMs: this.options.validationDelayMs,
    });
    return this.openRegistry;
  };

  currentRegistry(): AttachmentRegistry | null {
    return this.openRegistry;
  }

  usedBytes(): number {
    return (this.openRegistry?.usage() ?? this.reservation).bytes;
  }

  dispose(): Promise<void> {
    const registry = this.openRegistry;
    const directory = this.sessionDirectory;
    this.openRegistry = null;
    this.sessionDirectory = null;
    if (registry || directory) {
      this.cleanup = this.cleanup
        .catch(() => undefined)
        .then(async () => {
          await this.imports.dispose();
          await registry?.dispose();
          if (directory) await removeAttachmentStorageSession(directory);
        });
    }
    return this.cleanup;
  }
}
