import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

export type CoachProviderId = "opencode-go";

/** Must match `COACH_MAX_USER_MESSAGE_CHARS` in the Rust coach contract. */
export const COACH_MAX_USER_MESSAGE_CHARS = 8_000;

export type ConsentCategory =
  | "activityFacts"
  | "deterministicMetrics"
  | "goalsAndSchedule"
  | "planningContext"
  | "notes";

export const CONSENT_CATEGORY_LABELS: Record<
  ConsentCategory,
  { label: string; description: string }
> = {
  activityFacts: {
    label: "Activity facts",
    description:
      "Stable activity IDs, dates, sports, recorded summaries, laps, and source identity.",
  },
  deterministicMetrics: {
    label: "Deterministic metrics",
    description:
      "Locally calculated values, units, quality, coverage, and method versions.",
  },
  goalsAndSchedule: {
    label: "Goals and schedule",
    description:
      "Goal definitions and progress plus structured plan fields, statuses, and links.",
  },
  planningContext: {
    label: "Planning context",
    description:
      "Your availability, key dates, preferences, and constraints for reviewed proposals.",
  },
  notes: {
    label: "Notes",
    description:
      "Activity, journal, and plan note text. Off by default; enabling it shares note content.",
  },
};

export type CoachConfig = {
  provider: CoachProviderId;
  consentRevision: number;
  enabledCategories: ConsentCategory[];
  keyConfigured: boolean;
};

export type CoachCredentialStatus = { configured: boolean };

export type CoachKeyTest = {
  ok: boolean;
  code: string;
  message: string;
};

export type CoachUsage = {
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
};

export type CoachErrorCode =
  | "missingCredential"
  | "invalidCredential"
  | "offline"
  | "timeout"
  | "rateLimited"
  | "modelUnavailable"
  | "providerProtocol"
  | "malformedToolArguments"
  | "toolLimitExceeded"
  | "localDataChanged"
  | "storageFailure"
  | "cancelled";

export type CoachError = {
  code: CoachErrorCode;
  message: string;
  retryable: boolean;
};

export type CoachEvidenceKind =
  "activity" | "lap" | "goal" | "plan" | "metric" | "note";

export type CoachEvidence = {
  reference: string;
  kind: CoachEvidenceKind;
  entityId: string;
  label: string;
  valueSummary: string;
  units?: string | null;
  origin?: string | null;
  quality?: string | null;
  methodVersion?: string | null;
  datasetRevision: number;
  calendarRevision?: number | null;
};

export type CoachEvent =
  | {
      requestId: string;
      sequence: number;
      kind: "started";
      model: string;
      upstream: string;
      maxRounds: number;
      maxToolCalls: number;
      maxOutputTokens: number;
      consentRevision: number;
      datasetRevision: number;
      calendarRevision: number;
    }
  | { requestId: string; sequence: number; kind: "textDelta"; text: string }
  | {
      requestId: string;
      sequence: number;
      kind: "toolStarted";
      callId: string;
      name: string;
    }
  | {
      requestId: string;
      sequence: number;
      kind: "toolFinished";
      callId: string;
      name: string;
      summary: string;
      evidence: CoachEvidence[];
      datasetRevision: number;
      calendarRevision?: number | null;
    }
  | {
      requestId: string;
      sequence: number;
      kind: "proposalReady";
      proposalId: string;
    }
  | { requestId: string; sequence: number; kind: "usage"; usage: CoachUsage }
  | {
      requestId: string;
      sequence: number;
      kind: "finished";
      rounds: number;
      messageId?: string | null;
    }
  | { requestId: string; sequence: number; kind: "cancelled" }
  | {
      requestId: string;
      sequence: number;
      kind: "failed";
      error: CoachError;
    };

export type CoachMessageStatus =
  "complete" | "cancelled" | "failed" | "interrupted";

export type CoachMessage = {
  id: string;
  conversationId: string;
  runId?: string | null;
  ordinal: number;
  role: "user" | "assistant";
  status: CoachMessageStatus;
  content: string;
  consentRevision: number;
  categories: ConsentCategory[];
  datasetRevision: number;
  calendarRevision: number;
  createdAtUtc: number;
};

export type CoachConversation = {
  id: string;
  title?: string | null;
  createdAtUtc: number;
  updatedAtUtc: number;
  lastMessageAtUtc?: number | null;
  messageCount: number;
};

export type CoachProposalStatus =
  "pending" | "accepted" | "rejected" | "abandoned" | "undone";

export type CoachProposalOperation = "create" | "update" | "move" | "delete";

export type CoachProposalChange = {
  id: string;
  operation: CoachProposalOperation;
  planId?: string | null;
  expectedRowRevision?: number | null;
  beforeJson?: string | null;
  afterJson?: string | null;
  reason: string;
};

export type CoachProposal = {
  id: string;
  conversationId?: string | null;
  runId?: string | null;
  status: CoachProposalStatus;
  rationale: string;
  baseCalendarRevision: number;
  categories: ConsentCategory[];
  datasetRevision: number;
  applyIdempotencyKey?: string | null;
  applyCalendarRevision?: number | null;
  applyResponseJson?: string | null;
  undoIdempotencyKey?: string | null;
  createdAtUtc: number;
  reviewedAtUtc?: number | null;
  undoneAtUtc?: number | null;
  changes: CoachProposalChange[];
};

