import { useEffect, useMemo, useState } from "react";

import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages.js";

const HOLD_MS = 2_000;
const SWAP_MS = 150;

export type ThinkingIndicatorProps = {
  states: string[];
  className?: string | undefined;
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function longestLabel(labels: string[]): string {
  return labels.reduce(
    (longest, label) => (label.length > longest.length ? label : longest),
    "",
  );
}

/**
 * Cursor-position agent status line adapted from the transitions.dev
 * "thinking states" recipe (https://transitions.dev): a masked shimmer holds
 * on the current label, then the outgoing label exits up through a small blur
 * while the incoming one rises in from below. A hidden sizer keeps the box
 * width stable across swaps.
 */
export function ThinkingIndicator({
  states,
  className,
}: ThinkingIndicatorProps) {
  const labelsKey =
    states.length > 0 ? states.join("\u0000") : m.coach_thinking_waiting();
  const labels = useMemo(() => labelsKey.split("\u0000"), [labelsKey]);
  const [reducedMotion] = useState(prefersReducedMotion);
  const [swap, setSwap] = useState<{ index: number; exiting: string | null }>({
    index: 0,
    exiting: null,
  });

  useEffect(() => {
    if (labels.length < 2 || reducedMotion) return;
    const timer = window.setInterval(() => {
      setSwap((current) => ({
        index: (current.index + 1) % labels.length,
        exiting: labels[current.index] ?? null,
      }));
    }, HOLD_MS);
    return () => window.clearInterval(timer);
  }, [labels, reducedMotion]);

  useEffect(() => {
    if (!swap.exiting) return;
    const timer = window.setTimeout(
      () => setSwap((current) => ({ ...current, exiting: null })),
      SWAP_MS,
    );
    return () => window.clearTimeout(timer);
  }, [swap.exiting]);

  const active = labels[swap.index % labels.length] ?? labels[0];

  return (
    <span
      className={cn("t-think", className)}
      data-testid="coach-thinking"
      aria-hidden="true"
    >
      <span className="t-think-dot" />
      <span className="t-think-label">
        <span className="t-think-sizer">{longestLabel(labels)}</span>
        {swap.exiting ? (
          <span
            key={`exit-${swap.exiting}`}
            className="t-think-text is-exit"
            data-text={swap.exiting}
          >
            {swap.exiting}
          </span>
        ) : null}
        <span
          key={`active-${active}`}
          className="t-think-text"
          data-text={active}
        >
          {active}
        </span>
      </span>
    </span>
  );
}
