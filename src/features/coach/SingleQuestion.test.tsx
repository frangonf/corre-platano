import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, vi, it } from "vitest";
import { SingleQuestion } from "./SingleQuestion";
import { m } from "@/paraglide/messages.js";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));
beforeEach(() => {
  invoke.mockReset();
});

it("defaults to llama.cpp and never retries a failed local question online", async () => {
  render(<SingleQuestion />);
  fireEvent.click(screen.getByText(m.rd_single()));
  const services = await screen.findByRole("combobox");
  expect(services).toHaveValue("llamacpp");
  expect(
    screen.getAllByRole("option").map((option) => option.textContent),
  ).toEqual([m.rd_llama(), m.rd_router()]);
  invoke.mockRejectedValueOnce(new Error("offline"));
  fireEvent.change(screen.getByLabelText(m.rd_question()), {
    target: { value: "Only local" },
  });
  fireEvent.click(screen.getByText(m.rd_send_local()));
  expect(await screen.findByText(m.rd_local_error())).toBeVisible();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(
    "ask_once",
    expect.objectContaining({ engine: "llamacpp", question: "Only local" }),
  );
});

it("does not contact a service on open or carry a local question into a hosted request", async () => {
  render(<SingleQuestion />);
  fireEvent.click(screen.getByText(m.rd_single()));
  expect(invoke).not.toHaveBeenCalled();
  invoke
    .mockResolvedValueOnce("Local response")
    .mockResolvedValueOnce({ configured: true });
  const prompt = await screen.findByLabelText(m.rd_question());
  fireEvent.change(prompt, { target: { value: "Private question" } });
  fireEvent.click(screen.getByText(m.rd_send_local()));
  expect(await screen.findByText("Local response")).toBeVisible();
  expect(invoke).toHaveBeenCalledWith("ask_once", {
    engine: "llamacpp",
    requestId: expect.any(String) as unknown,
    question: "Private question",
  });
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "openrouter" },
  });
  expect(
    await screen.findByText(m.settings_coach_key_configured()),
  ).toBeVisible();
  expect(screen.getByLabelText(m.rd_question())).toHaveValue("");
  expect(screen.queryByText("Local response")).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith("coach_provider_key_status", {
    provider: "openrouter",
  });
});
