import { describe, expect, it } from "vitest";

import { plainObject } from "../../src/node/plain-object";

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
