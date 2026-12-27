// @inertia-test-suite portable
import { rollup } from "rollup";
import { describe, expect, it } from "vitest";

import { pureDeclarations } from "../../scripts/pure-declarations.mjs";

const SHARED = "/repo/src/shared";

async function bundle(modules: Readonly<Record<string, string>>): Promise<string> {
  const build = await rollup({
    input: "/repo/entry.js",
    plugins: [
      {
        name: "modules",
        resolveId: (id) => id,
        load: (id) => modules[id] ?? null,
      },
      pureDeclarations(SHARED),
    ],
  });
  const { output } = await build.generate({ format: "es" });
  await build.close();
  return output[0].code;
}

const schemaModule = `
import { schema } from "/repo/library.js";
export const LIMIT = 4;
export const itemSchema = schema.object({ name: schema.text().max(LIMIT) }).strict();
export const listSchema = schema.list(itemSchema);
`;
const library = `
const chain = () => { globalThis.built = true; return { max: chain, strict: chain }; };
export const schema = { object: chain, text: chain, list: chain };
`;

describe("pure declarations", () => {
  it("drops shared declarations nothing uses, along with what built them", async () => {
    const code = await bundle({
      "/repo/entry.js": `import { LIMIT } from "${SHARED}/item.js"; console.log(LIMIT);`,
      [`${SHARED}/item.js`]: schemaModule,
      "/repo/library.js": library,
    });
    expect(code).toContain("console.log(LIMIT)");
    expect(code).not.toContain("Schema");
    expect(code).not.toContain("globalThis.built");
  });

  it("keeps every declaration a used one depends on", async () => {
    const code = await bundle({
      "/repo/entry.js": `import { listSchema } from "${SHARED}/item.js"; console.log(listSchema);`,
      [`${SHARED}/item.js`]: schemaModule,
      "/repo/library.js": library,
    });
    expect(code).toContain("const itemSchema");
    expect(code).toContain("const listSchema");
    expect(code).toContain("globalThis.built");
  });

  it("drops a shared module whose declarations read other values while they are built", async () => {
    const code = await bundle({
      "/repo/entry.js": `import { LIMIT } from "${SHARED}/item.js"; console.log(LIMIT);`,
      [`${SHARED}/item.js`]: `
import { schema } from "/repo/library.js";
export { LIMIT } from "${SHARED}/limit.js";
export const itemSchema = schema.object({ ...schema.object({}).shape });
`,
      [`${SHARED}/limit.js`]: "export const LIMIT = 4;",
      "/repo/library.js": library,
    });
    expect(code).toContain("console.log(LIMIT)");
    expect(code).not.toContain("itemSchema");
    expect(code).not.toContain("globalThis.built");
  });

  it("keeps a shared module that does more than declare", async () => {
    const code = await bundle({
      "/repo/entry.js": `import "${SHARED}/setup.js";`,
      [`${SHARED}/setup.js`]: "globalThis.ready = true;",
    });
    expect(code).toContain("globalThis.ready = true");
  });

  it("leaves modules outside the shared directory alone", async () => {
    const code = await bundle({
      "/repo/entry.js": "import \"/repo/other.js\";",
      "/repo/other.js": schemaModule,
      "/repo/library.js": library,
    });
    expect(code).toContain("schema.list(itemSchema)");
  });
});
