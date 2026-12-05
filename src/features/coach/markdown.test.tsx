import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConstrainedMarkdown } from "./markdown";

describe("constrained markdown", () => {
  it("renders paragraphs, lists, emphasis, code, and safe links", () => {
    render(
      <ConstrainedMarkdown
        text={
          "First paragraph with **bold** and `code`.\n\n- one\n- two\n\nSee [docs](https://opencode.ai/docs/go)."
        }
      />,
    );
    expect(screen.getByText("bold")).toBeVisible();
    expect(screen.getByText("code")).toBeVisible();
    expect(screen.getByText("one")).toBeVisible();
    expect(screen.getByText("two")).toBeVisible();
    const link = screen.getByRole("link", { name: "docs" });
    expect(link).toHaveAttribute("href", "https://opencode.ai/docs/go");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("links only known evidence references to their local receipt", () => {
    render(
      <ConstrainedMarkdown
        text="Steady effort [E1], uncertain claim [E9]."
        evidenceReferences={["E1"]}
      />,
    );
    expect(screen.getByRole("link", { name: "E1" })).toHaveAttribute(
      "href",
      "#coach-evidence-E1",
    );
    expect(screen.queryByRole("link", { name: "E9" })).not.toBeInTheDocument();
  });

  it("never interprets raw HTML", () => {
    render(<ConstrainedMarkdown text={"<img src=x onerror=alert(1)> plain"} />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(
      screen.getByText("<img src=x onerror=alert(1)> plain"),
    ).toBeVisible();
  });

  it("does not linkify non-http schemes", () => {
    render(
      <ConstrainedMarkdown
        text={"[local](file:///etc/passwd) and [js](javascript:alert(1))"}
      />,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
