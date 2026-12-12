import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Link } from "@tanstack/react-router";
import { formatDuration, formatSport } from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import { m } from "@/paraglide/messages.js";

export type Track = {
  id: string;
  date: string;
  sport: string;
  points: [number, number, number][];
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
      .slice(segment ? start : 0, segment ? start + 21 : undefined)
      .map((p) =>
        [150 + (p[0] - x) * scale * aspect, 110 - (p[1] - y) * scale].join(","),
      )
      .join(" ");
  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm">
        {m.rd_atlas_note({ count: data.tracks.length, total: data.examined })}
      </p>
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
            {m.rd_slice({ start, end: start + 20 })}
            <input
              type="range"
              min={0}
              max={80}
              step={1}
              value={start}
              onChange={(e) => seek(Number(e.target.value))}
            />
          </label>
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
                {formatDuration(t.points[start + 20]![2] - t.points[start]![2])}{" "}
                ↗
              </strong>
            </Link>
          ))}
        </>
      )}
    </div>
  );
}
