import { isAbsolute } from "node:path";
import { z } from "zod";
import { desktopResultSchema, desktopStart, desktopStep } from "../../node/desktop-protocol.js";

const token = z.string().uuid();
const windowInfo = { app: z.string().max(100), title: z.string().max(200) };

export const desktopWorkerCommand = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("init"), grant: desktopStart, directory: z.string().refine(isAbsolute),
    inertiaPid: z.number().int().positive(),
  }),
  z.strictObject({ kind: z.literal("accept"), token }),
  z.strictObject({ kind: z.literal("perform"), action: desktopStep }),
]);

const panel = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ready"), ...windowInfo, token: z.null() }),
  z.strictObject({ kind: z.literal("choose"), ...windowInfo, token: token.nullable() }),
  z.strictObject({ kind: z.literal("sharing"), ...windowInfo, token: z.null() }),
  z.strictObject({ kind: z.literal("confirm"), ...windowInfo, token, label: z.string().max(180) }),
]);

export const desktopWorkerEvent = z.discriminatedUnion("kind", [
  ...panel.options,
  z.strictObject({ kind: z.literal("ended") }),
  z.strictObject({ kind: z.literal("result"), result: desktopResultSchema }),
]);

export type DesktopPanelState = z.infer<typeof panel>;
export type DesktopWorkerCommand = z.infer<typeof desktopWorkerCommand>;
