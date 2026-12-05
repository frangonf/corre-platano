import { useRouteContext } from "@tanstack/react-router";

import { pickMapPack } from "@/lib/map-pack-picker";

import { SettingsPage } from "./SettingsPage";

export function SettingsScreen() {
  const { createSnapshot, maps, coachApi, restoreSnapshot } = useRouteContext({
    from: "/settings/",
  });

  return (
    <SettingsPage
      createSnapshot={createSnapshot}
      restoreSnapshot={restoreSnapshot}
      mapsApi={maps}
      coachApi={coachApi}
      pickMapPack={pickMapPack}
    />
  );
}
