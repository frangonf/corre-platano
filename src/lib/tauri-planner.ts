import { invoke } from "@tauri-apps/api/core";

import type { PlannerApi } from "./planner";

export const tauriPlanner: PlannerApi = {
  calendar: (rangeStart, rangeEnd) =>
    invoke("planner_calendar", { rangeStart, rangeEnd }),
  context: () => invoke("planning_context"),
  updateContext: (input, expectedRowRevision) =>
    invoke("update_planning_context", { input, expectedRowRevision }),
  applyBatch: (batchId, changes, expectedCalendarRevision) =>
    invoke("apply_planner_batch", {
      batchId,
      changes,
      expectedCalendarRevision,
    }),
  createPlan: (input, expectedCalendarRevision, idempotencyKey) =>
    invoke("create_plan", {
      input,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  updatePlan: (
    planId,
    input,
    expectedPlanRevision,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("update_plan", {
      planId,
      input,
      expectedPlanRevision,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  deletePlan: (
    planId,
    expectedPlanRevision,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("delete_plan", {
      planId,
      expectedPlanRevision,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  copyPlan: (
    sourcePlanId,
    localDate,
    localTime,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("copy_plan", {
      sourcePlanId,
      localDate,
      localTime,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  createTemplate: (input, expectedCalendarRevision, idempotencyKey) =>
    invoke("create_plan_template", {
      input,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  applyTemplate: (
    templateId,
    localDate,
    localTime,
    expectedTemplateRevision,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("create_plan_from_template", {
      templateId,
      localDate,
      localTime,
      expectedTemplateRevision,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  createManualActivity: (input, expectedCalendarRevision, idempotencyKey) =>
    invoke("create_manual_activity", {
      input,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  suggestActuals: (planId, limit = 10) =>
    invoke("suggest_plan_actuals", { planId, limit }),
  linkActual: (
    planId,
    activityId,
    expectedPlanRevision,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("link_plan_actual", {
      planId,
      activityId,
      expectedPlanRevision,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  unlinkActual: (
    planId,
    activityId,
    expectedPlanRevision,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("unlink_plan_actual", {
      planId,
      activityId,
      expectedPlanRevision,
      expectedCalendarRevision,
      idempotencyKey,
    }),
  reconcileWorkout: (input, idempotencyKey) =>
    invoke("reconcile_workout", { input, idempotencyKey }),
  replaceManualWithFit: (
    manualActivityId,
    expectedManualRevision,
    sourceName,
    path,
    selectedSessionOrdinal,
    expectedCalendarRevision,
    idempotencyKey,
  ) =>
    invoke("replace_manual_with_fit", {
      input: {
        manualActivityId,
        expectedManualRevision,
        sourceName,
        path,
        selectedSessionOrdinal,
        expectedCalendarRevision,
        idempotencyKey,
      },
    }),
  undo: (targetIdempotencyKey, expectedCalendarRevision, idempotencyKey) =>
    invoke("undo_planner_mutation", {
      targetIdempotencyKey,
      expectedCalendarRevision,
      idempotencyKey,
    }),
};
