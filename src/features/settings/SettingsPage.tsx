import { Link, useRouteContext } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { CoachApi } from "@/lib/coach";
import type { MapsApi } from "@/lib/maps";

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

  async function handleSnapshot(action: "create" | "restore") {
    try {
      const changed = await (action === "create"
        ? createSnapshot()
        : restoreSnapshot());
      if (!changed) {
        setWorkspaceStatus("Snapshot selection cancelled.");
        return;
      }
      setWorkspaceStatus(
        action === "create"
          ? "Portable snapshot created."
          : "Workspace restored.",
      );
      if (action === "restore") {
        await queryClient.invalidateQueries();
      }
    } catch (error) {
      setWorkspaceStatus(`Snapshot failed: ${String(error)}`);
    }
  }

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <h1 className="text-3xl font-black">Settings</h1>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold tracking-wide text-stone-400 uppercase">
          Athlete
        </h2>
        <Link
          to="/settings/profile"
          className="block rounded-3xl border border-white/10 bg-white/[0.035] p-5 transition-colors hover:bg-white/[0.07] focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
        >
          <h3 className="font-semibold">Athlete profile</h3>
          <p className="mt-1 text-sm leading-6 text-stone-400">
            Effective-dated heart-rate ranges, zones and the CTL seed.
          </p>
        </Link>
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold tracking-wide text-stone-400 uppercase">
          Coach
        </h2>
        {coachApi ? <CoachSettings api={coachApi} /> : null}
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold tracking-wide text-stone-400 uppercase">
          Offline maps
        </h2>
        <MapPackManager api={mapsApi} pickPack={pickMapPack} />
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold tracking-wide text-stone-400 uppercase">
          Workspace
        </h2>
        <div className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
          <p className="text-sm leading-6 text-stone-400">
            One validated portable file replaces the library and keeps your
            current coach sharing settings. Stop active coach requests before
            restoring.
          </p>
          <p className="mt-2 text-sm leading-6 text-stone-300">
            Backups are not encrypted and contain your private activity data.
            Store and share them securely.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              variant="outline"
              onClick={() => void handleSnapshot("create")}
            >
              Back up library
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleSnapshot("restore")}
            >
              Restore library
            </Button>
          </div>
          <p className="text-sm break-words text-stone-500" role="status">
            {workspaceStatus ??
              "Your activity workspace remains on this device."}
          </p>
        </div>
      </div>

      <div className="mt-8 space-y-3">
        <h2 className="text-sm font-semibold tracking-wide text-stone-400 uppercase">
          Developer probes
        </h2>
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" asChild>
            <Link to="/probes/chart">Chart probe</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/probes/map">Map probe</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/probes/coach">Coach probe</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
