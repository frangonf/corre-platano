import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { planTitle } from "@/features/planner/calendar-labels";
import type { ActivityListItem } from "@/lib/activity-library";
import type { Plan, PlannerApi } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { ExecutionReview, type IntervalSelection } from "./ExecutionReview";
import { formatDistance, formatDuration } from "./format";

export function WorkoutMatch({
  activity,
  planner,
  onSelectInterval,
}: IntervalSelection & {
  activity: ActivityListItem;
  planner: Pick<
    PlannerApi,
    "calendar" | "linkActual" | "undo" | "reconcileWorkout"
  >;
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
  const [combined, setCombined] = useState<{ key: string; revision: number }>();
  const merge = useMutation({
    networkMode: "always",
    mutationFn: async (
      action:
        | { manualId: string; manualRevision: number; calendarRevision: number }
        | { undo: string; revision: number },
    ) => {
      const key = crypto.randomUUID();
      if ("undo" in action) {
        await planner.undo(action.undo, action.revision, key);
        return undefined;
      }
      const revision = await planner.reconcileWorkout(
        {
          ...action,
          recordedId: activity.id,
          recordedRevision: activity.rowRevision,
        },
        key,
      );
      return { key, revision };
    },
    onSuccess: setCombined,
    onSettled: () => client.invalidateQueries(),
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
  const entries = (data.manualActivities ?? []).filter(
    (a) => a.localDate === day && a.sport === activity.sport,
  );
  const canUndo = combined && combined.revision === data.calendarRevision;
  if (
    !options.length &&
    !actual.linkedPlanId &&
    !change.isError &&
    !entries.length &&
    !canUndo &&
    !merge.isError
  )
    return null;
  const busy = change.isPending || merge.isPending || calendar.isFetching;
  return (
    <section
      aria-label={m.focus_review()}
      className="border-divider mb-4 space-y-3 border-b pb-4"
    >
      {canUndo && (
        <div role="status">
          {m.journal_combined()}{" "}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              merge.mutate({ undo: combined.key, revision: combined.revision })
            }
          >
            {m.planner_undo_button()}
          </Button>
        </div>
      )}
      {entries.length > 0 && (
        <details className="mb-3 text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-amber-200">
            {m.journal_check()}
          </summary>
          <p className="text-stone-300">{m.journal_explain()}</p>
          {entries.map((a) => (
            <div
              key={a.id}
              className="border-divider mt-3 space-y-2 border-t py-2"
            >
              <p>
                {[
                  a.localTime,
                  formatDuration(a.durationSeconds),
                  a.distanceM != null && formatDistance(a.distanceM),
                  a.sessionRpe != null && m.ux_rpe({ value: a.sessionRpe }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {a.note && <p className="wrap-anywhere">{a.note}</p>}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  merge.mutate({
                    manualId: a.id,
                    manualRevision: a.rowRevision,
                    calendarRevision: data.calendarRevision,
                  })
                }
              >
                {m.journal_confirm()}
              </Button>
            </div>
          ))}
        </details>
      )}
      {merge.isError && (
        <p role="alert" className="text-amber-300">
          {m.journal_conflict()}
        </p>
      )}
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
      {actual.linkedPlanId && (
        <ExecutionReview
          key={actual.linkedPlanId}
          activityId={activity.id}
          planId={actual.linkedPlanId}
          onSelectInterval={onSelectInterval}
        />
      )}
      {change.isError && (
        <p role="alert" className="text-sm text-red-300">
          {m.finish_error()}
        </p>
      )}
    </section>
  );
}
