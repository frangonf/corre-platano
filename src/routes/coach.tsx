import { createFileRoute } from "@tanstack/react-router";

import { CoachScreen } from "@/features/coach/CoachScreen";

type CoachSearch = {
  conversation?: string | undefined;
  activity?: string | undefined;
  topic?: "week" | "block" | "progress" | undefined;
  day?: string | undefined;
};
export const Route = createFileRoute("/coach")({
  validateSearch: (search: Record<string, unknown>): CoachSearch => ({
    conversation:
      typeof search.conversation === "string" ? search.conversation : undefined,
    activity: typeof search.activity === "string" ? search.activity : undefined,
    topic:
      search.topic === "progress" ||
      search.topic === "week" ||
      search.topic === "block"
        ? search.topic
        : undefined,
    day:
      typeof search.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.day)
        ? search.day
        : undefined,
  }),
  component: CoachScreen,
});
