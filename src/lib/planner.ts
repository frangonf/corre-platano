export type PlanStatus = "planned" | "completed" | "skipped" | "cancelled";
export type StepRole = "warmup" | "work" | "recovery" | "cooldown";
export type StepTargetKind = "duration" | "distance";
export type StepIntensityKind = "pace" | "heartRate" | "heartRateZone";

export type WorkoutStepInput = {
  role: StepRole;
  targetKind: StepTargetKind;
  targetValue: number;
  intensityKind?: StepIntensityKind;
  intensityLow?: number;
  intensityHigh?: number;
};

export type WorkoutBlockInput = {
  repeatCount?: number;
  steps: WorkoutStepInput[];
};

export type NewPlan = {
  localDate: string;
  localTime?: string;
  sport: string;
  title?: string;
  notes?: string;
  targetRpe?: number;
  blocks: WorkoutBlockInput[];
};

export type WorkoutStep = WorkoutStepInput & { id: string };
export type WorkoutBlock = {
  id: string;
  repeatCount?: number;
  steps: WorkoutStep[];
};

export type PlanActualSuggestion = PlanActual & {
  origin: "fit" | "tcx" | "gpx" | "phone" | "manual";
  dateOffsetDays: number;
  sameSport: boolean;
  targetDistanceDeltaM?: number;
  targetDurationDeltaSeconds?: number;
};

export type PlanActual = {
  activityId: string;
  localDate: string;
  sport: string;
  distanceM?: number;
  durationSeconds?: number;
};

export type Plan = Omit<NewPlan, "blocks"> & {
  id: string;
  status: PlanStatus;
  rowRevision: number;
  targetDurationSeconds?: number;
  targetDistanceM?: number;
  blocks: WorkoutBlock[];
  actuals: PlanActual[];
  actualDurationSeconds?: number;
  actualDistanceM?: number;
  missingDurationCount: number;
  missingDistanceCount: number;
  durationDeltaSeconds?: number | null;
  distanceDeltaM?: number | null;
  comparisonMethodVersion: string;
  comparisonDefinition: string;
};

export type PlanTemplate = {
  id: string;
  name: string;
  sport: string;
  title?: string;
  notes?: string;
  targetRpe?: number;
  rowRevision: number;
  targetDurationSeconds?: number;
  targetDistanceM?: number;
  blocks: WorkoutBlock[];
};

export type NewPlanTemplate = {
  name: string;
  sport: string;
  title?: string;
  notes?: string;
  targetRpe?: number;
  blocks: WorkoutBlockInput[];
};

export type NewManualActivity = {
  localDate: string;
  localTime?: string;
  sport: string;
  durationSeconds: number;
  distanceM?: number;
  sessionRpe?: number;
  note?: string;
  shoeId?: string;
  planId?: string;
  expectedPlanRevision?: number;
};

export type ManualActivity = {
  id: string;
  localDate: string;
  localTime?: string;
  sport: string;
  durationSeconds: number;
  distanceM?: number;
  sessionRpe?: number;
  note?: string;
  shoeId?: string;
  rowRevision: number;
  origin: "manual";
};

export type CalendarActualActivity = {
  activityId: string;
  origin: "fit" | "tcx" | "gpx" | "phone" | "manual";
  localDate: string;
  localTime?: string | null;
  sport: string;
  distanceM?: number | null;
  durationSeconds?: number | null;
  sessionRpe?: number | null;
  note?: string | null;
  linkedPlanId?: string | null;
};

export type WeekVolume = {
  planned: number;
  recorded: number;
  plannedSeconds: number | null;
  recordedSeconds: number | null;
  plannedMetres: number | null;
  recordedMetres: number | null;
};
export type PlannerCalendar = {
  weeks?: Record<string, WeekVolume>;
  calendarRevision: number;
  plans: Plan[];
  templates: PlanTemplate[];
  manualActivities: ManualActivity[];
  actualActivities: CalendarActualActivity[];
};

export type PlanMutationResult = {
  calendarRevision: number;
  plan: Plan;
};

export type TemplateMutationResult = {
  calendarRevision: number;
  template: PlanTemplate;
};

export type ManualActivityMutationResult = {
  calendarRevision: number;
  datasetRevision: number;
  activity: ManualActivity;
};

export type PlanDeletionResult = {
  calendarRevision: number;
  planId: string;
};

export type PlannerBatchChange =
  | {
      operation: "createPlan";
      input: NewPlan;
    }
  | {
      operation: "copyPlan";
      input: {
        sourcePlanId: string;
        expectedRowRevision: number;
        localDate: string;
      };
    };

export type PlannerBatchResult = {
  calendarRevision: number;
  plans: Plan[];
};

export type TrainingPhase = { start: string; end: string; name: string };
export type PlanningContext = {
  phases?: TrainingPhase[];
  unavailableWeekdays?: number[];
  availability: string[];
  keyDates: string[];
  preferences?: string;
  constraints?: string;
  rowRevision: number;
};

export type PlanningContextInput = Omit<PlanningContext, "rowRevision">;

export type ReplaceManualWithFitResult = {
  activityId: string;
  sourceSessionId: string;
  datasetRevision: number;
  calendarRevision: number;
};

export type PlannerUndoResult = {
  calendarRevision: number;
  undoneIdempotencyKey: string;
};

export type PlannerApi = {
  calendar: (rangeStart: string, rangeEnd: string) => Promise<PlannerCalendar>;
  context: () => Promise<PlanningContext>;
  updateContext: (
    input: PlanningContextInput,
    expectedRowRevision: number,
  ) => Promise<PlanningContext>;
  applyBatch: (
    batchId: string,
    changes: PlannerBatchChange[],
    expectedCalendarRevision: number,
  ) => Promise<PlannerBatchResult>;
  createPlan: (
    input: NewPlan,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanMutationResult>;
  updatePlan: (
    planId: string,
    input: { plan: NewPlan; status: PlanStatus },
    expectedPlanRevision: number,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanMutationResult>;
  deletePlan: (
    planId: string,
    expectedPlanRevision: number,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanDeletionResult>;
  copyPlan: (
    sourcePlanId: string,
    localDate: string,
    localTime: string | undefined,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanMutationResult>;
  createTemplate: (
    input: NewPlanTemplate,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<TemplateMutationResult>;
  applyTemplate: (
    templateId: string,
    localDate: string,
    localTime: string | undefined,
    expectedTemplateRevision: number,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanMutationResult>;
  createManualActivity: (
    input: NewManualActivity,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<ManualActivityMutationResult>;
  suggestActuals: (
    planId: string,
    limit?: number,
  ) => Promise<PlanActualSuggestion[]>;
  linkActual: (
    planId: string,
    activityId: string,
    expectedPlanRevision: number,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanMutationResult>;
  unlinkActual: (
    planId: string,
    activityId: string,
    expectedPlanRevision: number,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlanMutationResult>;
  reconcileWorkout: (
    input: {
      manualId: string;
      recordedId: string;
      manualRevision: number;
      recordedRevision: number;
      calendarRevision: number;
    },
    idempotencyKey: string,
  ) => Promise<number>;
  replaceManualWithFit: (
    manualActivityId: string,
    expectedManualRevision: number,
    sourceName: string,
    path: string,
    selectedSessionOrdinal: number,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<ReplaceManualWithFitResult>;
  undo: (
    targetIdempotencyKey: string,
    expectedCalendarRevision: number,
    idempotencyKey: string,
  ) => Promise<PlannerUndoResult>;
};
