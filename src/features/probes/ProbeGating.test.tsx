import { Navigate } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChartProbeScreen } from "@/features/probes/ChartProbeScreen";
import { ProbeScreen } from "@/features/probes/ProbeScreen";
import { Route as chartRoute } from "@/routes/probes.chart";
import { Route as coachRoute } from "@/routes/probes.coach";
import { Route as mapRoute } from "@/routes/probes.map";

type Element = { type: unknown };
type LazyComponent = ((props: object) => Element) & {
  preload?: () => Promise<unknown>;
};

// The route tree wraps `component` in TanStack's lazy loader. After one
// preload the wrapper's element `type` is the raw route component, which only
// builds elements and can run outside React.
async function screenFor(route: unknown): Promise<Element> {
  const lazy = (route as { options: { component: LazyComponent } }).options
    .component;
  if (lazy.preload) {
    await lazy.preload();
  }
  return (lazy({}).type as () => Element)();
}

const routes = [chartRoute, coachRoute, mapRoute];

describe("probe route gating", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redirects out of the probes in shipped and secret-free builds", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_ENABLE_PROBES", undefined);
    for (const route of routes) {
      expect((await screenFor(route)).type).toBe(Navigate);
    }
    vi.stubEnv("VITE_ENABLE_PROBES", "0");
    for (const route of routes) {
      expect((await screenFor(route)).type).toBe(Navigate);
    }
  });

  it("renders the probes in development and probe builds", async () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_ENABLE_PROBES", undefined);
    expect((await screenFor(coachRoute)).type).toBe(ProbeScreen);

    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_ENABLE_PROBES", "1");
    expect((await screenFor(coachRoute)).type).toBe(ProbeScreen);
    expect((await screenFor(mapRoute)).type).toBe(ProbeScreen);
    expect((await screenFor(chartRoute)).type).toBe(ChartProbeScreen);
  });
});
