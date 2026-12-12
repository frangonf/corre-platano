import { useSchedule } from "@/features/planner/useSchedule";
import type { PlannerApi } from "@/lib/planner";
import { formatSport } from "@/features/activities/format";
import { formattingLocale } from "@/lib/locale";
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
  type CoachErrorCode,
  type CoachMessage,
  type CoachProposal,
  type CoachToolCall,
  conversationTitle,
  createRequestId as defaultRequestId,
} from "@/lib/coach";
import { tauriCoach } from "@/lib/coach";
import { useSoftwareKeyboard } from "@/lib/use-software-keyboard";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages.js";

import { ConstrainedMarkdown } from "./markdown";
import { SingleQuestion } from "./SingleQuestion";
import { ProposalCard } from "./ProposalCard";
import { CoachRunController, type CoachRunState } from "./run-controller";
import { ThinkingIndicator } from "./ThinkingIndicator";
import {
  coachConfigQuery,
  coachConversationQuery,
  coachConversationsQuery,
  coachKeys,
} from "./queries";

type CoachContext =
  | { kind: "activity"; localDate: string; startTimeUtc: number }
  | { kind: "week" | "block" | "progress"; localDate?: string | undefined };

export type CoachPageProps = {
  context?: CoachContext | undefined;
  planner?: Pick<PlannerApi, "context">;
  api?: CoachApi | undefined;
  runController?: CoachRunController | undefined;
  conversationId?: string | undefined;
  onSelectConversation?:
    ((conversationId: string | undefined) => void) | undefined;
  createRequestId?: (() => string) | undefined;
};

const TOOL_LABELS: Record<string, () => string> = {
  query_activities: m.coach_tool_query_activities,
  get_activity_detail: m.coach_tool_get_activity_detail,
  get_training_summary: m.coach_tool_get_training_summary,
  get_metric_series: m.coach_tool_get_metric_series,
  get_goals_and_schedule: m.coach_tool_get_goals_and_schedule,
  search_notes: m.coach_tool_search_notes,
  propose_plan_changes: m.coach_tool_propose_plan_changes,
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name]?.() ?? m.coach_tool_unknown();
}

const ERROR_LABELS: Record<CoachErrorCode | "desktopOnly", () => string> = {
  missingCredential: m.coach_error_missing_credential,
  invalidCredential: m.coach_error_invalid_credential,
  offline: m.coach_error_offline,
  timeout: m.coach_error_timeout,
  rateLimited: m.coach_error_rate_limited,
  modelUnavailable: m.coach_error_model_unavailable,
  providerProtocol: m.coach_error_provider_protocol,
  malformedToolArguments: m.coach_error_tool_arguments,
  toolLimitExceeded: m.coach_error_tool_limit,
  localDataChanged: m.coach_error_local_data_changed,
  storageFailure: m.coach_error_storage,
  cancelled: m.coach_error_cancelled,
  desktopOnly: m.coach_error_desktop_only,
};

function errorSummary(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  // Even unexpected transport errors can include a private prompt or response.
  if (typeof code !== "string" || !Object.hasOwn(ERROR_LABELS, code))
    return m.common_error_generic();
  return ERROR_LABELS[code as keyof typeof ERROR_LABELS]();
}

function ErrorNotice({
  error,
  retryable,
  className,
}: {
  error: unknown;
  retryable?: boolean | undefined;
  className?: string | undefined;
}) {
  const summary = errorSummary(error);
  return (
    <div role="alert" className={className}>
      <p>
        {summary}
        {retryable ? ` ${m.coach_error_retry_hint()}` : ""}
      </p>
    </div>
  );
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
  return new Date(timestampSeconds * 1_000).toLocaleTimeString(
    formattingLocale(),
    {
      timeStyle: "short",
    },
  );
}

