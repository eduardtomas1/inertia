import { z } from "zod";

import { SNAPSHOT_MAX_NODES, SNAPSHOT_MAX_SOURCE_BYTES } from "./snapshot-limits";

const rect = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().nonnegative().max(32_768), height: z.number().nonnegative().max(32_768) }).strict();
export const snapshotSourceSchema = z.object({
  appName: z.string().max(200),
  windowTitle: z.string().max(500),
  capturedAt: z.iso.datetime(),
  width: z.number().int().positive().max(2_048),
  height: z.number().int().positive().max(2_048),
  accessibility: z.object({
    format: z.literal("element-tree"),
    coordinateSpace: z.literal("captured-image"),
    truncated: z.boolean(),
    nodes: z.array(z.object({
      depth: z.number().int().min(0).max(16),
      role: z.string().max(80), name: z.string().max(1000).optional(), value: z.string().max(2000).optional(),
      bounds: rect.optional(), redacted: z.boolean().optional(),
    }).strict()).max(SNAPSHOT_MAX_NODES),
  }).strict(),
}).strict().refine((value) => new TextEncoder().encode(JSON.stringify(value)).length <= SNAPSHOT_MAX_SOURCE_BYTES);

export type SnapshotSource = z.infer<typeof snapshotSourceSchema>;
export type SnapshotRect = z.infer<typeof rect>;
