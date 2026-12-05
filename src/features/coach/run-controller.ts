import type {
  CoachApi,
  CoachError,
  CoachEvent,
  CoachEvidence,
  CoachUsage,
} from "@/lib/coach";

export type CoachToolActivity = {
  callId: string;
  name: string;
  summary?: string | undefined;
  evidence: CoachEvidence[];
};

export type CoachRunState = {
  conversationId: string;
  requestId: string;
  prompt: string;
  status: "streaming" | "finished" | "failed" | "cancelled";
  text: string;
  tools: CoachToolActivity[];
  lastSequence: number;
  maxToolCalls?: number | undefined;
  error?: CoachError | undefined;
  usage?: CoachUsage | undefined;
};

type RunApi = Pick<CoachApi, "start" | "cancel">;
type Schedule = (callback: () => void) => () => void;

const scheduleFrame: Schedule = (callback) => {
  if (typeof window.requestAnimationFrame === "function") {
    const frame = window.requestAnimationFrame(callback);
    return () => window.cancelAnimationFrame(frame);
  }
  const timer = window.setTimeout(callback, 16);
  return () => window.clearTimeout(timer);
};

export class CoachRunController {
  private state: CoachRunState | undefined;
  private readonly listeners = new Set<() => void>();
  private latestSequence = 0;
  private pendingText = "";
  private cancelFlush: (() => void) | undefined;

  constructor(
    private readonly api: RunApi,
    private readonly schedule: Schedule = scheduleFrame,
  ) {}

  getSnapshot = (): CoachRunState | undefined => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  start(
    conversationId: string,
    prompt: string,
    requestId: string,
    onSettled?: () => void,
  ): Promise<void> {
    if (this.state?.status === "streaming") {
      throw new Error("Another coach request is already active.");
    }
    this.pendingText = "";
    this.latestSequence = 0;
    this.cancelFlush?.();
    this.cancelFlush = undefined;
    this.state = {
      conversationId,
      requestId,
      prompt,
      status: "streaming",
      text: "",
      tools: [],
      lastSequence: 0,
    };
    this.notify();

    const task = this.api.start(conversationId, requestId, prompt, (event) =>
      this.applyEvent(event),
    );
    void task
      .catch(() => {
        if (
          this.state?.requestId !== requestId ||
          this.state.status !== "streaming"
        ) {
          return;
        }
        this.flushPendingText();
        this.state = {
          ...this.state,
          status: "failed",
          error: {
            code: "providerProtocol",
            message: "The coach request could not be started. Try again.",
            retryable: true,
          },
        };
        this.notify();
      })
      .finally(onSettled);
    return task;
  }

  async stop(): Promise<boolean> {
    if (!this.state || this.state.status !== "streaming") return false;
    return this.api.cancel(this.state.requestId);
  }

  private applyEvent(event: CoachEvent): void {
    const current = this.state;
    if (
      !current ||
      current.requestId !== event.requestId ||
      current.status !== "streaming" ||
      event.sequence <= this.latestSequence
    ) {
      return;
    }
    this.latestSequence = event.sequence;

    if (event.kind === "textDelta") {
      this.pendingText += event.text;
      this.scheduleTextFlush();
      return;
    }

    this.flushPendingText();
    const state = this.state;
    if (
      !state ||
      state.requestId !== event.requestId ||
      state.status !== "streaming"
    ) {
      return;
    }
    switch (event.kind) {
      case "started":
        this.state = {
          ...state,
          lastSequence: event.sequence,
          maxToolCalls: event.maxToolCalls,
        };
        break;
      case "toolStarted":
        this.state = {
          ...state,
          lastSequence: event.sequence,
          tools: [
            ...state.tools,
            { callId: event.callId, name: event.name, evidence: [] },
          ],
        };
        break;
      case "toolFinished":
        this.state = {
          ...state,
          lastSequence: event.sequence,
          tools: state.tools.map((tool) =>
            tool.callId === event.callId
              ? { ...tool, summary: event.summary, evidence: event.evidence }
              : tool,
          ),
        };
        break;
      case "proposalReady":
        this.state = { ...state, lastSequence: event.sequence };
        break;
      case "usage":
        this.state = {
          ...state,
          lastSequence: event.sequence,
          usage: event.usage,
        };
        break;
      case "finished":
      case "cancelled":
      case "failed":
        this.state = {
          ...state,
          lastSequence: event.sequence,
          status:
            event.kind === "finished"
              ? "finished"
              : event.kind === "cancelled"
                ? "cancelled"
                : "failed",
          error: event.kind === "failed" ? event.error : undefined,
        };
        break;
    }
    this.notify();
  }

  private scheduleTextFlush(): void {
    if (this.cancelFlush) return;
    let ranSynchronously = false;
    const cancel = this.schedule(() => {
      ranSynchronously = true;
      this.cancelFlush = undefined;
      this.flushPendingText();
    });
    if (!ranSynchronously) this.cancelFlush = cancel;
  }

  private flushPendingText(): void {
    this.cancelFlush?.();
    this.cancelFlush = undefined;
    if (!this.pendingText || !this.state) return;
    this.state = {
      ...this.state,
      text: this.state.text + this.pendingText,
      lastSequence: this.latestSequence,
    };
    this.pendingText = "";
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
