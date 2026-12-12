import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { planTitle } from "@/features/planner/calendar-labels";
import type { ActivityListItem } from "@/lib/activity-library";
import type { Plan, PlannerApi } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { formatDistance, formatDuration } from "./format";

export function WorkoutMatch({
  activity,
  planner,
}: {
  activity: ActivityListItem;
  planner: Pick<PlannerApi, "calendar" | "linkActual" | "undo">;
}) {
  const client = useQueryClient();
  const day = activity.localDate;
  const calendar = useQuery({
    queryKey: ["planner-calendar", day, day],
    queryFn: () => planner.calendar(day, day),
    networkMode: "always",
  });
  const [undo, setUndo] = useState<{ key: string; planId: string }>();
  const change = useMutation({
    networkMode: "always",
    mutationFn: async (
      action:
        | { plan: Plan; revision: number }
        | { undoKey: string; revision: number },
    ) => {
      const key = crypto.randomUUID();
      if ("plan" in action) {
        await planner.linkActual(
          action.plan.id,
          activity.id,
          action.plan.rowRevision,
          action.revision,
          key,
        );
        return { key, planId: action.plan.id };
      }
      await planner.undo(action.undoKey, action.revision, key);
      return undefined;
    },
    onSuccess: setUndo,
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["planner-calendar"] }),
  });
  if (calendar.isError)
    return (
      <Button variant="outline" onClick={() => void calendar.refetch()}>
        {m.rd_retry_week()}
      </Button>
    );
  const data = calendar.data;
  if (!data) return null;
  const actual = data.actualActivities.find(
    (a) => a.activityId === activity.id,
  );
  if (!actual) return null;
  const linked = data.plans.find((p) => p.id === actual.linkedPlanId);
  const options = actual.linkedPlanId
    ? []
    : data.plans.filter(
        (p) =>
          p.status === "planned" &&
          !p.actuals.length &&
          p.localDate === day &&
          p.sport === activity.sport,
      );
  if (!options.length && !linked && !change.isError) return null;
  const busy = change.isPending || calendar.isFetching;
  return (
    <section
      aria-label={m.focus_review()}
      className="border-divider mb-4 space-y-3 border-b pb-4"
    >
      {options.length > 0 && <h2 className="font-bold">{m.finish_match()}</h2>}
      {(linked ? [linked] : options).map((plan) => (
        <div key={plan.id} className="space-y-1 text-sm">
          <p className="text-brand font-semibold">
            {linked
              ? m.finish_linked({ title: planTitle(plan) })
              : planTitle(plan)}
            {plan.localTime && " · " + plan.localTime}
          </p>
          {plan.targetDurationSeconds != null && (
            <p>
              {m.rd_actual_target({
                actual: formatDuration(
                  linked
                    ? plan.missingDurationCount
                      ? null
                      : plan.actualDurationSeconds
                    : activity.timerSeconds,
                ),
                target: formatDuration(plan.targetDurationSeconds),
              })}
            </p>
          )}
          {plan.targetDistanceM != null && (
            <p>
              {m.rd_actual_target({
                actual: formatDistance(
                  linked
                    ? plan.missingDistanceCount
                      ? null
                      : plan.actualDistanceM
                    : activity.distanceM,
                ),
                target: formatDistance(plan.targetDistanceM),
              })}
            </p>
          )}
          {!linked && (
            <Button
              className="mt-2"
              aria-label={[m.finish_confirm(), planTitle(plan), plan.localTime]
                .filter(Boolean)
                .join(" · ")}
              disabled={busy}
              onClick={() =>
                change.mutate({ plan, revision: data.calendarRevision })
              }
            >
              {m.finish_confirm()}
            </Button>
          )}
          {linked && undo?.planId === plan.id && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                change.mutate({
                  undoKey: undo.key,
                  revision: data.calendarRevision,
                })
              }
            >
              {m.planner_undo_button()}
            </Button>
          )}
        </div>
      ))}
      {change.isError && (
        <p role="alert" className="text-sm text-red-300">
          {m.finish_error()}
        </p>
      )}
    </section>
  );
}
