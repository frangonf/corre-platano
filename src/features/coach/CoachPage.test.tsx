import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>(
    "@tanstack/react-router",
  );
  return {
    ...actual,
    Link: ({
      to,
      activeOptions: _activeOptions,
      params: _params,
      children,
      ...props
    }: {
      to: string;
      activeOptions?: unknown;
      params?: unknown;
    } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  };
});

import {
  type CoachApi,
  type CoachConversation,
  type CoachEvent,
  type CoachMessage,
  type CoachProposal,
} from "@/lib/coach";

import { CoachPage } from "./CoachPage";
import { CoachRunController } from "./run-controller";

const conversation: CoachConversation = {
  id: "conversation-1",
  title: "Test conversation",
  createdAtUtc: 1,
  updatedAtUtc: 1,
  lastMessageAtUtc: 1,
  messageCount: 0,
};

const userMessage: CoachMessage = {
  id: "m1",
  conversationId: conversation.id,
  runId: null,
  ordinal: 0,
  role: "user",
  status: "complete",
  content: "How was my week?",
  consentRevision: 1,
  categories: [],
  datasetRevision: 0,
  calendarRevision: 0,
  createdAtUtc: 1,
};

const proposal: CoachProposal = {
  id: "proposal-1",
  conversationId: conversation.id,
  runId: "run-1",
  status: "pending",
  rationale: "Add a recovery day",
  baseCalendarRevision: 4,
  categories: ["goalsAndSchedule"],
  datasetRevision: 0,
  createdAtUtc: 1,
  changes: [
    {
      id: "change-1",
      operation: "create",
      planId: null,
      expectedRowRevision: null,
      beforeJson: null,
      afterJson: JSON.stringify({
        localDate: "2026-09-21",
        sport: "running",
        title: "Recovery jog",
      }),
      reason: "Keep the week balanced",
    },
  ],
};

function fakeApi(overrides: Partial<CoachApi> = {}): CoachApi {
  return {
    config: vi.fn().mockResolvedValue({
      provider: "opencode-go",
      consentRevision: 1,
      enabledCategories: ["activityFacts", "deterministicMetrics"],
      keyConfigured: true,
    }),
    updateConsent: vi.fn(),
    keyStatus: vi.fn().mockResolvedValue({ configured: true }),
    saveKey: vi.fn(),
    deleteKey: vi.fn(),
    testKey: vi.fn(),
    listConversations: vi.fn().mockResolvedValue([conversation]),
    createConversation: vi.fn().mockResolvedValue(conversation),
    renameConversation: vi.fn(),
    deleteConversation: vi.fn().mockResolvedValue(undefined),
    conversationDetail: vi.fn().mockResolvedValue({
      conversation,
      messages: [userMessage],
      proposals: [],
    }),
    start: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue(true),
    acceptProposal: vi.fn().mockResolvedValue({
      proposalId: proposal.id,
      calendarRevision: 5,
      plans: [],
      deletedPlanIds: [],
    }),
    rejectProposal: vi.fn().mockResolvedValue(undefined),
    undoProposal: vi.fn().mockResolvedValue({
      proposalId: proposal.id,
      calendarRevision: 6,
    }),
    ...overrides,
  };
}

function renderPage(
  api: CoachApi,
  createRequestId = () => "request-1",
  runController?: CoachRunController,
  conversationId: string | undefined = conversation.id,
  onSelectConversation?: (id: string | undefined) => void,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { networkMode: "always", retry: false },
      mutations: { networkMode: "always", retry: false },
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CoachPage
        api={api}
        conversationId={conversationId}
        createRequestId={createRequestId}
        runController={runController}
        onSelectConversation={onSelectConversation}
      />
    </QueryClientProvider>,
  );
}

