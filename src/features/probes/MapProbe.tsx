import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { mountOfflineMap } from "./maplibre-probe";
import { resolveBundledLugoArchive } from "./tauri-bundled-map";
import { pickPmtilesArchive } from "./tauri-pmtiles-picker";

export type MapHandle = {
  destroy: () => void;
};

export type MapFactory = (
  element: HTMLElement,
  archivePath: string,
  onReady: () => void,
  onError: (message: string) => void,
) => MapHandle;

type MapProbeProps = {
  pickArchive?: () => Promise<string | null>;
  resolveBundledArchive?: () => Promise<string>;
  mapFactory?: MapFactory;
};

export function MapProbe({
  pickArchive = pickPmtilesArchive,
  resolveBundledArchive = resolveBundledLugoArchive,
  mapFactory = mountOfflineMap,
}: MapProbeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapHandle | undefined>(undefined);
  const mapGenerationRef = useRef(0);
  const mapLoadTimeoutRef = useRef<number | undefined>(undefined);
  const [status, setStatus] = useState("No map loaded");
  const [loading, setLoading] = useState(false);

  const openArchive = useCallback(
    (path: string, openingStatus: string) => {
      const element = containerRef.current;
      if (!element) throw new Error("Offline map container is unavailable");
      const generation = ++mapGenerationRef.current;
      if (mapLoadTimeoutRef.current !== undefined) {
        window.clearTimeout(mapLoadTimeoutRef.current);
      }
      mapRef.current?.destroy();
      mapRef.current = undefined;
      setStatus(openingStatus);

      const settle = (nextStatus: string) => {
        if (generation !== mapGenerationRef.current) return;
        if (mapLoadTimeoutRef.current !== undefined) {
          window.clearTimeout(mapLoadTimeoutRef.current);
          mapLoadTimeoutRef.current = undefined;
        }
        setStatus(nextStatus);
      };
      mapLoadTimeoutRef.current = window.setTimeout(() => {
        if (generation !== mapGenerationRef.current) return;
        mapGenerationRef.current += 1;
        mapRef.current?.destroy();
        mapRef.current = undefined;
        mapLoadTimeoutRef.current = undefined;
        setStatus("Map failed: local map did not become ready in 20 s");
      }, 20_000);

      try {
        mapRef.current = mapFactory(
          element,
          path,
          () => settle("Offline map ready"),
          (message) => settle(`Map failed: ${message}`),
        );
      } catch (error) {
        window.clearTimeout(mapLoadTimeoutRef.current);
        mapLoadTimeoutRef.current = undefined;
        throw error;
      }
    },
    [mapFactory],
  );

  useEffect(
    () => () => {
      mapGenerationRef.current += 1;
      if (mapLoadTimeoutRef.current !== undefined) {
        window.clearTimeout(mapLoadTimeoutRef.current);
      }
      mapRef.current?.destroy();
    },
    [],
  );

  useEffect(() => {
    let active = true;
    const initialGeneration = mapGenerationRef.current;

    void resolveBundledArchive()
      .then((path) => {
        if (
          !active ||
          initialGeneration !== mapGenerationRef.current ||
          !containerRef.current
        )
          return;
        openArchive(path, "Opening bundled Lugo map…");
      })
      .catch((error: unknown) => {
        if (active) {
          setStatus(
            `Map failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      });

    return () => {
      active = false;
    };
  }, [openArchive, resolveBundledArchive]);

  function unload() {
    mapGenerationRef.current += 1;
    if (mapLoadTimeoutRef.current !== undefined) {
      window.clearTimeout(mapLoadTimeoutRef.current);
      mapLoadTimeoutRef.current = undefined;
    }
    mapRef.current?.destroy();
    mapRef.current = undefined;
    setStatus("No map loaded");
  }

  async function chooseArchive() {
    setLoading(true);
    try {
      const path = await pickArchive();
      if (!path || !containerRef.current) return;

      openArchive(path, "Opening local PMTiles…");
    } catch (error) {
      setStatus(
        `Map failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <p className="text-xs font-semibold tracking-[0.14em] text-emerald-200 uppercase">
        S0 offline check
      </p>
      <h2 className="mt-1 text-xl font-bold">Lugo PMTiles probe</h2>
      <p className="mt-1 text-sm leading-6 text-stone-400">
        The bundled Lugo map opens automatically. Choose another PMTiles pack to
        review document loading, then test airplane mode, gestures, and
        relaunch.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button
          disabled={loading}
          onClick={() => void chooseArchive()}
          aria-label="Choose Lugo PMTiles pack"
        >
          {loading ? "Opening map…" : "Review another pack"}
        </Button>
        <Button variant="outline" onClick={unload} aria-label="Unload map">
          Unload
        </Button>
      </div>
      <p className="mt-3 text-sm text-stone-300" role="status">
        {status}
      </p>
      <div
        ref={containerRef}
        className="mt-4 h-[55vh] min-h-80 overflow-hidden rounded-2xl bg-stone-900"
        aria-label="Offline Lugo map"
      />
      <p className="mt-3 text-xs text-stone-500">
        <a
          className="underline underline-offset-2"
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap contributors · Protomaps
        </a>
      </p>
    </section>
  );
}
