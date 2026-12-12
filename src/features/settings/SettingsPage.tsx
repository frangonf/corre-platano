import {
  ChevronRight,
  DatabaseBackup,
  MapPinned,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { Link, useRouteContext, useSearch } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { CoachApi } from "@/lib/coach";
import { exportLibrary } from "@/lib/tauri-library";
import type { MapsApi } from "@/lib/maps";
import { getLocale, isLocale, setLocale } from "@/paraglide/runtime.js";
import { m } from "@/paraglide/messages.js";

import { MapPackManager } from "./MapPackManager";
import { CoachSettings } from "./CoachSettings";

type SettingsPageProps = {
  createSnapshot: () => Promise<boolean>;
  restoreSnapshot: () => Promise<boolean>;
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
  async function handleSnapshot(action: "create" | "restore" | "export") {
    setBusy(true);
    setWorkspaceError(undefined);
    setWorkspaceStatus(m.settings_workspace_busy());
    try {
      const changed = await (action === "export"
        ? exportLibrary()
        : action === "create"
          ? createSnapshot()
          : restoreSnapshot());
      if (!changed) {
        setWorkspaceStatus(m.settings_workspace_cancelled());
        setWorkspaceError(undefined);
        return;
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
        await queryClient.invalidateQueries();
      }
    } catch (error) {
      setWorkspaceStatus(m.common_error_generic());
      setWorkspaceError(String(error));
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
            <div className="panel space-y-3">
              <h2 className="font-bold">{m.ux_recovery_copy()}</h2>
              <p className="text-sm text-stone-300">{m.ux_recovery_hint()}</p>
              <Button
                className="w-full"
                disabled={busy}
                onClick={() => void handleSnapshot("create")}
              >
                {m.settings_workspace_backup_button()}
              </Button>
            </div>
            <div className="panel space-y-3">
              <h2 className="font-bold">{m.ux_readable()}</h2>
              <p className="text-sm text-stone-300">
                {m.settings_workspace_export_hint()}
              </p>
              <Button
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => void handleSnapshot("export")}
              >
                {m.settings_workspace_export_button()}
              </Button>
            </div>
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
