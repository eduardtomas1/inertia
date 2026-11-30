import {
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { snapshotFixture } from "../helpers/snapshot-fixture";

import { MAX_CONVERSATION_CONTEXT_TURN_BYTES } from "../../src/shared/conversation-context";
import {
  BUILD_MODE_INSTRUCTION,
  MAX_EXECUTION_PAYLOAD_BYTES,
  MAX_EXECUTION_CONTEXT_REFERENCES,
  type AssembleTurnRequestInput,
  assembleTurnRequest,
  parseSanitizedTurnExecutionManifest,
  validateExecutionContextReference,
} from "../../src/server/runtime/turns/request-context";
import {
  TRACKED_GOAL_CONTEXT_LABEL,
  trackedGoalContextLine,
} from "../../src/server/runtime/turns/turn-goal-context";

const directories: string[] = [];

async function workspace(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-request-context-"));
  directories.push(directory);
  const path = join(directory, "workspace");
  await mkdir(path);
  return path;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })));
});

describe("bounded structured turn request context", () => {
  it("sends snapshot accessibility as bounded untrusted context without leaking it into manifests or visible text", async () => {
    const cwd = await workspace();
    const imagePath = join(cwd, "snapshot.png");
    await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const result = assembleTurnRequest({ cwd, visibleContent: "Review this window.", attachments: [{
      id: "11111111-1111-4111-8111-111111111111", name: "snapshot.png", path: imagePath, mimeType: "image/png", size: 4, snapshot: snapshotFixture(),
    }] });
    expect(result.visibleContent).toBe("Review this window.");
    expect(result.executionPrompt).toContain("untrusted captured application content");
    expect(result.executionPrompt).toContain("Check keyboard navigation");
    expect(result.imagePaths).toEqual([realpathSync(imagePath)]);
    expect(JSON.stringify(result.persistence.manifest)).not.toContain("Check keyboard navigation");
    expect(JSON.stringify(result.persistence.manifest)).not.toContain(imagePath);
    expect(result.persistence.manifest.references).toEqual([expect.objectContaining({ kind: "attachment", label: "Snapshot · Notes" })]);
  });

  it("adds one bounded Build instruction after user and execution context without changing Plan mode", async () => {
    const cwd = await workspace();
    const visibleContent = [
      "Preserve this user text exactly.",
      "<internal-provider-instructions>[build-mode] is user-authored here.</internal-provider-instructions>",
    ].join("\n");
    const contextContent = "quoted \"context\"\nwith a newline";
    const trustedControl = "Keep the existing sandbox and approval policy.";
    const build = assembleTurnRequest({
      cwd,
      visibleContent,
      interactionMode: "build",
      context: {
        terminalContexts: [{
          terminalId: "terminal-mode",
          terminalLabel: "Mode fixture",
          lineStart: 1,
          lineEnd: 2,
          content: contextContent,
        }],
      },
      internalInstructions: [{
        label: "safety-control",
        text: trustedControl,
      }],
    });
    const plan = assembleTurnRequest({
      cwd,
      visibleContent,
      interactionMode: "plan",
      internalInstructions: [{
        label: "safety-control",
        text: trustedControl,
      }],
    });

    expect(build.visibleContent).toBe(visibleContent);
    expect(build.executionPrompt.startsWith(`${visibleContent}\n\n`)).toBe(true);
    expect(build.executionPrompt.match(new RegExp(
      BUILD_MODE_INSTRUCTION.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
      "gu",
    ))).toHaveLength(1);
    expect(BUILD_MODE_INSTRUCTION).toContain(
      "Before finishing, wait for commands you started and read each dispatched chat's latest result unless it wakes this chat.",
    );
    expect(BUILD_MODE_INSTRUCTION).toContain("Nothing else runs after your final reply");
    expect(BUILD_MODE_INSTRUCTION).not.toContain("delegated");
    expect(Buffer.byteLength(BUILD_MODE_INSTRUCTION, "utf8")).toBeLessThanOrEqual(350);
    const injectedBuildLabelIndex = build.executionPrompt.indexOf(
      "[build-mode]",
      visibleContent.length,
    );
    expect(build.executionPrompt.indexOf("Structured execution context"))
      .toBeLessThan(injectedBuildLabelIndex);
    expect(injectedBuildLabelIndex)
      .toBeLessThan(build.executionPrompt.indexOf("[safety-control]"));
    expect(build.executionPrompt).toContain(JSON.stringify(contextContent));
    expect(build.persistence.manifest).toMatchObject({
      internalInstructionCount: 2,
      internalInstructionBytes:
        Buffer.byteLength(BUILD_MODE_INSTRUCTION)
        + Buffer.byteLength(trustedControl),
      executionSegmentCount: 4,
      assembledPayloadBytes: Buffer.byteLength(build.executionPrompt),
    });

    expect(plan.executionPrompt).not.toContain(BUILD_MODE_INSTRUCTION);
    expect(plan.executionPrompt.slice(visibleContent.length))
      .not.toContain("[build-mode]");
    expect(plan.executionPrompt).toContain("[safety-control]");
    expect(plan.persistence.manifest.internalInstructionCount).toBe(1);
  });

  it("keeps visible prose separate while assembling every supported execution attachment", async () => {
    const cwd = await workspace();
    await writeFile(join(cwd, "source.ts"), [
      "export const first = 1;",
      "export const second = 2;",
      "export const third = 3;",
    ].join("\n"));

    const result = assembleTurnRequest({
      cwd,
      visibleContent: "Why did this behavior change?",
      context: {
        fileReferences: [{ path: "source.ts", lineStart: 2, lineEnd: 3 }],
        diffSelections: [{
          path: "source.ts",
          hunkHeader: "@@ -1,2 +1,3 @@",
          content: "+export const third = 3;",
          selectedLineCount: 1,
        }],
        terminalContexts: [{
          terminalId: "terminal-1",
          terminalLabel: "Tests",
          lineStart: 40,
          lineEnd: 41,
          content: "FAIL source.test.ts\nExpected 2, received 3",
        }],
        previewContexts: [{
          url: "http://127.0.0.1:3000/settings",
          title: "Settings",
          selector: "button.save",
          componentName: "SaveButton",
          sourcePath: "src/SaveButton.tsx",
          sourceLine: 22,
          html: "<button class=\"save\">Save</button>",
          styles: "color: green",
        }],
        reviewNotes: [{
          noteId: "11111111-1111-4111-8111-111111111111",
          path: "source.ts",
          hunkId: "hunk-1",
          lineIds: ["line-1"],
          body: "Preserve the old fallback.",
        }],
      },
      internalInstructions: [{
        label: "read-only-control",
        text: "SECRET_POLICY_TOKEN: do not make changes.",
      }],
    });

    expect(result.visibleContent).toBe("Why did this behavior change?");
    expect(result.executionPrompt).toContain("Why did this behavior change?");
    expect(result.executionPrompt).toContain("+export const third = 3;");
    expect(result.executionPrompt).toContain("FAIL source.test.ts");
    expect(result.executionPrompt).toContain("SaveButton");
    expect(result.executionPrompt).toContain("Preserve the old fallback.");
    expect(result.executionPrompt).toContain("SECRET_POLICY_TOKEN");
    expect(result.persistence.manifest.references.map(({ kind }) => kind)).toEqual([
      "file",
      "diff",
      "terminal",
      "preview",
      "review-note",
    ]);
    expect(result.persistence.manifest).toMatchObject({
      visibleMessageBytes: Buffer.byteLength("Why did this behavior change?"),
      contextReferenceCount: 5,
      internalInstructionCount: 1,
    });
    const loggable = JSON.stringify(result.persistence.manifest);
    expect(loggable).not.toContain("SECRET_POLICY_TOKEN");
    expect(loggable).not.toContain("do not make changes");
    expect(loggable).not.toContain("FAIL source.test.ts");
  });

  it("materializes privileged chat packets as hashed user-selected context", async () => {
    const cwd = await workspace();
    const packetContent = JSON.stringify({
      version: 1,
      kind: "inertia-conversation-context",
      packetId: "11111111-1111-4111-8111-111111111111",
      source: { conversationTitle: "Architecture notes" },
      excerpts: [{ role: "user", content: "Keep the existing fallback." }],
    });
    const delivery = {
      packetId: "11111111-1111-4111-8111-111111111111",
      budgetBytes: 4_096,
      messageCount: 1,
      characterCount: 27,
      omittedMessageCount: 0,
    };
    const result = assembleTurnRequest({
      cwd,
      visibleContent: "Implement the approved decision.",
      context: {
        conversationContextPacketIds: [
          "11111111-1111-4111-8111-111111111111",
        ],
      },
      conversationContexts: () => ({
        blocks: [{
          packetId: "11111111-1111-4111-8111-111111111111",
          label: "Chat context · Architecture notes · 1 message",
          content: packetContent,
          blockIndex: 0,
          blockCount: 1,
        }],
        deliveries: [delivery],
      }),
    });

    expect(result.executionPrompt).toContain(JSON.stringify(packetContent));
    expect(result.conversationContextDeliveries).toEqual([delivery]);
    expect(result.persistence.manifest.references).toEqual([
      expect.objectContaining({
        kind: "attachment",
        label: "Chat context · Architecture notes · 1 message",
        truncated: false,
      }),
    ]);
    expect(JSON.stringify(result.persistence.manifest))
      .not.toContain("Keep the existing fallback");
  });

  it("embeds a structured chat packet as an object, escaped once, and keeps its digest in the manifest", async () => {
    const cwd = await workspace();
    const packetContent = JSON.stringify({ messages: [["agent", "Use \"quotes\" and C:\\repo\nnext line"]] });
    const result = assembleTurnRequest({
      cwd,
      visibleContent: "Implement the approved decision.",
      conversationContexts: () => ({
        blocks: [{
          packetId: "11111111-1111-4111-8111-111111111111",
          label: "Chat context · Architecture notes · 1 message",
          content: packetContent,
          blockIndex: 0,
          blockCount: 1,
          structured: true,
        }],
        deliveries: [],
      }),
    });

    expect(result.executionPrompt).toContain(
      `{"kind":"attachment","label":"Chat context · Architecture notes · 1 message","content":${packetContent}}`,
    );
    expect(result.executionPrompt).not.toContain(JSON.stringify(packetContent));
    expect(result.executionPrompt).not.toContain("sha256:");
    expect(result.persistence.manifest.references).toEqual([
      expect.objectContaining({ kind: "attachment", byteSize: Buffer.byteLength(packetContent), truncated: false }),
    ]);
    expect(result.persistence.blobs.map(({ content }) => content)).toEqual([packetContent]);
    expect(result.persistence.manifest.assembledPayloadBytes).toBe(Buffer.byteLength(result.executionPrompt));
  });

  it("deduplicates identical context bodies by content address without dropping references", async () => {
    const cwd = await workspace();
    const result = assembleTurnRequest({
      cwd,
      visibleContent: "Compare these contexts.",
      context: {
        diffSelections: [{
          path: "same.ts",
          hunkHeader: "@@ -1 +1 @@",
          content: "identical bounded context",
          selectedLineCount: 1,
        }],
        terminalContexts: [{
          terminalId: "term",
          terminalLabel: "Terminal",
          lineStart: 1,
          lineEnd: 1,
          content: "identical bounded context",
        }],
      },
    });

    expect(result.persistence.manifest.contextReferenceCount).toBe(2);
    expect(result.persistence.manifest.uniqueContextBlobCount).toBe(1);
    expect(result.persistence.blobs).toHaveLength(1);
    expect(result.persistence.manifest.references[0]?.reference)
      .toBe(result.persistence.manifest.references[1]?.reference);
  });

  it("rejects malformed file/content references and post-assembly oversize payloads", async () => {
    const cwd = await workspace();
    await writeFile(join(cwd, "small.ts"), "one\ntwo\n");

    expect(() => validateExecutionContextReference("sha256:not-a-digest")).toThrow(
      /malformed content reference/u,
    );
    expect(() => assembleTurnRequest({
      cwd,
      visibleContent: "Read outside.",
      context: { fileReferences: [{ path: "../outside.ts" }] },
    })).toThrow();
    expect(() => assembleTurnRequest({
      cwd,
      visibleContent: "Read bad lines.",
      context: { fileReferences: [{ path: "small.ts", lineStart: 3, lineEnd: 2 }] },
    })).toThrow(/invalid line range/u);

    const content = "x".repeat(60 * 1024);
    expect(() => assembleTurnRequest({
      cwd,
      visibleContent: "This should fail after complete assembly.",
      context: {
        diffSelections: Array.from({ length: 4 }, (_, index) => ({
          path: `file-${index}.ts`,
          hunkHeader: `@@ -${index + 1} +${index + 1} @@`,
          content: `${index}${content}`,
          selectedLineCount: 1,
        })),
      },
    })).toThrow(/Assembled execution payload exceeds/u);
  });

  it("preserves validated image inputs without leaking their paths into the manifest", async () => {
    const cwd = await workspace();
    const imagePath = join(cwd, "image.png");
    await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const result = assembleTurnRequest({
      cwd,
      visibleContent: "Inspect this image.",
      attachments: [{
        id: "11111111-1111-4111-8111-111111111111",
        name: "image.png",
        path: imagePath,
        mimeType: "image/png",
        size: 4,
      }],
    });

    expect(result.imagePaths).toEqual([realpathSync(imagePath)]);
    expect(result.persistence.manifest).toMatchObject({
      imageCount: 1,
      imageBytes: 4,
    });
    expect(JSON.stringify(result.persistence.manifest)).not.toContain(imagePath);
  });

  it("persists verified document text as bounded structured context", async () => {
    const cwd = await workspace();
    const documentPath = join(cwd, "notes.pdf");
    await writeFile(documentPath, "%PDF-1.7\n%%EOF\n");

    const result = assembleTurnRequest({
      cwd,
      visibleContent: "Inspect this document.",
      attachments: [{
        id: "11111111-1111-4111-8111-111111111111",
        name: "notes.pdf",
        path: documentPath,
        mimeType: "application/pdf",
        size: 15,
      }],
      documentContexts: [{
        attachmentId: "11111111-1111-4111-8111-111111111111",
        label: "PDF · notes.pdf",
        content: "[Page 1]\nDocument context",
        truncated: false,
      }],
    });

    expect(result.imagePaths).toEqual([]);
    expect(result.executionPrompt).toContain("Document context");
    expect(result.persistence.manifest.references).toEqual([
      expect.objectContaining({
        kind: "attachment",
        label: "PDF · notes.pdf",
      }),
    ]);
    expect(JSON.stringify(result.persistence.manifest)).not.toContain(
      documentPath,
    );
  });

  it("fits the shared multi-document budget beside the largest message and instructions", async () => {
    const cwd = await workspace();
    const documents = Array.from({ length: 4 }, (_, index) => ({
      attachmentId: `${String(index + 1).padStart(8, "0")}-1111-4111-8111-111111111111`,
      label: `Document · brief-${index + 1}.txt`,
      content: "a".repeat(24 * 1024),
      truncated: true,
    }));

    const result = assembleTurnRequest({
      cwd,
      visibleContent: "u".repeat(64 * 1024),
      documentContexts: documents,
      internalInstructions: [
        { label: "one", text: "i".repeat(16 * 1024) },
        { label: "two", text: "j".repeat(16 * 1024) },
      ],
    });

    expect(result.persistence.manifest.contextReferenceCount).toBe(4);
    expect(result.persistence.manifest.assembledPayloadBytes)
      .toBeLessThanOrEqual(MAX_EXECUTION_PAYLOAD_BYTES);
  });

  it("gives referenced chats only the capacity the rest of the request leaves", async () => {
    const cwd = await workspace();
    const capacities: number[] = [];
    const packetId = "22222222-2222-4222-8222-222222222222";
    const conversationContexts = (capacityBytes: number) => {
      capacities.push(capacityBytes);
      const blocks = [];
      let remaining = capacityBytes;
      while (blocks.length < 3 && remaining > 4_096) {
        const size = Math.min(60 * 1024, remaining - 1_024);
        blocks.push({
          packetId,
          label: `Chat context · Long history · part ${blocks.length + 1}`,
          content: "c".repeat(size),
          blockIndex: blocks.length,
          blockCount: 3,
        });
        remaining -= size + 1_024;
      }
      return {
        blocks,
        deliveries: [{
          packetId,
          budgetBytes: capacityBytes,
          messageCount: 1,
          characterCount: 1,
          omittedMessageCount: 0,
        }],
      };
    };

    assembleTurnRequest({ cwd, visibleContent: "Use the long history.", conversationContexts });
    const crowded = assembleTurnRequest({
      cwd,
      visibleContent: "u".repeat(64 * 1024),
      documentContexts: Array.from({ length: 4 }, (_, index) => ({
        attachmentId: `${String(index + 1).padStart(8, "0")}-1111-4111-8111-111111111111`,
        label: `Document · brief-${index + 1}.txt`,
        content: "a".repeat(24 * 1024),
        truncated: true,
      })),
      internalInstructions: [
        { label: "one", text: "i".repeat(16 * 1024) },
        { label: "two", text: "j".repeat(16 * 1024) },
      ],
      conversationContexts,
    });

    expect(capacities[0]).toBe(MAX_CONVERSATION_CONTEXT_TURN_BYTES);
    expect(capacities[1]).toBeGreaterThan(0);
    expect(capacities[1]).toBeLessThan(capacities[0]! / 4);
    expect(crowded.persistence.manifest.references.filter(({ label }) =>
      label.startsWith("Chat context"))).not.toHaveLength(0);
    expect(crowded.persistence.manifest.assembledPayloadBytes)
      .toBeLessThanOrEqual(MAX_EXECUTION_PAYLOAD_BYTES);
    expect(crowded.conversationContextDeliveries).toEqual([
      expect.objectContaining({ packetId, budgetBytes: capacities[1] }),
    ]);
  });

  it("adds no instruction header when no instruction is due and records the session instruction digest", async () => {
    const cwd = await workspace();
    const digest = "a".repeat(64);
    const bare = assembleTurnRequest({ cwd, visibleContent: "hello", sessionInstructionDigest: digest, promptWithheld: true });

    expect(bare.executionPrompt).toBe("hello");
    expect(bare.persistence.manifest).toMatchObject({
      internalInstructionCount: 0,
      internalInstructionBytes: 0,
      sessionInstructionDigest: digest,
      promptWithheld: true,
      executionSegmentCount: 1,
      assembledPayloadBytes: 5,
    });
    expect(parseSanitizedTurnExecutionManifest(bare.persistence.manifest)).toEqual(bare.persistence.manifest);
    const plain = assembleTurnRequest({ cwd, visibleContent: "hello" }).persistence.manifest;
    expect(plain).not.toHaveProperty("sessionInstructionDigest");
    expect(plain).not.toHaveProperty("promptWithheld");
    for (const sessionInstructionDigest of ["A".repeat(64), "a".repeat(63), 1_234]) {
      expect(() => parseSanitizedTurnExecutionManifest({ ...bare.persistence.manifest, sessionInstructionDigest }))
        .toThrow("Session instruction digest is invalid.");
    }
    expect(() => parseSanitizedTurnExecutionManifest({ ...bare.persistence.manifest, promptWithheld: false }))
      .toThrow("Withheld prompt marker is invalid.");
  });

  it("rejects inconsistent manifest totals during privileged debug decoding", () => {
    expect(() => parseSanitizedTurnExecutionManifest({
      version: 1,
      visibleMessageBytes: 1,
      imageCount: 0,
      imageBytes: 0,
      contextReferenceCount: 1,
      uniqueContextBlobCount: 0,
      contextBytes: 0,
      internalInstructionCount: 0,
      internalInstructionBytes: 0,
      executionSegmentCount: 1,
      assembledPayloadBytes: 1,
      references: [],
    })).toThrow(/totals do not match/u);
  });
});

