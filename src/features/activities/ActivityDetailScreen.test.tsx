import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActivityDetailViewState } from "./ActivityDetailPage";

const mocks = vi.hoisted(() => ({
  navigate:
    vi.fn<
      (options: {
        replace: boolean;
        resetScroll: boolean;
        search: (current: Record<string, unknown>) => Record<string, unknown>;
      }) => void
    >(),
  back: vi.fn(),
  search: {} as { flyover?: boolean },
}));

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>(
    "@tanstack/react-router",
  );
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
    useParams: () => ({ activityId: "activity-1" }),
    useRouteContext: () => ({ library: {}, metrics: {} }),
    useRouter: () => ({ history: { back: mocks.back } }),
    useSearch: () => mocks.search,
  };
});

vi.mock("@/features/activities/ActivityDetailPage", () => ({
  ActivityDetailPage: ({
    onViewChange,
    flyoverOpen,
    onFlyoverOpenChange,
  }: {
    onViewChange?: (change: Partial<ActivityDetailViewState>) => void;
    flyoverOpen?: boolean;
    onFlyoverOpenChange?: (open: boolean) => void;
  }) => (
    <>
      <button
        type="button"
        onClick={() => onViewChange?.({ channels: ["pace", "elevation"] })}
      >
        Toggle chart channel
      </button>
      <button type="button" onClick={() => onFlyoverOpenChange?.(true)}>
        Open flyover route
      </button>
      <button type="button" onClick={() => onFlyoverOpenChange?.(false)}>
        Close flyover route
      </button>
      <span>{flyoverOpen ? "Flyover open" : "Flyover closed"}</span>
    </>
  ),
}));

vi.mock("@/features/layout/WorkspaceLayout", () => ({
  WorkspaceBackLink: ({ children }: { children: string }) => (
    <a href="/activities">{children}</a>
  ),
}));

import { ActivityDetailScreen } from "./ActivityDetailScreen";

describe("activity detail screen", () => {
  beforeEach(() => {
    mocks.navigate.mockClear();
    mocks.back.mockClear();
    mocks.search = {};
  });

  it("pushes flyover state so Android back stays on the same activity", () => {
    mocks.search = {};
    render(<ActivityDetailScreen />);

    fireEvent.click(screen.getByRole("button", { name: "Open flyover route" }));

    expect(mocks.navigate).toHaveBeenCalledOnce();
    const options = mocks.navigate.mock.calls[0]?.[0];
    expect(options?.replace).toBe(false);
    expect(options?.resetScroll).toBe(false);
    expect(options?.search({ channels: "pace" })).toEqual({
      channels: "pace",
      flyover: true,
    });
  });

  it("closes a routed flyover through browser history", () => {
    mocks.search = { flyover: true };
    render(<ActivityDetailScreen />);

    expect(screen.getByText("Flyover open")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Close flyover route" }),
    );

    expect(mocks.back).toHaveBeenCalledOnce();
  });

  it("claims Android back while the routed flyover is open", () => {
    mocks.search = { flyover: true };
    render(<ActivityDetailScreen />);
    const backEvent = new Event("corre-platano:android-back", {
      cancelable: true,
    });

    window.dispatchEvent(backEvent);

    expect(backEvent.defaultPrevented).toBe(true);
    expect(mocks.back).toHaveBeenCalledOnce();
  });

  it("keeps the current scroll position when chart view state changes", () => {
    render(<ActivityDetailScreen />);

    fireEvent.click(
      screen.getByRole("button", { name: "Toggle chart channel" }),
    );

    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        replace: true,
        resetScroll: false,
      }),
    );
  });
});
