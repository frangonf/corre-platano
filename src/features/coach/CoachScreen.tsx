import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import { CoachPage } from "./CoachPage";

export function CoachScreen() {
  const { coachApi, coachRuns } = useRouteContext({ from: "/coach" });
  const search = useSearch({ from: "/coach" });
  const navigate = useNavigate();
  return (
    <CoachPage
      api={coachApi}
      runController={coachRuns}
      conversationId={search.conversation}
      onSelectConversation={(conversation) => {
        void navigate({ to: "/coach", search: { conversation } });
      }}
    />
  );
}
