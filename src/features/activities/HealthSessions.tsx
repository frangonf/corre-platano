import { SessionEffort } from "./SessionEffort";
import { reportedEffort } from "@/features/planner/journal";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { formatDuration, formatSport } from "./format";
import { formatLocalDate } from "@/lib/date";
import type { PlannerApi, PlannerCalendar } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";

type Session = {
  key: string;
  source: string;
  localDate: string;
  localTime: string;
  sport: string;
  durationSeconds: number;
  alreadySaved: boolean;
  overlap: { source: string; seconds: number; sameStart: boolean } | null;
};
export function HealthSessions({ planner }: { planner: PlannerApi }) {
  const client = useQueryClient();
  const [page, set] = useState<{
    rows: Session[];
    calendar?: PlannerCalendar;
  }>();
  const [busy, working] = useState(false);
  const [message, report] = useState("");
  async function read() {
    working(true);
    set(undefined);
    report("");
    try {
      const rows = await invoke<Session[]>("exercise_sessions");
      const days = rows.map((s) => s.localDate).sort();
      const start = days.at(0),
        end = days.at(-1);
      set(
        start && end
          ? { rows, calendar: await planner.calendar(start, end) }
          : { rows },
      );
    } catch {
      report(m.v_health_error());
    } finally {
      working(false);
    }
  }
  async function add(row: Session, data: FormData) {
    if (!page?.calendar) return;
    working(true);
    try {
      const { localTime, localDate, sport, durationSeconds } = row;
      const result = await planner.createManualActivity(
        {
          localTime,
          localDate,
          sport,
          durationSeconds,
          ...reportedEffort(data),
        },
        page.calendar.calendarRevision,
        row.key,
      );
      set({
        rows: page.rows.filter((r) => r.key !== row.key),
        calendar: {
          ...page.calendar,
          calendarRevision: result.calendarRevision,
          actualActivities: [
            ...page.calendar.actualActivities,
            { ...result.activity, activityId: result.activity.id },
          ],
        },
      });
      report(m.v_hc_saved());
      await client.invalidateQueries();
    } catch {
      set(undefined);
      report(m.v_hc_refresh());
    } finally {
      working(false);
    }
  }
  return (
    <details
      className="panel mb-3 text-sm"
      onToggle={(e) => {
        if (!e.currentTarget.open && !busy) {
          set(undefined);
          report("");
        }
      }}
    >
      <summary className="font-bold">{m.v_hc()}</summary>
      <p className="my-3">{m.v_health_help()}</p>
      <Button disabled={busy} onClick={() => void read()}>
        {m.v_read()}
      </Button>
      <p role="status">{busy ? m.settings_workspace_busy() : message}</p>
      {page && !page.rows.length && !message && <p>{m.v_hc_empty()}</p>}
      {page?.rows.map((row) => {
        const matches =
          page.calendar?.actualActivities.filter(
            (a) => a.sport === row.sport && a.localDate === row.localDate,
          ) ?? [];
        const duplicate =
          row.alreadySaved ||
          row.overlap?.sameStart ||
          matches.some(
            (a) =>
              (!a.origin || a.origin === "manual") &&
              a.localTime === row.localTime,
          );
        const conflict = matches.length > 0 || !!row.overlap;
        return (
          <article
            className="my-2 space-y-1 border-t border-stone-700 py-3"
            key={row.key}
          >
            <strong>
              {formatLocalDate(row.localDate)} · {row.localTime} ·{" "}
              {formatSport(row.sport)} · {formatDuration(row.durationSeconds)}
            </strong>
            <p className="break-all">{row.source}</p>
            {row.overlap && (
              <p className="text-amber-200">
                {m.v_hc_overlap({
                  source:
                    row.overlap.source === "phone"
                      ? m.v_hc_phone()
                      : row.overlap.source.toUpperCase(),
                  duration: formatDuration(row.overlap.seconds),
                })}
              </p>
            )}
            {(duplicate || (matches.length > 0 && !row.overlap)) && (
              <p className="text-amber-200">
                {row.alreadySaved
                  ? m.v_hc_processed()
                  : duplicate
                    ? m.v_hc_exists()
                    : m.v_hc_conflict({
                        times: matches
                          .map((a) => formatDuration(a.durationSeconds))
                          .join(", "),
                      })}
              </p>
            )}
            {!duplicate && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void add(row, new FormData(event.currentTarget));
                }}
              >
                <SessionEffort disabled={busy} />
                <Button type="submit" disabled={busy} variant="outline">
                  {conflict ? m.v_hc_other() : m.v_hc_add()}
                </Button>
              </form>
            )}
          </article>
        );
      })}
    </details>
  );
}
