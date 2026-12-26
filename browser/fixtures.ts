// Fixed Wednesday in a six-row month. All records and proposal text are synthetic.
export function responses(empty: boolean, review: boolean) {
  const activity = {
    id: "run",
    rowRevision: 1,
    localDate: "2026-03-17",
    sport: "running",
    startTimeUtc: Date.parse("2026-03-17T09:00:00Z") / 1000,
    timerSeconds: 2400,
    elapsedSeconds: 2400,
    distanceM: 6000,
    lapCount: 0,
    duplicateStatus: "clear",
  };
  const plans = empty
    ? []
    : ["Easy run", "River walk", "Long run"].map((title, i) => ({
        id: "plan-" + i,
        title,
        sport: i === 1 ? "walking" : "running",
        status: "planned",
        localDate: i === 2 ? "2026-03-22" : "2026-03-18",
        localTime: i === 1 ? "18:30" : "10:00",
        rowRevision: 1,
        blocks: [
          {
            id: "b",
            steps: [
              {
                id: "s",
                role: "work",
                targetKind: "duration",
                targetValue: 1800,
              },
            ],
          },
        ],
        actuals: [],
        targetDurationSeconds: 1800,
        missingDistanceCount: 0,
        missingDurationCount: 0,
        comparisonMethodVersion: "1",
        comparisonDefinition: "",
      }));
  const steps = ["work", "recovery", "work"].map((role, i) => ({
    id: "step-" + i,
    role,
    targetKind: "duration",
    targetValue: 600,
  }));
  if (review) {
    plans.unshift(
      {
        ...plans[0],
        id: "early",
        title: "Park intervals",
        localDate: "2026-03-16",
      },
      {
        ...plans[0],
        id: "recorded",
        title: "Morning run",
        blocks: [{ id: "b", steps }],
        localDate: "2026-03-17",
      },
    );
  }
  const conversation = {
    id: "week",
    title: "This week",
    createdAtUtc: activity.startTimeUtc,
    updatedAtUtc: activity.startTimeUtc,
    lastMessageAtUtc: activity.startTimeUtc,
    messageCount: 1,
  };
  const points = Array.from({ length: 41 }, (_, i) => ({
    elapsedSeconds: 60 * i,
    paceSecondsPerKm: 400 + 25 * Math.sin(i / 2),
    heartRateBpm: 125 + i,
    elevationM: null,
    cadence: null,
  }));
  return {
    "plugin:event|listen": 1,
    "plugin:event|unlisten": true,
    take_opened_fit_urls: [],
    list_activities: empty ? [] : [activity],
    list_duplicate_candidates: [],
    planner_calendar: {
      weeks: empty
        ? {}
        : {
            "2026-03-16": {
              planned: plans.length,
              plannedSeconds: plans.length * 1800,
              plannedMetres: null,
              recorded: 1,
              recordedSeconds: 2400,
              recordedMetres: 6000,
            },
          },
      calendarRevision: 1,
      plans,
      templates: [],
      manualActivities: [],
      actualActivities: empty
        ? []
        : [
            {
              activityId: activity.id,
              origin: "fit",
              localDate: activity.localDate,
              durationSeconds: 2400,
              distanceM: 6000,
              sport: "running",
            },
          ],
    },
    planning_context: { availability: [], keyDates: [], rowRevision: 1 },
    tracking_dashboard: {
      goalProgress: [],
      shoes: [],
      removedActivities: [],
      savedComparisons: [],
      routeGroups: [],
      achievements: [],
      activityShoeIds: {},
    },
    recent_activity_summary: {
      startDate: "2026-03-12",
      endDate: "2026-03-18",
      activityCount: empty ? 0 : 1,
      sports: empty
        ? []
        : [
            {
              sport: "running",
              activityCount: 1,
              distanceM: 6000,
              durationSeconds: 2400,
              missingDistanceCount: 0,
              missingDurationCount: 0,
            },
          ],
    },
    daily_series: {
      method: "hr-reserve-trimp",
      methodVersion: "1",
      seededFromZero: false,
      rows: [],
    },
    training_review: {
      start: "2026-03-16",
      end: "2026-03-18",
      activeDays: [false, !empty, false],
      missingEffort: empty ? 0 : 1,
      plans: plans
        .filter((p) => p.localDate <= "2026-03-18")
        .map((p) => ({
          id: p.id,
          sport: p.sport,
          date: p.localDate,
          linked: 0,
          outcome:
            p.id === "early"
              ? "unrecorded"
              : p.id === "recorded"
                ? "possibleMatch"
                : "dueToday",
          targetSeconds: p.targetDurationSeconds,
          targetMetres: null,
          actualMetres: null,
          actualSeconds: null,
        })),
      unlinked: empty ? 0 : 1,
      sports: empty
        ? []
        : [
            {
              sport: "running",
              metres: 6000,
              seconds: 2400,
              previousMetres: 0,
              previousSessions: 0,
              sessions: 1,
            },
          ],
    },
    activity_detail: {
      activity,
      source: {
        sourceSessionId: "recording",
        sha256: "synthetic",
        bytes: 30000,
        sourceName: "run.fit",
        parserVersion: "1",
        localDateSource: { kind: "fitOffset", offsetMinutes: 60 },
      },
      availableSources: [],
      laps: [],
      sampleCount: 41,
      nonNullHeartRateCount: 41,
      nonNullSpeedCount: 41,
      nonNullAltitudeCount: 0,
      nonNullCadenceCount: 0,
      nonNullStepLengthCount: 0,
      validPositionCount: 0,
    },
    workout_execution: {
      planId: "recorded",
      version: "1",
      revision: "initial",
      saved: false,
      snapshotAtLink: true,
      steps,
      intervals: [0, 600, 1200, 1800].map((startSeconds, i) => ({
        source: "samples",
        lapOrdinal: null,
        startSeconds,
        endSeconds: startSeconds + 600,
        timerSeconds: 600,
        distanceM: 1500,
        paceSecondsPerKm: 400,
        heartRateBpm: 130 + i * 10,
      })),
      assignments: steps.map((_, interval) => ({
        interval,
        confidence: interval === 2 ? "uncertain" : "likely",
      })),
    },
    workout_execution_history: {
      current: {
        activityId: activity.id,
        localDate: activity.localDate,
        matchedWork: 2,
        totalWork: 2,
        paceSecondsPerKm: 400,
        firstPace: 400,
        lastPace: 400,
      },
      earlier: [
        {
          activityId: "previous",
          localDate: "2026-03-10",
          matchedWork: 2,
          totalWork: 2,
          paceSecondsPerKm: 410,
          firstPace: 405,
          lastPace: 415,
        },
      ],
    },
    activity_metrics: null,
    activity_route: null,
    activity_terrain_profile: null,
    map_pack_status: { pack: null, terrainPack: null },
    activity_chart_data: {
      activityId: activity.id,
      sourceSessionId: "recording",
      durationSeconds: 2400,
      points,
      gaps: [],
      laps: [],
      histograms: [],
      summaries: [
        {
          channel: "pace",
          minimum: 375,
          maximum: 425,
          mean: 400,
          sourceSampleCount: 41,
        },
        {
          channel: "heart_rate",
          minimum: 125,
          maximum: 165,
          mean: 145,
          sourceSampleCount: 41,
        },
      ],
      sourceSampleCount: 41,
      displaySampleCount: 41,
      downsampled: false,
      maxPoints: 2400,
      paceBasis: "recorded_speed",
      cadenceOrigin: null,
      cadenceUnit: null,
      provenance: { method: "activity-chart", methodVersion: "1", inputs: [] },
    },
    coach_config: {
      provider: "opencode-go",
      consentRevision: 1,
      enabledCategories: ["activityFacts", "goalsAndSchedule"],
      keyConfigured: true,
    },
    coach_key_status: { configured: true },
    list_coach_conversations: [conversation],
    coach_conversation_detail: {
      conversation,
      messages: [
        {
          id: "response",
          conversationId: "week",
          runId: "reply",
          ordinal: 1,
          role: "assistant",
          status: "complete",
          content: "Here is one change to review.",
          consentRevision: 1,
          categories: [],
          datasetRevision: 1,
          calendarRevision: 1,
          createdAtUtc: activity.startTimeUtc,
        },
      ],
      proposals: [
        {
          id: "proposal",
          conversationId: "week",
          runId: "reply",
          status: "pending",
          rationale: "Keep Friday free.",
          baseCalendarRevision: 1,
          categories: ["goalsAndSchedule"],
          datasetRevision: 1,
          createdAtUtc: activity.startTimeUtc,
          changes: [
            {
              id: "change",
              operation: "create",
              planId: null,
              expectedRowRevision: null,
              beforeJson: null,
              afterJson: JSON.stringify({
                localDate: "2026-03-21",
                sport: "walking",
                title: "Weekend walk",
              }),
              reason: "Saturday fits your schedule.",
            },
          ],
        },
      ],
    },
  };
}