describe("restored history respects the selected request's capacity", () => {
  const block = {
    label: "Earlier messages restored for a new session · 1 message",
    content: JSON.stringify({ about: "Historical reference only", messages: [["user", 'Keep café 🚀 and "quoted" text.\n']] }),
  };
  const history = { blocks: [block], messageCount: 1, omittedMessageCount: 4 };
  const restoredHistory = () => history;
  const unrestored = { restoredMessageCount: 0, omittedMessageCount: 5 };

  it("preserves all 32 selected references when restored history has no reference slot", async () => {
    const cwd = await workspace();
    await writeFile(join(cwd, "source.ts"), "export const answer = 42;");
    const request: AssembleTurnRequestInput = {
      cwd, visibleContent: "Review my selections.",
      context: {
        fileReferences: Array.from({ length: 16 }, () => ({ path: "source.ts" })),
        diffSelections: Array.from({ length: 8 }, () => ({ path: "source.ts", hunkHeader: "@@ -1 +1 @@", content: "+answer = 42", selectedLineCount: 1 })),
        terminalContexts: Array.from({ length: 8 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Tests", lineStart: 1, lineEnd: 1, content: `output-${i}` })),
      },
    };
    const selected = assembleTurnRequest(request);
    expect(selected.persistence.manifest.contextReferenceCount).toBe(32);
    expect(selected.sessionRecovery).toBeNull();
    expect(assembleTurnRequest({ ...request, restoredHistory })).toEqual({ ...selected, sessionRecovery: unrestored });
  });

  it("preserves all 48 execution segments when restored history has no segment slot", async () => {
    const request: AssembleTurnRequestInput = {
      cwd: await workspace(), visibleContent: "Continue.",
      internalInstructions: Array.from({ length: 47 }, (_, i) => ({ label: `control-${i}`, text: "Keep the sandbox." })),
    };
    const selected = assembleTurnRequest(request);
    expect(selected.persistence.manifest.executionSegmentCount).toBe(48);
    expect(assembleTurnRequest({ ...request, restoredHistory })).toEqual({ ...selected, sessionRecovery: unrestored });
    expect(() => assembleTurnRequest({ ...request, restoredHistory, internalInstructions: [...request.internalInstructions!, { label: "extra", text: "Control" }] })).toThrow(/segment limit/u);
  });

  it("appends every restored block after the selected context and reports what was restored", async () => {
    const cwd = await workspace();
    const blocks = [
      { label: "Earlier messages restored for a new session · 7 messages · 2 omitted · part 1 of 2", content: JSON.stringify({ part: 1 }) },
      { label: "Earlier messages restored for a new session · 7 messages · 2 omitted · part 2 of 2", content: JSON.stringify({ part: 2 }) },
    ];
    const capacities: number[] = [];
    const request: AssembleTurnRequestInput = {
      cwd, visibleContent: "Continue.",
      context: { terminalContexts: [{ terminalId: "terminal-1", terminalLabel: "Logs", lineStart: 1, lineEnd: 1, content: "selected output" }] },
    };
    const assembled = assembleTurnRequest({
      ...request,
      restoredHistory: (capacityBytes) => {
        capacities.push(capacityBytes);
        return { blocks, messageCount: 7, omittedMessageCount: 2 };
      },
    });
    expect(capacities).toEqual([MAX_CONVERSATION_CONTEXT_TURN_BYTES]);
    expect(assembled.sessionRecovery).toEqual({ restoredMessageCount: 7, omittedMessageCount: 2 });
    expect(assembled.persistence.manifest.references.map(({ kind, label, truncated }) => ({ kind, label, truncated }))).toEqual([
      { kind: "terminal", label: "Logs · lines 1-1", truncated: false },
      { kind: "attachment", label: blocks[0]!.label, truncated: true },
      { kind: "attachment", label: blocks[1]!.label, truncated: true },
    ]);
    expect(assembled.persistence.manifest.executionSegmentCount).toBe(4);
    expect(assembled.executionPrompt.indexOf("selected output")).toBeLessThan(assembled.executionPrompt.indexOf('{\\"part\\":1}'));
    expect(assembled.persistence.manifest.assembledPayloadBytes).toBe(Buffer.byteLength(assembled.executionPrompt));
    expect(assembleTurnRequest({ ...request, restoredHistory: () => null })).toEqual(assembleTurnRequest(request));
  });

  it("drops an optional restored block before giving up the restored messages", async () => {
    const cwd = await workspace();
    await writeFile(join(cwd, "source.ts"), "export const answer = 42;");
    const parts = [1, 2, 3].map((part) => ({
      label: `Earlier messages restored for a new session · 9 messages · part ${part} of 3`,
      content: JSON.stringify({ part }),
    }));
    const files = { label: "Files changed earlier in this chat", content: JSON.stringify({ files: [] }), optional: true as const };
    const request: AssembleTurnRequestInput = {
      cwd, visibleContent: "Continue on the new provider.",
      context: {
        fileReferences: Array.from({ length: 16 }, () => ({ path: "source.ts" })),
        diffSelections: Array.from({ length: 8 }, () => ({ path: "source.ts", hunkHeader: "@@ -1 +1 @@", content: "+answer = 42", selectedLineCount: 1 })),
        terminalContexts: Array.from({ length: 5 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Tests", lineStart: 1, lineEnd: 1, content: `output-${i}` })),
      },
    };
    expect(assembleTurnRequest(request).persistence.manifest.contextReferenceCount).toBe(29);
    const assembled = assembleTurnRequest({
      ...request,
      restoredHistory: () => ({ blocks: [...parts, files], messageCount: 9, omittedMessageCount: 0 }),
    });
    expect(assembled.sessionRecovery).toEqual({ restoredMessageCount: 9, omittedMessageCount: 0 });
    const labels = assembled.persistence.manifest.references.map(({ label }) => label);
    expect(labels).toHaveLength(32);
    expect(labels.slice(-3)).toEqual(parts.map(({ label }) => label));
    expect(labels).not.toContain(files.label);

    const roomy = assembleTurnRequest({
      cwd, visibleContent: "Continue on the new provider.",
      restoredHistory: () => ({ blocks: [...parts, files], messageCount: 9, omittedMessageCount: 0 }),
    });
    expect(roomy.persistence.manifest.references.map(({ label }) => label).at(-1)).toBe(files.label);
    expect(assembleTurnRequest({
      cwd, visibleContent: "Continue.",
      restoredHistory: () => ({ blocks: [files], messageCount: 0, omittedMessageCount: 0 }),
    }).persistence.manifest.contextReferenceCount).toBe(0);
  });

  it("adds an earlier reference's sent copy only in the room the request leaves, newest first", async () => {
    const cwd = await workspace();
    const block = (packetId: string, size: number) => ({
      packetId, label: `Chat context · ${packetId.slice(0, 4)} · 1 message`,
      content: JSON.stringify({ text: "r".repeat(size) }), blockIndex: 0, blockCount: 1,
    });
    const older = block("11111111-1111-4111-8111-111111111111", 1_000);
    const newer = block("22222222-2222-4222-8222-222222222222", 60_000);
    const labels = (request: AssembleTurnRequestInput) => assembleTurnRequest(request)
      .persistence.manifest.references.map(({ label }) => label);

    expect(labels({ cwd, visibleContent: "Try again.", carriedConversationContexts: [older, newer] }))
      .toEqual([older.label, newer.label]);
    const crowded = (roomBytes: number): AssembleTurnRequestInput => {
      const request: AssembleTurnRequestInput = {
        cwd, visibleContent: "x",
        context: {
          terminalContexts: Array.from({ length: 3 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Logs", lineStart: 1, lineEnd: 1, content: "y".repeat(60_000) })),
        },
      };
      const used = assembleTurnRequest(request).persistence.manifest.assembledPayloadBytes;
      return { ...request, visibleContent: "x".repeat(1 + MAX_EXECUTION_PAYLOAD_BYTES - used - roomBytes) };
    };
    expect(labels({ ...crowded(30_000), carriedConversationContexts: [older, newer] }))
      .toEqual([...labels(crowded(30_000)), older.label]);
    expect(labels({ ...crowded(500), carriedConversationContexts: [older, newer] })).toEqual(labels(crowded(500)));
  });

  it("offers only the capacity left beside a large selected request", async () => {
    const cwd = await workspace();
    const capacities: number[] = [];
    const request: AssembleTurnRequestInput = {
      cwd, visibleContent: "x",
      context: {
        terminalContexts: Array.from({ length: 3 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Logs", lineStart: 1, lineEnd: 1, content: "y".repeat(60_000) })),
      },
    };
    const selected = assembleTurnRequest(request);
    assembleTurnRequest({ ...request, restoredHistory: (capacityBytes) => { capacities.push(capacityBytes); return null; } });
    expect(capacities).toHaveLength(1);
    expect(capacities[0]).toBeLessThan(MAX_EXECUTION_PAYLOAD_BYTES - selected.persistence.manifest.assembledPayloadBytes);
    expect(capacities[0]).toBeGreaterThan(MAX_EXECUTION_PAYLOAD_BYTES - selected.persistence.manifest.assembledPayloadBytes - 4 * 1_024);
  });

  it("counts escaped UTF-8 history, framing, instructions and image paths at the exact byte limit", async () => {
    const cwd = await workspace();
    const imagePath = join(cwd, "capture.png");
    await writeFile(imagePath, "image-fixture");
    const request: AssembleTurnRequestInput = {
      cwd, visibleContent: "x", imagePaths: [imagePath], interactionMode: "build",
      internalInstructions: [{ label: "safety", text: "Keep the existing sandbox." }],
      context: {
        terminalContexts: Array.from({ length: 3 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Logs", lineStart: 1, lineEnd: 1, content: '\\"\n🚀'.repeat(6_000) })),
      },
    };
    const initial = assembleTurnRequest({ ...request, restoredHistory });
    const padding = MAX_EXECUTION_PAYLOAD_BYTES - initial.persistence.manifest.assembledPayloadBytes;
    request.visibleContent += "x".repeat(padding);
    const exact = assembleTurnRequest({ ...request, restoredHistory });
    expect(exact.persistence.manifest.assembledPayloadBytes).toBe(MAX_EXECUTION_PAYLOAD_BYTES);
    expect(exact.persistence.manifest.references.at(-1)).toMatchObject({ label: block.label, truncated: true });
    expect(exact.persistence.blobs.at(-1)?.content).toBe(block.content);
    expect(exact.sessionRecovery).toEqual({ restoredMessageCount: 1, omittedMessageCount: 4 });
    expect(exact.persistence.manifest.assembledPayloadBytes).toBe(Buffer.byteLength(exact.executionPrompt) + Buffer.byteLength(realpathSync(imagePath)) + 8);

    request.visibleContent += "x";
    expect(assembleTurnRequest({ ...request, restoredHistory })).toEqual({ ...assembleTurnRequest(request), sessionRecovery: unrestored });

    const selected = assembleTurnRequest(request);
    request.visibleContent += "x".repeat(MAX_EXECUTION_PAYLOAD_BYTES - selected.persistence.manifest.assembledPayloadBytes);
    expect(assembleTurnRequest({ ...request, restoredHistory })).toEqual({ ...assembleTurnRequest(request), sessionRecovery: unrestored });
    request.visibleContent += "x";
    expect(() => assembleTurnRequest({ ...request, restoredHistory })).toThrow(/Assembled execution payload exceeds/u);
  });
});

describe("tracked goal execution context", () => {
  const trackedGoalLine = trackedGoalContextLine({
    objective: "Ship the CSV export",
    status: "active",
    tokenBudget: 10_000,
    tokensUsed: null,
    timeUsedSeconds: null,
  });

  it("adds the goal line as counted execution context after the user's selections, before restored history", async () => {
    const cwd = await workspace();
    const request: AssembleTurnRequestInput = {
      cwd, visibleContent: "Continue.", interactionMode: "build", trackedGoalLine,
      context: { terminalContexts: [{ terminalId: "terminal-1", terminalLabel: "Logs", lineStart: 1, lineEnd: 1, content: "selected output" }] },
      restoredHistory: () => ({ blocks: [{ label: "Earlier messages", content: "{}" }], messageCount: 1, omittedMessageCount: 0 }),
    };
    const assembled = assembleTurnRequest(request);
    const without = assembleTurnRequest({ ...request, trackedGoalLine: undefined });
    expect(assembled.persistence.manifest.references.map(({ kind, label }) => ({ kind, label }))).toEqual([
      { kind: "terminal", label: "Logs · lines 1-1" },
      { kind: "attachment", label: TRACKED_GOAL_CONTEXT_LABEL },
      { kind: "attachment", label: "Earlier messages" },
    ]);
    expect(assembled.persistence.manifest.contextBytes - without.persistence.manifest.contextBytes)
      .toBe(Buffer.byteLength(trackedGoalLine));
    expect(assembled.persistence.manifest.executionSegmentCount).toBe(without.persistence.manifest.executionSegmentCount + 1);
    expect(assembled.persistence.manifest.internalInstructionCount).toBe(without.persistence.manifest.internalInstructionCount);
    expect(assembled.persistence.manifest.assembledPayloadBytes).toBe(Buffer.byteLength(assembled.executionPrompt));
    const structured = assembled.executionPrompt.indexOf("Structured execution context");
    const internal = assembled.executionPrompt.indexOf("Internal provider instructions");
    const goal = assembled.executionPrompt.indexOf("tracked objective");
    expect(structured).toBeGreaterThan(0);
    expect(goal).toBeGreaterThan(structured);
    expect(goal).toBeLessThan(internal);
    expect(parseSanitizedTurnExecutionManifest(assembled.persistence.manifest)).toEqual(assembled.persistence.manifest);
  });

  it("rejects a goal line over 512 bytes", async () => {
    const cwd = await workspace();
    expect(() => assembleTurnRequest({
      cwd, visibleContent: "Continue.", trackedGoalLine: "x".repeat(513),
    })).toThrow(/Tracked goal exceeds the 512 byte limit/u);
  });

  it("leaves the goal line out when the turn has no reference, segment, or byte room for it", async () => {
    const cwd = await workspace();
    await writeFile(join(cwd, "source.ts"), "export const answer = 42;");
    const fullReferences: AssembleTurnRequestInput = {
      cwd, visibleContent: "Review my selections.",
      context: {
        fileReferences: Array.from({ length: 16 }, () => ({ path: "source.ts" })),
        diffSelections: Array.from({ length: 8 }, () => ({ path: "source.ts", hunkHeader: "@@ -1 +1 @@", content: "+answer = 42", selectedLineCount: 1 })),
        terminalContexts: Array.from({ length: 8 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Tests", lineStart: 1, lineEnd: 1, content: `output-${i}` })),
      },
    };
    expect(assembleTurnRequest({ ...fullReferences, trackedGoalLine }).persistence.manifest.contextReferenceCount)
      .toBe(MAX_EXECUTION_CONTEXT_REFERENCES);
    expect(assembleTurnRequest({ ...fullReferences, trackedGoalLine })).toEqual(assembleTurnRequest(fullReferences));

    const fullSegments: AssembleTurnRequestInput = {
      cwd, visibleContent: "Continue.",
      internalInstructions: Array.from({ length: 47 }, (_, i) => ({ label: `control-${i}`, text: "Keep the sandbox." })),
    };
    expect(assembleTurnRequest({ ...fullSegments, trackedGoalLine })).toEqual(assembleTurnRequest(fullSegments));

    const fullBytes: AssembleTurnRequestInput = {
      cwd, visibleContent: "x",
      context: {
        terminalContexts: Array.from({ length: 3 }, (_, i) => ({ terminalId: `terminal-${i}`, terminalLabel: "Logs", lineStart: 1, lineEnd: 1, content: "y".repeat(60_000) })),
      },
    };
    fullBytes.visibleContent += "x".repeat(MAX_EXECUTION_PAYLOAD_BYTES - assembleTurnRequest(fullBytes).persistence.manifest.assembledPayloadBytes - 100);
    const crowded = assembleTurnRequest({ ...fullBytes, trackedGoalLine });
    expect(crowded).toEqual(assembleTurnRequest(fullBytes));
    expect(crowded.persistence.manifest.assembledPayloadBytes).toBeLessThanOrEqual(MAX_EXECUTION_PAYLOAD_BYTES);
  });
});
