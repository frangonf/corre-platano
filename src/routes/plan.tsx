import { createFileRoute } from "@tanstack/react-router";

import { PlannerScreen } from "@/features/planner/PlannerScreen";

export const Route = createFileRoute("/plan")({
  component: PlannerScreen,
});
