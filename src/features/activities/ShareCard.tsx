import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages.js";
import { formatDistance, formatDuration, formatSport } from "./format";
export function ShareCard({
  sport,
  metres,
  seconds,
}: {
  sport: string;
  metres: number | null | undefined;
  seconds: number | null | undefined;
}) {
  const [open, expand] = useState(false);
  const [distance, toggleDistance] = useState(false);
  const [duration, toggleDuration] = useState(false);
  const [state, setState] = useState("");
  const ref = useRef<HTMLCanvasElement>(null);
  const first = distance && metres != null ? formatDistance(metres) : "";
  const second = duration && seconds != null ? formatDuration(seconds) : "";
  const label = ["running", "walking", "cycling"].includes(sport)
    ? formatSport(sport)
    : m.common_activity();
  useEffect(() => {
    if (!open) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#181812";
    ctx.fillRect(0, 0, 960, 960);
    ctx.fillStyle = "#ffdb29";
    ctx.beginPath();
    ctx.arc(925, 75, 305, 0, 2 * Math.PI);
    ctx.fill();
    ctx.font = "bold 44px sans-serif";
    ctx.fillText(m.rd_brand(), 64, 104, 550);
    ctx.font = "bold 78px sans-serif";
    ctx.fillText(label, 64, 444, 820);
    ctx.fillStyle = "#fff";
    ctx.font = "900 122px sans-serif";
    ctx.fillText(first || second, 60, 635, 830);
    if (first && second) ctx.fillText(second, 60, 800, 830);
    ctx.fillStyle = "#ffdb29";
    ctx.fillRect(64, 880, 146, 16);
  }, [open, first, second, label]);
  if (!isTauri() || (metres == null && seconds == null)) return null;
  const busy = state === "saving";
  async function save() {
    const canvas = ref.current;
    if (!canvas || busy || !(first || second)) return;
    setState("saving");
    try {
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error())),
          "image/png",
        ),
      );
      const saved = await invoke<boolean>("save_training_card", {
        png: Array.from(new Uint8Array(await blob.arrayBuffer())),
      });
      setState(saved ? "saved" : "");
    } catch {
      setState("error");
    }
  }
  return (
    <details
      className="panel my-4"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary className="text-brand font-bold">{m.rd_card()}</summary>
      <p className="my-3 text-sm">{m.rd_privacy()}</p>
      <fieldset
        disabled={busy}
        className="flex flex-wrap gap-3"
        onChange={() => setState("")}
      >
        {metres != null && (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={distance}
              onChange={() => toggleDistance(!distance)}
            />
            {m.activities_summary_distance()}
          </label>
        )}
        {seconds != null && (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={duration}
              onChange={() => toggleDuration(!duration)}
            />
            {m.activities_summary_timer_time()}
          </label>
        )}
      </fieldset>
      {open && (
        <canvas
          className="my-3 w-full max-w-sm rounded-2xl"
          aria-label={[label, first, second].join(" ")}
          role="img"
          width={960}
          height={960}
          ref={ref}
        />
      )}
      <Button disabled={busy || !(first || second)} onClick={() => void save()}>
        {m.rd_save_card()}
      </Button>
      <p role="status">
        {busy
          ? m.common_loading()
          : state === "error"
            ? m.common_error_generic()
            : state === "saved"
              ? m.rd_saved_card()
              : ""}
      </p>
    </details>
  );
}
