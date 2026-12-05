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
  const { library } = useRouteContext({ from: "/activities/" });
  const navigate = useNavigate();
  const { importJob, sport } = useSearch({ from: "/activities/" });

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <ActivitiesPage
        api={library}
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
