export const ABSENT_ANNOTATION = "visual-evidence-absent";

const byName = (left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0);

function sortedCaptures(captures) {
  const sorted = [...captures].sort(byName);
  const repeated = sorted.find(({ name }, index) => index > 0 && sorted[index - 1].name === name);
  if (repeated) throw new Error(`Two evidence tests are named ${repeated.name}.`);
  return sorted;
}

export function captureManifest(report) {
  const captures = [];
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const absent = test.annotations.find(({ type }) => type === ABSENT_ANNOTATION);
        if (absent) captures.push({ name: spec.title, status: "absent", since: absent.description });
        else captures.push({ name: spec.title, status: test.status === "expected" || test.status === "flaky" ? "captured" : "failed" });
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  return sortedCaptures(captures);
}

export function joinManifests(manifests) {
  const [first] = manifests;
  if (!first) throw new Error("No shard finished, so there is no set to join.");
  const { shard: { total }, ...set } = first;
  for (const manifest of manifests) {
    if (manifest.commit !== set.commit || manifest.shard.total !== total) throw new Error("The shards are not from one capture run.");
  }
  const finished = new Set(manifests.map(({ shard }) => shard.index));
  const missing = Array.from({ length: total }, (_, index) => index + 1).filter((index) => !finished.has(index));
  if (missing.length > 0) throw new Error(`Shard ${missing.join(", ")} of ${total} did not finish, so the set is incomplete.`);
  return { ...set, captures: sortedCaptures(manifests.flatMap(({ captures }) => captures)) };
}

export function differingPixels(before, after) {
  if (before.length !== after.length) throw new Error("Only images of the same size can be compared pixel by pixel.");
  let differing = 0;
  for (let offset = 0; offset < before.length; offset += 4) {
    if (
      before[offset] !== after[offset]
      || before[offset + 1] !== after[offset + 1]
      || before[offset + 2] !== after[offset + 2]
      || before[offset + 3] !== after[offset + 3]
    ) differing += 1;
  }
  return differing;
}

export async function compareCaptures({ before, after, difference }) {
  const earlier = new Map(before.map((capture) => [capture.name, capture]));
  const comparison = { changed: [], unchanged: [], added: [], failedBefore: [], failedAfter: [] };
  for (const capture of after) {
    const previous = earlier.get(capture.name);
    if (capture.status !== "captured") comparison.failedAfter.push(capture.name);
    else if (!previous || previous.status === "absent") comparison.added.push(capture.name);
    else if (previous.status !== "captured") comparison.failedBefore.push(capture.name);
    else {
      const result = await difference(capture.name);
      if (result.differing === 0) comparison.unchanged.push(capture.name);
      else comparison.changed.push({ name: capture.name, ...result });
    }
  }
  comparison.changed.sort((left, right) => right.differing / right.total - left.differing / left.total || byName(left, right));
  return comparison;
}

function signed(bytes) {
  return `${bytes > 0 ? "+" : bytes < 0 ? "−" : ""}${Math.abs(bytes).toLocaleString("en-US")}`;
}

function share(differing, total) {
  const percent = (differing / total) * 100;
  return percent < 0.01 ? "under 0.01%" : `${percent.toFixed(2)}%`;
}

function listing(title, names) {
  return names.length === 0 ? [] : ["", `<details><summary>${title} (${names.length})</summary>`, "", ...names.map((name) => `- \`${name}\``), "", "</details>"];
}

export function bundleTable(before, after) {
  const unrecorded = [["before", before], ["after", after]].filter(([, sizes]) => sizes === null).map(([side]) => side);
  if (unrecorded.length > 0) {
    return [`The ${unrecorded.join(" and ")} ${unrecorded.length === 1 ? "build" : "builds"} recorded no chunk sizes, so they are not compared.`];
  }
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const bytes = (value) => (value === undefined ? "–" : value.toLocaleString("en-US"));
  return [
    "| Chunk | Before (bytes) | After (bytes) | Difference |",
    "| --- | ---: | ---: | ---: |",
    ...names.map((name) => {
      const [earlier, later] = [before[name], after[name]];
      const change = earlier === undefined ? "new" : later === undefined ? "removed" : signed(later - earlier);
      return `| \`${name}\` | ${bytes(earlier)} | ${bytes(later)} | ${change} |`;
    }),
  ];
}

export function evidenceSummary({ beforeCommit, afterCommit, pullRequestCommit, comparison, recordings, bundle }) {
  const { changed, unchanged, added, failedBefore, failedAfter } = comparison;
  const merged = pullRequestCommit ? `, which is pull request commit \`${pullRequestCommit}\` merged onto the before commit` : "";
  return [
    "## Visual evidence",
    "",
    `Built before \`${beforeCommit}\` and after \`${afterCommit}\`${merged}. Each pair is one file name in the \`visual-evidence-before\` and \`visual-evidence-after\` artifacts.`,
    "",
    `${changed.length + unchanged.length} pairs compared: ${changed.length} differ, ${unchanged.length} match pixel for pixel. ${added.length} captures are new in the after set.`,
    ...(failedAfter.length > 0 ? ["", `**${failedAfter.length} captures failed on the after build.**`] : []),
    ...(failedBefore.length > 0 ? ["", `${failedBefore.length} captures failed on the before build, so they have no pair.`] : []),
    ...(changed.length === 0 ? [] : [
      "",
      "### Pairs that differ",
      "",
      "| Capture | Pixels that differ | Share of the frame |",
      "| --- | ---: | ---: |",
      ...changed.map(({ name, differing, total, resized }) => (resized
        ? `| \`${name}\` | size changed | – |`
        : `| \`${name}\` | ${differing.toLocaleString("en-US")} | ${share(differing, total)} |`)),
    ]),
    ...listing("New in the after set", added),
    ...listing("Failed on the after build", failedAfter),
    ...listing("Failed on the before build", failedBefore),
    ...listing("Pairs that match", unchanged),
    ...(recordings.length === 0 ? [] : [
      "",
      "### Recordings",
      "",
      "In the `visual-evidence-recordings` artifact:",
      "",
      ...recordings.map(({ name, status }) => `- \`${name}.webm\`${status === "captured" ? "" : " (failed)"}`),
    ]),
    "",
    "### Renderer chunks",
    "",
    ...bundleTable(bundle.before, bundle.after),
    "",
  ].join("\n");
}
