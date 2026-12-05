import { useQuery } from "@tanstack/react-query";
import { useLoaderData, useRouteContext } from "@tanstack/react-router";

import { localDateOffset } from "@/lib/date";
import { TrackingPage } from "./TrackingPage";

export function TrackingScreen() {
  const initialActivities = useLoaderData({ from: "/tracking" });
  const { library, tracking } = useRouteContext({ from: "/tracking" });
  const activities = useQuery({
    queryKey: ["activities"],
    queryFn: library.listActivities,
    initialData: initialActivities,
    networkMode: "always",
  });
  return (
    <TrackingPage
      api={tracking}
      activities={activities.data}
      onDate={localDateOffset(0)}
    />
  );
}
