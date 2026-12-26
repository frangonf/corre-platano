import { useState } from "react";
import { formatLocalDate, formatLocalDateWithYear } from "@/lib/date";
import { formatDecimal } from "@/lib/locale";
import type { RecoveryReview, RecoverySeries } from "@/lib/tauri-recovery";
import { m } from "@/paraglide/messages.js";

import { fieldStyle, metricLabels, windowLabels } from "./recovery-labels";

function formatValue(value: number) {
  return formatDecimal(value, Number.isInteger(value) ? 0 : 1);
}

// Use one column per calendar day. Never connect points across a gap or
// suggest that higher/lower is inherently better. The table gives exact dates.
function ObservationPlot({
  data,
  days,
}: {
  data: RecoverySeries;
  days: RecoveryReview["days"];
}) {
  const values = data.points.flatMap((p) =>
    p && !p.excluded ? [p.value] : [],
  );
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const y = (v: number) =>
    min === max ? 40 : 72 - (64 * (v - min)) / (max - min);
  return (
    <div
      aria-hidden="true"
      className="rounded-xl bg-black/25 p-3 text-xs text-stone-300"
    >
      <div className="flex items-stretch gap-1">
        <div className="flex flex-col justify-between tabular-nums">
          <span>{formatValue(max)}</span>
          {min !== max && <span>{formatValue(min)}</span>}
        </div>
        <svg viewBox="0 0 292 80" className="min-w-0 flex-1">
          {data.baseline && (
            <line
              x1="0"
              x2="292"
              y1={y(data.baseline.median)}
              y2={y(data.baseline.median)}
              stroke="#a8a29e"
              strokeDasharray="3 3"
            />
          )}
          {data.points.map(
            (point, i) =>
              point &&
              !point.excluded && (
                <circle
                  key={i}
                  cx={286 - 10 * i}
                  cy={y(point.value)}
                  r={i ? 3 : 4.5}
                  fill={i ? "#fafaf9" : "#fde047"}
                />
              ),
          )}
        </svg>
      </div>
      <div className="mt-1 flex justify-between">
        <span>{formatLocalDate(days.at(-1)!.localDate)}</span>
        <span>{formatLocalDate(days[0]!.localDate)}</span>
      </div>
    </div>
  );
}

export function RecoveryHistory({
  review,
  onSelect,
}: {
  review: RecoveryReview;
  onSelect: (date: string) => void;
}) {
  const { series, days } = review;
  const [selected, setSelected] = useState(
    series.find((s) => s.points[0])?.metric ??
      series.find((s) => s.points.some(Boolean))?.metric ??
      "fatigue",
  );
  const data = series.find((s) => s.metric === selected)!;
  const { baseline, reference } = data;
  return (
    <section className="border-divider mt-4 space-y-3 border-t pt-4 text-sm">
      <h3 className="font-bold">{m.checkin_history()}</h3>
      <label className="block">
        {m.checkin_measure()}
        <select
          value={selected}
          onChange={(e) =>
            setSelected(e.target.value as RecoverySeries["metric"])
          }
          className={fieldStyle}
        >
          {series.map((row) => (
            <option key={row.metric} value={row.metric}>
              {metricLabels[row.metric]()}
            </option>
          ))}
        </select>
      </label>
      {reference && (
        <p className="wrap-anywhere text-stone-300">
          {m.checkin_protocol({
            source: reference.source,
            window: windowLabels[reference.window](),
            minutes: reference.minutes,
          })}
        </p>
      )}
      <p className="text-stone-300">{m.checkin_count({ count: data.count })}</p>
      {baseline ? (
        <p className="font-semibold tabular-nums">
          {m.checkin_baseline({
            median: formatValue(baseline.median),
            low: formatValue(baseline.minimum),
            high: formatValue(baseline.maximum),
          })}
        </p>
      ) : (
        <p className="text-stone-300">{m.checkin_sparse()}</p>
      )}
      <ObservationPlot data={data} days={days} />
      <details>
        <summary className="text-brand cursor-pointer py-3 font-semibold">
          {m.checkin_days()}
        </summary>
        <ul className="divide-divider divide-y">
          {days.map((day, i) => {
            const point = data.points[i];
            return (
              <li
                key={day.localDate}
                className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-1"
              >
                <button
                  type="button"
                  disabled={i === 0}
                  className="text-brand min-h-11 font-medium enabled:underline disabled:text-white"
                  onClick={() => onSelect(day.localDate)}
                >
                  {formatLocalDateWithYear(day.localDate)}
                </button>
                <span className="tabular-nums">
                  {point
                    ? formatValue(point.value)
                    : day.recorded
                      ? m.checkin_no_value()
                      : m.checkin_gap()}
                </span>
                {point?.excluded && (
                  <span className="w-full text-amber-200">
                    {point.excluded === "quality"
                      ? m.checkin_excluded_quality()
                      : m.checkin_excluded_protocol()}
                  </span>
                )}
                {day.restDay !== null && (
                  <span className="w-full text-stone-300">
                    {day.restDay ? m.checkin_rest() : m.checkin_trained()}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
