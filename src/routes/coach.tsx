import { createFileRoute } from "@tanstack/react-router";

import { CoachScreen } from "@/features/coach/CoachScreen";

type CoachSearch = { conversation?: string | undefined };

export const Route = createFileRoute("/coach")({
  validateSearch: (search: Record<string, unknown>): CoachSearch => ({
    conversation:
      typeof search.conversation === "string" ? search.conversation : undefined,
  }),
  component: CoachScreen,
});
