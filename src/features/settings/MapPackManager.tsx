import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type {
  MapPackManifest,
  MapPackStatus,
  MapsApi,
  TerrainPackManifest,
} from "@/lib/maps";

const mapPackKey = ["map-pack"] as const;

type MapPackManagerProps = {
  api: MapsApi;
  pickPack: () => Promise<string | null>;
};

export function MapPackManager({ api, pickPack }: MapPackManagerProps) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: mapPackKey,
    queryFn: api.packStatus,
    networkMode: "always",
  });
  const [picking, setPicking] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [pickerError, setPickerError] = useState<string>();
  const install = useMutation({
    mutationFn: (path: string) => api.installPack(path),
    networkMode: "always",
    onSuccess: (pack) => {
      queryClient.setQueryData<MapPackStatus>(mapPackKey, (current) => ({
        pack,
        terrainPack: current?.terrainPack ?? null,
      }));
      void queryClient.invalidateQueries({ queryKey: ["activity-route"] });
      setPickerError(undefined);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.removePack(),
    networkMode: "always",
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: mapPackKey }),
        queryClient.invalidateQueries({ queryKey: ["activity-route"] }),
      ]);
      setConfirmingRemoval(false);
    },
  });

  async function choosePack() {
    setPicking(true);
    setPickerError(undefined);
    try {
      const path = await pickPack();
      if (path) {
        await install.mutateAsync(path);
      }
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : String(error));
    } finally {
      setPicking(false);
    }
  }

  if (status.isPending) {
    return <p role="status">Checking offline map…</p>;
  }
  if (status.isError) {
    return (
      <p role="alert" className="text-sm text-amber-200">
        Could not inspect the offline map: {String(status.error)}
      </p>
    );
  }

  const { pack, terrainPack } = status.data;
  const bundled = pack?.origin === "bundled";
  const credits = [pack, terrainPack].filter((entry) => entry !== null);
  return (
    <section
      aria-label="Offline map pack"
      className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">
            {bundled
              ? "Bundled Galicia map"
              : (pack?.name ?? "No offline map installed")}
          </h3>
          <p className="mt-1 max-w-xl text-sm leading-6 text-stone-400">
            {bundled
              ? "This validated Galicia map is included with this app and works without a network connection."
              : pack
                ? "One validated regional override supplies labels and geographic context without a network connection."
                : "Prepare the pinned Galicia pack on a workstation, transfer it to this device, then select it through the system document picker."}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={picking || install.isPending}
          onClick={() => void choosePack()}
        >
          {picking || install.isPending
            ? "Validating map…"
            : pack
              ? "Replace Galicia map pack"
              : "Add Galicia map pack"}
        </Button>
      </div>

      {pack ? <PackManifest pack={pack} /> : null}
      {terrainPack ? <TerrainManifest terrain={terrainPack} /> : null}
      {credits.length ? (
        <details className="mt-4 border-t border-white/10 pt-3 text-sm text-stone-300">
          <summary className="cursor-pointer font-semibold">
            Map credits
          </summary>
          <ul className="mt-2 space-y-2">
            {credits.map(({ id, rightsUrl, attribution }) => (
              <li key={id}>
                <a
                  className="underline decoration-stone-400 underline-offset-2"
                  href={rightsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {attribution}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {pack && !bundled ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {confirmingRemoval ? (
            <>
              <Button
                variant="outline"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                {remove.isPending ? "Removing…" : "Confirm remove offline map"}
              </Button>
              <Button
                variant="outline"
                disabled={remove.isPending}
                onClick={() => setConfirmingRemoval(false)}
              >
                Keep map
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              onClick={() => setConfirmingRemoval(true)}
            >
              Remove offline map
            </Button>
          )}
        </div>
      ) : null}

      {pickerError || install.isError || remove.isError ? (
        <p role="alert" className="mt-3 text-sm text-amber-200">
          Map pack unchanged:{" "}
          {pickerError ?? String(install.error ?? remove.error)}
        </p>
      ) : null}
    </section>
  );
}

function PackManifest({ pack }: { pack: MapPackManifest }) {
  return (
    <div className="mt-4">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <PackFact label="Storage">{formatBytes(pack.bytes)}</PackFact>
        <PackFact label="Zoom">
          Zoom {pack.minimumZoom}–{pack.maximumZoom}
        </PackFact>
        <PackFact label="Coverage">
          {formatCoordinate(pack.bounds[0])}, {formatCoordinate(pack.bounds[1])}{" "}
          to {formatCoordinate(pack.bounds[2])},{" "}
          {formatCoordinate(pack.bounds[3])}
        </PackFact>
        <PackFact label="Archive">
          PMTiles {pack.pmtilesSpecVersion} · {pack.tileType.toUpperCase()}
        </PackFact>
        <PackFact label="Data">Data {pack.sourceVersion}</PackFact>
        <PackFact label="Style">Style {pack.styleVersion}</PackFact>
        <PackFact label="Glyphs">Glyphs {pack.glyphsVersion}</PackFact>
        <PackFact label="Sprites">Sprites {pack.spritesVersion}</PackFact>
      </dl>
    </div>
  );
}

function TerrainManifest({ terrain }: { terrain: TerrainPackManifest }) {
  return (
    <div className="mt-5 border-t border-white/10 pt-4">
      <h4 className="font-semibold">Bundled Galicia 3D terrain</h4>
      <p className="mt-1 text-sm leading-6 text-stone-400">
        Official terrain is stored separately from the basemap and from recorded
        FIT altitude.
      </p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <PackFact label="Storage">{formatBytes(terrain.bytes)}</PackFact>
        <PackFact label="Zoom">
          Zoom {terrain.minimumZoom}–{terrain.maximumZoom}
        </PackFact>
        <PackFact label="Archive">
          PMTiles {terrain.pmtilesSpecVersion} ·{" "}
          {terrain.tileType.toUpperCase()} · {terrain.encoding}
        </PackFact>
        <PackFact label="Source">{terrain.sourceVersion}</PackFact>
      </dl>
    </div>
  );
}

function PackFact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-stone-500">{label}</dt>
      <dd className="break-words text-stone-200">{children}</dd>
    </div>
  );
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatCoordinate(value: number): string {
  return value.toFixed(2).replace("-", "−");
}
