import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";

import { localDateOffset } from "@/lib/date";
import { TrackingPage } from "@/features/tracking/TrackingPage";
import { m } from "@/paraglide/messages.js";

import { PlannerPage } from "./PlannerPage";

export function PlannerScreen() {
  const { library, planner, tracking, queryClient } = useRouteContext({
    from: "/plan",
  });
  const navigate = useNavigate();
  const rangeStart = localDateOffset(-366);
  const rangeEnd = localDateOffset(730);
  const calendar = useQuery({
    queryKey: ["planner-calendar", rangeStart, rangeEnd],
    queryFn: () => planner.calendar(rangeStart, rangeEnd),
    networkMode: "always",
  });
  const activities = useQuery({
    queryKey: ["activities"],
    queryFn: library.listActivities,
    networkMode: "always",
  });
  const dashboard = useQuery({
    queryKey: ["tracking-dashboard", localDateOffset(0)],
    queryFn: () => tracking.dashboard(localDateOffset(0)),
    networkMode: "always",
  });

  if (calendar.isPending || activities.isPending || dashboard.isPending) {
    return (
      <p role="status" className="py-16">
        {m.planner_screen_loading()}
      </p>
    );
  }
  if (calendar.isError || activities.isError || dashboard.isError) {
    return (
      <p role="alert" className="py-16 text-red-300">
        {m.planner_screen_error({
          detail: String(calendar.error ?? activities.error ?? dashboard.error),
        })}
      </p>
    );
  }

  return (
    <PlannerPage
      api={planner}
      calendar={calendar.data}
      activities={activities.data}
      shoes={dashboard.data.shoes.map(({ shoe }) => ({
        id: shoe.id,
        name: shoe.name,
      }))}
      progress={
        <TrackingPage
          api={tracking}
          activities={activities.data}
          onDate={localDateOffset(0)}
        />
      }
      onSelectActivity={(activityId) => {
        void navigate({
          to: "/activities/$activityId",
          params: { activityId },
        });
      }}
      onChanged={() =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: ["planner-calendar"] }),
          queryClient.invalidateQueries({ queryKey: ["activities"] }),
          queryClient.invalidateQueries({ queryKey: ["tracking-dashboard"] }),
        ]).then(() => undefined)
      }
    />
  );
}
