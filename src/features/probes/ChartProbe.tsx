import { useQuery } from "@tanstack/react-query";

import type { ActivityLibraryApi } from "@/lib/activity-library";
import type {
  ActivityChartData,
  ActivityChartFactory,
  MetricsApi,
} from "@/lib/tauri-metrics";

import { ActivityChart } from "../activities/ActivityChart";

export type ChartFactory = ActivityChartFactory;

type ChartProbeProps = {
  api?: ActivityLibraryApi;
  metricsApi?: Pick<MetricsApi, "activityChartData">;
  data?: ActivityChartData;
  chartFactory?: ActivityChartFactory | undefined;
};

/**
 * Keep the old probe route useful without manufacturing a second chart data
 * model. Production routes provide the native APIs; tests may inject a real
 * ActivityChartData fixture and a chart factory.
 */
export function ChartProbe({
  api,
  metricsApi,
  data,
  chartFactory,
}: ChartProbeProps) {
  if (data) {
    return <ActivityChart data={data} chartFactory={chartFactory} />;
  }
  return (
    <ProductionChartData
      api={api}
      metricsApi={metricsApi}
      chartFactory={chartFactory}
    />
  );
}

function ProductionChartData({
  api,
  metricsApi,
  chartFactory,
}: {
  api?: ActivityLibraryApi | undefined;
  metricsApi?: Pick<MetricsApi, "activityChartData"> | undefined;
  chartFactory?: ActivityChartFactory | undefined;
}) {
  const activities = useQuery({
    queryKey: ["chart-probe-activities"],
    queryFn: () => api?.listActivities() ?? Promise.resolve([]),
    enabled: api !== undefined,
    networkMode: "always",
  });
  const activityId = activities.data?.[0]?.id;
  const chart = useQuery({
    queryKey: ["chart-probe", activityId],
    queryFn: () => metricsApi?.activityChartData(activityId ?? "", 2_400),
    enabled: activityId !== undefined && metricsApi !== undefined,
    networkMode: "always",
  });

  if (api === undefined || metricsApi === undefined) {
    return (
      <p className="text-sm text-stone-400">
        The production chart probe needs the native activity APIs.
      </p>
    );
  }
  if (activities.isPending) {
    return (
      <p role="status" className="text-sm text-stone-400">
        Loading an imported activity chart…
      </p>
    );
  }
  if (activityId === undefined) {
    return (
      <p className="text-sm text-stone-400">
        Import an activity before opening the production chart probe.
      </p>
    );
  }
  if (chart.isPending) {
    return (
      <p role="status" className="text-sm text-stone-400">
        Loading the production chart…
      </p>
    );
  }
  if (chart.isError || chart.data === null || chart.data === undefined) {
    return (
      <p role="alert" className="text-sm text-amber-200">
        Production chart data is unavailable for this activity.
      </p>
    );
  }
  return <ActivityChart data={chart.data} chartFactory={chartFactory} />;
}
