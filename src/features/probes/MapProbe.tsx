import { m } from "@/paraglide/messages.js";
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
  const [status, setStatus] = useState<string>(m.probe_map_empty());
  const [loading, setLoading] = useState(false);

  const openArchive = useCallback(
    (path: string, openingStatus: string) => {
      const element = containerRef.current;
      if (!element) throw new Error(m.probe_map_missing());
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
        setStatus(m.probe_map_timeout());
      }, 20_000);

      try {
        mapRef.current = mapFactory(
          element,
          path,
          () => settle(m.probe_map_ready()),
          (message) => settle(m.probe_map_failed({ detail: message })),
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
        openArchive(path, m.probe_map_bundled());
      })
      .catch((error: unknown) => {
        if (active) {
          setStatus(
            m.probe_map_failed({
              detail: error instanceof Error ? error.message : String(error),
            }),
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
    setStatus(m.probe_map_empty());
  }

  async function chooseArchive() {
    setLoading(true);
    try {
      const path = await pickArchive();
      if (!path || !containerRef.current) return;

      openArchive(path, m.probe_map_local());
    } catch (error) {
      setStatus(
        m.probe_map_failed({
          detail: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5">
      <p className="text-xs font-semibold tracking-[0.14em] text-emerald-200 uppercase">
        {m.probe_map_check()}
      </p>
      <h2 className="mt-1 text-xl font-bold">{m.probe_map_title()}</h2>
      <p className="mt-1 text-sm leading-6 text-stone-400">
        {m.probe_map_description()}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button
          disabled={loading}
          onClick={() => void chooseArchive()}
          aria-label={m.probe_map_choose()}
        >
          {loading ? m.probe_map_opening() : m.probe_map_review()}
        </Button>
        <Button
          variant="outline"
          onClick={unload}
          aria-label={m.probe_map_unload_label()}
        >
          {m.probe_map_unload()}
        </Button>
      </div>
      <p className="mt-3 text-sm text-stone-300" role="status">
        {status}
      </p>
      <div
        ref={containerRef}
        className="mt-4 h-[55vh] min-h-80 overflow-hidden rounded-2xl bg-stone-900"
        aria-label={m.probe_map_label()}
      />
      <p className="mt-3 text-xs text-stone-500">
        <a
          className="underline underline-offset-2"
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          {m.map_attribution()}
        </a>
      </p>
    </section>
  );
}
