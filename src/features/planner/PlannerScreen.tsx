import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  useNavigate,
  useRouteContext,
  useSearch,
} from "@tanstack/react-router";

import { localDateOffset } from "@/lib/date";
import { TrackingPage } from "@/features/tracking/TrackingPage";
import { m } from "@/paraglide/messages.js";

import { PlannerPage } from "./PlannerPage";
import { rememberedCalendarDate, calendarWindow } from "./journal";

export function PlannerScreen() {
  const { library, planner, tracking, queryClient } = useRouteContext({
    from: "/plan",
  });
  const navigate = useNavigate();
  const { planId, tab, day } = useSearch({ from: "/plan" });
  const initialDay =
    day ?? (planId ? localDateOffset(0) : rememberedCalendarDate().toString());
  const [year, setYear] = useState(() => Number(initialDay.slice(0, 4)));
  const [rangeStart, rangeEnd] = calendarWindow(year);
  const calendar = useQuery({
    queryKey: ["planner-calendar", rangeStart, rangeEnd],
    queryFn: () => planner.calendar(rangeStart, rangeEnd),
    placeholderData: keepPreviousData,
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
      <div className="py-16">
        <p role="alert" className="text-red-300">
          {m.common_error_generic()}
        </p>
        <details className="mt-2 text-sm text-stone-400">
          <summary className="cursor-pointer">
            {m.common_technical_details()}
          </summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap">
            {String(calendar.error ?? activities.error ?? dashboard.error)}
          </pre>
        </details>
      </div>
    );
  }

  return (
    <>
      {calendar.isPlaceholderData && (
        <p role="status">{m.planner_screen_loading()}</p>
      )}
      <div hidden={calendar.isPlaceholderData}>
        <PlannerPage
          onViewDate={(day) => setYear(Number(day.slice(0, 4)))}
          key={JSON.stringify([planId, tab, day])}
          loadingCalendar={calendar.isPlaceholderData}
          initialDate={initialDay}
          initialTab={tab}
          initialPlanId={planId}
          api={planner}
          onAskCoach={(topic, day) =>
            void navigate({ to: "/coach", search: { topic, day } })
          }
          calendar={calendar.data}
          activities={activities.data}
          shoes={dashboard.data.shoes.map(({ shoe }) => ({
            id: shoe.id,
            name: shoe.name,
          }))}
          progress={(draft) => (
            <TrackingPage
              draft={draft}
              api={tracking}
              activities={activities.data}
              onDate={localDateOffset(0)}
            />
          )}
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
              queryClient.invalidateQueries({
                queryKey: ["tracking-dashboard"],
              }),
            ]).then(() => undefined)
          }
        />
      </div>
    </>
  );
}