export function CoachPage({
  api = tauriCoach,
  planner,
  context,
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
  const opening = useRef(false);
  const [openingConversation, setOpeningConversation] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  const [showConsent, setShowConsent] = useState(false);
  const [singleOpen, setSingleOpen] = useState(false);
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
      void queryClient.invalidateQueries({ queryKey: ["planner-calendar"] });
    },
    onError: (error: unknown) => setActionError(error),
  });
  const rejectMutation = useMutation({
    mutationFn: (proposal: CoachProposal) => api.rejectProposal(proposal.id),
    onSuccess: () => {
      setActionError(undefined);
      void queryClient.invalidateQueries({ queryKey: coachKeys.all });
    },
    onError: (error: unknown) => setActionError(error),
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
      void queryClient.invalidateQueries({ queryKey: ["planner-calendar"] });
    },
    onError: (error: unknown) => setActionError(error),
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
      setActionError(error);
    }
  }

  async function sendMessage() {
    const prompt = draft.trim();
    if (
      !prompt ||
      run?.status === "streaming" ||
      !configQuery.data?.keyConfigured ||
      opening.current
    )
      return;
    let conversationId = selectedId;
    if (!conversationId) {
      // First message in the fresh-conversation screen: persist the
      // conversation only when the owner actually sends something.
      try {
        opening.current = true;
        setOpeningConversation(true);
        const conversation = await api.createConversation();
        void queryClient.invalidateQueries({
          queryKey: coachKeys.conversations,
        });
        selectConversation(conversation.id);
        conversationId = conversation.id;
      } catch (error) {
        setActionError(error);
        return;
      } finally {
        opening.current = false;
        setOpeningConversation(false);
      }
    }
    startRequest(conversationId, prompt);
  }

  async function stopRequest() {
    try {
      await runs.stop();
    } catch (error) {
      setActionError(error);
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
      setActionError(error);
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
      setActionError(error);
    }
  }

  const conversations = conversationsQuery.data ?? [];
  const detail = detailQuery.data;
  const activeConversation = detail?.conversation;
  const enabledCategories = configQuery.data?.enabledCategories ?? [];
  const allowed =
    context?.kind === "activity"
      ? enabledCategories.includes("activityFacts")
      : enabledCategories.includes("goalsAndSchedule");
  const question =
    !context || !allowed
      ? undefined
      : context.kind === "activity"
        ? m.ux_activity_prompt({
            date: context.localDate,
            time: new Date(context.startTimeUtc * 1000)
              .toISOString()
              .slice(0, 19)
              .replace("T", " "),
          })
        : context.kind === "block" && context.localDate
          ? m.rd_block_prompt({ date: context.localDate })
          : context.kind === "week" && context.localDate
            ? m.ux_plan_prompt({ date: context.localDate })
            : m.ux_goal_prompt();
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
  const schedule = useSchedule(
    planner,
    proposals.some((p) => p.status === "pending"),
  );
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
        ? m.coach_announcement_tools()
        : m.coach_announcement_generating()
      : run?.status === "finished"
        ? m.coach_announcement_complete()
        : run?.status === "cancelled"
          ? m.coach_announcement_cancelled()
          : run?.status === "failed"
            ? m.coach_announcement_failed()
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
            key={[
              proposal.id,
              proposal.status,
              schedule.data?.rowRevision,
            ].join("/")}
            proposal={proposal}
            schedule={schedule.data}
            checking={!!planner && (schedule.isFetching || !schedule.data)}
            retrySchedule={
              planner && schedule.isError
                ? () => void schedule.refetch()
                : undefined
            }
            busy={busy}
            error={
              busy || !actionError ? undefined : (
                <ErrorNotice
                  error={actionError}
                  className="text-xs text-red-300"
                />
              )
            }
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
  }, [draft, singleOpen]);

  useEffect(() => {
    if (followLatest) scrollLogToLatest(messageLogRef.current);
  }, [followLatest, messages.length, proposals.length, run?.status, run?.text]);

  return (
    <section className="@container/coach mt-8 flex flex-1 flex-col">
      <header className="flex items-center gap-3">
        <button
          type="button"
          disabled={singleOpen}
          aria-label={m.coach_conversations_open_label()}
          aria-expanded={panelOpen}
          aria-controls="coach-conversations"
          className="grid size-11 shrink-0 place-items-center rounded-full border border-white/15 hover:bg-white/5"
          onClick={() => setPanelOpen(true)}
        >
          <Menu className="size-5" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <h1 className="text-2xl font-black">{m.coach_page_title()}</h1>
          {activeConversation ? (
            <p className="truncate text-sm text-stone-400">
              {conversationTitle(activeConversation)}
            </p>
          ) : null}
        </div>
      </header>
      {(singleOpen || run?.status !== "streaming") && (
        <SingleQuestion onOpenChange={setSingleOpen} />
      )}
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
            aria-label={m.coach_conversations_title()}
            className="fixed inset-y-0 left-0 z-40 flex w-[min(22rem,88vw)] flex-col border-r border-white/10 bg-stone-950 p-4 shadow-2xl"
          >
            <header className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">
                {m.coach_conversations_title()}
              </h2>
              <button
                type="button"
                aria-label={m.coach_conversations_close_label()}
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
              {m.coach_conversation_new_button()}
            </Button>
            <nav
              aria-label={m.coach_conversations_nav_label()}
              className="mt-4 flex-1 space-y-2 overflow-y-auto"
            >
              {conversations.length === 0 ? (
                <p className="p-3 text-sm text-stone-400">
                  {m.coach_conversations_empty()}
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
                      {m.coach_title_field_label()}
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
                      <Button
                        type="submit"
                        aria-label={m.coach_title_save_label()}
                      >
                        {m.coach_title_save_button()}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditingTitle(false)}
                      >
                        {m.coach_title_cancel_button()}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      className="flex-1"
                      variant="outline"
                      aria-label={m.coach_conversation_rename_label()}
                      onClick={() => {
                        setTitleDraft(activeConversation.title ?? "");
                        setEditingTitle(true);
                      }}
                    >
                      {m.coach_title_rename_button()}
                    </Button>
                    <Button
                      className="flex-1"
                      variant="outline"
                      aria-label={m.coach_conversation_delete_label()}
                      onClick={() => {
                        if (
                          !window.confirm(m.coach_conversation_delete_confirm())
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
                          .catch((error: unknown) => setActionError(error));
                      }}
                    >
                      {m.coach_title_delete_button()}
                    </Button>
                  </div>
                )}
              </section>
            ) : null}
          </aside>
        </>
      ) : null}

      {!singleOpen && configQuery.data && !configQuery.data.keyConfigured ? (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-yellow-300/30 bg-yellow-300/5 p-4 text-sm text-yellow-100"
        >
          {m.coach_key_banner_prefix()}{" "}
          <Link
            to="/settings"
            search={{ section: "coach" }}
            className="underline"
          >
            {m.settings_page_title()}
          </Link>{" "}
          {m.coach_key_banner_suffix()}
        </div>
      ) : null}

      <section
        aria-label={m.coach_conversation_region_label()}
        className={singleOpen ? "hidden" : "mt-4 flex w-full flex-1 flex-col"}
      >
        {selectedId && detailQuery.isLoading ? (
          <p role="status" className="p-6 text-sm text-stone-400">
            {m.coach_conversation_loading()}
          </p>
        ) : (
          <>
            <div className="relative flex-1 overflow-hidden">
              <div
                ref={messageLogRef}
                role="log"
                aria-live="off"
                aria-label={m.coach_conversation_log_label()}
                className="h-full space-y-4 overflow-y-auto p-2 pb-64 sm:p-5 sm:pb-64 @max-[15rem]/coach:pb-2"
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
                  context && !selectedId ? (
                    <div className="panel space-y-3">
                      <h2 className="text-lg font-bold">{m.ux_preview()}</h2>
                      {question ? (
                        <>
                          <p>{question}</p>
                          <p className="text-sm text-stone-300">
                            {m.ux_preview_hint()}
                          </p>
                          <Button
                            disabled={
                              Boolean(draft.trim()) ||
                              !configQuery.data?.keyConfigured
                            }
                            onClick={() => {
                              setDraft(question);
                              composerRef.current?.focus();
                            }}
                          >
                            {m.ux_use_question()}
                          </Button>
                        </>
                      ) : configQuery.isPending ? (
                        <p>{m.common_loading()}</p>
                      ) : (
                        <Link
                          to="/settings"
                          search={{ section: "coach" }}
                          className="action-row text-yellow-300"
                        >
                          {context.kind === "activity"
                            ? m.ux_enable_facts()
                            : m.ux_enable_goals()}
                        </Link>
                      )}
                      <details>
                        <summary>{m.coach_sharing_toggle()}</summary>
                        <ul className="space-y-2 text-sm text-stone-300">
                          <li>{m.coach_sharing_current_message()}</li>
                          {enabledCategories.map((c) => (
                            <li key={c}>{CONSENT_CATEGORY_LABELS[c].label}</li>
                          ))}
                          <li>{m.coach_sharing_route_note()}</li>
                        </ul>
                      </details>
                    </div>
                  ) : (
                    <SuggestedPrompts onSelect={setDraft} />
                  )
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
                    {m.coach_run_cancelled_notice()}
                  </p>
                ) : null}
                {visibleRun?.status === "failed" && visibleRun.error ? (
                  <div className="space-y-2">
                    <ErrorNotice
                      error={visibleRun.error}
                      retryable={visibleRun.error.retryable}
                      className="text-xs text-red-300"
                    />
                    {visibleRun.error.code === "missingCredential" ||
                    visibleRun.error.code === "invalidCredential" ? (
                      <Link
                        to="/settings"
                        search={{ section: "coach" }}
                        className="inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-semibold"
                      >
                        {m.coach_error_update_key()}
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
                        {m.coach_error_retry_button()}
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
                  {m.coach_jump_to_latest()}
                </button>
              ) : null}
            </div>

            <form
              aria-label={m.coach_composer_label()}
              className="fixed inset-x-0 z-20 px-4 @max-[15rem]/coach:static @max-[15rem]/coach:px-0"
              style={{
                bottom: keyboardVisible
                  ? `calc(${keyboardOffset}px + max(0.5rem, env(safe-area-inset-bottom)))`
                  : "calc(var(--nav-height, 4.5rem) + 0.5rem)",
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage();
              }}
            >
              <div className="mx-auto max-w-5xl rounded-3xl border border-white/15 bg-stone-950/95 p-2 shadow-2xl backdrop-blur">
                <label className="sr-only" htmlFor="coach-prompt">
                  {m.coach_prompt_label()}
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
                    className="max-h-48 min-h-20 w-full resize-none rounded-2xl bg-stone-900 p-3 pr-[58px] pb-3 text-stone-50 ring-yellow-300 outline-none focus:ring-2"
                    placeholder={m.coach_prompt_placeholder()}
                  />
                  <button
                    type="button"
                    data-testid="coach-primary-action"
                    aria-label={
                      run?.status === "streaming"
                        ? m.coach_composer_stop_label()
                        : m.coach_composer_send_label()
                    }
                    disabled={
                      run?.status === "streaming"
                        ? false
                        : openingConversation ||
                          !configQuery.data?.keyConfigured ||
                          !draft.trim()
                    }
                    onClick={() => {
                      if (run?.status === "streaming") {
                        void stopRequest();
                      } else {
                        void sendMessage();
                      }
                    }}
                    className="absolute right-2 bottom-2 grid size-[44px] place-items-center rounded-full bg-yellow-300 text-stone-950 transition-colors hover:bg-yellow-200 disabled:pointer-events-none disabled:opacity-40"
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
                <div className="flex min-h-6 flex-wrap items-center gap-x-3 px-2 text-xs wrap-anywhere text-stone-400">
                  {visibleRun?.usage ? (
                    <span>
                      {m.coach_usage_tokens({
                        input: visibleRun.usage.inputTokens ?? "?",
                        output: visibleRun.usage.outputTokens ?? "?",
                      })}
                    </span>
                  ) : null}
                  <span>
                    {m.coach_composer_counter({
                      count: draft.length.toLocaleString(formattingLocale()),
                      max: COACH_MAX_USER_MESSAGE_CHARS.toLocaleString(
                        formattingLocale(),
                      ),
                    })}
                  </span>
                  <button
                    type="button"
                    className="ml-auto min-h-11 underline"
                    onClick={() => setShowConsent((current) => !current)}
                  >
                    {m.coach_sharing_toggle()}
                  </button>
                </div>
                {activeElsewhere ? (
                  <p role="status" className="px-2 text-xs text-yellow-200">
                    {m.coach_run_active_elsewhere()}
                  </p>
                ) : null}
                {showConsent ? (
                  <ul className="space-y-1 px-2 text-xs text-stone-400">
                    <li>{m.coach_sharing_current_message()}</li>
                    {enabledCategories.map((category) => (
                      <li key={category}>
                        {CONSENT_CATEGORY_LABELS[category].label}
                      </li>
                    ))}
                    <li>{m.coach_sharing_route_note()}</li>
                  </ul>
                ) : null}
                {actionError ? (
                  <ErrorNotice
                    error={actionError}
                    className="px-2 text-xs text-red-300"
                  />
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
    ...[
      m.coach_suggested_prompt_1(),
      m.coach_suggested_prompt_2(),
      m.coach_suggested_prompt_3(),
    ].map((prompt) => ({ label: prompt, prompt })),
    { label: m.coach_follow_label(), prompt: m.coach_follow_prompt() },
  ];
  return (
    <section className="rounded-2xl border border-dashed border-white/15 p-5">
      <div className="mt-3 flex flex-wrap gap-2">
        {prompts.map(({ label, prompt }) => (
          <button
            key={prompt}
            type="button"
            className="min-h-11 rounded-2xl border border-white/15 px-3 py-2 text-left text-sm text-stone-300 hover:bg-white/5"
            onClick={() => onSelect(prompt)}
          >
            {label}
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
        : [m.coach_thinking_waiting()];
  return (
    <article className="max-w-[52rem] rounded-2xl border border-white/10 bg-stone-900 p-4">
      {run.tools.length > 0 ? (
        <CollapsibleSection
          title={m.coach_steps_heading()}
          detail={
            run.maxToolCalls
              ? m.coach_steps_count({ count: run.tools.length })
              : `${run.tools.length}`
          }
        >
          <ul className="space-y-2">
            {run.tools.map((tool) => (
              <li key={tool.callId} className="text-xs text-emerald-200">
                {tool.summary ? "✓" : "…"} {toolLabel(tool.name)}
                {tool.summary ? ` · ${tool.summary}` : ""}
              </li>
            ))}
          </ul>
        </CollapsibleSection>
      ) : null}
      {evidence.length > 0 ? (
        <CollapsibleSection
          title={m.coach_sources_heading()}
          detail={`${evidence.length}`}
        >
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
            ? m.coach_run_cancelled_no_text()
            : m.coach_run_no_text()}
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
      <span className="mt-0.5 block text-xs text-stone-400">
        {m.coach_conversation_message_count({
          count: conversation.messageCount,
        })}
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
        ? m.coach_message_status_cancelled()
        : message.status === "interrupted"
          ? m.coach_message_status_interrupted()
          : m.coach_message_status_failed();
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
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-stone-300">
            {isUser
              ? m.coach_message_role_user()
              : m.coach_message_role_assistant()}
          </span>
          <time
            dateTime={new Date(message.createdAtUtc * 1_000).toISOString()}
            className="text-xs text-stone-400"
          >
            {messageTime(message.createdAtUtc)}
          </time>
          {!isUser ? (
            <button
              type="button"
              className="text-xs text-stone-400 underline hover:text-stone-200"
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
              {copied ? m.coach_message_copied() : m.coach_message_copy()}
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
        <CollapsibleSection
          title={m.coach_sources_heading()}
          detail={`${evidence.length}`}
        >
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
    <CollapsibleSection
      title={m.coach_steps_heading()}
      detail={`${toolCalls.length}`}
    >
      <ul className="divide-y divide-stone-800">
        {toolCalls.map((tool) => (
          <li key={tool.id} className="py-1.5 text-xs text-stone-400">
            <span className="text-emerald-200">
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
    <ul className="divide-y divide-stone-800">
      {evidence.map((item) => (
        <li key={item.reference} id={`coach-evidence-${item.reference}`}>
          <EvidenceCard evidence={item} />
        </li>
      ))}
    </ul>
  );
}

function EvidenceCard({ evidence }: { evidence: CoachEvidence }) {
  const sport =
    evidence.methodVersion === "journal-week/v1"
      ? evidence.entityId.split(":")[1]
      : undefined;
  const body = (
    <>
      <span className="block text-xs font-medium text-stone-100">
        {evidence.label}
      </span>
      <span className="mt-0.5 block text-xs text-stone-400">
        {sport
          ? m.training_baseline_evidence({
              sport: formatSport(sport),
              median: evidence.valueSummary,
            })
          : evidence.valueSummary}
      </span>
      {evidence.methodVersion ? (
        <span className="mt-0.5 block text-[0.65rem] text-stone-400">
          {evidence.methodVersion}
        </span>
      ) : null}
    </>
  );
  const className = "block px-1 py-2";
  if (evidence.kind === "activity" || evidence.kind === "lap") {
    const activityId =
      evidence.kind === "lap"
        ? (evidence.entityId.split(":lap:", 1)[0] ?? evidence.entityId)
        : evidence.entityId;
    return (
      <Link
        to="/activities/$activityId"
        params={{ activityId }}
        className={cn(className, "hover:bg-white/[0.04]")}
      >
        {body}
      </Link>
    );
  }
  if (evidence.kind === "plan") {
    return (
      <Link to="/plan" className={cn(className, "hover:bg-white/[0.04]")}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}
