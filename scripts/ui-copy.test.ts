import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { parseSync } from "vite";

await test("all locales cover every key, plural branch and interpolation", () => {
  function structure(locale: string): unknown {
    return JSON.parse(
      readFileSync("messages/" + locale + ".json", "utf8"),
      (_key, value: unknown) =>
        typeof value === "string"
          ? value.trim()
            ? (value.match(/\{[^}]+\}/gu)?.sort() ?? [])
            : null
          : value,
    ) as unknown;
  }
  for (const locale of ["es", "gl"])
    assert.deepEqual(structure(locale), structure("en"));
});

const textProps = new Set([
  "alt",
  "aria-label",
  "aria-description",
  "aria-valuetext",
  "title",
  "placeholder",
  "label",
  "closeLabel",
  "description",
  "children",
]);

// Inspect direct text, including both branches of a conditional. Identifiers
// and calls can refer to user data or formatted messages and need review.
function literalCopy(source: string, file: string) {
  const found: string[] = [];
  function visit(node: unknown, rendered = false) {
    if (Array.isArray(node)) {
      for (const child of node) visit(child, rendered);
      return;
    }
    if (!node || typeof node !== "object" || !("type" in node)) return;
    const n = node as Record<string, unknown>;
    function check(value: unknown) {
      if (typeof value !== "string" || !/\p{L}/u.test(value)) return;
      const line = source.slice(0, Number(n.start)).split("\n").length;
      found.push(`${file}:${line} ${value.trim()}`);
    }
    switch (n.type) {
      case "JSXText":
        check(n.value);
        return;
      case "JSXAttribute": {
        const name = n.name as { name: string };
        visit(n.value, textProps.has(name.name));
        return;
      }
      case "JSXExpressionContainer":
        visit(n.expression, rendered);
        return;
      case "JSXElement":
      case "JSXFragment":
        visit(n.openingElement);
        visit(n.children, true);
        return;
      case "ConditionalExpression":
        visit(n.consequent, rendered);
        visit(n.alternate, rendered);
        return;
      case "BinaryExpression":
        if (n.operator === "+") {
          visit(n.left, rendered);
          visit(n.right, rendered);
        }
        return;
      case "LogicalExpression":
        visit(n.right, rendered);
        return;
      case "TemplateLiteral":
        visit(n.quasis, rendered);
        visit(n.expressions, rendered);
        return;
      case "TemplateElement":
        if (rendered) check((n.value as { cooked: string }).cooked);
        return;
      case "Literal":
        if (rendered) check(n.value);
        return;
      case "CallExpression": {
        const callee = n.callee as {
          name?: string;
          property?: { name?: string };
        };
        const args = n.arguments as { value?: unknown }[];
        if (
          callee.property?.name === "setAttribute" &&
          textProps.has(String(args[0]?.value))
        )
          visit(args[1], true);
        if (callee.name === "setStatus" || callee.name === "setFormError")
          visit(args[0], true);
        break;
      }
    }
    for (const child of Object.values(n)) visit(child);
  }
  visit(parseSync(file, source).program);
  return found;
}

await test("copy check catches JSX, status messages and map accessibility labels", () => {
  const sample =
    'const button = <button title="Save">{busy ? "Saving" : m.save()}<span>Retry</span></button>; setStatus("Done"); marker.setAttribute("aria-label", "Start");';
  assert.equal(literalCopy(sample, "sample.tsx").length, 5);
});

await test("app and probe UI text comes from the registry", () => {
  const violations = globSync("src/**/*.{ts,tsx}", {
    exclude: [
      "**/*.test.*",
      "src/paraglide/**",
      "src/routeTree.gen.ts",
      "src/test/**",
    ],
  }).flatMap((file) => literalCopy(readFileSync(file, "utf8"), file));
  assert.deepEqual(violations, []);
});

await test("the app allows pinch zoom for low-vision users", () => {
  const page = readFileSync("index.html", "utf8");
  const viewport = page.match(/<meta[^>]*name="viewport"[^>]*>/iu)?.[0];
  assert.ok(viewport);
  assert.doesNotMatch(viewport, /maximum-scale|user-scalable/iu);
});
