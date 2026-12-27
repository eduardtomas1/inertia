import MagicString from "magic-string";

const DEFERRED_BODIES = new Set([
  "ArrowFunctionExpression",
  "ClassDeclaration",
  "ClassExpression",
  "FunctionDeclaration",
  "FunctionExpression",
]);

function isNode(value) {
  return value !== null && typeof value === "object" && typeof value.type === "string";
}

function collectCallStarts(node, starts) {
  if (DEFERRED_BODIES.has(node.type)) return;
  if (node.type === "CallExpression" || node.type === "NewExpression") starts.add(node.start);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child)) collectCallStarts(child, starts);
    }
  }
}

const DECLARATIONS = new Set([
  "ClassDeclaration",
  "ExportAllDeclaration",
  "ExportNamedDeclaration",
  "FunctionDeclaration",
  "ImportDeclaration",
  "VariableDeclaration",
]);

function moduleDeclarations(program) {
  return program.body.flatMap((statement) => {
    const declaration = statement.type === "ExportNamedDeclaration"
      ? statement.declaration
      : statement;
    return declaration?.type === "VariableDeclaration" ? declaration.declarations : [];
  });
}

export function pureDeclarations(directory) {
  const prefix = `${directory.replaceAll("\\", "/").replace(/\/$/u, "")}/`;
  return {
    name: "pure-declarations",
    apply: "build",
    enforce: "post",
    transform(code, id) {
      if (!id.replaceAll("\\", "/").startsWith(prefix)) return null;
      const program = this.parse(code);
      const starts = new Set();
      for (const { init } of moduleDeclarations(program)) {
        if (init) collectCallStarts(init, starts);
      }
      const moduleSideEffects = program.body.some(({ type }) => !DECLARATIONS.has(type));
      const annotated = new MagicString(code);
      for (const start of starts) annotated.appendLeft(start, "/* @__PURE__ */ ");
      return {
        code: annotated.toString(),
        map: annotated.generateMap({ hires: true }),
        moduleSideEffects,
      };
    },
  };
}
