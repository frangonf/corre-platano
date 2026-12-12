import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { tauriCoach } from "@/lib/coach";
import { m } from "@/paraglide/messages.js";

import { CoachSettings } from "./CoachSettings";

it("shows the shared data categories and the configured key status", async () => {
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

  expect(await screen.findByText(m.settings_coach_model_note())).toBeVisible();
  expect(
    screen.getByText(m.coach_consent_activity_facts_description()),
  ).toBeVisible();
  expect(
    screen.getByLabelText(m.coach_consent_activity_facts_label()),
  ).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    m.settings_coach_key_missing(),
  );
});

it("maps the key-test code to registry copy and keeps raw diagnostics", async () => {
  const api = {
    ...tauriCoach,
    config: vi.fn().mockResolvedValue({
      provider: "opencode-go",
      consentRevision: 1,
      enabledCategories: ["activityFacts"],
      keyConfigured: true,
    }),
    testKey: vi.fn().mockResolvedValue({
      ok: false,
      code: "providerProtocol",
      message: "OpenCode Go returned HTTP 503.",
    }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CoachSettings api={api} />
    </QueryClientProvider>,
  );

  expect(
    await screen.findByText(m.settings_coach_key_configured()),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: m.settings_coach_key_test_button() }),
  );

  expect(
    await screen.findByText(m.settings_coach_key_test_provider_protocol()),
  ).toBeVisible();
  fireEvent.click(screen.getByText(m.common_technical_details()));
  expect(screen.getByText("OpenCode Go returned HTTP 503.")).toBeVisible();
});
