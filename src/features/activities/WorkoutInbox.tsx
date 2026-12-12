import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages.js";
type Scan = {
  configured: boolean;
  skipped: number;
  job: { id: number } | null;
};
export function WorkoutInbox({ onJob }: { onJob: (id: number) => void }) {
  const [state, set] = useState<Scan>();
  const [failed, fail] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const callback = useRef(onJob);
  useEffect(() => {
    callback.current = onJob;
  }, [onJob]);
  async function scan(action: "choose" | "disconnect" | "scan") {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    fail(false);
    try {
      const result = await invoke<Scan>("workout_inbox", { action });
      set(result);
      if (result.job) callback.current(result.job.id);
    } catch {
      fail(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!isTauri() || import.meta.env.TAURI_ENV_PLATFORM === "ios") return;
    const check = () => {
      if (!document.hidden) void scan("scan");
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  if (!isTauri() || import.meta.env.TAURI_ENV_PLATFORM === "ios") return null;
  return (
    <details className="text-sm">
      <summary className="font-semibold text-stone-300">
        {state?.configured ? m.rd_watching() : m.rd_inbox()}
      </summary>
      <p>{m.rd_inbox_help()}</p>
      <div className="my-2 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void scan("choose")}>
          {m.rd_choose()}
        </Button>
        {(state?.configured || failed) && (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void scan("scan")}
            >
              {m.rd_scan()}
            </Button>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void scan("disconnect")}
            >
              {m.rd_disconnect()}
            </Button>
          </>
        )}
      </div>
      {state?.configured && (
        <p role="status">{m.rd_skipped({ count: state.skipped })}</p>
      )}
      {failed && <p role="alert">{m.rd_scan_error()}</p>}
    </details>
  );
}
