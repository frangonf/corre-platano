import { formatDecimal } from "@/lib/locale";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type {
  MapPackManifest,
  MapPackStatus,
  MapsApi,
  TerrainPackManifest,
} from "@/lib/maps";
import { m } from "@/paraglide/messages.js";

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
      setPickerError(String(error));
    } finally {
      setPicking(false);
    }
  }

  if (status.isPending) {
    return <p role="status">{m.settings_map_status_loading()}</p>;
  }
  if (status.isError) {
    return (
      <div role="alert" className="text-sm text-amber-200">
        <p>{m.common_error_generic()}</p>
        <details>
          <summary>{m.common_technical_details()}</summary>
          <pre className="whitespace-pre-wrap">{String(status.error)}</pre>
        </details>
      </div>
    );
  }

  const { pack, terrainPack } = status.data;
  const bundled = pack?.origin === "bundled";
  const credits = [pack, terrainPack].filter((entry) => entry !== null);
  const failureDetail = pickerError
    ? pickerError
    : install.isError
      ? String(install.error)
      : remove.isError
        ? String(remove.error)
        : undefined;
  return (
    <section
      aria-label={m.settings_map_label()}
      className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">
            {bundled
              ? m.settings_map_bundled_title()
              : (pack?.name ?? m.settings_map_missing_title())}
          </h3>
          <p className="mt-1 max-w-xl text-sm leading-6 text-stone-400">
            {bundled
              ? m.settings_map_bundled_description()
              : pack
                ? m.settings_map_installed_description()
                : m.settings_map_missing_description()}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={picking || install.isPending}
          onClick={() => void choosePack()}
        >
          {picking || install.isPending
            ? m.settings_map_install_progress()
            : pack
              ? m.settings_map_install_replace_button()
              : m.settings_map_install_add_button()}
        </Button>
      </div>

      {pack ? <PackManifest pack={pack} /> : null}
      {terrainPack ? <TerrainManifest terrain={terrainPack} /> : null}
      {credits.length ? (
        <details className="mt-4 border-t border-white/10 pt-3 text-sm text-stone-300">
          <summary className="cursor-pointer font-semibold">
            {m.settings_map_credits_title()}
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
                {remove.isPending
                  ? m.settings_map_remove_progress()
                  : m.settings_map_remove_confirm()}
              </Button>
              <Button
                variant="outline"
                disabled={remove.isPending}
                onClick={() => setConfirmingRemoval(false)}
              >
                {m.settings_map_remove_cancel()}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              onClick={() => setConfirmingRemoval(true)}
            >
              {m.settings_map_remove_button()}
            </Button>
          )}
        </div>
      ) : null}

      {failureDetail ? (
        <div role="alert" className="mt-3 text-sm text-amber-200">
          <p>{m.common_error_generic()}</p>
          <details>
            <summary>{m.common_technical_details()}</summary>
            <pre className="whitespace-pre-wrap">{failureDetail}</pre>
          </details>
        </div>
      ) : null}
    </section>
  );
}

function PackManifest({ pack }: { pack: MapPackManifest }) {
  return (
    <div className="mt-4">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <PackFact label={m.settings_map_fact_storage()}>
          {m.settings_map_size_value({
            value: formatDecimal(pack.bytes / (1024 * 1024), 1),
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_zoom()}>
          {m.settings_map_zoom_value({
            min: pack.minimumZoom,
            max: pack.maximumZoom,
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_coverage()}>
          {m.settings_map_coverage_value({
            west: formatCoordinate(pack.bounds[0]),
            south: formatCoordinate(pack.bounds[1]),
            east: formatCoordinate(pack.bounds[2]),
            north: formatCoordinate(pack.bounds[3]),
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_format()}>
          {m.settings_map_format_value({
            spec: pack.pmtilesSpecVersion,
            type: pack.tileType.toUpperCase(),
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_data()}>
          {m.settings_map_data_value({ version: pack.sourceVersion })}
        </PackFact>
        <PackFact label={m.settings_map_fact_style()}>
          {m.settings_map_style_value({ version: pack.styleVersion })}
        </PackFact>
        <PackFact label={m.settings_map_fact_glyphs()}>
          {m.settings_map_glyphs_value({ version: pack.glyphsVersion })}
        </PackFact>
        <PackFact label={m.settings_map_fact_sprites()}>
          {m.settings_map_sprites_value({ version: pack.spritesVersion })}
        </PackFact>
      </dl>
    </div>
  );
}

function TerrainManifest({ terrain }: { terrain: TerrainPackManifest }) {
  return (
    <div className="mt-5 border-t border-white/10 pt-4">
      <h4 className="font-semibold">{m.settings_map_terrain_title()}</h4>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <PackFact label={m.settings_map_fact_storage()}>
          {m.settings_map_size_value({
            value: formatDecimal(terrain.bytes / (1024 * 1024), 1),
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_zoom()}>
          {m.settings_map_zoom_value({
            min: terrain.minimumZoom,
            max: terrain.maximumZoom,
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_format()}>
          {m.settings_map_terrain_format_value({
            spec: terrain.pmtilesSpecVersion,
            type: terrain.tileType.toUpperCase(),
            encoding: terrain.encoding,
          })}
        </PackFact>
        <PackFact label={m.settings_map_fact_source()}>
          {terrain.sourceVersion}
        </PackFact>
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

function formatCoordinate(value: number): string {
  return formatDecimal(value, 2).replace("-", "−");
}
