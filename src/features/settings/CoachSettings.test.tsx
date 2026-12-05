import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { tauriCoach } from "@/lib/coach";

import { CoachSettings } from "./CoachSettings";

it("explains how older conversations and plans are shared after the privacy upgrade", () => {
  const api = {
    ...tauriCoach,
    config: vi.fn().mockResolvedValue({
      provider: "opencode-go",
      consentRevision: 1,
      enabledCategories: ["activityFacts"],
      keyConfigured: false,
    }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CoachSettings api={api} />
    </QueryClientProvider>,
  );

  expect(
    screen.getByText(
      /Older assistant messages remain visible.*omitted from new provider context/i,
    ),
  ).toBeVisible();
  expect(
    screen.getByText(/Your own messages may still be shared/i),
  ).toBeVisible();
  expect(
    screen.getByText(
      /Older plans with unknown origins stay in your calendar and are not shared/i,
    ),
  ).toBeVisible();
});
