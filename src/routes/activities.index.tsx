import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { ActivitiesScreen } from "@/features/activities/ActivitiesScreen";
import { activitiesListOptions } from "@/features/activities/queries";
import { m } from "@/paraglide/messages.js";

const activitiesSearchSchema = z.object({
  sport: z.enum(["all", "running", "walking"]).default("all"),
  importJob: z.coerce.number().int().positive().optional(),
});

export const Route = createFileRoute("/activities/")({
  validateSearch: activitiesSearchSchema,
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(activitiesListOptions(context.library)),
  pendingComponent: () => <p role="status">{m.activities_list_loading()}</p>,
  errorComponent: ({ error }) => (
    <section role="alert">
      <h1>{m.activities_page_title()}</h1>
      <h2>{m.activities_list_load_error()}</h2>
      <details>
        <summary>{m.common_technical_details()}</summary>
        <pre className="break-words whitespace-pre-wrap">{String(error)}</pre>
      </details>
    </section>
  ),
  component: ActivitiesScreen,
});
