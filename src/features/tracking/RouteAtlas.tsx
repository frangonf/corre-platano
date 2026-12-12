import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  formatDistance,
  formatDuration,
  formatSport,
} from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";

export type Track = {
  id: string;
  date: string;
  sport: string;
  length: number;
  points: [number, number, number, number | null][];
  matches: string[];
};
type Atlas = { examined: number; tracks: Track[] };
export function RouteAtlas() {
  const [sport, pick] = useState("running");
  const [open, expand] = useState(false);
  const query = useQuery({
    queryKey: ["activities", "atlas", sport],
    queryFn: () => invoke<Atlas>("route_atlas", { sport }),
    enabled: isTauri() && open,
    staleTime: 60_000,
  });
  if (!isTauri()) return null;
  return (
    <details
      className="panel my-4"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary className="text-brand font-bold">{m.rd_atlas()}</summary>
      <div className="flex flex-wrap gap-2">
        {["running", "walking"].map((item) => (
          <button
            key={item}
            type="button"
            className="aria-pressed:bg-brand min-h-11 rounded-xl border border-white/10 px-4 font-semibold aria-pressed:text-black"
            aria-pressed={sport === item}
            onClick={() => pick(item)}
          >
            {formatSport(item)}
          </button>
        ))}
      </div>
      {query.isError ? (
        <button className="action-row" onClick={() => void query.refetch()}>
          {m.common_retry()}
        </button>
      ) : query.data ? (
        <AtlasView key={sport} data={query.data} />
      ) : (
        <p>{m.common_loading()}</p>
      )}
    </details>
  );
}
export function AtlasView({ data }: { data: Atlas }) {
  const [id, select] = useState("");
  const [start, seek] = useState(0);
  const [span, setSpan] = useState(20);
  const end = start + span;
  const [goal, setGoal] = useState("");
  const best =
    Number(goal) > 0
      ? [...data.tracks].sort(
          (a, b) =>
            Math.abs(a.length - Number(goal) * 1000) -
            Math.abs(b.length - Number(goal) * 1000),
        )[0]
      : undefined;
  const current = data.tracks.find((t) => t.id === id);
  const visible = current
    ? data.tracks.filter((t) => current.matches.includes(t.id) || t.id === id)
    : data.tracks;
  const points = visible.flatMap((t) => t.points);
  if (!points.length)
    return <p className="mt-4">{m.rd_atlas_empty({ n: data.examined })}</p>;
  const lng = points.map((p) => p[0]),
    lat = points.map((p) => p[1]);
  const x = (Math.min(...lng) + Math.max(...lng)) / 2,
    y = (Math.min(...lat) + Math.max(...lat)) / 2;
  const aspect = Math.cos((y * Math.PI) / 180);
  const scale =
    1 /
    Math.max(
      ((Math.max(...lng) - Math.min(...lng)) * aspect) / 284,
      (Math.max(...lat) - Math.min(...lat)) / 204,
      0.000001,
    );
  const line = (t: Track, segment = false) =>
    t.points
      .slice(segment ? start : 0, segment ? end + 1 : undefined)
      .map((p) =>
        [150 + (p[0] - x) * scale * aspect, 110 - (p[1] - y) * scale].join(","),
      )
      .join(" ");
  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm">
        {m.rd_atlas_note({ count: data.tracks.length, total: data.examined })}
      </p>
      <label className="block text-sm">
        {m.v_near()}
        <input
          type="number"
          step="0.1"
          min="0.1"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          className="ml-2 w-24 rounded-xl bg-stone-950 px-2"
        />
      </label>
      {best && (
        <button
          type="button"
          className="action-row text-teal-300"
          onClick={() => {
            select(best.id);
            seek(0);
            setSpan(100);
          }}
        >
          {m.v_best({
            date: formatLocalDateWithYear(best.date),
            km: formatDistance(best.length),
          })}
        </button>
      )}
      <svg
        role="img"
        aria-label={m.rd_atlas()}
        viewBox="0 0 300 220"
        className="w-full rounded-2xl bg-stone-950"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <defs>
          <pattern
            id="grid-lines"
            width="20"
            height="20"
            patternUnits="userSpaceOnUse"
          >
            <path d="M 20 0 H 0 V 20" stroke="#262520" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="300" height="220" fill="url(#grid-lines)" />
        {visible.map((t) => (
          <polyline
            key={t.id}
            stroke="#ffc231"
            opacity=".35"
            strokeWidth="3"
            points={line(t)}
          />
        ))}
        {current && (
          <>
            <polyline stroke="#fff9d6" strokeWidth="2" points={line(current)} />
            <polyline
              stroke="#2dd4bf"
              strokeWidth="5"
              points={line(current, true)}
            />
          </>
        )}
      </svg>
      <label className="grid gap-1">
        {m.rd_pick_route()}
        <select
          className="w-full rounded-xl bg-stone-950 px-2"
          value={current?.id ?? ""}
          onChange={(e) => {
            select(e.target.value);
            seek(0);
            setSpan(20);
          }}
        >
          <option value="">{m.rd_all_routes()}</option>
          {data.tracks.map((t, i) => (
            <option key={t.id} value={t.id}>
              {m.rd_pass({
                date: formatLocalDateWithYear(t.date),
                n: i + 1,
                count: t.matches.length,
              })}
            </option>
          ))}
        </select>
      </label>
      {current && (
        <>
          <label className="grid gap-1">
            {m.rd_slice({ start, end })}
            <input
              type="range"
              min={0}
              max={100 - span}
              step={1}
              value={start}
              onChange={(e) => seek(Number(e.target.value))}
            />
          </label>
          <label className="block text-sm">
            {m.v_percent()}
            <input
              type="range"
              className="block w-full rounded-xl bg-stone-950 px-2"
              value={span}
              min={1}
              max={100 - start}
              onChange={(e) =>
                setSpan(
                  Math.min(
                    100 - start,
                    Math.max(1, Math.trunc(Number(e.target.value))),
                  ),
                )
              }
            />
          </label>
          <Button
            variant="outline"
            onClick={() => {
              seek(0);
              setSpan(100);
            }}
          >
            {m.v_whole()}
          </Button>
          <Course
            key={current.id + ":" + start + ":" + end}
            track={current}
            start={start}
            end={end}
          />
          <p className="text-sm text-stone-300">{m.rd_atlas_limits()}</p>
          {visible.map((t) => (
            <Link
              className="action-row justify-between"
              to="/activities/$activityId"
              params={{ activityId: t.id }}
              key={t.id}
            >
              <span className={t.id === id ? "text-teal-300" : ""}>
                {formatLocalDateWithYear(t.date)}
              </span>
              <strong>
                {formatDuration(t.points[end]![2] - t.points[start]![2])} ↗
              </strong>
            </Link>
          ))}
        </>
      )}
    </div>
  );
}

