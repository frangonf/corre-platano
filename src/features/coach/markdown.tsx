import type { ReactNode } from "react";

/**
 * Constrained Markdown renderer for coach responses.
 *
 * Supports paragraphs, unordered lists, `inline code`, **bold**, and http(s)
 * links. Raw HTML is never interpreted and unknown syntax stays literal.
 */

type InlineToken =
  | { kind: "text"; value: string }
  | { kind: "code"; value: string }
  | { kind: "bold"; value: string }
  | { kind: "link"; value: string; href: string }
  | { kind: "evidence"; value: string };

function parseInline(
  source: string,
  evidenceReferences: ReadonlySet<string>,
): InlineToken[] {
  const tokens: InlineToken[] = [];
  let index = 0;
  let buffer = "";
  const flush = () => {
    if (buffer) {
      tokens.push({ kind: "text", value: buffer });
      buffer = "";
    }
  };
  while (index < source.length) {
    const rest = source.slice(index);
    const evidence = /^\[(E\d+)\]/.exec(rest);
    if (evidence && evidenceReferences.has(evidence[1] ?? "")) {
      flush();
      tokens.push({ kind: "evidence", value: evidence[1] ?? "" });
      index += evidence[0].length;
      continue;
    }
    const code = /^`([^`]+)`/.exec(rest);
    if (code) {
      flush();
      tokens.push({ kind: "code", value: code[1] ?? "" });
      index += code[0].length;
      continue;
    }
    const bold = /^\*\*([^*]+)\*\*/.exec(rest);
    if (bold) {
      flush();
      tokens.push({ kind: "bold", value: bold[1] ?? "" });
      index += bold[0].length;
      continue;
    }
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(rest);
    if (link) {
      flush();
      tokens.push({ kind: "link", value: link[1] ?? "", href: link[2] ?? "" });
      index += link[0].length;
      continue;
    }
    buffer += source[index];
    index += 1;
  }
  flush();
  return tokens;
}

function renderInline(
  source: string,
  keyPrefix: string,
  evidenceReferences: ReadonlySet<string>,
): ReactNode[] {
  return parseInline(source, evidenceReferences).map((token, tokenIndex) => {
    const key = `${keyPrefix}-${tokenIndex}`;
    switch (token.kind) {
      case "text":
        return token.value;
      case "code":
        return (
          <code
            key={key}
            className="rounded bg-stone-800 px-1 py-0.5 text-[0.85em]"
          >
            {token.value}
          </code>
        );
      case "bold":
        return <strong key={key}>{token.value}</strong>;
      case "link":
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noreferrer noopener"
            className="text-yellow-300 underline"
          >
            {token.value}
          </a>
        );
      case "evidence":
        return (
          <a
            key={key}
            href={`#coach-evidence-${token.value}`}
            className="text-yellow-300 underline"
            aria-label={token.value}
          >
            [{token.value}]
          </a>
        );
    }
  });
}

export function ConstrainedMarkdown({
  text,
  evidenceReferences = [],
}: {
  text: string;
  evidenceReferences?: string[];
}) {
  const evidenceSet = new Set(evidenceReferences);
  const blocks = text.split(/\n{2,}/).filter((block) => block.trim());
  return (
    <div className="space-y-3" data-testid="coach-markdown">
      {blocks.map((block, blockIndex) => {
        const lines = block.split("\n");
        const isList = lines.every(
          (line) => line.trim().startsWith("- ") || line.trim() === "",
        );
        if (isList) {
          return (
            <ul
              key={`block-${blockIndex}`}
              className="list-disc space-y-1 pl-5"
            >
              {lines
                .filter((line) => line.trim().startsWith("- "))
                .map((line, lineIndex) => (
                  <li key={`block-${blockIndex}-item-${lineIndex}`}>
                    {renderInline(
                      line.trim().slice(2),
                      `block-${blockIndex}-item-${lineIndex}`,
                      evidenceSet,
                    )}
                  </li>
                ))}
            </ul>
          );
        }
        return (
          <p key={`block-${blockIndex}`} className="whitespace-pre-wrap">
            {renderInline(block, `block-${blockIndex}`, evidenceSet)}
          </p>
        );
      })}
    </div>
  );
}
