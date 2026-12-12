import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import { useQuery } from "@tanstack/react-query";
import { activitiesListOptions } from "@/features/activities/queries";
import { CoachPage } from "./CoachPage";

export function CoachScreen() {
  const { coachApi, coachRuns, library, planner } = useRouteContext({
    from: "/coach",
  });
  const search = useSearch({ from: "/coach" });
  const navigate = useNavigate();
  const activities = useQuery({
    ...activitiesListOptions(library),
    enabled: Boolean(search.activity) && !search.conversation,
  });
  const activity = activities.data?.find((a) => a.id === search.activity);
  const context = search.activity
    ? activity
      ? {
          kind: "activity" as const,
          localDate: activity.localDate,
          startTimeUtc: activity.startTimeUtc,
        }
      : undefined
    : search.topic
      ? { kind: search.topic, localDate: search.day }
      : undefined;
  return (
    <CoachPage
      api={coachApi}
      planner={planner}
      context={search.conversation ? undefined : context}
      runController={coachRuns}
      conversationId={search.conversation}
      onSelectConversation={(conversation) => {
        void navigate({ to: "/coach", search: { conversation } });
      }}
    />
  );
}