function Course({
  track,
  start,
  end,
}: {
  track: Track;
  start: number;
  end: number;
}) {
  const [direction, choose] = useState("forward");
  const [status, report] = useState("");
  const [busy, lock] = useState(false);
  const heights = track.points.slice(start, end + 1).map((p) => p[3]);
  if (direction === "reverse") heights.reverse();
  if (direction === "return") heights.push(...heights.slice(0, -1).reverse());
  const values = heights.filter((h): h is number => h != null);
  const low = Math.min(...values),
    high = Math.max(...values);
  return (
    <div className="rounded-2xl bg-stone-950 p-4">
      <div className="mb-3 flex flex-wrap gap-2">
        {[
          ["forward", m.v_forward()],
          ["reverse", m.v_back()],
          ["return", m.v_both()],
        ].map(([key, title]) => (
          <button
            key={key}
            className="min-h-11 rounded-xl border border-white/15 px-2 text-sm aria-pressed:bg-teal-300 aria-pressed:text-black"
            type="button"
            disabled={busy}
            aria-pressed={direction === key}
            onClick={() => {
              choose(key!);
              report("");
            }}
          >
            {title}
          </button>
        ))}
      </div>
      <strong>
        {formatDistance(
          ((track.length * (end - start)) / 100) *
            (direction === "return" ? 2 : 1),
        )}
      </strong>
      {values.length === heights.length ? (
        <>
          <p className="text-sm">
            {m.v_alt({ low: Math.round(low), high: Math.round(high) })}
          </p>
          <svg
            role="img"
            aria-label={m.v_alt({
              low: Math.round(low),
              high: Math.round(high),
            })}
            viewBox="0 0 300 80"
            className="w-full"
          >
            <polyline
              fill="none"
              stroke="#2dd4bf"
              strokeWidth="2"
              points={values
                .map((h, i) =>
                  [
                    (i * 300) / (values.length - 1),
                    76 - (72 * (h - low)) / Math.max(high - low, 1),
                  ].join(","),
                )
                .join(" ")}
            />
          </svg>
        </>
      ) : (
        <p>{m.v_nodata()}</p>
      )}
      <p className="my-2 text-sm text-stone-300">{m.v_course_help()}</p>
      <Button
        disabled={busy}
        onClick={() => {
          lock(true);
          report("");
          void invoke<boolean>("save_course", {
            activityId: track.id,
            start,
            end,
            direction,
          })
            .then((saved) =>
              report(
                saved ? m.v_course_saved() : m.settings_workspace_cancelled(),
              ),
            )
            .catch(() => report(m.common_error_generic()))
            .finally(() => lock(false));
        }}
      >
        {m.v_save_course()}
      </Button>
      <p role="status">{status}</p>
    </div>
  );
}