export type CoachToolCall = {
  id: string;
  runId: string;
  conversationId: string;
  ordinal: number;
  name: string;
  status: "started" | "finished" | "failed";
  summary?: string | null;
  errorCode?: string | null;
  categories: ConsentCategory[];
  datasetRevision: number;
  calendarRevision: number | null;
  startedAtUtc: number;
  finishedAtUtc: number | null;
};

export type CoachConversationDetail = {
  conversation: CoachConversation;
  messages: CoachMessage[];
  proposals: CoachProposal[];
  evidenceByRun?: Record<string, CoachEvidence[]>;
  toolCallsByRun?: Record<string, CoachToolCall[]>;
};

export type CoachProposalApplication = {
  proposalId: string;
  calendarRevision: number;
  plans: unknown[];
  deletedPlanIds: string[];
};

export type CoachProposalUndoResult = {
  proposalId: string;
  calendarRevision: number;
};

export type CoachApi = {
  config: () => Promise<CoachConfig>;
  updateConsent: (
    enabled: ConsentCategory[],
    expectedRevision: number,
  ) => Promise<CoachConfig>;
  keyStatus: () => Promise<CoachCredentialStatus>;
  saveKey: (key: string) => Promise<CoachCredentialStatus>;
  deleteKey: () => Promise<CoachCredentialStatus>;
  testKey: () => Promise<CoachKeyTest>;
  listConversations: () => Promise<CoachConversation[]>;
  createConversation: (title?: string) => Promise<CoachConversation>;
  renameConversation: (
    conversationId: string,
    title?: string,
  ) => Promise<CoachConversation>;
  deleteConversation: (conversationId: string) => Promise<void>;
  conversationDetail: (
    conversationId: string,
  ) => Promise<CoachConversationDetail>;
  start: (
    conversationId: string,
    requestId: string,
    prompt: string,
    onEvent: (event: CoachEvent) => void,
  ) => Promise<void>;
  cancel: (requestId: string) => Promise<boolean>;
  acceptProposal: (
    proposalId: string,
    expectedCalendarRevision: number,
  ) => Promise<CoachProposalApplication>;
  rejectProposal: (proposalId: string) => Promise<void>;
  undoProposal: (
    proposalId: string,
    expectedCalendarRevision: number,
  ) => Promise<CoachProposalUndoResult>;
};

function installedOnly<T>(): Promise<T> {
  return Promise.reject(
    new Error("The coach is available in the installed application."),
  );
}

const noop = () => installedOnly<never>();

export const tauriCoach: CoachApi = {
  config: () => invoke<CoachConfig>("coach_config"),
  updateConsent: (enabledCategories, expectedRevision) =>
    invoke<CoachConfig>("update_coach_consent", {
      enabledCategories,
      expectedRevision,
    }),
  keyStatus: () => invoke<CoachCredentialStatus>("coach_key_status"),
  saveKey: (key) => invoke<CoachCredentialStatus>("save_coach_key", { key }),
  deleteKey: () => invoke<CoachCredentialStatus>("delete_coach_key"),
  testKey: () => invoke<CoachKeyTest>("test_coach_key"),
  listConversations: () =>
    invoke<CoachConversation[]>("list_coach_conversations"),
  createConversation: (title) =>
    invoke<CoachConversation>("create_coach_conversation", { title }),
  renameConversation: (conversationId, title) =>
    invoke<CoachConversation>("rename_coach_conversation", {
      conversationId,
      title,
    }),
  deleteConversation: (conversationId) =>
    invoke<void>("delete_coach_conversation", { conversationId }),
  conversationDetail: (conversationId) =>
    invoke<CoachConversationDetail>("coach_conversation_detail", {
      conversationId,
    }),
  start: (conversationId, requestId, prompt, onEvent) => {
    if (!isTauri()) return installedOnly();
    const events = new Channel<CoachEvent>();
    events.onmessage = onEvent;
    return invoke<void>("start_coach_request", {
      conversationId,
      requestId,
      prompt,
      events,
    });
  },
  cancel: (requestId) =>
    isTauri() ? invoke<boolean>("cancel_coach_request", { requestId }) : noop(),
  acceptProposal: (proposalId, expectedCalendarRevision) =>
    invoke<CoachProposalApplication>("accept_coach_proposal", {
      proposalId,
      expectedCalendarRevision,
    }),
  rejectProposal: (proposalId) =>
    invoke<void>("reject_coach_proposal", { proposalId }),
  undoProposal: (proposalId, expectedCalendarRevision) =>
    invoke<CoachProposalUndoResult>("undo_coach_proposal", {
      proposalId,
      expectedCalendarRevision,
    }),
};

export function createRequestId(): string {
  return crypto.randomUUID();
}

export function conversationTitle(conversation: CoachConversation): string {
  return (
    conversation.title?.trim() || `Conversation ${conversation.id.slice(0, 6)}`
  );
}
