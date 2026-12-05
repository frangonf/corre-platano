import { z } from "zod";

import type { ChartChannel, ChartTimeRange } from "@/lib/tauri-metrics";

const chartChannelNames = [
  "pace",
  "heart_rate",
  "elevation",
  "cadence",
  "stride_length",
] as const satisfies readonly ChartChannel[];

const chartChannelSet = new Set<string>(chartChannelNames);

export const activityDetailSearchSchema = z
  .object({
    channels: z
      .string()
      .regex(
        /^(pace|heart_rate|elevation|cadence|stride_length)(,(pace|heart_rate|elevation|cadence|stride_length))*$/,
        "channels must contain one or more supported chart channels",
      )
      .optional(),
    lap: z.coerce.number().int().min(0).optional(),
    segmentStart: z.coerce.number().finite().min(0).optional(),
    segmentEnd: z.coerce.number().finite().min(0).optional(),
    flyover: z.boolean().optional(),
  })
  .superRefine((search, context) => {
    if (
      (search.segmentStart === undefined) !==
      (search.segmentEnd === undefined)
    ) {
      context.addIssue({
        code: "custom",
        path: ["segmentStart"],
        message: "segmentStart and segmentEnd must be provided together",
      });
    } else if (
      search.segmentStart !== undefined &&
      search.segmentEnd !== undefined &&
      search.segmentEnd <= search.segmentStart
    ) {
      context.addIssue({
        code: "custom",
        path: ["segmentEnd"],
        message: "segmentEnd must be greater than segmentStart",
      });
    }
  });

export type ActivityDetailSearch = z.infer<typeof activityDetailSearchSchema>;

export function chartChannelsFromSearch(
  value: string | undefined,
): ChartChannel[] {
  return Array.from(
    new Set(
      (value ?? "pace,heart_rate")
        .split(",")
        .filter((channel): channel is ChartChannel =>
          chartChannelSet.has(channel),
        ),
    ),
  );
}

export function chartRangeFromSearch(
  search: ActivityDetailSearch,
): ChartTimeRange | undefined {
  if (search.segmentStart === undefined || search.segmentEnd === undefined) {
    return undefined;
  }
  return {
    startElapsedSeconds: search.segmentStart,
    endElapsedSeconds: search.segmentEnd,
  };
}

export function chartChannelsToSearch(channels: ChartChannel[]): string {
  return Array.from(new Set(channels)).join(",") || "pace,heart_rate";
}
