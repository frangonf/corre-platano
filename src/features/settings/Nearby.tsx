import { useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { m } from "@/paraglide/messages.js";
import { Button } from "@/components/ui/button";
type Summary = { sent: number; received: number; more: boolean };
export function Nearby({ disabled }: { disabled: boolean }) {
  const [host, setHost] = useState(true);
  const [busy, lock] = useState(false);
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
    if (active.current || !value.current) return;
    const target = value.current.value.trim();
    if (!target) return;
    active.current = true;
    value.current.value = "";
    lock(true);
    setInvite("");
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
      });
      setMessage(
        m.rd_synced({ sent: result.sent, received: result.received }) +
          (result.more ? " " + m.rd_more() : ""),
      );
    } catch {
      setMessage(m.rd_near_failed());
    } finally {
      active.current = false;
      setInvite("");
      lock(false);
    }
  }
  return (
    <details
      className="panel space-y-3"
      onToggle={(e) => {
        if (!e.currentTarget.open) stop();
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
        <fieldset className="grid min-w-0 gap-3" disabled={disabled || busy}>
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
      {busy && (
        <Button variant="outline" onClick={stop}>
          {m.rd_stop()}
        </Button>
      )}
    </details>
  );
}
