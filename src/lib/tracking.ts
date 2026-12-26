import { m } from "@/paraglide/messages.js";
import type { ActivityListItem } from "./activity-library";

export type GoalCadence = "weekly" | "monthly" | "annual";
export type GoalMeasure = "distance" | "duration";

export type NewGoal = {
  sport: string;
  cadence: GoalCadence;
  measure: GoalMeasure;
  target: number;
  effectiveDate: string;
};

export type GoalDefinition = NewGoal & {
  id: string;
  rowRevision: number;
};

export type GoalPeriodProgress = {
  periodStart: string;
  periodEnd: string;
  value: number;
  target: number;
  measuredActivityCount: number;
  missingActivityCount: number;
};

export type GoalProgress = GoalPeriodProgress & {
  goal: GoalDefinition;
  sport: string;
  methodVersion: string;
  definition: string;
  history: GoalPeriodProgress[];
};

export type NewShoe = {
  name: string;
  brand?: string;
  model?: string;
  notes?: string;
  reminderDistanceM?: number;
};

export type Shoe = NewShoe & {
  id: string;
  archived: boolean;
  rowRevision: number;
};

export type ShoeUsage = {
  shoe: Shoe;
  distanceM: number;
  methodVersion: string;
  definition: string;
  activityCount: number;
  isDefault: boolean;
  reminderReached: boolean;
};

export type Achievement = {
  key: string;
  kind: "sourceLap" | "durationEffort" | "rollingDistance";
  label: string;
  /** Metres for lap and rolling records, seconds for duration efforts. */
  target: number;
  activityId: string;
  localDate: string;
  sport: string;
  value: number;
  unit: string;
  origin: "recorded" | "calculated" | "estimated";
  methodVersion: string;
  definition: string;
};

export type ActivityComparisonDelta = {
  activityId: string;
  distanceM: number | null;
  timerSeconds: number | null;
  paceSecondsPerKm: number | null;
  distanceDeltaM: number | null;
  timerDeltaSeconds: number | null;
  paceDeltaSecondsPerKm: number | null;
};

export type SavedComparison = {
  phoneGpsIds?: string[];
  id: string;
  name: string;
  activities: ActivityListItem[];
  deltas: ActivityComparisonDelta[];
};

export type RouteGroup = {
  id: string;
  name: string;
  activities: ActivityListItem[];
};

export type TrackingDashboard = {
  hasPhoneDistance?: boolean;
  goalProgress: GoalProgress[];
  shoes: ShoeUsage[];
  removedActivities: ActivityListItem[];
  savedComparisons: SavedComparison[];
  routeGroups: RouteGroup[];
  achievements: Achievement[];
  activityShoeIds: Record<string, string>;
};

export type TrackingApi = {
  dashboard: (onDate: string) => Promise<TrackingDashboard>;
  createGoal: (input: NewGoal) => Promise<GoalDefinition>;
  reviseGoal: (input: {
    id: string;
    expectedRowRevision: number;
    effectiveDate: string;
    target: number;
  }) => Promise<GoalDefinition>;
  archiveGoal: (id: string, expectedRowRevision: number) => Promise<number>;
  createShoe: (input: NewShoe) => Promise<Shoe>;
  archiveShoe: (id: string, expectedRowRevision: number) => Promise<number>;
  setDefaultShoe: (shoeId?: string) => Promise<number>;
  assignActivityShoe: (activityId: string, shoeId?: string) => Promise<number>;
  createSavedComparison: (input: {
    name: string;
    activityIds: string[];
  }) => Promise<SavedComparison>;
  createRouteGroup: (input: {
    name: string;
    activityIds: string[];
  }) => Promise<RouteGroup>;
  removeActivity: (activityId: string) => Promise<number>;
  restoreActivity: (activityId: string) => Promise<number>;
};

export function achievementLabel({
  kind,
  target,
}: Pick<Achievement, "kind" | "target">): string {
  if (kind === "durationEffort") {
    const duration =
      target % 60 === 0
        ? m.common_minutes({ value: target / 60 })
        : m.common_seconds({ value: target });
    return m.tracking_achievement_duration({ duration });
  }
  const distance =
    target === 1609.344
      ? m.tracking_distance_mile()
      : target < 1000
        ? m.common_metres({ value: target })
        : m.common_distance_km({ value: target / 1000 });
  return kind === "sourceLap"
    ? m.tracking_achievement_lap({ distance })
    : m.tracking_achievement_rolling({ distance });
}
