import { invoke } from "@tauri-apps/api/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { RecoveryEntry, RecoveryReview } from "@/lib/tauri-recovery";
import { m } from "@/paraglide/messages.js";
import { DailyCheckIn } from "./DailyCheckIn";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const empty: RecoveryEntry = {
  restDay: null,
  fatigue: null,
  soreness: null,
  stress: null,
  sleepQuality: null,
  sleepMinutes: null,
  restingHrBpm: null,
  rmssdMs: null,
};

const report: RecoveryReview = {
  today: "2026-03-19",
  localDate: "2026-03-19",
  revision: null,
  entry: null,
  days: [
    { localDate: "2026-03-19", recorded: false, restDay: null },
    { localDate: "2026-03-18", recorded: true, restDay: true },
    { localDate: "2026-03-17", recorded: true, restDay: false },
    { localDate: "2026-03-16", recorded: true, restDay: true },
  ],
  series: [
    {
      metric: "fatigue",
      points: [null, null, { value: 3, excluded: null }, null],
      baseline: null,
      count: 1,
      reference: null,
    },
    {
      metric: "rmssdMs",
      points: [
        null,
        { value: 38, excluded: "quality" },
        { value: 50, excluded: "protocol" },
        { value: 40, excluded: null },
      ],
      baseline: null,
      count: 1,
      reference: {
        source: "Example sensor",
        minutes: 5,
        window: "morningSeated",
      },
    },
  ],
};
const api = vi.mocked(invoke);
beforeEach(() => api.mockReset());

async function open() {
  render(<DailyCheckIn />);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(m.checkin_title()));
  await screen.findByText(m.checkin_privacy());
  expect(api).toHaveBeenCalledWith("recovery_review", { localDate: null });
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it("saves explicit rest, skipped questions and zero sleep separately only after confirmation", async () => {
  const entry = { ...empty, restDay: true, sleepMinutes: 0, stress: 5 };
  api
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ ...report, entry, revision: "one" });
  await open();
  expect(screen.getByText(m.checkin_save())).toBeDisabled();
  change(m.checkin_day(), "rest");
  change(m.checkin_hours(), "0");
  change(m.checkin_stress(), "5");
  expect(screen.getByLabelText(m.checkin_date())).toBeDisabled();
  expect(api).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText(m.checkin_save()));
  await screen.findByText(m.checkin_saved());
  expect(api).toHaveBeenLastCalledWith("save_recovery_entry", {
    localDate: report.today,
    expectedRevision: null,
    entry,
  });
  fireEvent.click(screen.getByText(m.checkin_title()));
  await waitFor(() => expect(screen.queryByText(m.checkin_saved())).toBeNull());
});

it("requires a protocol and never assumes that HRV quality was verified", async () => {
  const protocol = {
    source: "Example sensor",
    minutes: 5,
    window: "morningSeated",
  } as const;
  const entry = {
    ...empty,
    sleepMinutes: 450,
    rmssdMs: { value: 39.5, quality: "unchecked", protocol },
  };
  api
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ ...report, entry, revision: "one" });
  await open();
  change(m.checkin_hours(), "7");
  change(m.checkin_minutes(), "30");
  fireEvent.click(screen.getByText(m.checkin_add_hrv()));
  expect(screen.getByLabelText(m.checkin_source())).toHaveValue(
    protocol.source,
  );
  expect(screen.getByLabelText(m.checkin_window())).toHaveValue(
    protocol.window,
  );
  expect(screen.getByLabelText(m.checkin_minutes_window())).toHaveValue(
    protocol.minutes,
  );
  expect(screen.getByLabelText(m.checkin_quality())).toHaveValue("unchecked");
  expect(screen.getByLabelText(m.checkin_rmssd())).toBeRequired();
  change(m.checkin_rmssd(), "39.5");
  fireEvent.click(screen.getByText(m.checkin_save()));
  await screen.findByText(m.checkin_saved());
  expect(api).toHaveBeenLastCalledWith("save_recovery_entry", {
    localDate: report.today,
    expectedRevision: null,
    entry,
  });
});

it("shows protocol and quality exclusions alongside explicit rest, gaps and missing values", async () => {
  api.mockResolvedValueOnce(report);
  await open();
  fireEvent.click(screen.getByText(m.checkin_days()));
  expect(screen.getByText(m.checkin_gap())).toBeVisible();
  expect(screen.getAllByText(m.checkin_no_value())).toHaveLength(2);
  expect(
    screen.getAllByText(m.checkin_rest(), { selector: "span" }),
  ).toHaveLength(2);
  change(m.checkin_measure(), "rmssdMs");
  expect(screen.getByText(m.checkin_excluded_protocol())).toBeVisible();
  expect(screen.getByText(m.checkin_excluded_quality())).toBeVisible();
  expect(screen.getByText(m.checkin_sparse())).toBeVisible();
  expect(screen.getByText(m.checkin_count({ count: 1 }))).toBeVisible();
});

it("protects a stale check-in and only deletes after a separate confirmation", async () => {
  const older = {
    ...report,
    revision: "before",
    entry: { ...empty, fatigue: 1 },
  };
  const newer = {
    ...report,
    revision: "after",
    entry: { ...empty, fatigue: 4 },
  };
  api
    .mockResolvedValueOnce(older)
    .mockRejectedValueOnce("stale_checkin")
    .mockResolvedValueOnce(newer)
    .mockResolvedValueOnce(report);
  await open();
  change(m.checkin_fatigue(), "2");
  fireEvent.click(screen.getByText(m.checkin_save()));
  await screen.findByText(m.checkin_stale());
  expect(screen.getByText(m.checkin_save())).toBeDisabled();
  fireEvent.click(screen.getByText(m.checkin_discard()));
  await waitFor(() =>
    expect(screen.getByLabelText(m.checkin_fatigue())).toHaveValue("4"),
  );
  fireEvent.click(screen.getByText(m.checkin_delete()));
  expect(api).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText(m.checkin_confirm()));
  await screen.findByText(m.checkin_deleted());
  expect(api).toHaveBeenLastCalledWith("delete_recovery_entry", {
    localDate: report.today,
    expectedRevision: "after",
  });
});

it("discards unsaved edits even when reloading the same revision", async () => {
  api.mockResolvedValue(report);
  await open();
  change(m.checkin_fatigue(), "4");
  fireEvent.click(screen.getByText(m.checkin_discard()));
  await waitFor(() =>
    expect(screen.getByLabelText(m.checkin_fatigue())).toHaveValue(""),
  );
  expect(api).toHaveBeenLastCalledWith("recovery_review", {
    localDate: report.today,
  });
});
