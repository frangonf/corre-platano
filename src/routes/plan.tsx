import { z } from "zod";
import { createFileRoute } from "@tanstack/react-router";

import { PlannerScreen } from "@/features/planner/PlannerScreen";

export const Route = createFileRoute("/plan")({
  validateSearch: z.object({
    planId: z.string().optional(),
    day: z.iso
      .date()
      .refine((day) => !day.startsWith("0000"))
      .optional(),
    tab: z.enum(["calendar", "progress"]).optional(),
  }),
  component: PlannerScreen,
});
