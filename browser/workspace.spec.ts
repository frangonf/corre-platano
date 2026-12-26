import { readFileSync } from "node:fs";
import { test as base, expect, type Page } from "@playwright/test";
import en from "../messages/en.json" with { type: "json" };
import es from "../messages/es.json" with { type: "json" };
import gl from "../messages/gl.json" with { type: "json" };
import { responses, reviewedReps } from "./fixtures";

const font = readFileSync(
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "base64",
);
const test = base.extend({
  page: async ({ page, baseURL }, runTest) => {
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(error.message));
    page.on("console", (event) => {
      if (event.type() === "error") failures.push(event.text());
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === baseURL) return route.continue();
      failures.push(url.origin);
      await route.abort();
    });
    await page.clock.setFixedTime(new Date("2026-03-18T08:00:00Z"));
    await runTest(page);
    expect(failures).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
  },
});

async function open(
  page: Page,
  path: string,
  language = "en",
  empty = false,
  review: boolean | "repetitions" = false,
) {
  await page.addInitScript(
    ({ data, language, font }) => {
      localStorage.setItem("PARAGLIDE_LOCALE", language);
      const inter = new FontFace(
        "Inter",
        "url(data:font/woff2;base64," + font + ")",
        { weight: "100 900" },
      );
      document.fonts.add(inter);
      // Load it before the first render. A select laid out with the fallback
      // font keeps a slightly different text position after the swap.
      void inter.load();
      let linkedKey: unknown;
      const fixtureCalls: string[] = [];
      Object.assign(window, {
        fixtureCalls,
        isTauri: true,
        __TAURI_INTERNALS__: {
          transformCallback: () => 1,
          unregisterCallback: () => undefined,
          invoke: (name: string, args: Record<string, unknown>) => {
            fixtureCalls.push(name);
            const calendar = data.planner_calendar;
            if (
              name === "update_planning_context" &&
              args.expectedRowRevision === 1
            ) {
              Object.assign(data.planning_context, args.input, {
                rowRevision: 2,
              });
              calendar.calendarRevision = 2;
              return Promise.resolve(structuredClone(data.planning_context));
            }
            if (
              name === "update_plan" &&
              args.planId === "plan-2" &&
              args.expectedPlanRevision === 1 &&
              args.expectedCalendarRevision === calendar.calendarRevision &&
              args.idempotencyKey
            ) {
              const { plan } = args.input as {
                plan: { title: string; localDate: string };
              };
              const row = calendar.plans.find((p) => p.id === args.planId);
              if (row && row.localDate === plan.localDate) {
                Object.assign(row, { title: plan.title, rowRevision: 2 });
                calendar.calendarRevision++;
                return Promise.resolve({
                  plan: structuredClone(row),
                  calendarRevision: calendar.calendarRevision,
                });
              }
            }
            const candidate = calendar.plans.find((p) => p.id === "recorded");
            if (
              name === "link_plan_actual" &&
              candidate &&
              args.planId === candidate.id &&
              args.activityId === "run" &&
              args.expectedPlanRevision === 1 &&
              args.expectedCalendarRevision === 1 &&
              args.idempotencyKey
            ) {
              linkedKey = args.idempotencyKey;
              Object.assign(calendar.actualActivities[0], {
                linkedPlanId: candidate.id,
              });
              Object.assign(candidate, {
                status: "completed",
                rowRevision: 2,
                actualDurationSeconds: 2400,
              });
              calendar.calendarRevision = 2;
              return Promise.resolve({ plan: candidate, calendarRevision: 2 });
            }
            if (
              name === "save_workout_execution" &&
              linkedKey &&
              args.activityId === "run" &&
              Object.keys(args).length === 3 &&
              args.expectedRevision === data.workout_execution.revision &&
              JSON.stringify(args.matches) === "[0,1,3]"
            ) {
              const execution = data.workout_execution;
              execution.saved = true;
              execution.revision = "confirmed";
              execution.assignments = [0, 1, 3].map((interval) => ({
                interval,
                confidence: "confirmed",
              }));
              return Promise.resolve(structuredClone(execution));
            }
            if (
              name === "undo_planner_mutation" &&
              candidate &&
              linkedKey &&
              args.targetIdempotencyKey === linkedKey &&
              args.expectedCalendarRevision === 2
            ) {
              Object.assign(calendar.actualActivities[0], {
                linkedPlanId: null,
              });
              Object.assign(candidate, { status: "planned", rowRevision: 3 });
              calendar.calendarRevision = 3;
              return Promise.resolve({
                calendarRevision: 3,
                undoneIdempotencyKey: linkedKey,
              });
            }
            if (
              name === "update_activity_annotations" &&
              args.activityId === "run" &&
              args.expectedRowRevision === 1 &&
              args.sessionRpe === 0
            ) {
              Object.assign(data.activity_detail.activity, {
                rowRevision: 2,
                sessionRpe: 0,
              });
              return Promise.resolve({ rowRevision: 2, datasetRevision: 2 });
            }
            if (
              name === "accept_coach_proposal" &&
              args.proposalId === "proposal" &&
              args.expectedCalendarRevision === 1
            ) {
              Object.assign(data.coach_conversation_detail.proposals[0], {
                status: "accepted",
                applyCalendarRevision: 2,
              });
              return Promise.resolve({
                proposalId: "proposal",
                calendarRevision: 2,
                plans: [],
                deletedPlanIds: [],
              });
            }
            if (!Object.hasOwn(data, name)) {
              console.error("Missing fixture for " + name);
              throw new Error(name);
            }
            return Promise.resolve(
              structuredClone(data[name as keyof typeof data]),
            );
          },
        },
      });
    },
    {
      data:
        review === "repetitions" ? reviewedReps() : responses(empty, review),
      language,
      font,
    },
  );
  await page.goto("/#" + path);
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  await page.evaluate(() =>
    document.fonts.load("16px Inter").then(() => undefined),
  );
}

