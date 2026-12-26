import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages.js";
import { formatDuration, formatSport } from "./format";

type Sport = "running" | "walking";
type Status =
  | { state: "idle"; activityId?: string }
  | {
      state: "running" | "paused" | "interrupted" | "ready";
      id: string;
      sport: Sport;
      activeMs: number;
      elapsedMs: number;
      laps: number;
      gps: boolean;
      strap?: boolean;
      bpm?: number;
      rr?: boolean;
      speedMps?: number;
      accuracyM?: number;
    };
type Request =
  | { action: "status" }
  | { action: "start"; sport: Sport; sensor?: string }
  | {
      action: "pause" | "resume" | "finish" | "lap" | "save" | "discard";
      id: string;
      sensor?: string;
    };

const key = ["phone-recording"];
function control(request: Request) {
  return invoke<Status>("phone_recording", { request });
}

export function PhoneRecorder({
  onSaved,
}: {
  onSaved: (activityId: string) => void;
}) {
  const client = useQueryClient();
  const [expanded, show] = useState(false);
  const [selected, select] = useState("");
  const sensor = selected ? { sensor: selected } : {};
  const devices = useMutation({
    mutationFn: () =>
      invoke<{ devices: { id: string; name: string }[] }>("phone_recording", {
        request: { action: "devices" },
      }),
    networkMode: "always",
    retry: false,
    onMutate: () => {
      select("");
    },
  });
  const [discardId, confirm] = useState<string>();
  const status = useQuery({
    queryKey: key,
    queryFn: () => control({ action: "status" }),
    networkMode: "always",
    retry: false,
    refetchInterval: ({ state }) =>
      state.data?.state === "running" || state.data?.state === "paused"
        ? 1000
        : false,
    refetchOnWindowFocus: "always",
  });
  const action = useMutation({
    mutationFn: control,
    networkMode: "always",
    retry: false,
    onMutate: async () => {
      confirm(undefined);
      await client.cancelQueries({ queryKey: key });
    },
    onSuccess: async (next) => {
      client.setQueryData(key, next);
      if (next.state !== "interrupted") {
        select("");
        devices.reset();
      }
      if (next.state === "idle" && next.activityId) {
        await client.invalidateQueries();
        onSaved(next.activityId);
      }
    },
    onError: () => void status.refetch(),
  });
  const busy = action.isPending || devices.isPending;
  const draft = status.data;
  const active = draft && draft.state !== "idle" ? draft : undefined;
  const open = expanded || Boolean(active);
  return (
    <section className="panel mb-3 text-sm" aria-label={m.phone_title()}>
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between text-left font-bold"
        aria-expanded={open}
        onClick={() => show(!open)}
        disabled={Boolean(active)}
      >
        {m.phone_title()}
        {active ? (
          formatSport(active.sport)
        ) : (
          <span aria-hidden="true">{open ? "−" : "+"}</span>
        )}
      </button>
      {(action.isError || status.isError) && (
        <div role="alert">
          <p className="my-2 text-amber-200">{m.phone_error()}</p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              action.reset();
              void status.refetch();
            }}
          >
            {m.common_retry()}
          </Button>
        </div>
      )}
      {open && !draft && status.isPending && (
        <p role="status">{m.common_loading()}</p>
      )}
      {open && (draft?.state === "idle" || draft?.state === "interrupted") && (
        <div className="mb-3">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => devices.mutate()}
          >
            {m.phone_devices()}
          </Button>
          {devices.isError && (
            <p role="alert" className="my-2 text-amber-200">
              {m.phone_strap_error()}
            </p>
          )}
          {devices.data &&
            (devices.data.devices.length ? (
              <>
                <p className="my-2 text-stone-300">{m.phone_strap_help()}</p>
                <label className="grid gap-1">
                  {m.phone_select()}
                  <select
                    className="min-h-11 w-full min-w-0 rounded-xl bg-stone-950 px-2"
                    value={selected}
                    disabled={busy}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">{m.phone_without()}</option>
                    {devices.data.devices.map((d, i) => (
                      <option key={d.id} value={d.id}>
                        {d.name || m.phone_unknown({ number: i + 1 })}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <p className="my-2 text-stone-300">{m.phone_no_strap()}</p>
            ))}
        </div>
      )}
      {open && draft?.state === "idle" && (
        <>
          <p className="mb-3 text-stone-300">{m.phone_help()}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                action.mutate({ action: "start", sport: "running", ...sensor })
              }
            >
              {m.phone_run()}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() =>
                action.mutate({ action: "start", sport: "walking", ...sensor })
              }
            >
              {m.phone_walk()}
            </Button>
          </div>
        </>
      )}
      {active && (
        <>
          <div className="mb-3 rounded-xl bg-black/20 p-3 tabular-nums">
            <div className="text-xs text-stone-400">{m.phone_active()}</div>
            <p className="text-brand my-1 text-4xl font-bold">
              {formatDuration(Math.floor(active.activeMs / 1000))}
            </p>
            <div className="flex flex-wrap justify-between gap-2">
              <span>
                {m.phone_elapsed({
                  time: formatDuration(Math.floor(active.elapsedMs / 1000)),
                })}
              </span>
              <span>{m.phone_laps({ count: active.laps })}</span>
            </div>
          </div>
          <p role="status" className="mb-2 font-semibold">
            {active.state === "ready"
              ? m.phone_ready()
              : active.state === "interrupted"
                ? m.phone_interrupted()
                : active.state === "paused"
                  ? m.phone_paused()
                  : active.gps
                    ? m.phone_running()
                    : m.phone_searching()}
          </p>
          {active.state === "running" && active.strap && (
            <p className="mb-2 tabular-nums">
              {active.bpm == null
                ? m.phone_hr_gap()
                : m.chart_point_heart_rate({ value: active.bpm })}
              {active.rr && (
                <span className="ml-3 text-stone-300">{m.phone_rr()}</span>
              )}
            </p>
          )}
          {active.state === "running" && active.gps && (
            <div className="mb-3 flex flex-wrap gap-3 text-stone-300">
              {active.accuracyM != null && (
                <span>
                  {m.phone_accuracy({ metres: Math.ceil(active.accuracyM) })}
                </span>
              )}
              {active.speedMps != null && active.speedMps >= 0.3 && (
                <span>
                  {m.phone_live_pace({
                    pace: formatDuration(1000 / active.speedMps),
                  })}
                </span>
              )}
            </div>
          )}
          {active.state === "ready" && active.activeMs < 1000 && (
            <p className="my-2">{m.phone_short()}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {active.state === "running" && (
              <>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    action.mutate({ action: "pause", id: active.id })
                  }
                >
                  {m.phone_pause()}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    action.mutate({ action: "lap", id: active.id })
                  }
                >
                  {m.phone_lap()}
                </Button>
              </>
            )}
            {(active.state === "paused" || active.state === "interrupted") && (
              <Button
                type="button"
                disabled={busy}
                onClick={() =>
                  action.mutate({ action: "resume", id: active.id, ...sensor })
                }
              >
                {m.phone_resume()}
              </Button>
            )}
            {active.state !== "ready" && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  action.mutate({ action: "finish", id: active.id })
                }
              >
                {m.phone_finish()}
              </Button>
            )}
            {active.state === "ready" && (
              <Button
                type="button"
                disabled={busy || active.activeMs < 1000}
                onClick={() => action.mutate({ action: "save", id: active.id })}
              >
                {m.phone_save()}
              </Button>
            )}
            {(active.state === "ready" || active.state === "interrupted") &&
              (discardId === active.id ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => confirm(undefined)}
                  >
                    {m.phone_keep()}
                  </Button>
                  <Button
                    type="button"
                    className="!bg-red-300"
                    disabled={busy}
                    onClick={() =>
                      action.mutate({ action: "discard", id: active.id })
                    }
                  >
                    {m.phone_confirm()}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => confirm(active.id)}
                >
                  {m.phone_discard()}
                </Button>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
