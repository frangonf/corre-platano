import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Menu, Send, Square, X } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { Button } from "@/components/ui/button";
import {
  COACH_MAX_USER_MESSAGE_CHARS,
  CONSENT_CATEGORY_LABELS,
  type CoachApi,
  type CoachConversation,
  type CoachEvidence,
  type CoachMessage,
  type CoachProposal,
  type CoachToolCall,
  conversationTitle,
  createRequestId as defaultRequestId,
} from "@/lib/coach";
import { tauriCoach } from "@/lib/coach";
import { useSoftwareKeyboard } from "@/lib/use-software-keyboard";
import { cn } from "@/lib/utils";

import { ConstrainedMarkdown } from "./markdown";
import { ProposalCard } from "./ProposalCard";
import { CoachRunController, type CoachRunState } from "./run-controller";
import { ThinkingIndicator } from "./ThinkingIndicator";
import {
  coachConfigQuery,
  coachConversationQuery,
  coachConversationsQuery,
  coachKeys,
} from "./queries";

export type CoachPageProps = {
  api?: CoachApi | undefined;
  runController?: CoachRunController | undefined;
  conversationId?: string | undefined;
  onSelectConversation?:
    ((conversationId: string | undefined) => void) | undefined;
  createRequestId?: (() => string) | undefined;
};

