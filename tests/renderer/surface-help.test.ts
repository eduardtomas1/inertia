import { describe, expect, it } from "vitest";

import { GUIDE_TOPICS } from "../../src/renderer/src/components/welcome-guide/guideTopics";
import { HELP_TOPICS } from "../../src/renderer/src/components/welcome-guide/helpTopics";
import { SURFACE_HELP_CONTENT, surfaceHelp } from "../../src/renderer/src/components/welcome-guide/surfaceHelpContent";
import { WELCOME_TOPICS } from "../../src/renderer/src/components/welcome-guide/welcomeGuideModel";
import {
  parseSurfaceHelpChoices,
  SURFACE_HELP,
  surfaceHelpShown,
} from "../../src/renderer/src/utils/surfaceHelp";

describe("surface help choices", () => {
  it("shows help by default only where a surface can commit, publish or remove something", () => {
    expect(Object.fromEntries(SURFACE_HELP.map(({ id }) => [id, surfaceHelpShown({}, id)]))).toEqual({
      ship: true,
      report: true,
      projects: true,
      diagnostics: true,
      duo: false,
      split: false,
    });
  });

  it("lets the stored choice win over the default in both directions", () => {
    const choices = parseSurfaceHelpChoices(JSON.stringify({ ship: false, duo: true }));
    expect(surfaceHelpShown(choices, "ship")).toBe(false);
    expect(surfaceHelpShown(choices, "duo")).toBe(true);
    expect(surfaceHelpShown(choices, "report")).toBe(true);
  });

  it.each([
    null,
    "",
    "not json",
    "[true]",
    "null",
    "42",
    JSON.stringify({ ship: "false", report: 0, duo: null }),
  ])("reads %j as no choices", (raw) => {
    expect(parseSurfaceHelpChoices(raw)).toEqual({});
  });

  it("drops unknown surfaces and keeps known boolean choices", () => {
    expect(parseSurfaceHelpChoices(JSON.stringify({ split: true, terminal: false, constructor: true })))
      .toEqual({ split: true });
  });
});

describe("surface help content", () => {
  it("covers every surface with a guide topic and existing Help entries", () => {
    expect(Object.keys(SURFACE_HELP_CONTENT).sort()).toEqual(SURFACE_HELP.map(({ id }) => id).sort());
    for (const { id } of SURFACE_HELP) {
      const content = SURFACE_HELP_CONTENT[id];
      expect(GUIDE_TOPICS[content.topic]).toBeDefined();
      for (const [topicId, name] of content.entries) {
        const topic = HELP_TOPICS.find((candidate) => candidate.id === topicId);
        expect(topic, `${id}: ${topicId}`).toBeDefined();
        expect(topic!.entries.filter((entry) => entry.name === name), `${id}: ${topicId} → ${name}`).toHaveLength(1);
      }
      const resolved = surfaceHelp(id);
      expect(resolved.entries).toHaveLength(content.entries.length);
      expect(resolved.topic).toBe(GUIDE_TOPICS[content.topic]);
      expect(resolved.demo).toBe(content.topic);
    }
  });

  it("gives the first-run guide the same words as surface help", () => {
    for (const topic of WELCOME_TOPICS) {
      expect({ title: topic.title, detail: topic.detail }).toEqual(GUIDE_TOPICS[topic.id]);
    }
  });

  it("names every Help entry once per topic so references stay unambiguous", () => {
    for (const topic of HELP_TOPICS) {
      const names = topic.entries.map(({ name }) => name);
      expect(new Set(names).size, topic.id).toBe(names.length);
    }
  });
});