for (const [locale, width, messages] of [
  ["es", 320, es],
  ["gl", 390, gl],
  ["en", 1440, en],
] as const) {
  test("six-week calendar in " + locale, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/plan", locale);
    const grid = page.getByRole("region", { name: messages.month_calendar });
    const cells = grid.locator("button[data-date]");
    await expect(cells).toHaveCount(42);
    if (locale === "gl") {
      await expect(grid).toContainText("marzo de 2026");
      await expect(
        grid.locator('[data-date="2026-03-18"]'),
      ).toHaveAccessibleName(/mércores, 18 de marzo de 2026/);
    }
    await expect(grid.getByRole("button", { pressed: true })).toHaveAttribute(
      "data-date",
      "2026-03-18",
    );
    expect(
      await cells.evaluateAll((days) =>
        days.every((day) => {
          const r = day.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.height >= 44;
        }),
      ),
    ).toBe(true);
    await expect(grid).toHaveScreenshot("month-" + locale + ".png");
    await grid.getByRole("button", { name: messages.v_cal_pick }).click();
    await grid.locator("input[type=date]").fill("2026-12-31");
    const last = grid.locator('[data-date="2026-12-31"][aria-pressed=true]');
    await last.press("ArrowRight");
    await expect(
      grid.locator('[data-date="2027-01-01"][aria-pressed=true]'),
    ).toBeFocused();
  });
}

for (const empty of [true, false]) {
  test(empty ? "first visit" : "next session", async ({ page }) => {
    await open(page, "/", "en", empty);
    const hero = page.locator(".session-hero");
    await expect(hero).toContainText(empty ? en.ux_welcome : "Easy run");
    await expect(hero).toHaveScreenshot(
      empty ? "welcome.png" : "next-session.png",
    );
  });
}

