import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { formatDecimal } from "@/lib/locale";
import type {
  CriticalSpeedEstimate,
  Performance,
} from "@/lib/tauri-performance";
import { m } from "@/paraglide/messages.js";
import { CriticalSpeed } from "./CriticalSpeed";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
  }: {
    params: { activityId: string };
    children: React.ReactNode;
  }) => <a href={"/activities/" + params.activityId}>{children}</a>,
}));

function recordings(): Performance {
  return {
    method: "recorded-running-windows/v1",
    start: "2024-04-02",
    end: "2024-06-30",
    available: 4,
    checked: 4,
    contributing: 4,
    points: [],
    trials: (
      [
        [180, 900],
        [480, 2100],
        [900, 3780],
        [600, 2570],
      ] as const
    ).map(([seconds, metres], i) => ({
      activityId: "run-" + i,
      sourceId: "source-" + i,
      localDate: "2024-06-1" + i,
      assumedTimer: i === 1,
      seconds,
      metres,
    })),
  };
}

async function prepare() {
  const report = recordings();
  render(<CriticalSpeed report={report} />);
  fireEvent.click(screen.getByText(m.cs_title()));
  const submit = await screen.findByRole("button", { name: m.cs_fit() });
  expect(submit).toBeDisabled();
  const inputs = screen.getAllByRole("checkbox");
  expect(inputs).toHaveLength(5);
  for (const control of inputs) expect(control).not.toBeChecked();
  for (const control of inputs.slice(0, 3)) fireEvent.click(control);
  const comparison = screen.getByRole("combobox");
  expect(screen.getAllByRole("option")).toHaveLength(2);
  fireEvent.change(comparison, { target: { value: "source-3" } });
  expect(inputs[3]).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Dry track" },
  });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: m.cs_attest() }));
  expect(submit).toBeEnabled();
  return { report, submit };
}

it("fits only owner-confirmed sources with a separate comparison and clears the fit on edits", async () => {
  invoke.mockClear();
  const { report, submit } = await prepare();
  expect(invoke).not.toHaveBeenCalled();
  const comparison = report.trials[3];
  if (!comparison) throw new Error("Missing test fixture");
  const answer: CriticalSpeedEstimate = {
    method: "running-distance-time/v1",
    protocol: "Dry track",
    csMps: 4,
    dPrimeM: 180,
    speedModelCsMps: 4,
    residualDf: 1,
    diagnostics: report.trials.slice(0, 3).map((trial) => ({
      trial,
      residualM: 0,
      withoutCsMps: 4,
      withoutDPrimeM: 180,
    })),
    validation: {
      trial: comparison,
      predictedM: 2580,
      errorM: -10,
      lastSpeedPredictionM: 2520,
      lastSpeedErrorM: 50,
    },
  };
  invoke.mockResolvedValueOnce(answer);
  fireEvent.click(submit);
  expect(await screen.findByRole("status")).toHaveTextContent(
    m.cs_parameters({ speed: formatDecimal(4, 2), distance: "180" }),
  );
  expect(invoke).toHaveBeenCalledWith("critical_speed", {
    day: "2024-06-30",
    input: {
      protocol: "Dry track",
      maximalAndComparable: true,
      sources: ["source-0", "source-1", "source-2"],
      holdout: "source-3",
    },
  });
  expect(
    screen.getAllByText(
      m.cs_without({ speed: formatDecimal(4, 2), distance: "180" }),
    ),
  ).toHaveLength(3);
  expect(
    screen.getByText(
      m.cs_prediction({
        distance: formatDecimal(2580, 1),
        error: formatDecimal(-10, 1, true),
      }),
    ),
  ).toBeVisible();
  expect(
    screen.getByText(
      m.cs_baseline({
        distance: formatDecimal(2520, 1),
        error: formatDecimal(50, 1, true),
      }),
    ),
  ).toBeVisible();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "New conditions" },
  });
  expect(screen.queryByRole("status")).toBeNull();
  expect(submit).toBeDisabled();
});

it("localizes rejected fits and discards local selection when closed", async () => {
  const { submit } = await prepare();
  invoke.mockRejectedValueOnce("spread");
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent(m.cs_spread());
  fireEvent.click(screen.getByText(m.cs_title()));
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { hidden: true })).toBeNull(),
  );
  fireEvent.click(screen.getByText(m.cs_title()));
  expect(await screen.findByRole("textbox")).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not offer a fit with fewer than three eligible recordings", () => {
  const report = recordings();
  report.trials.length = 2;
  render(<CriticalSpeed report={report} />);
  fireEvent.click(screen.getByText(m.cs_title()));
  expect(screen.getByText(m.cs_insufficient({ count: 2 }))).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});