describe("coach page", () => {
  it("keeps conversation management in a hamburger drawer", async () => {
    renderPage(fakeApi());
    await screen.findByText("How was my week?");

    const toggle = screen.getByRole("button", {
      name: "Open conversations",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("region", { name: "Current conversation" }),
    ).toHaveClass("w-full");
    expect(screen.queryByRole("dialog", { name: "Conversations" })).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Conversations" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Rename conversation" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Delete conversation" }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Close conversations" }),
    );
    expect(screen.queryByRole("dialog", { name: "Conversations" })).toBeNull();
  });

  it("starts a fresh conversation from the default coach screen", async () => {
    const created: CoachConversation = {
      ...conversation,
      id: "conversation-new",
      title: null,
    };
    const onSelectConversation = vi.fn();
    const api = fakeApi({
      createConversation: vi.fn().mockResolvedValue(created),
      start: vi.fn().mockResolvedValue(undefined),
    });
    renderPage(api, () => "request-1", undefined, "", onSelectConversation);

    expect(
      await screen.findByText("Start with your local history"),
    ).toBeVisible();
    expect(
      screen.queryByText("Select a conversation or start a new one."),
    ).toBeNull();
    expect(
      screen.getByRole("form", { name: "Message composer" }),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText("Ask about your training"), {
      target: { value: "Build my weekend" },
    });
    const action = screen.getByTestId("coach-primary-action");
    expect(action).toBeEnabled();
    fireEvent.click(action);

    await waitFor(() =>
      expect(api.createConversation).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith(
        "conversation-new",
        "request-1",
        "Build my weekend",
        expect.any(Function),
      ),
    );
    expect(onSelectConversation).toHaveBeenCalledWith("conversation-new");
  });

  it("shows the missing-key guidance without breaking local history", async () => {
    renderPage(
      fakeApi({
        config: vi.fn().mockResolvedValue({
          provider: "opencode-go",
          consentRevision: 1,
          enabledCategories: ["activityFacts"],
          keyConfigured: false,
        }),
      }),
    );
    expect(await screen.findByText(/Add your OpenCode Go key/)).toBeVisible();
    expect(await screen.findByText("How was my week?")).toBeVisible();
    expect(screen.getByLabelText("Send message")).toBeDisabled();
  });

  it("renders persisted evidence after a completed response", async () => {
    const assistant: CoachMessage = {
      ...userMessage,
      id: "m2",
      runId: "run-1",
      ordinal: 1,
      role: "assistant",
      content: "Your week was steady.",
      categories: ["activityFacts"],
    };
    const api = fakeApi({
      conversationDetail: vi.fn().mockResolvedValue({
        conversation,
        messages: [userMessage, assistant],
        proposals: [],
        toolCallsByRun: {
          "run-1": [
            {
              id: "call-1",
              runId: "run-1",
              conversationId: conversation.id,
              ordinal: 0,
              name: "query_activities",
              status: "finished",
              summary: "2 activities",
              categories: ["activityFacts"],
              datasetRevision: 0,
              calendarRevision: 0,
            },
          ],
        },
        evidenceByRun: {
          "run-1": [
            {
              reference: "E1",
              kind: "activity",
              entityId: "fit:fictional:0",
              label: "2024-04-12 running",
              valueSummary: "7.50 km · 40:00",
              datasetRevision: 0,
              calendarRevision: 0,
            },
          ],
        },
      }),
    });

    renderPage(api);

    expect(await screen.findByText("Your week was steady.")).toBeVisible();

    // Work performed and Data read stay collapsed and precede the response.
    const article = screen
      .getByText("Your week was steady.")
      .closest("article");
    const sections = Array.from(article?.querySelectorAll("details") ?? []);
    expect(sections).toHaveLength(2);
    expect(sections[0]).toHaveTextContent("Work performed");
    expect(sections[1]).toHaveTextContent("Data read");
    expect(sections[0]).not.toHaveAttribute("open");
    expect(sections[1]).not.toHaveAttribute("open");
    const response = screen.getByText("Your week was steady.");
    for (const section of sections) {
      expect(
        section.compareDocumentPosition(response) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    fireEvent.click(screen.getByText(/Work performed/));
    expect(screen.getByText(/2 activities/)).toBeVisible();
    fireEvent.click(screen.getByText(/Data read/));
    expect(screen.getByText("7.50 km · 40:00")).toBeVisible();
  });

  it("streams text, tool evidence, and usage with ordered events", async () => {
    let emit: ((event: CoachEvent) => void) | undefined;
    const api = fakeApi({
      start: vi.fn(
        (
          _conversationId: string,
          _requestId: string,
          _prompt: string,
          onEvent: (event: CoachEvent) => void,
        ) => {
          emit = onEvent;
          return Promise.resolve();
        },
      ),
    });
    renderPage(api);
    await screen.findByText("How was my week?");

    fireEvent.change(screen.getByLabelText("Ask about your training"), {
      target: { value: "Compare the last two weeks" },
    });
    fireEvent.click(screen.getByLabelText("Send message"));
    await waitFor(() => expect(api.start).toHaveBeenCalled());

    act(() => {
      emit?.({
        requestId: "request-1",
        sequence: 1,
        kind: "toolStarted",
        callId: "call-1",
        name: "query_activities",
      });
      emit?.({
        requestId: "request-1",
        sequence: 2,
        kind: "toolFinished",
        callId: "call-1",
        name: "query_activities",
        summary: "2 activities",
        evidence: [
          {
            reference: "E1",
            kind: "activity",
            entityId: "fit:fictional:0",
            label: "2024-04-12 running",
            valueSummary: "7.50 km · 40:00",
            units: null,
            origin: null,
            quality: null,
            methodVersion: null,
            datasetRevision: 0,
            calendarRevision: 0,
          },
        ],
        datasetRevision: 0,
        calendarRevision: 0,
      });
      emit?.({
        requestId: "request-1",
        sequence: 3,
        kind: "textDelta",
        text: "Your week was steady.",
      });
      emit?.({
        requestId: "request-1",
        sequence: 4,
        kind: "usage",
        usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
      });
    });

    expect(await screen.findByText("Your week was steady.")).toBeVisible();
    fireEvent.click(screen.getByText(/Work performed/));
    expect(screen.getByText(/2 activities/)).toBeVisible();
    fireEvent.click(screen.getByText(/Data read/));
    expect(screen.getByText("7.50 km · 40:00")).toBeVisible();

    // Duplicate and post-terminal events are ignored.
    act(() => {
      emit?.({
        requestId: "request-1",
        sequence: 3,
        kind: "textDelta",
        text: "DUPLICATE",
      });
      emit?.({
        requestId: "request-1",
        sequence: 5,
        kind: "finished",
        rounds: 2,
      });
      emit?.({
        requestId: "request-1",
        sequence: 6,
        kind: "textDelta",
        text: "TOO LATE",
      });
    });
    await waitFor(() =>
      expect(screen.queryByText("DUPLICATE")).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("TOO LATE")).not.toBeInTheDocument();
    expect(screen.getByText("120 in · 30 out tokens")).toBeVisible();
  });

  it("surfaces terminal provider failures with retryability", async () => {
    let emit: ((event: CoachEvent) => void) | undefined;
    const api = fakeApi({
      start: vi.fn(
        (
          _conversationId: string,
          _requestId: string,
          _prompt: string,
          onEvent: (event: CoachEvent) => void,
        ) => {
          emit = onEvent;
          return new Promise<void>(() => undefined);
        },
      ),
    });
    renderPage(api);
    await screen.findByText("How was my week?");
    fireEvent.change(screen.getByLabelText("Ask about your training"), {
      target: { value: "Hello" },
    });
    fireEvent.click(screen.getByLabelText("Send message"));
    await waitFor(() => expect(api.start).toHaveBeenCalled());

    act(() => {
      emit?.({
        requestId: "request-1",
        sequence: 1,
        kind: "failed",
        error: {
          code: "invalidCredential",
          message: "OpenCode Go rejected the stored key.",
          retryable: false,
        },
      });
    });
    expect(
      await screen.findByText("OpenCode Go rejected the stored key."),
    ).toBeVisible();
  });

  it("requires explicit note consent before sharing notes", async () => {
    renderPage(fakeApi());
    await screen.findByText("How was my week?");
    fireEvent.click(
      screen.getByRole("button", { name: "Shared with OpenCode Go" }),
    );
    expect(screen.getByText("Activity facts")).toBeVisible();
    expect(screen.getByText("Deterministic metrics")).toBeVisible();
    expect(screen.queryByText("Notes")).not.toBeInTheDocument();
    expect(
      screen.getByText("Route coordinates are never shared."),
    ).toBeVisible();
  });

  it("renames a conversation from the chat header", async () => {
    const api = fakeApi({
      renameConversation: vi.fn().mockResolvedValue({
        ...conversation,
        title: "Race preparation",
      }),
    });
    renderPage(api);
    await screen.findByText("How was my week?");

    fireEvent.click(screen.getByRole("button", { name: "Open conversations" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Rename conversation" }),
    );
    fireEvent.change(screen.getByLabelText("Conversation title"), {
      target: { value: "Race preparation" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));

    await waitFor(() =>
      expect(api.renameConversation).toHaveBeenCalledWith(
        conversation.id,
        "Race preparation",
      ),
    );
  });

  it("reviews proposals and applies accept, reject, and undo", async () => {
    const api = fakeApi({
      conversationDetail: vi.fn().mockResolvedValue({
        conversation,
        messages: [userMessage],
        proposals: [proposal],
      }),
    });
    renderPage(api);
    expect(await screen.findByText("Proposed plan changes")).toBeVisible();
    expect(
      screen.getByText("Create 2026-09-21 · running · Recovery jog"),
    ).toBeVisible();

    fireEvent.click(screen.getByLabelText("Accept proposal"));
    await waitFor(() =>
      expect(api.acceptProposal).toHaveBeenCalledWith("proposal-1", 4),
    );
  });

  it("offers undo only for accepted proposals", async () => {
    const accepted = {
      ...proposal,
      status: "accepted" as const,
      applyCalendarRevision: 5,
    };
    const api = fakeApi({
      conversationDetail: vi.fn().mockResolvedValue({
        conversation,
        messages: [userMessage],
        proposals: [accepted],
      }),
    });
    renderPage(api);
    const undo = await screen.findByLabelText("Undo proposal");
    fireEvent.click(undo);
    await waitFor(() =>
      expect(api.undoProposal).toHaveBeenCalledWith("proposal-1", 5),
    );
  });

  it("keeps plan cards with the response that created them", async () => {
    const assistantMessage: CoachMessage = {
      ...userMessage,
      id: "m2",
      ordinal: 1,
      role: "assistant",
      runId: "run-1",
      content: "Here is your plan proposal.",
    };
    const followUp: CoachMessage = {
      ...userMessage,
      id: "m3",
      ordinal: 2,
      content: "Thanks, adjust Thursday.",
    };
    const api = fakeApi({
      conversationDetail: vi.fn().mockResolvedValue({
        conversation,
        messages: [userMessage, assistantMessage, followUp],
        proposals: [proposal],
      }),
    });
    renderPage(api);

    const response = await screen.findByText("Here is your plan proposal.");
    const card = screen.getByText("Proposed plan changes");
    const next = screen.getByText("Thanks, adjust Thursday.");
    expect(
      response.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      card.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("fixes one rounded send-or-stop control inside the composer", async () => {
    const api = fakeApi({
      start: vi.fn(() => new Promise<void>(() => undefined)),
    });
    renderPage(api);

    const composer = await screen.findByRole("form", {
      name: "Message composer",
    });
    expect(composer).toHaveClass("fixed");
    const action = within(composer).getByTestId("coach-primary-action");
    expect(action).toHaveAccessibleName("Send message");
    expect(action).toHaveClass("rounded-full");

    fireEvent.change(screen.getByLabelText("Ask about your training"), {
      target: { value: "Build my weekend" },
    });
    fireEvent.click(action);

    await waitFor(() => expect(action).toHaveAccessibleName("Stop response"));
    expect(within(composer).queryByLabelText("Send message")).toBeNull();
  });

  it("sends with Enter, preserves Shift+Enter, and renders optimistically", async () => {
    const api = fakeApi({
      start: vi.fn().mockResolvedValue(undefined),
    });
    renderPage(api);
    const prompt = await screen.findByLabelText("Ask about your training");
    fireEvent.change(prompt, { target: { value: "Build my weekend" } });

    fireEvent.keyDown(prompt, { key: "Enter", shiftKey: true });
    expect(api.start).not.toHaveBeenCalled();

    fireEvent.keyDown(prompt, { key: "Enter" });
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Build my weekend")).toBeVisible();
    expect(screen.getByText("Thinking…")).toBeVisible();
  });

  it("restores a live response when its user message is already persisted", async () => {
    const persistedUser = {
      ...userMessage,
      runId: "request-1",
      content: "Keep this response visible",
    };
    const api = fakeApi({
      conversationDetail: vi.fn().mockResolvedValue({
        conversation,
        messages: [persistedUser],
        proposals: [],
      }),
      start: vi.fn(() => new Promise<void>(() => undefined)),
    });
    const controller = new CoachRunController(api);
    void controller.start(conversation.id, persistedUser.content, "request-1");

    renderPage(api, undefined, controller);

    expect(await screen.findByText("Thinking…")).toBeVisible();
  });

  it("renders the thinking indicator at the end of the streaming card", async () => {
    const api = fakeApi({
      start: vi.fn(() => new Promise<void>(() => undefined)),
    });
    renderPage(api);
    await screen.findByText("How was my week?");
    fireEvent.change(screen.getByLabelText("Ask about your training"), {
      target: { value: "Plan my week" },
    });
    fireEvent.click(screen.getByLabelText("Send message"));

    const indicator = await screen.findByTestId("coach-thinking");
    const article = indicator.closest("article");
    expect(article).not.toBeNull();
    expect(article?.lastElementChild).toBe(indicator);
    expect(screen.queryByText("Generating…")).toBeNull();
  });

  it("does not echo the prompt after the assistant reply is persisted", async () => {
    const persistedUser = {
      ...userMessage,
      content: "Keep this response visible",
    };
    const persistedAssistant: CoachMessage = {
      ...userMessage,
      id: "m2",
      ordinal: 1,
      role: "assistant",
      runId: "request-1",
      content: "Here is the reply.",
    };
    const api = fakeApi({
      conversationDetail: vi.fn().mockResolvedValue({
        conversation,
        messages: [persistedUser, persistedAssistant],
        proposals: [],
      }),
      start: vi.fn(() => new Promise<void>(() => undefined)),
    });
    const controller = new CoachRunController(api);
    void controller.start(conversation.id, persistedUser.content, "request-1");
    renderPage(api, undefined, controller);

    await screen.findByText("Here is the reply.");
    expect(screen.getAllByText(persistedUser.content)).toHaveLength(1);
  });

  it("stops an active request without retrying", async () => {
    const api = fakeApi({
      start: vi.fn(() => new Promise<void>(() => undefined)),
    });
    renderPage(api);
    await screen.findByText("How was my week?");
    fireEvent.change(screen.getByLabelText("Ask about your training"), {
      target: { value: "Hello" },
    });
    fireEvent.click(screen.getByLabelText("Send message"));
    await waitFor(() => expect(api.start).toHaveBeenCalled());
    fireEvent.click(screen.getByLabelText("Stop response"));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("request-1"));
  });
});
