import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { ActivitiesScreen } from "@/features/activities/ActivitiesScreen";
import { activitiesListOptions } from "@/features/activities/queries";

const activitiesSearchSchema = z.object({
  sport: z.enum(["all", "running", "walking"]).default("all"),
  importJob: z.coerce.number().int().positive().optional(),
});

export const Route = createFileRoute("/activities/")({
  validateSearch: activitiesSearchSchema,
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(activitiesListOptions(context.library)),
  pendingComponent: () => <p role="status">Loading activities…</p>,
  errorComponent: ({ error }) => (
    <section role="alert">
      <h1>Activities</h1>
      <h2>Could not load activities</h2>
      <p className="break-words text-stone-400">{String(error)}</p>
    </section>
  ),
  component: ActivitiesScreen,
});
