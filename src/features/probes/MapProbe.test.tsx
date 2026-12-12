import { m } from "@/paraglide/messages.js";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: dialog.open }));

import { MapProbe, type MapFactory } from "./MapProbe";
import { pickPmtilesArchive } from "./tauri-pmtiles-picker";

describe("offline map probe", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses a document MIME filter for PMTiles on Android", async () => {
    vi.stubEnv("TAURI_ENV_PLATFORM", "android");
    dialog.open.mockResolvedValue("content://downloads/lugo.pmtiles");

    await expect(pickPmtilesArchive()).resolves.toBe(
      "content://downloads/lugo.pmtiles",
    );
    expect(dialog.open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      pickerMode: "document",
      filters: [
        {
          name: m.common_picker_map_pack(),
          extensions: ["application/octet-stream"],
        },
      ],
    });
  });

  it("keeps the PMTiles extension filter outside Android", async () => {
    vi.stubEnv("TAURI_ENV_PLATFORM", "linux");
    dialog.open.mockResolvedValue(null);

    await expect(pickPmtilesArchive()).resolves.toBeNull();
    expect(dialog.open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      pickerMode: "document",
      filters: [{ name: m.common_picker_map_pack(), extensions: ["pmtiles"] }],
    });
  });

  it("opens the bundled Lugo archive when the probe mounts", async () => {
    let selectedPath = "";
    const mapFactory: MapFactory = (_element, path, onReady) => {
      selectedPath = path;
      onReady();
      return { destroy: vi.fn() };
    };

    render(
      <MapProbe
        resolveBundledArchive={() =>
          Promise.resolve("/resources/maps/lugo-s0.pmtiles")
        }
        mapFactory={mapFactory}
      />,
    );

    expect(await screen.findByText(m.probe_map_ready())).toBeVisible();
    expect(selectedPath).toBe("/resources/maps/lugo-s0.pmtiles");
  });

  it("does not replace an external map when bundled-path resolution finishes late", async () => {
    let resolveBundledPath: ((path: string) => void) | undefined;
    const openedPaths: string[] = [];
    const mapFactory: MapFactory = (_element, path, onReady) => {
      openedPaths.push(path);
      onReady();
      return { destroy: vi.fn() };
    };

    render(
      <MapProbe
        pickArchive={() => Promise.resolve("content://downloads/other.pmtiles")}
        resolveBundledArchive={() =>
          new Promise<string>((resolve) => {
            resolveBundledPath = resolve;
          })
        }
        mapFactory={mapFactory}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: m.probe_map_choose() }));
    expect(await screen.findByText(m.probe_map_ready())).toBeVisible();
    act(() => resolveBundledPath?.("/resources/maps/lugo-s0.pmtiles"));
    await act(() => Promise.resolve());

    expect(openedPaths).toEqual(["content://downloads/other.pmtiles"]);
  });

  it("reports a map that never becomes ready instead of staying stuck", async () => {
    vi.useFakeTimers();
    render(
      <MapProbe
        resolveBundledArchive={() =>
          Promise.resolve("/resources/maps/lugo-s0.pmtiles")
        }
        mapFactory={() => ({ destroy: vi.fn() })}
      />,
    );

    await act(() => Promise.resolve());
    expect(screen.getByText(m.probe_map_bundled())).toBeVisible();

    await act(() => vi.advanceTimersByTimeAsync(20_000));

    expect(screen.getByText(m.probe_map_timeout())).toBeVisible();
  });

  it("ignores stale errors after replacing the bundled map", async () => {
    const callbacks: Array<{
      onReady: () => void;
      onError: (message: string) => void;
    }> = [];
    const mapFactory: MapFactory = (_element, _path, onReady, onError) => {
      callbacks.push({ onReady, onError });
      return { destroy: vi.fn() };
    };

    render(
      <MapProbe
        pickArchive={() => Promise.resolve("content://downloads/other.pmtiles")}
        resolveBundledArchive={() =>
          Promise.resolve("/resources/maps/lugo-s0.pmtiles")
        }
        mapFactory={mapFactory}
      />,
    );

    await waitFor(() => expect(callbacks).toHaveLength(1));
    act(() => callbacks[0]?.onReady());
    fireEvent.click(screen.getByRole("button", { name: m.probe_map_choose() }));
    await waitFor(() => expect(callbacks).toHaveLength(2));
    act(() => {
      callbacks[1]?.onReady();
      callbacks[0]?.onError("stale bundled-map failure");
    });

    expect(screen.getByText(m.probe_map_ready())).toBeVisible();
  });

  it("opens a selected PMTiles archive and can unload it", async () => {
    let selectedPath = "";
    let destroyed = false;
    const mapFactory: MapFactory = (_element, path, onReady) => {
      selectedPath = path;
      onReady();
      return {
        destroy: () => {
          destroyed = true;
        },
      };
    };

    render(
      <MapProbe
        pickArchive={() => Promise.resolve("content://downloads/lugo.pmtiles")}
        resolveBundledArchive={() => new Promise<string>(() => undefined)}
        mapFactory={mapFactory}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: m.probe_map_choose() }));

    expect(await screen.findByText(m.probe_map_ready())).toBeVisible();
    expect(selectedPath).toBe("content://downloads/lugo.pmtiles");

    fireEvent.click(
      screen.getByRole("button", { name: m.probe_map_unload_label() }),
    );
    await waitFor(() => expect(destroyed).toBe(true));
  });
});
