import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));

import { tauriTracking } from "./tauri-tracking";

describe("typed Tauri tracking boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tauri.invoke.mockResolvedValue({});
  });

  it("keeps tracking reads and mutations behind typed native commands", async () => {
    await tauriTracking.dashboard("2024-04-12");
    await tauriTracking.createGoal({
      sport: "running",
      cadence: "weekly",
      measure: "distance",
      target: 20_000,
      effectiveDate: "2024-04-12",
    });
    await tauriTracking.createShoe({
      name: "Daily banana",
      reminderDistanceM: 500_000,
    });
    await tauriTracking.setDefaultShoe("shoe-1");
    await tauriTracking.assignActivityShoe("activity-1", "shoe-1");
    await tauriTracking.removeActivity("activity-1");

    expect(tauri.invoke.mock.calls).toEqual([
      ["tracking_dashboard", { onDate: "2024-04-12" }],
      [
        "create_goal",
        {
          input: {
            sport: "running",
            cadence: "weekly",
            measure: "distance",
            target: 20_000,
            effectiveDate: "2024-04-12",
          },
        },
      ],
      [
        "create_shoe",
        { input: { name: "Daily banana", reminderDistanceM: 500_000 } },
      ],
      ["set_default_shoe", { shoeId: "shoe-1" }],
      ["assign_activity_shoe", { activityId: "activity-1", shoeId: "shoe-1" }],
      ["remove_activity", { activityId: "activity-1" }],
    ]);
  });
});
