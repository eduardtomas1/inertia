import { describe, expect, it } from "vitest";

import { plainObject, plainObjectOrNull } from "../../src/shared/plain-object";

describe("plainObject", () => {
  it("accepts object records, including ones without a prototype", () => {
    expect(plainObject({})).toBe(true);
    expect(plainObject({ key: "value" })).toBe(true);
    expect(plainObject(Object.create(null))).toBe(true);
    expect(plainObject(new Map())).toBe(true);
  });

  it("refuses null, arrays, functions and primitives", () => {
    expect(plainObject(null)).toBe(false);
    expect(plainObject(undefined)).toBe(false);
    expect(plainObject([])).toBe(false);
    expect(plainObject(() => undefined)).toBe(false);
    expect(plainObject("text")).toBe(false);
    expect(plainObject(1)).toBe(false);
  });
});

describe("plainObjectOrNull", () => {
  it("returns the object it was given", () => {
    const value = { key: "value" };
    expect(plainObjectOrNull(value)).toBe(value);
    const map = new Map();
    expect(plainObjectOrNull(map)).toBe(map);
  });

  it("returns null for everything the check refuses", () => {
    for (const value of [null, undefined, [], () => undefined, "text", 1]) {
      expect(plainObjectOrNull(value)).toBeNull();
    }
  });
});
