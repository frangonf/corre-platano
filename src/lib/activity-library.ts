export type ImportJobStatus =
  | "queued"
  | "running"
  | "completed"
  | "completedWithErrors"
  | "cancelled"
  | "interrupted";

export type ImportJobItem = {
  ordinal: number;
  sourceName: string;
  activityIds?: string[];
  status: string;
  errorMessage?: string;
};

export type ImportJob = {
  id: number;
  status: ImportJobStatus;
  totalFiles: number;
  completedFiles: number;
  items: ImportJobItem[];
};

export type ActivityListItem = {
  id: string;
  rowRevision: number;
  startTimeUtc: number;
  localDate: string;
  sport: string;
  subSport?: string;
  distanceM?: number | null;
  timerSeconds?: number | null;
  elapsedSeconds?: number | null;
  movingSeconds?: number | null;
  lapCount: number;
  duplicateStatus: "clear" | "needs_review";
  note?: string;
  sessionRpe?: number;
};

export type ActivitySource = {
  sourceSessionId: string;
  sha256: string;
  bytes: number;
  sourceName?: string;
  manufacturer?: string;
  productName?: string;
  parserVersion: string;
  localDateSource: unknown;
};

export type ActivityLap = {
  ordinal: number;
  startTimeUtc?: number | null;
  endTimeUtc?: number | null;
  distanceM?: number | null;
  timerSeconds?: number | null;
  elapsedSeconds?: number | null;
  avgSpeedMps?: number | null;
  avgHeartRateBpm?: number | null;
  trigger?: string;
};

export type ActivityDetail = {
  activity: ActivityListItem;
  source: ActivitySource;
  availableSources: ActivitySource[];
  laps: ActivityLap[];
  sampleCount: number;
  nonNullHeartRateCount: number;
  nonNullSpeedCount: number;
  nonNullCadenceCount: number;
  nonNullAltitudeCount: number;
  nonNullStepLengthCount: number;
  validPositionCount: number;
};

export type DuplicateCandidate = {
  id: number;
  existingActivityId: string;
  candidateActivityId: string;
  status: string;
  evidence: unknown;
};

export type DuplicateResolution = "keepSeparate" | "sameWorkout";

export type ActivityLibraryApi = {
  listActivities: () => Promise<ActivityListItem[]>;
  activityDetail: (activityId: string) => Promise<ActivityDetail | null>;
  startImport: () => Promise<ImportJob | null>;
  getImportJob: (jobId: number) => Promise<ImportJob | null>;
  cancelImportJob: (jobId: number) => Promise<ImportJob>;
  listDuplicateCandidates: () => Promise<DuplicateCandidate[]>;
  resolveDuplicate: (
    candidateId: number,
    resolution: DuplicateResolution,
  ) => Promise<number>;
  selectActivitySource: (input: {
    activityId: string;
    expectedRowRevision: number;
    sourceSessionId: string;
  }) => Promise<number>;
  updateAnnotations: (input: {
    activityId: string;
    expectedRowRevision: number;
    note?: string | undefined;
    sessionRpe?: number | undefined;
  }) => Promise<{ rowRevision: number; datasetRevision: number }>;
};
