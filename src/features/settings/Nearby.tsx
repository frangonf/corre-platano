import { useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { m } from "@/paraglide/messages.js";
import { Button } from "@/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { formatSport } from "@/features/activities/format";
import { formatLocalDateWithYear } from "@/lib/date";
import { updateActivityAnnotations } from "@/lib/tauri-library";
type Values = { note: string | null; rpe: number | null };
type Review = {
  activityId: string;
  revision: number;
  day: string;
  sport: string;
  local: Values;
  proposed: Values;
};
type Summary = {
  sent: number;
  received: number;
  more: boolean;
  reviews: Review[];
  annotations: boolean;
};
type WorkspaceLock = {
  disabled: boolean;
  setBusy: (busy: boolean) => void;
};
function Version({ title, value }: { title: string; value: Values }) {
  return (
    <section className="min-w-0 rounded-xl bg-stone-950 p-3 text-sm">
      <h4 className="font-bold">{title}</h4>
      <p>{m.v_rating({ rpe: value.rpe ?? "—" })}</p>
      <p className="max-h-48 overflow-auto wrap-anywhere whitespace-pre-wrap">
        {value.note || "—"}
      </p>
    </section>
  );
}
export function NoteReview({
  items,
  disabled,
  setBusy,
  dismiss,
}: WorkspaceLock & {
  items: Review[];
  dismiss: (id: string) => void;
}) {
  const client = useQueryClient();
  const [failed, fail] = useState(false);
  const row = items[0];
  if (!row) return null;
  async function apply(review: Review) {
    setBusy(true);
    try {
      await updateActivityAnnotations({
        activityId: review.activityId,
        expectedRowRevision: review.revision,
        note: review.proposed.note ?? undefined,
        sessionRpe: review.proposed.rpe ?? undefined,
      });
      dismiss(review.activityId);
      await client.invalidateQueries();
    } catch {
      fail(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3">
      <h3 className="font-bold">{m.v_pending({ count: items.length })}</h3>
      <p>
        {formatLocalDateWithYear(row.day)} · {formatSport(row.sport)}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Version title={m.v_local()} value={row.local} />
        <Version title={m.v_proposed()} value={row.proposed} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={disabled}
          onClick={() => {
            fail(false);
            dismiss(row.activityId);
          }}
        >
          {m.v_keep()}
        </Button>
        <Button
          variant="outline"
          disabled={disabled || failed}
          onClick={() => void apply(row)}
        >
          {m.v_accept()}
        </Button>
      </div>
      {failed && <p role="alert">{m.v_stale()}</p>}
    </section>
  );
}
export function Nearby({ disabled, setBusy }: WorkspaceLock) {
  const [annotations, share] = useState(false);
  const [reviews, review] = useState<Review[]>([]);
  const [host, setHost] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState("");
  const [invite, setInvite] = useState("");
  const active = useRef(false);
  const value = useRef<HTMLInputElement>(null);
  function stop() {
    if (active.current) {
      setInvite("");
      void invoke("stop_nearby").catch(() => setMessage(m.rd_near_failed()));
    }
  }
  useEffect(
    () => () => {
      if (active.current) void invoke("stop_nearby").catch(() => undefined);
    },
    [],
  );
  if (!isTauri()) return null;
  async function start() {
    if (disabled || active.current || !value.current) return;
    const target = value.current.value.trim();
    if (!target) return;
    active.current = true;
    value.current.value = "";
    setBusy(true);
    setSyncing(true);
    setInvite("");
    review([]);
    share(false);
    setMessage(m.rd_wait());
    try {
      const invitation = new Channel<string>();
      invitation.onmessage = (code) => {
        if (active.current) setInvite(code);
      };
      const result = await invoke<Summary>("sync_nearby", {
        host,
        target,
        invitation,
        annotations,
      });
      review(result.reviews);
      setMessage(
        m.rd_synced({ sent: result.sent, received: result.received }) +
          (result.more ? " " + m.rd_more() : "") +
          (annotations && !result.annotations ? " " + m.v_unshared() : ""),
      );
    } catch {
      setMessage(m.rd_near_failed());
    } finally {
      active.current = false;
      setInvite("");
      setSyncing(false);
      setBusy(false);
    }
  }
  return (
    <details
      className="panel space-y-3"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          stop();
          share(false);
          review([]);
        }
      }}
    >
      <summary className="text-brand font-bold">{m.rd_near()}</summary>
      <p className="text-sm text-amber-100">{m.rd_near_scope()}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <fieldset className="grid min-w-0 gap-3" disabled={disabled}>
          <div className="flex flex-wrap gap-2">
            {[true, false].map((flag) => (
              <Button
                type="button"
                key={String(flag)}
                aria-pressed={flag === host}
                variant={flag === host ? "default" : "outline"}
                onClick={() => {
                  setHost(flag);
                  setMessage("");
                }}
              >
                {flag ? m.rd_host() : m.rd_join()}
              </Button>
            ))}
          </div>
          <label>
            {host ? m.rd_local_ip() : m.rd_invitation()}
            <input
              key={String(host)}
              ref={value}
              required
              type={host ? "text" : "password"}
              spellCheck={false}
              autoComplete="off"
              maxLength={70}
              className="block w-full rounded-xl bg-stone-950 px-3"
            />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={annotations}
              onChange={(e) => share(e.target.checked)}
            />
            {m.v_share()}
          </label>
          <p className="text-sm">{m.rd_pair_help()}</p>
          <Button type="submit">{host ? m.rd_offer() : m.rd_accept()}</Button>
        </fieldset>
      </form>
      {invite && (
        <output className="block rounded-xl bg-stone-950 p-3 font-mono break-all select-all">
          {invite}
        </output>
      )}
      <p role="status">{message}</p>
      <NoteReview
        items={reviews}
        disabled={disabled}
        setBusy={setBusy}
        dismiss={(id) =>
          review((rows) => rows.filter((r) => r.activityId !== id))
        }
      />
      {syncing && (
        <Button variant="outline" onClick={stop}>
          {m.rd_stop()}
        </Button>
      )}
    </details>
  );
}
