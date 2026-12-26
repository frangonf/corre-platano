import { PhoneRecorder } from "./PhoneRecorder";
import { HealthSessions } from "./HealthSessions";
import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import {
  ActivitiesPage,
  type SportFilter,
} from "@/features/activities/ActivitiesPage";

export function ActivitiesScreen() {
  const { library, tracking, planner } = useRouteContext({
    from: "/activities/",
  });
  const navigate = useNavigate();
  const { importJob, sport } = useSearch({ from: "/activities/" });

  return (
    <section className="workspace-page">
      {import.meta.env.TAURI_ENV_PLATFORM === "android" && (
        <>
          <PhoneRecorder
            onSaved={(activityId) => {
              void navigate({
                to: "/activities/$activityId",
                params: { activityId },
              });
            }}
          />
          <HealthSessions planner={planner} />
        </>
      )}
      <ActivitiesPage
        api={library}
        tracking={tracking}
        sportFilter={sport}
        importJobId={importJob}
        onSportFilterChange={(next: SportFilter) => {
          void navigate({
            to: "/activities",
            search: { importJob, sport: next },
          });
        }}
        onSelectActivity={(activityId) => {
          void navigate({
            to: "/activities/$activityId",
            params: { activityId },
          });
        }}
      />
    </section>
  );
}
