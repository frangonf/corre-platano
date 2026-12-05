import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));

import { tauriPlanner } from "./tauri-planner";

const simplePlan = {
  localDate: "2026-09-21",
  sport: "running",
  title: "Easy run",
  targetRpe: 3,
  blocks: [
    {
      steps: [
        {
          role: "work" as const,
          targetKind: "duration" as const,
          targetValue: 2_700,
        },
      ],
    },
  ],
};

describe("typed Tauri planner boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tauri.invoke.mockResolvedValue({});
  });

  it("keeps planner reads and mutations behind native commands", async () => {
    await tauriPlanner.calendar("2026-09-21", "2026-09-27");
    await tauriPlanner.createPlan(simplePlan, 4, "create-1");
    await tauriPlanner.copyPlan("plan-1", "2026-09-28", undefined, 5, "copy-1");
    await tauriPlanner.linkActual("plan-1", "activity-1", 1, 6, "link-1");
    await tauriPlanner.undo("link-1", 7, "undo-1");

    expect(tauri.invoke.mock.calls).toEqual([
      [
        "planner_calendar",
        { rangeStart: "2026-09-21", rangeEnd: "2026-09-27" },
      ],
      [
        "create_plan",
        {
          input: simplePlan,
          expectedCalendarRevision: 4,
          idempotencyKey: "create-1",
        },
      ],
      [
        "copy_plan",
        {
          sourcePlanId: "plan-1",
          localDate: "2026-09-28",
          localTime: undefined,
          expectedCalendarRevision: 5,
          idempotencyKey: "copy-1",
        },
      ],
      [
        "link_plan_actual",
        {
          planId: "plan-1",
          activityId: "activity-1",
          expectedPlanRevision: 1,
          expectedCalendarRevision: 6,
          idempotencyKey: "link-1",
        },
      ],
      [
        "undo_planner_mutation",
        {
          targetIdempotencyKey: "link-1",
          expectedCalendarRevision: 7,
          idempotencyKey: "undo-1",
        },
      ],
    ]);
  });
});
