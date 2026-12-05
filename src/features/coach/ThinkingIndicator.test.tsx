import { act, render, screen } from "@testing-library/react";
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
    render(<ThinkingIndicator states={["Thinking…", "Reasoning…"]} />);

    expect(activeLabel()).toHaveTextContent("Thinking…");
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(activeLabel()).toHaveTextContent("Reasoning…");
    expect(exitingLabel()).toHaveTextContent("Thinking…");
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(exitingLabel()).toBeNull();
  });

  it("keeps a single state without cycling", () => {
    render(<ThinkingIndicator states={["Reading activities"]} />);

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(activeLabel()).toHaveTextContent("Reading activities");
    expect(exitingLabel()).toBeNull();
    expect(screen.getByTestId("coach-thinking")).toBeInTheDocument();
  });
});
