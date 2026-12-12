import { act, render, screen } from "@testing-library/react";

import { m } from "@/paraglide/messages.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThinkingIndicator } from "./ThinkingIndicator";

function activeLabel(): Element | null {
  return document.querySelector(".t-think-text:not(.is-exit)");
}

function exitingLabel(): Element | null {
  return document.querySelector(".t-think-text.is-exit");
}

describe("ThinkingIndicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds a label and then swaps to the next one", () => {
    render(
      <ThinkingIndicator
        states={[m.coach_thinking_waiting(), m.coach_tool_query_activities()]}
      />,
    );

    expect(activeLabel()).toHaveTextContent(m.coach_thinking_waiting());
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(activeLabel()).toHaveTextContent(m.coach_tool_query_activities());
    expect(exitingLabel()).toHaveTextContent(m.coach_thinking_waiting());
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(exitingLabel()).toBeNull();
  });

  it("keeps a single state without cycling", () => {
    render(<ThinkingIndicator states={[m.coach_tool_query_activities()]} />);

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(activeLabel()).toHaveTextContent(m.coach_tool_query_activities());
    expect(exitingLabel()).toBeNull();
    expect(screen.getByTestId("coach-thinking")).toBeInTheDocument();
  });
});
