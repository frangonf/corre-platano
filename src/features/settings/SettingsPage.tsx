import {
  ChevronRight,
  DatabaseBackup,
  MapPinned,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { Link, useRouteContext, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { CoachApi } from "@/lib/coach";
import { checkPortableSnapshot, exportLibrary } from "@/lib/tauri-library";
import type { MapsApi } from "@/lib/maps";
import { getLocale, isLocale, setLocale } from "@/paraglide/runtime.js";
import { m } from "@/paraglide/messages.js";

import { MapPackManager } from "./MapPackManager";
import { Nearby } from "./Nearby";
import { CoachSettings } from "./CoachSettings";

type SettingsPageProps = {
  createSnapshot: (passphrase?: string) => Promise<boolean>;
  restoreSnapshot: (passphrase?: string) => Promise<boolean>;
  mapsApi: MapsApi;
  pickMapPack: () => Promise<string | null>;
  coachApi?: CoachApi;
};

export function SettingsPage({
  createSnapshot,
  restoreSnapshot,
  mapsApi,
  pickMapPack,
  coachApi,
}: SettingsPageProps) {
  const { queryClient } = useRouteContext({ from: "/settings/" });
  const { section } = useSearch({ from: "/settings/" });
  const [workspaceStatus, setWorkspaceStatus] = useState<string>();
  const [workspaceError, setWorkspaceError] = useState<string>();

  const [busy, setBusy] = useState(false);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const includeRecovery = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const repeated = useRef<HTMLInputElement>(null);
  async function encrypted(action: "create" | "restore" | "check") {
    const pass = secret.current?.value ?? "";
    if (
      Array.from(pass.trim()).length < 12 ||
      (action === "create" && pass !== repeated.current?.value)
    ) {
      setWorkspaceStatus(m.rd_invalid_secret());
      setWorkspaceError(undefined);
      return;
    }
    // Keep the entries after a cancelled or failed attempt so it can be retried.
    if (!(await handleSnapshot(action, pass))) return;
    if (secret.current) secret.current.value = "";
    if (repeated.current) repeated.current.value = "";
  }
  async function handleSnapshot(
    action: "create" | "restore" | "export" | "check",
    passphrase?: string,
  ) {
    setBusy(true);
    setWorkspaceError(undefined);
    setWorkspaceStatus(m.settings_workspace_busy());
    try {
      if (action === "check") {
        const count = await checkPortableSnapshot(passphrase);
        setWorkspaceStatus(
          count === null
            ? m.settings_workspace_cancelled()
            : m.v_check_ok({ count }),
        );
        return count !== null;
      }
      const withRecovery = includeRecovery.current?.checked === true;
      if (includeRecovery.current) includeRecovery.current.checked = false;
      const changed = await (action === "export"
        ? exportLibrary(withRecovery)
        : action === "create"
          ? createSnapshot(passphrase)
          : restoreSnapshot(passphrase));
      if (!changed) {
        setWorkspaceStatus(m.settings_workspace_cancelled());
        setWorkspaceError(undefined);
        return false;
      }
      setWorkspaceStatus(
        action === "export"
          ? m.settings_workspace_export_done()
          : action === "create"
            ? m.settings_workspace_backup_created()
            : m.settings_workspace_restored(),
      );
      setWorkspaceError(undefined);
      if (action === "restore") {
        // Pending note reviews and pairing choices belong to the old library.
        setLibraryVersion((version) => version + 1);
        await queryClient.invalidateQueries();
      }
      return true;
    } catch (error) {
      setWorkspaceStatus(m.common_error_generic());
      setWorkspaceError(passphrase === undefined ? String(error) : undefined);
      if (passphrase !== undefined || action === "check")
        setWorkspaceStatus(m.rd_secret_failure());
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (section) {
    return (
      <section className="workspace-page max-w-2xl gap-5">
        <Link
          to="/settings"
          search={{}}
          className="inline-flex min-h-11 w-fit items-center gap-2 text-sm font-semibold text-yellow-300"
        >
          ← {m.settings_profile_back_link()}
        </Link>
        <h1 className="page-title">
          {section === "data"
            ? m.ux_data()
            : section === "coach"
              ? m.ux_privacy()
              : m.settings_maps_heading()}
        </h1>
        {section === "coach" && coachApi && <CoachSettings api={coachApi} />}
        {section === "maps" && (
          <MapPackManager api={mapsApi} pickPack={pickMapPack} />
        )}
        {section === "data" && (
          <>
            <p className="text-sm leading-6 text-amber-100">
              {m.settings_workspace_privacy_note()}
            </p>
            {workspaceStatus && (
              <div className="border-divider bg-surface sticky top-2 z-10 rounded-2xl border p-3 shadow-lg">
                <p role={workspaceError ? "alert" : "status"}>
                  {workspaceStatus}
                </p>
                {workspaceError && (
                  <details className="text-sm text-red-200">
                    <summary>{m.common_technical_details()}</summary>
                    <pre>{workspaceError}</pre>
                  </details>
                )}
              </div>
            )}
            <details className="panel space-y-3 border-yellow-300/50">
              <summary className="text-brand font-bold">
                {m.rd_encrypt()}
              </summary>
              <p className="text-sm">{m.rd_encrypted_help()}</p>
              <fieldset disabled={busy} className="grid min-w-0 gap-3">
                <label>
                  {m.rd_secret()}
                  <input
                    type="password"
                    autoComplete="off"
                    ref={secret}
                    maxLength={256}
                    className="block w-full rounded-xl bg-stone-950 px-3"
                  />
                </label>
                <label>
                  {m.rd_repeat()}
                  <input
                    type="password"
                    autoComplete="off"
                    ref={repeated}
                    maxLength={256}
                    className="block w-full rounded-xl bg-stone-950 px-3"
                  />
                </label>
                <Button onClick={() => void encrypted("create")}>
                  {m.rd_encrypt_now()}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void encrypted("check")}
                >
                  {m.v_check_private()}
                </Button>
                <p className="text-sm text-amber-100">{m.rd_restore_help()}</p>
                <Button
                  variant="outline"
                  onClick={() => void encrypted("restore")}
                >
                  {m.rd_decrypt()}
                </Button>
              </fieldset>
            </details>
            <div className="panel space-y-3">
              <h2 className="font-bold">{m.ux_recovery_copy()}</h2>
              <p className="text-sm text-stone-300">{m.ux_recovery_hint()}</p>
              <Button
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => void handleSnapshot("create")}
              >
                {m.settings_workspace_backup_button()}
              </Button>
              <Button
                disabled={busy}
                className="w-full"
                variant="outline"
                onClick={() => void handleSnapshot("check")}
              >
                {m.v_check_plain()}
              </Button>
            </div>
            <div className="panel space-y-3">
              <h2 className="font-bold">{m.ux_readable()}</h2>
              <p className="text-sm text-stone-300">
                {m.settings_workspace_export_hint()}
              </p>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input
                  ref={includeRecovery}
                  type="checkbox"
                  className="size-5 shrink-0"
                  disabled={busy}
                  autoComplete="off"
                />
                {m.checkin_export()}
              </label>
              <Button
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => void handleSnapshot("export")}
              >
                {m.settings_workspace_export_button()}
              </Button>
            </div>
            <Nearby key={libraryVersion} disabled={busy} setBusy={setBusy} />
            <div className="panel space-y-3 border-amber-300/30">
              <h2 className="font-bold">{m.ux_replacement()}</h2>
              <p className="text-sm text-stone-300">
                {m.settings_workspace_description()}
              </p>
              <Button
                variant="outline"
                className="w-full text-amber-200"
                disabled={busy}
                onClick={() => void handleSnapshot("restore")}
              >
                {m.settings_workspace_restore_button()}
              </Button>
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="workspace-page">
      <h1 className="page-title">{m.settings_page_title()}</h1>
      <label className="panel flex flex-wrap items-center justify-between gap-2 font-semibold">
        {m.rd_language()}
        <select
          className="min-h-11 rounded-xl bg-stone-950 px-3"
          value={getLocale()}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (isLocale(value)) void setLocale(value);
          }}
        >
          <option value="en">{m.rd_english()}</option>
          <option value="es">{m.rd_spanish()}</option>
          <option value="gl">{m.rd_galician()}</option>
        </select>
      </label>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <Link
          to="/settings/profile"
          className="panel hover:border-brand flex items-center gap-3"
        >
          <UserRound aria-hidden="true" className="text-brand shrink-0" />
          <span className="min-w-0 flex-1 wrap-anywhere">
            <strong>{m.settings_athlete_profile_link()}</strong>
            <span className="mt-1 block text-sm text-stone-300">
              {m.settings_athlete_profile_description()}
            </span>
          </span>
          <ChevronRight className="shrink-0" aria-hidden="true" />
        </Link>
        {(
          [
            {
              id: "data",
              title: m.ux_data(),
              hint: m.ux_data_hint(),
              Icon: DatabaseBackup,
            },
            {
              id: "coach",
              title: m.ux_privacy(),
              hint: m.ux_privacy_hint(),
              Icon: ShieldCheck,
            },
            {
              id: "maps",
              title: m.settings_maps_heading(),
              hint: m.ux_maps_hint(),
              Icon: MapPinned,
            },
          ] as const
        ).map(({ id, title, hint, Icon }) => (
          <Link
            key={id}
            id={"settings-" + id}
            to="/settings"
            search={{ section: id }}
            className="panel hover:border-brand flex items-center gap-3"
          >
            <Icon aria-hidden="true" className="text-brand shrink-0" />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <strong>{title}</strong>
              <span className="mt-1 block text-sm text-stone-300">{hint}</span>
            </span>
            <ChevronRight aria-hidden="true" className="shrink-0" />
          </Link>
        ))}
      </div>
      {import.meta.env.DEV || import.meta.env.VITE_ENABLE_PROBES === "1" ? (
        <div className="mt-8 space-y-3">
          <h2 className="text-sm font-semibold text-stone-400">
            {m.settings_probes_heading()}
          </h2>
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" asChild>
              <Link to="/probes/chart">{m.settings_probe_chart_link()}</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/probes/map">{m.settings_probe_map_link()}</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/probes/coach">{m.settings_probe_coach_link()}</Link>
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
