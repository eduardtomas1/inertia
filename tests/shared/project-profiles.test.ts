import { describe, expect, it } from "vitest";

import {
  MAX_PROJECT_PROFILES,
  nextProjectProfileColor,
  nextProjectProfileName,
  projectProfileCollectionCoherent,
  projectProfileDraftSchema,
  projectProfileInitial,
  type ProjectProfile,
} from "../../src/shared/project-profiles";

const firstProject = "11111111-1111-4111-8111-111111111111";
const secondProject = "22222222-2222-4222-8222-222222222222";

function profile(index: number, overrides: Partial<ProjectProfile> = {}): ProjectProfile {
  return {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
    name: `Profile ${index + 1}`,
    color: "blue",
    projectIds: [],
    position: index,
    createdAt: "2026-10-12T07:00:00.000Z",
    updatedAt: "2026-10-12T07:00:00.000Z",
    ...overrides,
  };
}

describe("project profile drafts", () => {
  it("trims names and refuses empty, long, multi-line or duplicated input", () => {
    expect(projectProfileDraftSchema.parse({ name: "  Work  ", color: "teal", projectIds: [firstProject] }).name).toBe("Work");
    for (const draft of [
      { name: "   ", color: "teal", projectIds: [] },
      { name: "x".repeat(41), color: "teal", projectIds: [] },
      { name: "Two\nlines", color: "teal", projectIds: [] },
      { name: "Work", color: "magenta", projectIds: [] },
      { name: "Work", color: "teal", projectIds: [firstProject, firstProject] },
      { name: "Work", color: "teal", projectIds: ["not-a-project"] },
      { name: "Work", color: "teal", projectIds: [], extra: true },
    ]) {
      expect(projectProfileDraftSchema.safeParse(draft).success, JSON.stringify(draft)).toBe(false);
    }
  });
});

describe("new profile defaults", () => {
  it("names the next profile with the first unused number, ignoring case and spacing", () => {
    expect(nextProjectProfileName([])).toBe("Profile 1");
    expect(nextProjectProfileName([{ name: " profile 1 " }, { name: "Profile 3" }])).toBe("Profile 2");
    expect(nextProjectProfileName([{ name: "Work" }])).toBe("Profile 1");
  });

  it("picks the least used colour, earliest in the palette on a tie", () => {
    expect(nextProjectProfileColor([])).toBe("red");
    expect(nextProjectProfileColor([{ color: "red" }, { color: "orange" }])).toBe("amber");
    expect(nextProjectProfileColor(
      ["red", "orange", "amber", "green", "teal", "blue", "violet", "pink", "red"].map((color) => ({ color } as Pick<ProjectProfile, "color">)),
    )).toBe("orange");
  });

  it("shows the first letter of the name in upper case", () => {
    expect(projectProfileInitial("work")).toBe("W");
    expect(projectProfileInitial("  élan")).toBe("É");
    expect(projectProfileInitial("👩‍💻 dev")).toBe("👩");
    expect(projectProfileInitial("ßeta")).toBe("S");
    expect(projectProfileInitial("   ")).toBe("?");
  });
});

describe("profiles in a snapshot", () => {
  const projects = new Set([firstProject, secondProject]);

  it("accepts an absent collection and ordered profiles of known projects", () => {
    expect(projectProfileCollectionCoherent(undefined, projects)).toBe(true);
    expect(projectProfileCollectionCoherent([], projects)).toBe(true);
    expect(projectProfileCollectionCoherent([
      profile(0, { projectIds: [firstProject, secondProject] }),
      profile(1, { projectIds: [firstProject] }),
    ], projects)).toBe(true);
  });

  it("refuses unknown projects, repeated ids, gaps in the order and oversized collections", () => {
    expect(projectProfileCollectionCoherent([profile(0, { projectIds: ["33333333-3333-4333-8333-333333333333"] })], projects)).toBe(false);
    expect(projectProfileCollectionCoherent([profile(0), { ...profile(1), id: profile(0).id }], projects)).toBe(false);
    expect(projectProfileCollectionCoherent([profile(0), profile(2)], projects)).toBe(false);
    expect(projectProfileCollectionCoherent([{ ...profile(0), name: "" }], projects)).toBe(false);
    expect(projectProfileCollectionCoherent("profiles", projects)).toBe(false);
    expect(projectProfileCollectionCoherent(
      Array.from({ length: MAX_PROJECT_PROFILES + 1 }, (_, index) => profile(index)),
      projects,
    )).toBe(false);
  });
});
