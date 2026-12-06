import { useCallback, useEffect, useMemo } from "react";

import {
  useNavigate,
  useParams,
  useRouteContext,
  useRouter,
  useSearch,
} from "@tanstack/react-router";

import {
  ActivityDetailPage,
  type ActivityDetailViewState,
} from "@/features/activities/ActivityDetailPage";
import {
  chartChannelsFromSearch,
  chartChannelsToSearch,
  chartRangeFromSearch,
} from "@/features/activities/activity-view";
import { WorkspaceBackLink } from "@/features/layout/WorkspaceLayout";
import { m } from "@/paraglide/messages.js";

export function ActivityDetailScreen() {
  const { library, maps, metrics } = useRouteContext({
    from: "/activities/$activityId",
  });
  const { activityId } = useParams({ from: "/activities/$activityId" });
  const search = useSearch({ from: "/activities/$activityId" });
  const navigate = useNavigate({ from: "/activities/$activityId" });
  const router = useRouter();
  const view = useMemo<ActivityDetailViewState>(
    () => ({
      channels: chartChannelsFromSearch(search.channels),
      lapOrdinal: search.lap,
      selectedRange: chartRangeFromSearch(search),
    }),
    [search],
  );
  const onFlyoverOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        router.history.back();
        return;
      }
      void navigate({
        replace: false,
        resetScroll: false,
        search: (current) => ({ ...current, flyover: true }),
      });
    },
    [navigate, router.history],
  );
  useEffect(() => {
    if (search.flyover !== true) return;
    const handleAndroidBack = (event: Event) => {
      event.preventDefault();
      router.history.back();
    };
    window.addEventListener("corre-platano:android-back", handleAndroidBack);
    return () =>
      window.removeEventListener(
        "corre-platano:android-back",
        handleAndroidBack,
      );
  }, [router.history, search.flyover]);

  const onViewChange = useCallback(
    (change: Partial<ActivityDetailViewState>) => {
      void navigate({
        replace: true,
        resetScroll: false,
        search: (current) => ({
          ...current,
          ...(change.channels
            ? { channels: chartChannelsToSearch(change.channels) }
            : {}),
          ...(change.lapOrdinal === undefined && "lapOrdinal" in change
            ? { lap: undefined }
            : change.lapOrdinal !== undefined
              ? { lap: change.lapOrdinal }
              : {}),
          ...(change.selectedRange === undefined && "selectedRange" in change
            ? { segmentStart: undefined, segmentEnd: undefined }
            : change.selectedRange
              ? {
                  segmentStart: change.selectedRange.startElapsedSeconds,
                  segmentEnd: change.selectedRange.endElapsedSeconds,
                }
              : {}),
        }),
      });
    },
    [navigate],
  );

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <WorkspaceBackLink to="/activities">
        {m.activities_back_link()}
      </WorkspaceBackLink>
      <div className="mt-6">
        <ActivityDetailPage
          api={library}
          activityId={activityId}
          metricsApi={metrics}
          mapsApi={maps}
          view={view}
          onViewChange={onViewChange}
          flyoverOpen={search.flyover === true}
          onFlyoverOpenChange={onFlyoverOpenChange}
        />
      </div>
    </section>
  );
}
