import { z } from "zod";
import { createFileRoute } from "@tanstack/react-router";

import { SettingsScreen } from "@/features/settings/SettingsScreen";

export const Route = createFileRoute("/settings/")({
  validateSearch: z.object({
    section: z.enum(["coach", "maps", "data"]).optional(),
  }),
  component: SettingsScreen,
});
