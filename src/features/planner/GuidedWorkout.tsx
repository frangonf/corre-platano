import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { formatDuration, formatDistance } from "@/features/activities/format";
import type { Plan, WorkoutStep } from "@/lib/planner";
import { m } from "@/paraglide/messages.js";
import { advance, expandWorkout, initial } from "./guidance";

function description(step: WorkoutStep) {
  const title = {
    warmup: m.v_warm(),
    recovery: m.v_recover(),
    work: m.v_work(),
    cooldown: m.v_cool(),
  }[step.role];
  const value =
    step.targetKind === "duration"
      ? formatDuration(step.targetValue)
      : formatDistance(step.targetValue);
  const { intensityKind: kind, intensityLow: low, intensityHigh: high } = step;
  if (!kind || !low || !high) return title + " · " + value;
  const intensity =
    kind === "pace"
      ? m.rd_pace({ value: formatDuration(low) + "–" + formatDuration(high) })
      : kind === "heartRateZone"
        ? m.planner_intensity_zone() + " " + low
        : m.planner_intensity_heart_rate() + " " + low + "–" + high;
  return title + " · " + value + " · " + intensity;
}
function Runner({ plan }: { plan: Plan }) {
  const steps = useMemo(() => expandWorkout(plan.blocks), [plan.blocks]);
  const [clock, set] = useState(initial);
  const [audio, sound] = useState(false);
  const [warning, warn] = useState(false);
  const engine = useRef<AudioContext | null>(null);
  const running = clock.last !== null;
  const index = clock.laps.length;
  const step = steps[index];
  const next = steps[index + 1];
  const total = clock.laps.reduce((a, b) => a + b, clock.elapsed);
  useEffect(() => {
    if (!running) return;
    const update = () => {
      const now = performance.now();
      const event = document.hidden ? "pause" : "tick";
      set((c) => advance(steps, c, now, event));
    };
    const id = window.setInterval(update, 250);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", update);
    };
  }, [steps, running]);
  useEffect(
    () => () => {
      void engine.current?.close();
    },
    [],
  );
  useEffect(() => {
    const ctx = engine.current;
    if (!audio || !ctx || !index) return;
    const tone = ctx.createOscillator(),
      gain = ctx.createGain();
    tone.frequency.value = step ? 740 : 990;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.38);
    tone.connect(gain);
    gain.connect(ctx.destination);
    tone.start();
    tone.stop(ctx.currentTime + 0.4);
  }, [audio, index, step]);
  function act(event: "start" | "pause" | "lap") {
    if (event === "start" && audio) {
      try {
        engine.current ??= new AudioContext();
        void engine.current.resume().catch(() => warn(true));
      } catch {
        warn(true);
      }
    }
    const now = performance.now();
    set((c) => advance(steps, c, now, event));
  }
  return (
    <div className="my-3 rounded-2xl bg-stone-950 p-4">
      <p className="mb-3 text-sm text-stone-300">{m.v_guide_help()}</p>
      {step ? (
        <>
          <div aria-live="polite">
            <p>{m.v_position({ index: index + 1, total: steps.length })}</p>
            <strong className="text-xl">{description(step)}</strong>
          </div>
          <p className="my-2 text-4xl font-black text-teal-300 tabular-nums">
            {formatDuration(
              step.targetKind === "duration"
                ? Math.ceil(step.targetValue - clock.elapsed)
                : Math.floor(clock.elapsed),
            )}
          </p>
          {step.targetKind === "duration" ? (
            <progress
              className="w-full"
              aria-label={m.v_progress()}
              max={step.targetValue}
              value={clock.elapsed}
            />
          ) : (
            <p>{m.v_mark_help()}</p>
          )}
          {next && (
            <p className="text-sm text-stone-300">
              {m.v_up({ step: description(next) })}
            </p>
          )}
          <label className="my-2 flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={audio}
              disabled={running}
              onChange={(e) => sound(e.target.checked)}
            />
            {m.v_cue()}
          </label>
          {warning && <p role="alert">{m.v_no_audio()}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => act(running ? "pause" : "start")}>
              {running
                ? m.v_pause()
                : total
                  ? m.map_replay_control_text_paused()
                  : m.v_start()}
            </Button>
            {step.targetKind === "distance" && running && (
              <Button variant="outline" onClick={() => act("lap")}>
                {m.v_mark()}
              </Button>
            )}
          </div>
        </>
      ) : (
        <strong role="status">{m.v_finished()}</strong>
      )}
      <p className="mt-3 font-bold">
        {m.v_elapsed({ time: formatDuration(Math.floor(total)) })}
      </p>
      {index > 0 && (
        <ol className="mt-2 max-h-44 overflow-auto text-sm">
          {clock.laps.map((time, i) => (
            <li className="border-t border-white/10 py-2" key={i}>
              {description(steps[i]!)} · {formatDuration(time)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
export function GuidedWorkout({ plan }: { plan: Plan }) {
  const [open, show] = useState(false);
  const [busy, lock] = useState(false);
  const [message, report] = useState("");
  async function save() {
    lock(true);
    report("");
    try {
      const saved = await invoke<boolean>("save_workout", {
        day: plan.localDate,
        planId: plan.id,
        revision: plan.rowRevision,
      });
      report(saved ? m.v_fit_ok() : m.settings_workspace_cancelled());
    } catch {
      report(m.v_fit_failed());
    } finally {
      lock(false);
    }
  }
  return (
    <div className="my-3">
      <div className="flex flex-wrap gap-2">
        <Button aria-expanded={open} onClick={() => show(!open)}>
          {open ? m.v_close() : m.v_guide()}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void save()}>
          {m.v_fit()}
        </Button>
      </div>
      {message && <p role="status">{message}</p>}
      {open && <Runner plan={plan} />}
    </div>
  );
}
