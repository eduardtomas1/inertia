import { appendFile, readFile, writeFile } from "node:fs/promises";

export const CEILING_HEADROOM_BYTES = 512;
export const CEILINGS_FILE = "scripts/renderer-bundle-budgets.json";
export const ACCEPT_GROWTH_COMMAND = "npm run check:renderer-bundle -- --write";

const byName = ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0);

function sortedObject(entries) {
  return Object.fromEntries([...entries].sort(byName));
}

function isByteCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function formatBytes(bytes) {
  return bytes.toLocaleString("en-US");
}

export function parseBudgetArguments(argv) {
  const options = { write: false, jsonPath: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--write") {
      options.write = true;
    } else if (argument === "--json") {
      const path = argv[index + 1];
      if (!path || path.startsWith("--")) throw new Error("--json needs a file path.");
      options.jsonPath = path;
      index += 1;
    } else {
      throw new Error(`Unknown option ${argument}. Use --write or --json <file>.`);
    }
  }
  return options;
}

export function ceilingsFor(measurements) {
  return sortedObject(
    Object.entries(measurements).map(([name, bytes]) => [name, bytes + CEILING_HEADROOM_BYTES]),
  );
}

export function parseCeilings(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${CEILINGS_FILE} must hold one object of closure ceilings.`);
  }
  for (const [name, bytes] of Object.entries(parsed)) {
    if (!isByteCount(bytes)) {
      throw new Error(`${CEILINGS_FILE}: the ceiling of ${name} must be a whole number of bytes.`);
    }
  }
  return parsed;
}

export function serializeCeilings(ceilings) {
  return `${JSON.stringify(sortedObject(Object.entries(ceilings)), null, 2)}\n`;
}

export function compareBudgets(measurements, ceilings) {
  for (const [name, bytes] of Object.entries(measurements)) {
    if (!isByteCount(bytes)) throw new Error(`The measured size of ${name} is not a whole number of bytes.`);
  }
  const names = [...new Set([...Object.keys(measurements), ...Object.keys(ceilings)])].sort();
  const rows = names.map((name) => {
    const measured = measurements[name] ?? null;
    const ceiling = ceilings[name] ?? null;
    const status = measured === null ? "unmeasured"
      : ceiling === null ? "unbudgeted"
        : measured > ceiling ? "over" : "within";
    return {
      name,
      measured,
      ceiling,
      headroom: measured === null || ceiling === null ? null : ceiling - measured,
      status,
    };
  });
  return { rows, ok: rows.every((row) => row.status === "within") };
}

export function budgetSnapshot(report) {
  const measured = report.rows.filter((row) => row.measured !== null).map((row) => [row.name, row.measured]);
  const ceilings = report.rows.filter((row) => row.ceiling !== null).map((row) => [row.name, row.ceiling]);
  return { measured: sortedObject(measured), ceilings: sortedObject(ceilings) };
}

function cell(value) {
  return value === null ? "-" : formatBytes(value);
}

export function budgetTable(report) {
  const header = ["closure", "measured", "ceiling", "headroom left", ""];
  const body = report.rows.map((row) => [
    row.name, cell(row.measured), cell(row.ceiling), cell(row.headroom), row.status === "within" ? "" : row.status,
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...body.map((line) => line[column].length)));
  const render = (line) => line
    .map((value, column) => (column === 0 || column === 4 ? value.padEnd(widths[column]) : value.padStart(widths[column])))
    .join("  ")
    .trimEnd();
  const within = report.rows.filter((row) => row.status === "within").length;
  return [
    "Renderer bundle budgets, in bytes:",
    render(header),
    ...body.map(render),
    `${within} of ${report.rows.length} closures are within their ceilings.`,
  ].join("\n");
}

function failureLine(row) {
  if (row.status === "over") {
    return `${row.name}: ${formatBytes(-row.headroom)} bytes over (measured ${formatBytes(row.measured)}, ceiling ${formatBytes(row.ceiling)})`;
  }
  if (row.status === "unbudgeted") {
    return `${row.name}: measured ${formatBytes(row.measured)} bytes and has no ceiling`;
  }
  return `${row.name}: has a ceiling of ${formatBytes(row.ceiling)} bytes and is no longer measured`;
}

export function budgetFailures(report) {
  return report.rows.filter((row) => row.status !== "within").map(failureLine);
}

export function failureReport(report) {
  const failures = budgetFailures(report);
  return [
    `Renderer bundle budgets failed for ${failures.length} of ${report.rows.length} closures:`,
    ...failures.map((line) => `  ${line}`),
    "If the growth is intended, accept it and commit the changed ceilings:",
    `  ${ACCEPT_GROWTH_COMMAND}`,
  ].join("\n");
}

export function failureSummary(report) {
  const failing = report.rows.filter((row) => row.status !== "within");
  return [
    "### Renderer bundle budgets failed",
    "",
    "| Closure | Measured | Ceiling | Headroom left | |",
    "| --- | ---: | ---: | ---: | --- |",
    ...failing.map((row) =>
      `| \`${row.name}\` | ${cell(row.measured)} | ${cell(row.ceiling)} | ${cell(row.headroom)} | ${row.status} |`),
    "",
    `If the growth is intended, run \`${ACCEPT_GROWTH_COMMAND}\` and commit \`${CEILINGS_FILE}\`.`,
    "",
  ].join("\n");
}

async function storedCeilings(ceilingsPath) {
  let text;
  try {
    text = await readFile(ceilingsPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    throw new Error(`${CEILINGS_FILE} is missing. Create it with: ${ACCEPT_GROWTH_COMMAND}`, { cause: error });
  }
  return parseCeilings(text);
}

export async function enforceRendererBundleBudgets({
  measurements, options, ceilingsPath, summaryPath, print, printError,
}) {
  const ceilings = options.write ? ceilingsFor(measurements) : await storedCeilings(ceilingsPath);
  const report = compareBudgets(measurements, ceilings);
  if (options.write) await writeFile(ceilingsPath, serializeCeilings(ceilings), "utf8");
  if (options.jsonPath) {
    await writeFile(options.jsonPath, `${JSON.stringify(budgetSnapshot(report), null, 2)}\n`, "utf8");
  }
  print(budgetTable(report));
  if (options.write) {
    print(`Wrote ${report.rows.length} ceilings to ${CEILINGS_FILE}: measured size plus ${CEILING_HEADROOM_BYTES} bytes.`);
  }
  if (report.ok) return true;
  printError(failureReport(report));
  if (summaryPath) await appendFile(summaryPath, failureSummary(report), "utf8");
  return false;
}