test("block review leaves an occupied day unchecked", async ({ page }) => {
  await open(page, "/plan");
  await page.getByText(en.rd_block, { exact: true }).click();
  await page.getByLabel(en.rd_block_title).fill("Spring walks");
  await page.getByLabel(en.rd_block_sport).selectOption("walking");
  await page.getByText(en.rd_preview_block).click();
  const review = page
    .getByRole("heading", { name: en.rd_block_review })
    .locator("..");
  await expect(review.getByRole("checkbox")).toHaveCount(4);
  await expect(review.getByRole("checkbox").first()).not.toBeChecked();
  await expect(review).toHaveScreenshot("block.png");
});

test("recorded pace and heart rate chart", async ({ page }) => {
  await open(page, "/activities/run");
  const charts = page.getByRole("region", { name: en.chart_activity_title });
  await expect(charts.locator("canvas").first()).toBeVisible();
  await expect(charts).toHaveScreenshot("chart.png");
});

test("review a Coach proposal and see undo after approval", async ({
  page,
}) => {
  await open(page, "/coach?conversation=week");
  const card = page.getByRole("region", { name: en.coach_proposal_label });
  await expect(card).toHaveScreenshot("proposal.png");
  await card.getByRole("button", { name: en.coach_proposal_accept }).click();
  await expect(
    card.getByRole("button", { name: en.coach_proposal_undo }),
  ).toBeEnabled();
});

test("find backup and restore actions", async ({ page }) => {
  await open(page, "/settings", "es");
  await page.locator("#settings-data").click();
  await expect(
    page.getByText(es.settings_workspace_restore_button, { exact: true }),
  ).toBeVisible();
  const backup = page
    .getByRole("heading", { name: es.ux_recovery_copy })
    .locator("..");
  await expect(backup).toHaveScreenshot("backup.png");
});