// Five of six planned 800s have usable splits. The missing sixth must not
// become zero, and paired comparisons must include the longer recoveries.
export function reviewedReps() {
  const data = responses(false, true);
  Object.assign(data.planner_calendar.actualActivities[0], {
    linkedPlanId: "recorded",
  });
  const plan = data.planner_calendar.plans.find((p) => p.id === "recorded")!;
  const steps = Array.from({ length: 6 }, (_, i) => [
    { id: "work-" + i, role: "work", targetKind: "distance", targetValue: 800 },
    {
      id: "rest-" + i,
      role: "recovery",
      targetKind: "duration",
      targetValue: 60,
    },
  ]).flat();
  Object.assign(plan, {
    status: "completed",
    blocks: [{ id: "repeats", steps }],
  });
  const pairs = Array.from({ length: 5 }, (_, i) => ({
    number: i + 1,
    current: {
      seconds: 206.4,
      metres: 800,
      pace: 258,
      hr: i === 1 || i === 4 ? null : 155,
    },
    earlier: { seconds: 210.4, metres: 800, pace: 263, hr: 153 },
  }));
  const intervals = pairs.flatMap(({ current }, i) => [
    {
      source: "device",
      lapOrdinal: i * 2,
      startSeconds: 297 * i,
      endSeconds: 297 * i + 207,
      timerSeconds: current.seconds,
      distanceM: 800,
      paceSecondsPerKm: current.pace,
      heartRateBpm: current.hr,
    },
    {
      source: "device",
      lapOrdinal: i * 2 + 1,
      startSeconds: 297 * i + 207,
      endSeconds: 297 * (i + 1),
      timerSeconds: 90,
      distanceM: 150,
      paceSecondsPerKm: 600,
      heartRateBpm: 130,
    },
  ]);
  Object.assign(data.workout_execution, {
    saved: true,
    revision: "confirmed",
    steps,
    intervals,
    assignments: steps.map((_, i) =>
      i < intervals.length
        ? { interval: i, confidence: "confirmed" }
        : { interval: null, confidence: "unmatched" },
    ),
  });
  const recovery = {
    count: 4,
    currentMean: 90,
    earlierMean: 60,
    meanDelta: 30,
  };
  Object.assign(data.workout_execution_history.current, {
    matchedWork: 5,
    totalWork: 6,
    paceSecondsPerKm: null,
    firstPace: 258,
    lastPace: null,
  });
  Object.assign(data.workout_execution_history.earlier[0], {
    matchedWork: 6,
    totalWork: 6,
    paceSecondsPerKm: 263,
    firstPace: 263,
    lastPace: 263,
    comparison: {
      pairs,
      currentPace: 258,
      earlierPace: 263,
      paceDelta: -5,
      activeRecovery: recovery,
      elapsedRecovery: recovery,
      currentHr: 3,
      earlierHr: 5,
      differentSources: false,
    },
  });
  return data;
}
