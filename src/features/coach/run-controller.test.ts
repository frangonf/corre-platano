import { describe, expect, it, vi } from "vitest";

import type { CoachEvent } from "@/lib/coach";

import { CoachRunController } from "./run-controller";

function harness() {
  let emit: ((event: CoachEvent) => void) | undefined;
  let resolve: (() => void) | undefined;
  const api = {
    start: vi.fn(
      (
        _conversationId: string,
        _requestId: string,
        _prompt: string,
        onEvent: (event: CoachEvent) => void,
      ) => {
        emit = onEvent;
        return new Promise<void>((done) => {
          resolve = done;
        });
      },
    ),
    cancel: vi.fn().mockResolvedValue(true),
  };
  const controller = new CoachRunController(api, (callback) => {
    callback();
    return () => undefined;
  });
  return {
    api,
    controller,
    event: (event: CoachEvent) => emit?.(event),
    resolve,
  };
}

describe("CoachRunController", () => {
  it("builds one ordered streaming response and ignores late events", () => {
    const { controller, event } = harness();
    void controller.start("conversation-1", "Review my week", "request-1");

    event({
      requestId: "request-1",
      sequence: 1,
      kind: "textDelta",
      text: "First ",
    });
    event({
      requestId: "request-1",
      sequence: 2,
      kind: "textDelta",
      text: "answer",
    });
    event({
      requestId: "request-1",
      sequence: 3,
      kind: "finished",
      rounds: 1,
    });
    event({
      requestId: "request-1",
      sequence: 4,
      kind: "textDelta",
      text: " too late",
    });

    expect(controller.getSnapshot()).toMatchObject({
      conversationId: "conversation-1",
      prompt: "Review my week",
      text: "First answer",
      status: "finished",
      lastSequence: 3,
    });
  });

  it("keeps the application-wide run when subscribers detach", () => {
    const { controller } = harness();
    const unsubscribe = controller.subscribe(() => undefined);
    void controller.start("conversation-1", "Keep running", "request-1");
    unsubscribe();

    expect(controller.getSnapshot()).toMatchObject({
      requestId: "request-1",
      status: "streaming",
    });
    expect(() =>
      controller.start("conversation-2", "Second run", "request-2"),
    ).toThrow(/already active/i);
  });

  it("cancels the active request explicitly", async () => {
    const { api, controller } = harness();
    void controller.start("conversation-1", "Stop me", "request-1");

    await controller.stop();

    expect(api.cancel).toHaveBeenCalledWith("request-1");
  });
});
