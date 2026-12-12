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
  const { library, maps, metrics, planner } = useRouteContext({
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
    <section className="workspace-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <WorkspaceBackLink to="/activities">
          {m.activities_back_link()}
        </WorkspaceBackLink>
        <button
          className="min-h-11 text-sm font-bold text-yellow-300"
          onClick={() =>
            void navigate({ to: "/coach", search: { activity: activityId } })
          }
        >
          {m.ux_ask_activity()}
        </button>
      </div>
      <div className="mt-6">
        <ActivityDetailPage
          api={library}
          planner={planner}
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
