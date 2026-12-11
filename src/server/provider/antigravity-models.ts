import { stripVTControlCharacters } from "node:util";

import type { ProviderModel } from "../../shared/contracts";
import { runAntigravityMetadataCommand, type AntigravityCommandOptions } from "./antigravity-command";

const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_MODELS = 128;
const PROCESS_SUBJECT = "Antigravity model discovery process tree";

function catalogError(): Error {
  // Neither stdout nor stderr belongs in errors: login diagnostics can contain
  // account information. Keep unsuccessful reads unavailable/stale in the cache.
  return new Error("Antigravity model discovery did not return a valid catalog.");
}

/** The documented `agy models` format is two columns: slug and display name. */
export function parseAntigravityModels(output: string): ProviderModel[] {
  if (Buffer.byteLength(output, "utf8") > MAX_OUTPUT_BYTES) throw catalogError();
  const lines = stripVTControlCharacters(output).split(/\r?\n/u)
    .map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0 || lines.length > MAX_MODELS) throw catalogError();
  const ids = new Set<string>();
  return lines.map((line) => {
    const match = /^([A-Za-z0-9][A-Za-z0-9._:/-]{0,159})(?:\t+| {2,})(\S.{0,119})$/u.exec(line);
    if (
      !match
      || match[1] === "provider-default"
      || ids.has(match[1]!)
      || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(match[2]!)
    ) throw catalogError();
    const id = match[1]!;
    const label = match[2]!;
    ids.add(id);
    return {
      id,
      label,
      description: "Available through Antigravity CLI",
      isDefault: false,
      inputModalities: ["text"],
      reasoningOptions: [],
      defaultReasoningEffort: "",
      fastMode: null,
    };
  });
}

/** Catalog only: no prompt, authentication attempt, or provider settings access. */
export async function readAntigravityModels(
  executable: string,
  environment: NodeJS.ProcessEnv,
  cwd: string,
  options: AntigravityCommandOptions = {},
): Promise<ProviderModel[]> {
  return await runAntigravityMetadataCommand(executable, environment, cwd, {
    args: ["models"],
    subject: PROCESS_SUBJECT,
    defaultTimeoutMs: 6_000,
    failure: catalogError,
    parse: parseAntigravityModels,
  }, options);
}
