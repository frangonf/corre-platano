import { Link, useRouteContext } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { CoachApi } from "@/lib/coach";
import { exportLibrary } from "@/lib/tauri-library";
import type { MapsApi } from "@/lib/maps";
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

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <h1 className="text-3xl font-black">{m.settings_page_title()}</h1>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold text-stone-400">
          {m.settings_athlete_heading()}
        </h2>
        <Link
          to="/settings/profile"
          className="block rounded-3xl border border-white/10 bg-white/[0.035] p-5 transition-colors hover:bg-white/[0.07] focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
        >
          <h3 className="font-semibold">{m.settings_athlete_profile_link()}</h3>
          <p className="mt-1 text-sm leading-6 text-stone-400">
            {m.settings_athlete_profile_description()}
          </p>
        </Link>
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold text-stone-400">
          {m.settings_coach_heading()}
        </h2>
        {coachApi ? <CoachSettings api={coachApi} /> : null}
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold text-stone-400">
          {m.settings_maps_heading()}
        </h2>
        <MapPackManager api={mapsApi} pickPack={pickMapPack} />
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold text-stone-400">
          {m.settings_workspace_heading()}
        </h2>
        <div className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
          <p className="text-sm leading-6 text-stone-400">
            {m.settings_workspace_description()}
          </p>
          <p className="mt-2 text-sm leading-6 text-stone-300">
            {m.settings_workspace_privacy_note()}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void handleSnapshot("create")}
            >
              {m.settings_workspace_backup_button()}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void handleSnapshot("restore")}
            >
              {m.settings_workspace_restore_button()}
            </Button>
          </div>
          <p className="mt-4 text-sm text-stone-300">
            {m.settings_workspace_export_hint()}
          </p>
          <Button
            className="mt-2"
            variant="outline"
            disabled={busy}
            onClick={() => void handleSnapshot("export")}
          >
            {m.settings_workspace_export_button()}
          </Button>
          {workspaceStatus ? (
            <p className="text-sm break-words text-stone-500" role="status">
              {workspaceStatus}
            </p>
          ) : null}
          {workspaceError ? (
            <details className="mt-2 text-sm text-stone-500">
              <summary>{m.common_technical_details()}</summary>
              <pre className="whitespace-pre-wrap">{workspaceError}</pre>
            </details>
          ) : null}
        </div>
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
