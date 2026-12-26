import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDecimal } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";
import { formatDuration } from "./format";

type Split = {
  pace: number;
  seconds: number;
  metres: number;
  hr: number | null;
};
type Difference = {
  count: number;
  currentMean: number | null;
  earlierMean: number | null;
  meanDelta: number | null;
};

export type Comparison = {
  pairs: { number: number; current: Split; earlier: Split }[];
  currentPace: number | null;
  earlierPace: number | null;
  paceDelta: number | null;
  activeRecovery: Difference;
  elapsedRecovery: Difference;
  currentHr: number;
  earlierHr: number;
  differentSources: boolean;
};

function Recovery({ title, values }: { title: string; values: Difference }) {
  if (
    values.currentMean == null ||
    values.earlierMean == null ||
    values.meanDelta == null
  )
    return null;
  return (
    <div>
      <dt className="text-xs text-stone-400">{title}</dt>
      <dd>
        {m.execution_recovery_change({
          current: formatDuration(values.currentMean),
          earlier: formatDuration(values.earlierMean),
          delta: m.common_seconds({
            value: formatDecimal(values.meanDelta, 1, true),
          }),
          count: values.count,
        })}
      </dd>
    </div>
  );
}

function Effort({ value }: { value: Split }) {
  return (
    <td className="py-2 align-top">
      <strong>
        {m.common_pace_compact({ value: formatDuration(value.pace) })}
      </strong>
      <div>
        {formatDuration(value.seconds)} ·{" "}
        {m.common_metres({ value: Math.round(value.metres) })}
      </div>
      <div>
        {value.hr == null
          ? m.chart_point_heart_rate_unavailable()
          : m.chart_point_heart_rate({ value: Math.round(value.hr) })}
      </div>
    </td>
  );
}

export function PairedWork({
  data,
  total,
}: {
  data: Comparison;
  total: number;
}) {
  const [limit, setLimit] = useState(12);
  const [open, setOpen] = useState(false);
  const { pairs, currentPace, earlierPace, paceDelta } = data;
  if (
    !pairs.length ||
    currentPace == null ||
    earlierPace == null ||
    paceDelta == null
  )
    return <p className="mt-2 text-stone-300">{m.execution_pairs_empty()}</p>;
  return (
    <div className="mt-3 rounded-xl bg-white/5 px-3 pt-3 tabular-nums">
      <p className="font-bold">
        {m.execution_pairs({ count: pairs.length, total })}
      </p>
      <p>
        {m.execution_pace_change({
          current: m.common_pace_compact({
            value: formatDuration(currentPace),
          }),
          earlier: m.common_pace_compact({
            value: formatDuration(earlierPace),
          }),
          delta: m.common_seconds_per_km({
            value: formatDecimal(paceDelta, 1, true),
          }),
        })}
      </p>
      <dl className="my-2 grid gap-2">
        <Recovery
          title={m.execution_active_recovery()}
          values={data.activeRecovery}
        />
        <Recovery
          title={m.execution_elapsed_recovery()}
          values={data.elapsedRecovery}
        />
      </dl>
      {!data.activeRecovery.count && total > 1 && (
        <p className="text-stone-300">{m.execution_recovery_missing()}</p>
      )}
      <p className="mt-1 text-stone-300">
        {m.execution_hr_count({
          current: data.currentHr,
          earlier: data.earlierHr,
          total: pairs.length,
        })}
      </p>
      {data.differentSources && (
        <p className="mt-1 text-amber-200">{m.execution_sources_differ()}</p>
      )}
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="text-brand cursor-pointer py-3 font-semibold">
          {m.execution_pair_rows()}
        </summary>
        {open && (
          <>
            <table className="w-full table-fixed text-left text-xs">
              <thead>
                <tr>
                  <th className="w-10" scope="col">
                    {m.execution_rep()}
                  </th>
                  <th scope="col">{m.execution_pair_current()}</th>
                  <th scope="col">{m.execution_pair_earlier()}</th>
                </tr>
              </thead>
              <tbody className="divide-divider divide-y">
                {pairs.slice(0, limit).map((pair) => (
                  <tr key={pair.number}>
                    <th className="py-2 align-top" scope="row">
                      {pair.number}
                    </th>
                    <Effort value={pair.current} />
                    <Effort value={pair.earlier} />
                  </tr>
                ))}
              </tbody>
            </table>
            {pairs.length > limit && (
              <Button
                type="button"
                className="mb-2"
                variant="outline"
                onClick={() => setLimit(limit + 12)}
              >
                {m.execution_more_pairs()}
              </Button>
            )}
          </>
        )}
      </details>
    </div>
  );
}