test("open a specific unrecorded plan from the week and review its options", async ({
  page,
}) => {
  // Capture the expanded card above the fixed navigation, then restore the phone viewport.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: 1200 });
  await open(page, "/", "en", false, true);
  await page.getByText(en.focus_week).click();
  const week = page.getByRole("region", { name: en.rd_week });
  await expect(week.getByText(en.week_review_plan)).toHaveCount(1);
  await expect(week.getByText(en.week_planned_today)).toHaveCount(2);
  await expect(week.getByText(en.rd_link_plan)).toHaveCount(1);
  await week.evaluate((section) =>
    section.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await expect(week).toBeInViewport({ ratio: 1 });
  await expect(week).toHaveScreenshot("week.png");
  await page.setViewportSize(viewport);
  await week.getByRole("link", { name: /Park intervals/ }).press("Enter");
  const panel = page
    .locator("details")
    .filter({ has: page.getByText(en.week_skip, { exact: true }) });
  await expect(panel.locator("summary")).toBeFocused();
  await expect(
    panel.getByRole("button", { name: "Move to 20 Mar" }),
  ).toBeEnabled();
  await expect(panel.getByRole("button", { name: en.week_skip })).toBeEnabled();
  await expect(panel).toHaveScreenshot("options.png");
  await panel.getByText(en.v_original).click();
  await expect(page.locator("#plan-early")).toBeFocused();
});
test("review a run against its plan, save zero effort and undo only the link", async ({
  page,
}) => {
  await open(page, "/activities/run", "en", false, true);
  const review = page.locator("#detail-notes");
  const link = review.getByRole("button", {
    name: /Link and mark complete · Morning run/,
  });
  await expect(link).toBeEnabled();
  await expect(review).toHaveScreenshot("workout-review.png");
  await link.click();
  await expect(
    review.getByText("Linked to Morning run", { exact: false }),
  ).toBeVisible();
  const effort = review.getByLabel(en.finish_effort);
  await expect(effort).toHaveValue("");
  await effort.selectOption("0");
  await review.getByRole("button", { name: en.finish_save }).click();
  await expect(
    review.getByText(en.activities_notes_saved, { exact: true }),
  ).toBeVisible();
  await review.getByRole("button", { name: en.planner_undo_button }).click();
  await expect(link).toBeEnabled();
  await expect(effort).toHaveValue("0");
});
test("inspect, correct and compare a linked run’s intervals", async ({
  page,
}) => {
  await open(page, "/activities/run", "en", false, true);
  const review = page.locator("#detail-notes");
  await review
    .getByRole("button", { name: /Link and mark complete · Morning run/ })
    .click();
  await review.getByText(en.execution_review).click();
  const step = review.getByRole("button", {
    name: en.execution_highlight.replace("{number}", "3"),
  });
  await expect(step).toContainText(en.execution_samples);
  await expect(review.getByText(en.execution_uncertain)).toBeVisible();
  await step.click();
  const charts = page.locator("#detail-charts");
  await expect(charts).toBeFocused();
  await expect(charts).toContainText(
    en.chart_selection_range
      .replace("{start}", "20:00")
      .replace("{end}", "30:00"),
  );
  await page.getByRole("button", { name: en.ux_notes, exact: true }).click();
  await review
    .getByRole("button", { name: en.execution_change.replace("{number}", "3") })
    .click();
  await review
    .getByLabel(en.execution_select.replace("{number}", "3"))
    .selectOption("3");
  await expect(review.getByText(en.execution_changed)).toBeVisible();
  await expect(step).toContainText("30:00–40:00");
  await review.getByRole("button", { name: en.execution_save }).click();
  await expect(review.getByText(en.execution_saved)).toBeVisible();
  await expect(step).toContainText("30:00–40:00");
  await review.getByText(en.execution_history, { exact: true }).click();
  await expect(
    review.getByRole("link", { name: "10 Mar 2026" }),
  ).toHaveAttribute("href", /activities\/previous$/);
});
test("compare five of six repetitions with recovery context", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "/activities/run", "en", false, "repetitions");
  const notes = page.locator("#detail-notes");
  await notes.getByText(en.execution_review).click();
  await notes.getByText(en.execution_history, { exact: true }).click();
  await expect(notes.getByText("Work reps compared · 5/6")).toBeVisible();
  await expect(notes.getByText(/This session 4:18/)).toContainText("4:23/km");
  await expect(
    notes.getByText(en.execution_active_recovery).locator(".."),
  ).toContainText("+30.0 s");
  await expect(notes.getByText(/Reps with HR · 3\/5/)).toBeVisible();
  await notes.getByText(en.execution_pair_rows).click();
  await expect(notes.getByRole("rowheader")).toHaveCount(5);
});
test("edit a month entry and review repeated dates on a small screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "/plan", "es");
  const agenda = page.getByRole("group", {
    name: es.agenda_actions.replace("{title}", "Easy run"),
  });
  await agenda.getByRole("button", { name: es.agenda_edit }).click();
  await expect(agenda.getByLabel(es.agenda_time)).toHaveValue("10:00");
  await agenda.getByRole("button", { name: es.agenda_repeat }).click();
  await expect(agenda.getByRole("checkbox")).toHaveCount(8);
  await expect(agenda.getByRole("checkbox", { checked: true })).toHaveCount(4);
  await expect(agenda).toHaveScreenshot("repeat-es.png");
  await agenda.getByRole("checkbox").first().uncheck();
  await expect(agenda.getByRole("checkbox", { checked: true })).toHaveCount(3);
  await agenda.getByRole("button", { name: es.agenda_close }).click();
  await expect(agenda.getByRole("checkbox")).toHaveCount(0);
});
test("protect a date and review the next run on a recurring day off", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "/plan");
  await page.getByText(en.planner_context_heading, { exact: true }).click();
  const sunday = page.getByRole("checkbox", { name: "Sunday", exact: true });
  await sunday.check();
  await page.getByLabel(en.schedule_date).fill("2026-03-19");
  await page.getByRole("button", { name: en.schedule_add }).click();
  await expect(page.getByLabel(en.planner_context_key_dates)).toHaveValue(
    "2026-03-19",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.getByRole("button", { name: en.planner_context_save }).click();
  for (const date of ["2026-03-19", "2026-03-22"]) {
    await expect(page.locator(`[data-date="${date}"]`)).toHaveAccessibleName(
      new RegExp(en.schedule_blocked),
    );
  }
  await expect(
    page.locator('[data-date="2026-03-20"]'),
  ).not.toHaveAccessibleName(new RegExp(en.schedule_blocked));
  await page.getByText(/Long run falls on a day off/).click();
  const review = page
    .locator("details")
    .filter({ hasText: "Long run falls on a day off" });
  await expect(
    review.getByRole("button", { name: "Move to 24 Mar" }),
  ).toBeEnabled();
  await expect(review.getByRole("button", { name: en.week_skip })).toHaveCount(
    0,
  );
  await page.getByText(en.planner_context_heading, { exact: true }).click();
  await expect(sunday).toBeChecked();
  await expect(page.getByLabel(en.planner_context_key_dates)).toHaveValue(
    "2026-03-19",
  );
});
test("a short screen defers the map until requested and skips terrain without a route", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 320 });
  await open(page, "/activities/run");
  const calls = (name: string) =>
    page.evaluate(
      (name) =>
        (window as Window & { fixtureCalls?: string[] }).fixtureCalls?.filter(
          (call) => call === name,
        ).length,
      name,
    );
  await expect(
    page.getByRole("button", { name: en.finish_save }),
  ).toBeAttached();
  expect((await page.locator("#detail-map").boundingBox())?.y).toBeGreaterThan(
    480,
  );
  expect(await calls("activity_route")).toBe(0);
  await page
    .getByRole("button", { name: en.map_control_title, exact: true })
    .click();
  await expect(page.getByText(en.activities_route_unavailable)).toBeVisible();
  expect(await calls("activity_route")).toBe(1);
  expect(await calls("activity_terrain_profile")).toBe(0);
});
test("inspect week volume, an athlete phase and an event before editing a session from the month", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, "/plan");
  await page.getByText(en.planner_context_heading, { exact: true }).click();
  await page.getByRole("button", { name: en.phase_add }).click();
  await page.getByLabel(en.phase_name).fill("Spring base");
  await page.getByLabel(en.phase_from).fill("2026-03-09");
  await page.getByLabel(en.phase_to).fill("2026-03-29");
  await page
    .getByLabel(en.planner_context_key_dates)
    .fill("2026-03-22 River 10K");
  await page.getByRole("button", { name: en.planner_context_save }).click();
  const week = page.getByRole("region", { name: en.overview_calendar });
  await expect(week).toContainText("Spring base · Week 2 of 3");
  await expect(week).toContainText("Days left · 4");
  await expect(week).toContainText("90:00");
  await expect(week).toContainText("40:00 · 6.00 km");
  await week.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await expect(week).toHaveScreenshot("month-overview.png");
  await week.getByRole("button", { name: en.overview_next }).click();
  await expect(week).toContainText("Spring base · Week 3 of 3");
  await week.getByRole("button", { name: en.overview_back }).click();
  await week.getByRole("button", { name: /Edit Long run/ }).click();
  const actions = page.getByRole("group", { name: "Actions for Long run" });
  const title = actions.getByLabel(en.planner_form_plan_title);
  await expect(title).toBeFocused();
  await title.fill("Coastal loop");
  await week.getByRole("button", { name: /Edit Long run/ }).click();
  await expect(title).toHaveValue("Coastal loop");
  await actions.getByRole("button", { name: en.planner_edit_save }).click();
  await expect(
    week.getByRole("button", { name: /Edit Coastal loop/ }),
  ).toBeVisible();
  await expect(page.locator('[data-date="2026-03-22"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