const TOOL_LABELS: Record<string, string> = {
  query_activities: "Reading activities",
  get_activity_detail: "Reading activity detail",
  get_training_summary: "Summarizing training",
  get_metric_series: "Reading metric series",
  get_goals_and_schedule: "Reading goals and schedule",
  search_notes: "Searching notes",
  propose_plan_changes: "Preparing a plan proposal",
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

// Scroll to the true end of the log, not just the last element, so the
// composer-clearing bottom padding keeps the stream cursor in view above the
// fixed composer. Depending on the layout the message log itself scrolls or
// the page does, so move whichever one can actually move.
function scrollLogToLatest(log: HTMLDivElement | null) {
  if (!log) return;
  const scroller =
    log.scrollHeight > log.clientHeight + 1 ? log : document.scrollingElement;
  if (!scroller) return;
  scroller.scrollTop = scroller.scrollHeight;
}

function messageTime(timestampSeconds: number): string {
  return new Date(timestampSeconds * 1_000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function CoachPage({
  api = tauriCoach,
  runController,
  conversationId,
  onSelectConversation,
  createRequestId = defaultRequestId,
}: CoachPageProps) {
  const queryClient = useQueryClient();
  const { visible: keyboardVisible, offset: keyboardOffset } =
    useSoftwareKeyboard();
  const [localRunController] = useState(() => new CoachRunController(api));
  const runs = runController ?? localRunController;
  const run = useSyncExternalStore(runs.subscribe, runs.getSnapshot);
  const [draft, setDraft] = useState("");
  const [actionError, setActionError] = useState<string>();
  const [showConsent, setShowConsent] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [followLatest, setFollowLatest] = useState(true);
  const messageLogRef = useRef<HTMLDivElement>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const selectedId = conversationId;

  const configQuery = useQuery(coachConfigQuery(api));
  const conversationsQuery = useQuery(coachConversationsQuery(api));
  const detailQuery = useQuery({
    ...coachConversationQuery(api, selectedId ?? ""),
    enabled: Boolean(selectedId),
  });

  const selectConversation = (id: string | undefined) => {
    setActionError(undefined);
    setEditingTitle(false);
    setPanelOpen(false);
    onSelectConversation?.(id);
  };

  const acceptMutation = useMutation({
    mutationFn: (proposal: CoachProposal) =>
      api.acceptProposal(proposal.id, proposal.baseCalendarRevision),
    onSuccess: () => {
      setActionError(undefined);
      void queryClient.invalidateQueries({ queryKey: coachKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["planner"] });
    },
    onError: (error: unknown) => setActionError(String(error)),
  });
  const rejectMutation = useMutation({
    mutationFn: (proposal: CoachProposal) => api.rejectProposal(proposal.id),
    onSuccess: () => {
      setActionError(undefined);
      void queryClient.invalidateQueries({ queryKey: coachKeys.all });
    },
    onError: (error: unknown) => setActionError(String(error)),
  });
  const undoMutation = useMutation({
    mutationFn: (proposal: CoachProposal) =>
      api.undoProposal(
        proposal.id,
        proposal.applyCalendarRevision ?? proposal.baseCalendarRevision,
      ),
    onSuccess: () => {
      setActionError(undefined);
      void queryClient.invalidateQueries({ queryKey: coachKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["planner"] });
    },
    onError: (error: unknown) => setActionError(String(error)),
  });

  function startRequest(conversationId: string, prompt: string) {
    if (run?.status === "streaming") return;
    setActionError(undefined);
    try {
      void runs.start(conversationId, prompt, createRequestId(), () => {
        void queryClient.invalidateQueries({ queryKey: coachKeys.all });
      });
      setDraft("");
      setFollowLatest(true);
      composerRef.current?.focus();
    } catch (error) {
      setActionError(String(error));
    }
  }

  async function sendMessage() {
    const prompt = draft.trim();
    if (!prompt || run?.status === "streaming") return;
    let conversationId = selectedId;
    if (!conversationId) {
      // First message in the fresh-conversation screen: persist the
      // conversation only when the owner actually sends something.
      try {
        const conversation = await api.createConversation();
        void queryClient.invalidateQueries({
          queryKey: coachKeys.conversations,
        });
        selectConversation(conversation.id);
        conversationId = conversation.id;
      } catch (error) {
        setActionError(String(error));
        return;
      }
    }
    startRequest(conversationId, prompt);
  }

  async function stopRequest() {
    try {
      await runs.stop();
    } catch (error) {
      setActionError(String(error));
    }
  }

  async function renameConversation() {
    if (!activeConversation) return;
    try {
      await api.renameConversation(
        activeConversation.id,
        titleDraft.trim() || undefined,
      );
      setEditingTitle(false);
      setActionError(undefined);
      await queryClient.invalidateQueries({ queryKey: coachKeys.all });
    } catch (error) {
      setActionError(String(error));
    }
  }

  async function newConversation() {
    try {
      const conversation = await api.createConversation();
      await queryClient.invalidateQueries({
        queryKey: coachKeys.conversations,
      });
      selectConversation(conversation.id);
    } catch (error) {
      setActionError(String(error));
    }
  }

  const conversations = conversationsQuery.data ?? [];
  const detail = detailQuery.data;
  const activeConversation = detail?.conversation;
  const enabledCategories = configQuery.data?.enabledCategories ?? [];
  const messages: CoachMessage[] = useMemo(
    () => detail?.messages ?? [],
    [detail],
  );
  const proposals = useMemo(() => {
    const ordered = [...(detail?.proposals ?? [])];
    ordered.sort(
      (left, right) =>
        left.createdAtUtc - right.createdAtUtc ||
        left.id.localeCompare(right.id),
    );
    return ordered;
  }, [detail]);
  const visibleRun = run?.conversationId === selectedId ? run : undefined;
  const assistantRunIsPersisted = Boolean(
    visibleRun &&
    messages.some(
      (message) =>
        message.role === "assistant" && message.runId === visibleRun.requestId,
    ),
  );
  const lastUserOrdinal = messages.reduce(
    (latest, message) =>
      message.role === "user" && message.ordinal > latest
        ? message.ordinal
        : latest,
    -1,
  );
  const userRunIsPersisted = Boolean(
    visibleRun &&
    messages.some(
      (message) =>
        message.role === "user" &&
        (message.runId === visibleRun.requestId ||
          // Stored user messages do not carry a run id, so match the newest
          // user message so the optimistic bubble does not echo the prompt
          // once the assistant reply pushes it out of the last-message slot.
          (message.ordinal === lastUserOrdinal &&
            message.content === visibleRun.prompt)),
    ),
  );
  const activeElsewhere =
    run?.status === "streaming" && run.conversationId !== selectedId;

  // Plan cards belong to the run that proposed them, so they render directly
  // after that run's assistant message instead of at the end of the log.
  const proposalsByRun = useMemo(() => {
    const byRun = new Map<string, CoachProposal[]>();
    for (const proposal of proposals) {
      if (!proposal.runId) continue;
      const runProposals = byRun.get(proposal.runId);
      if (runProposals) {
        runProposals.push(proposal);
      } else {
        byRun.set(proposal.runId, [proposal]);
      }
    }
    return byRun;
  }, [proposals]);
  const anchoredRunIds = useMemo(() => {
    const runIds = new Set<string>();
    for (const message of messages) {
      if (message.role === "assistant" && message.runId) {
        runIds.add(message.runId);
      }
    }
    if (visibleRun && !assistantRunIsPersisted) {
      runIds.add(visibleRun.requestId);
    }
    return runIds;
  }, [messages, visibleRun, assistantRunIsPersisted]);
  // Proposals from runs with no rendered message (for example a failed run
  // that never stored assistant text) stay visible at the end of the log.
  const orphanProposals = useMemo(
    () =>
      proposals.filter(
        (proposal) => !proposal.runId || !anchoredRunIds.has(proposal.runId),
      ),
    [proposals, anchoredRunIds],
  );
  const runAnnouncement =
    run?.status === "streaming"
      ? run.tools.some((tool) => !tool.summary)
        ? "Coach is using local tools."
        : "Coach is generating a response."
      : run?.status === "finished"
        ? "Coach response complete."
        : run?.status === "cancelled"
          ? "Coach request cancelled."
          : run?.status === "failed"
            ? "Coach request failed."
            : "";

  const renderProposalCards = (items: CoachProposal[]) => {
    if (items.length === 0) return null;
    const busy =
      acceptMutation.isPending ||
      rejectMutation.isPending ||
      undoMutation.isPending;
    return (
      <div className="space-y-3">
        {items.map((proposal) => (
          <ProposalCard
            key={proposal.id}
            proposal={proposal}
            busy={busy}
            error={busy ? undefined : actionError}
            onAccept={() => acceptMutation.mutate(proposal)}
            onReject={() => rejectMutation.mutate(proposal)}
            onUndo={() => undoMutation.mutate(proposal)}
          />
        ))}
      </div>
    );
  };

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    composer.style.height = "0px";
    composer.style.height = `${Math.min(composer.scrollHeight, 192)}px`;
  }, [draft]);

  useEffect(() => {
    if (followLatest) scrollLogToLatest(messageLogRef.current);
  }, [followLatest, messages.length, proposals.length, run?.status, run?.text]);

  return (
    <section className="mt-8 flex flex-1 flex-col">
      <header className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Open conversations"
          aria-expanded={panelOpen}
          aria-controls="coach-conversations"
          className="grid size-11 shrink-0 place-items-center rounded-full border border-white/15 hover:bg-white/5"
          onClick={() => setPanelOpen(true)}
        >
          <Menu className="size-5" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <h1 className="text-2xl font-black">Coach</h1>
          <p className="truncate text-sm text-stone-400">
            {activeConversation
              ? conversationTitle(activeConversation)
              : "Grounded in your local training data"}
          </p>
        </div>
      </header>

      {panelOpen ? (
        <>
          <button
            type="button"
            aria-hidden="true"
            tabIndex={-1}
            className="fixed inset-0 z-30 bg-black/60"
            onClick={() => setPanelOpen(false)}
          />
          <aside
            id="coach-conversations"
            role="dialog"
            aria-modal="true"
            aria-label="Conversations"
            className="fixed inset-y-0 left-0 z-40 flex w-[min(22rem,88vw)] flex-col border-r border-white/10 bg-stone-950 p-4 shadow-2xl"
          >
            <header className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">Conversations</h2>
              <button
                type="button"
                aria-label="Close conversations"
                className="grid size-11 place-items-center rounded-full hover:bg-white/10"
                onClick={() => setPanelOpen(false)}
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </header>
            <Button
              className="mt-4 w-full"
              onClick={() => void newConversation()}
            >
              New conversation
            </Button>
            <nav
              aria-label="Conversation history"
              className="mt-4 flex-1 space-y-2 overflow-y-auto"
            >
              {conversations.length === 0 ? (
                <p className="p-3 text-sm text-stone-400">
                  No conversations yet.
                </p>
              ) : (
                conversations.map((conversation) => (
                  <ConversationButton
                    key={conversation.id}
                    conversation={conversation}
                    active={conversation.id === selectedId}
                    onSelect={() => selectConversation(conversation.id)}
                  />
                ))
              )}
            </nav>
            {activeConversation ? (
              <section className="mt-4 border-t border-white/10 pt-4">
                {editingTitle ? (
                  <form
                    className="space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void renameConversation();
                    }}
                  >
                    <label className="sr-only" htmlFor="coach-title">
                      Conversation title
                    </label>
                    <input
                      id="coach-title"
                      value={titleDraft}
                      maxLength={120}
                      autoFocus
                      onChange={(event) => setTitleDraft(event.target.value)}
                      className="h-11 w-full rounded-xl border border-white/15 bg-stone-900 px-3 text-sm"
                    />
                    <div className="flex gap-2">
                      <Button type="submit" aria-label="Save title">
                        Save
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditingTitle(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      className="flex-1"
                      variant="outline"
                      aria-label="Rename conversation"
                      onClick={() => {
                        setTitleDraft(activeConversation.title ?? "");
                        setEditingTitle(true);
                      }}
                    >
                      Rename
                    </Button>
                    <Button
                      className="flex-1"
                      variant="outline"
                      aria-label="Delete conversation"
                      onClick={() => {
                        if (
                          !window.confirm(
                            "Delete this conversation? Accepted planner changes remain in your calendar.",
                          )
                        ) {
                          return;
                        }
                        void api
                          .deleteConversation(activeConversation.id)
                          .then(() => {
                            void queryClient.invalidateQueries({
                              queryKey: coachKeys.all,
                            });
                            selectConversation(undefined);
                          })
                          .catch((error: unknown) =>
                            setActionError(String(error)),
                          );
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </section>
            ) : null}
          </aside>
        </>
      ) : null}

      {configQuery.data && !configQuery.data.keyConfigured ? (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-yellow-300/30 bg-yellow-300/5 p-4 text-sm text-yellow-100"
        >
          Add your OpenCode Go key in{" "}
          <Link to="/settings" className="underline">
            Settings
          </Link>{" "}
          to use the coach. Local conversations stay readable without a key.
        </div>
      ) : null}

      <section
        aria-label="Current conversation"
        className="mt-4 flex w-full flex-1 flex-col"
      >
        {selectedId && detailQuery.isLoading ? (
          <p role="status" className="p-6 text-sm text-stone-400">
            Loading conversation…
          </p>
        ) : (
          <>
            <div className="relative flex-1 overflow-hidden">
              <div
                ref={messageLogRef}
                role="log"
                aria-live="off"
                aria-label="Coach conversation"
                className="h-full space-y-4 overflow-y-auto p-2 pb-64 sm:p-5 sm:pb-64"
                style={
                  keyboardVisible
                    ? { paddingBottom: `calc(${keyboardOffset}px + 16rem)` }
                    : undefined
                }
                onScroll={() => {
                  const log = messageLogRef.current;
                  if (!log) return;
                  setFollowLatest(
                    log.scrollHeight - log.scrollTop - log.clientHeight < 80,
                  );
                }}
              >
                {messages.map((message) => (
                  <div key={message.id} className="space-y-4">
                    <MessageBubble
                      message={message}
                      evidence={
                        message.runId
                          ? (detail?.evidenceByRun?.[message.runId] ?? [])
                          : []
                      }
                      toolCalls={
                        message.runId
                          ? (detail?.toolCallsByRun?.[message.runId] ?? [])
                          : []
                      }
                    />
                    {message.role === "assistant"
                      ? renderProposalCards(
                          proposalsByRun.get(message.runId ?? "") ?? [],
                        )
                      : null}
                  </div>
                ))}
                {messages.length === 0 && !visibleRun ? (
                  <SuggestedPrompts onSelect={setDraft} />
                ) : null}
                {visibleRun && !userRunIsPersisted ? (
                  <article
                    className="ml-auto max-w-[52rem] rounded-2xl border border-white/10 bg-white/[0.06] p-4"
                    data-role="user"
                  >
                    <p className="text-sm whitespace-pre-wrap">
                      {visibleRun.prompt}
                    </p>
                  </article>
                ) : null}
                {visibleRun && !assistantRunIsPersisted ? (
                  <LiveAssistantBubble run={visibleRun} />
                ) : null}
                {visibleRun && !assistantRunIsPersisted
                  ? renderProposalCards(
                      proposalsByRun.get(visibleRun.requestId) ?? [],
                    )
                  : null}
                {visibleRun?.status === "cancelled" ? (
                  <p role="status" className="text-xs text-stone-400">
                    Request cancelled. Partial output stays local and is never
                    retried automatically.
                  </p>
                ) : null}
                {visibleRun?.status === "failed" && visibleRun.error ? (
                  <div className="space-y-2">
                    <p role="alert" className="text-xs text-red-300">
                      {visibleRun.error.message}
                      {visibleRun.error.retryable ? " You can retry." : ""}
                    </p>
                    {visibleRun.error.code === "missingCredential" ||
                    visibleRun.error.code === "invalidCredential" ? (
                      <Link
                        to="/settings"
                        className="inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-semibold"
                      >
                        Update provider key
                      </Link>
                    ) : visibleRun.error.retryable ? (
                      <Button
                        variant="outline"
                        onClick={() =>
                          startRequest(
                            visibleRun.conversationId,
                            visibleRun.prompt,
                          )
                        }
                      >
                        Retry request
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {renderProposalCards(orphanProposals)}
                <div ref={messageEndRef} />
              </div>
              {!followLatest ? (
                <button
                  type="button"
                  className="absolute right-4 bottom-52 rounded-full border border-white/15 bg-stone-900 px-3 py-2 text-xs font-medium shadow-lg"
                  style={
                    keyboardVisible
                      ? { bottom: `calc(${keyboardOffset}px + 13rem)` }
                      : undefined
                  }
                  onClick={() => {
                    setFollowLatest(true);
                    scrollLogToLatest(messageLogRef.current);
                  }}
                >
                  Jump to latest
                </button>
              ) : null}
            </div>

            <form
              aria-label="Message composer"
              className="fixed inset-x-0 z-20 px-4"
              style={{
                bottom: keyboardVisible
                  ? `calc(${keyboardOffset}px + max(0.5rem, env(safe-area-inset-bottom)))`
                  : "calc(4.5rem + env(safe-area-inset-bottom))",
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage();
              }}
            >
              <div className="mx-auto max-w-5xl rounded-3xl border border-white/15 bg-stone-950/95 p-2 shadow-2xl backdrop-blur">
                <label className="sr-only" htmlFor="coach-prompt">
                  Ask about your training
                </label>
                <div className="relative">
                  <textarea
                    id="coach-prompt"
                    ref={composerRef}
                    value={draft}
                    maxLength={COACH_MAX_USER_MESSAGE_CHARS}
                    rows={2}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void sendMessage();
                      }
                    }}
                    className="max-h-48 min-h-20 w-full resize-none rounded-2xl bg-stone-900 p-3 pr-16 pb-10 text-stone-50 ring-yellow-300 outline-none focus:ring-2"
                    placeholder="Ask about your training…"
                  />
                  <button
                    type="button"
                    data-testid="coach-primary-action"
                    aria-label={
                      run?.status === "streaming"
                        ? "Stop response"
                        : "Send message"
                    }
                    disabled={
                      run?.status === "streaming"
                        ? false
                        : !configQuery.data?.keyConfigured || !draft.trim()
                    }
                    onClick={() => {
                      if (run?.status === "streaming") {
                        void stopRequest();
                      } else {
                        void sendMessage();
                      }
                    }}
                    className="absolute right-2 bottom-2 grid size-11 place-items-center rounded-full bg-yellow-300 text-stone-950 transition-colors hover:bg-yellow-200 disabled:pointer-events-none disabled:opacity-40"
                  >
                    {run?.status === "streaming" ? (
                      <Square
                        className="size-4 fill-current"
                        aria-hidden="true"
                      />
                    ) : (
                      <Send className="size-5" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <div className="flex min-h-6 items-center gap-3 px-2 text-xs text-stone-500">
                  {visibleRun?.usage ? (
                    <span>
                      {visibleRun.usage.inputTokens ?? "?"} in ·{" "}
                      {visibleRun.usage.outputTokens ?? "?"} out tokens
                    </span>
                  ) : null}
                  <span>
                    {draft.length.toLocaleString()}/
                    {COACH_MAX_USER_MESSAGE_CHARS.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    className="ml-auto underline"
                    onClick={() => setShowConsent((current) => !current)}
                  >
                    Shared with OpenCode Go
                  </button>
                </div>
                {activeElsewhere ? (
                  <p role="status" className="px-2 text-xs text-yellow-200">
                    A response is still running in another conversation.
                  </p>
                ) : null}
                {showConsent ? (
                  <ul className="space-y-1 px-2 text-xs text-stone-400">
                    <li>Current message and completed prior messages</li>
                    {enabledCategories.map((category) => (
                      <li key={category}>
                        {CONSENT_CATEGORY_LABELS[category].label}
                      </li>
                    ))}
                    <li>Route coordinates are never shared.</li>
                  </ul>
                ) : null}
                {actionError ? (
                  <p role="alert" className="px-2 text-xs text-red-300">
                    {actionError}
                  </p>
                ) : null}
                <p className="sr-only" aria-live="polite" aria-atomic="true">
                  {runAnnouncement}
                </p>
              </div>
            </form>
          </>
        )}
      </section>
    </section>
  );
}

function SuggestedPrompts({
  onSelect,
}: {
  onSelect: (prompt: string) => void;
}) {
  const prompts = [
    "Summarize my last two weeks of training.",
    "What should I focus on in my next run?",
    "Review my schedule and suggest a balanced week.",
  ];
  return (
    <section className="rounded-2xl border border-dashed border-white/15 p-5">
      <h3 className="text-sm font-semibold">Start with your local history</h3>
      <p className="mt-1 text-xs leading-5 text-stone-400">
        The coach retrieves only the categories enabled in Settings.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {prompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="rounded-full border border-white/15 px-3 py-2 text-left text-xs text-stone-300 hover:bg-white/5"
            onClick={() => onSelect(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>
    </section>
  );
}

function LiveAssistantBubble({ run }: { run: CoachRunState }) {
  const activeTool = run.tools.find((tool) => !tool.summary);
  const evidence = run.tools.flatMap((tool) => tool.evidence);
  // The status line lives at the stream cursor, not in the header: while text
  // arrives it renders below the text, and before the first token it is the
  // only content in the card, so it is always the last thing on screen.
  const thinkingStates =
    run.status !== "streaming"
      ? []
      : activeTool
        ? [toolLabel(activeTool.name)]
        : ["Thinking…", "Reasoning…", "Composing…"];
  return (
    <article className="max-w-[52rem] rounded-2xl border border-white/10 bg-stone-900 p-4">
      <div className="mb-2">
        <span className="text-xs font-semibold tracking-wide text-yellow-200 uppercase">
          AI coach
        </span>
      </div>
      {run.tools.length > 0 ? (
        <CollapsibleSection
          title="Work performed"
          detail={
            run.maxToolCalls
              ? `${run.tools.length} of up to ${run.maxToolCalls} tool calls`
              : `${run.tools.length}`
          }
        >
          <ul className="space-y-2">
            {run.tools.map((tool) => (
              <li key={tool.callId} className="text-xs text-lime-200">
                {tool.summary ? "✓" : "…"} {toolLabel(tool.name)}
                {tool.summary ? ` · ${tool.summary}` : ""}
              </li>
            ))}
          </ul>
        </CollapsibleSection>
      ) : null}
      {evidence.length > 0 ? (
        <CollapsibleSection title="Data read" detail={`${evidence.length}`}>
          <EvidenceList evidence={evidence} />
        </CollapsibleSection>
      ) : null}
      {run.text ? (
        <div className="relative">
          <ConstrainedMarkdown
            text={run.text}
            evidenceReferences={evidence.map((item) => item.reference)}
          />
          {thinkingStates.length > 0 ? (
            <div className="mt-2">
              <ThinkingIndicator states={thinkingStates} className="text-sm" />
            </div>
          ) : null}
        </div>
      ) : thinkingStates.length > 0 ? (
        <ThinkingIndicator states={thinkingStates} className="text-sm" />
      ) : (
        <p className="text-sm text-stone-400">
          {run.status === "cancelled"
            ? "Stopped before any response text was generated."
            : "No response text was generated."}
        </p>
      )}
    </article>
  );
}

function ConversationButton({
  conversation,
  active,
  onSelect,
}: {
  conversation: CoachConversation;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? "true" : undefined}
      className={cn(
        "w-full rounded-2xl border px-4 py-3 text-left text-sm transition-colors",
        active
          ? "border-yellow-300/50 bg-yellow-300/10 text-yellow-100"
          : "border-white/10 bg-white/[0.03] text-stone-300 hover:bg-white/[0.07]",
      )}
    >
      <span className="block truncate font-medium">
        {conversationTitle(conversation)}
      </span>
      <span className="mt-0.5 block text-xs text-stone-500">
        {conversation.messageCount} messages
      </span>
    </button>
  );
}

function MessageBubble({
  message,
  evidence,
  toolCalls,
}: {
  message: CoachMessage;
  evidence: CoachEvidence[];
  toolCalls: CoachToolCall[];
}) {
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);
  const statusLabel =
    message.status === "complete"
      ? undefined
      : message.status === "cancelled"
        ? "Cancelled"
        : message.status === "interrupted"
          ? "Interrupted"
          : "Failed";
  return (
    <article
      className={cn(
        "max-w-[52rem] rounded-2xl border p-4",
        isUser
          ? "ml-auto border-white/10 bg-white/[0.06]"
          : "border-white/10 bg-stone-900",
      )}
      data-role={message.role}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="text-xs font-semibold tracking-wide text-stone-400 uppercase">
          {isUser ? "You" : "AI coach"}
        </span>
        <div className="flex items-center gap-3">
          <time
            dateTime={new Date(message.createdAtUtc * 1_000).toISOString()}
            className="text-xs text-stone-500"
          >
            {messageTime(message.createdAtUtc)}
          </time>
          {!isUser ? (
            <button
              type="button"
              className="text-xs text-stone-500 underline hover:text-stone-200"
              onClick={() => {
                if (!navigator.clipboard) return;
                void navigator.clipboard
                  .writeText(message.content)
                  .then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1_500);
                  })
                  .catch(() => undefined);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          ) : null}
        </div>
      </div>
      {statusLabel ? (
        <p className="mb-2 text-xs text-amber-200">{statusLabel}</p>
      ) : null}
      {!isUser && toolCalls.length > 0 ? (
        <ToolReceiptList toolCalls={toolCalls} />
      ) : null}
      {!isUser && evidence.length > 0 ? (
        <CollapsibleSection title="Data read" detail={`${evidence.length}`}>
          <EvidenceList evidence={evidence} />
        </CollapsibleSection>
      ) : null}
      {isUser ? (
        <p className="text-sm whitespace-pre-wrap">{message.content}</p>
      ) : (
        <ConstrainedMarkdown
          text={message.content}
          evidenceReferences={evidence.map((item) => item.reference)}
        />
      )}
    </article>
  );
}

function CollapsibleSection({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string | undefined;
  children: ReactNode;
}) {
  return (
    <details className="mb-4 rounded-xl border border-white/10 bg-white/[0.025] p-3">
      <summary className="cursor-pointer text-xs font-medium text-stone-300">
        {title}
        {detail ? ` · ${detail}` : ""}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

function ToolReceiptList({ toolCalls }: { toolCalls: CoachToolCall[] }) {
  return (
    <CollapsibleSection title="Work performed" detail={`${toolCalls.length}`}>
      <ul className="space-y-2">
        {toolCalls.map((tool) => (
          <li key={tool.id} className="text-xs text-stone-400">
            <span className="text-lime-200">
              {tool.status === "finished"
                ? "✓"
                : tool.status === "failed"
                  ? "!"
                  : "…"}{" "}
              {toolLabel(tool.name)}
            </span>
            {tool.summary ? ` · ${tool.summary}` : ""}
          </li>
        ))}
      </ul>
    </CollapsibleSection>
  );
}

function EvidenceList({ evidence }: { evidence: CoachEvidence[] }) {
  if (evidence.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {evidence.map((item) => (
        <li key={item.reference} id={`coach-evidence-${item.reference}`}>
          <EvidenceCard evidence={item} />
        </li>
      ))}
    </ul>
  );
}

function EvidenceCard({ evidence }: { evidence: CoachEvidence }) {
  const body = (
    <>
      <span className="block text-xs font-medium text-stone-100">
        {evidence.label}
      </span>
      <span className="mt-0.5 block text-xs text-stone-400">
        {evidence.valueSummary}
      </span>
      {evidence.methodVersion ? (
        <span className="mt-0.5 block text-[0.65rem] text-stone-500">
          {evidence.methodVersion}
        </span>
      ) : null}
    </>
  );
  const className =
    "block max-w-64 rounded-xl border border-lime-300/25 bg-lime-300/[0.05] px-3 py-2";
  if (evidence.kind === "activity" || evidence.kind === "lap") {
    const activityId =
      evidence.kind === "lap"
        ? (evidence.entityId.split(":lap:", 1)[0] ?? evidence.entityId)
        : evidence.entityId;
    return (
      <Link
        to="/activities/$activityId"
        params={{ activityId }}
        className={cn(className, "hover:bg-lime-300/10")}
      >
        {body}
      </Link>
    );
  }
  if (evidence.kind === "plan") {
    return (
      <Link to="/plan" className={cn(className, "hover:bg-lime-300/10")}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}
