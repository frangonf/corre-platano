import { queryOptions } from "@tanstack/react-query";

import type { ActivityLibraryApi } from "@/lib/activity-library";

export const activityKeys = {
  all: ["activities"] as const,
  list: ["activities", "list"] as const,
  detail: (id: string) => ["activities", "detail", id] as const,
};

export function activitiesListOptions(api: ActivityLibraryApi) {
  return queryOptions({
    queryKey: activityKeys.list,
    queryFn: () => api.listActivities(),
  });
}

export function activityDetailOptions(
  api: ActivityLibraryApi,
  activityId: string,
) {
  return queryOptions({
    queryKey: activityKeys.detail(activityId),
    queryFn: () => api.activityDetail(activityId),
  });
}
