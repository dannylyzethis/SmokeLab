// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Session } from "./Session";
import type { Schema } from "./api";

const started_at = "2026-01-01T00:00:00Z";
function setup(extra: Partial<Schema["Batch"]> = {}, pending = false) {
  const send = vi.fn();
  const batch: Schema["Batch"] = {
    id: 1,
    status: "active",
    label: "Test batch",
    started_at,
    ingredients: [],
    planned_ingredient_ids: [],
    events: [],
    phases: [],
    ...extra,
  };
  return {
    ...render(
      <Session batch={batch} pending={pending} send={send} promote={vi.fn()} />,
    ),
    send,
  };
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("recovers an unsent note only in its batch, including while retry is pending", () => {
  const first = setup();
  click("Add note");
  fill("Note", "Unsaved text");
  first.unmount();
  const second = setup({ id: 2 });
  expect(screen.queryByDisplayValue("Unsaved text")).toBeNull();
  second.unmount();
  const retry = setup({}, true);
  expect(screen.getByDisplayValue("Unsaved text")).toBeTruthy();
  click("Save note");
  expect(retry.send).not.toHaveBeenCalled();
});

it("submits a measurement correction without changing the timeline", () => {
  const { send } = setup({
    events: [
      {
        id: 4,
        text: "Temperature",
        event_type: "measurement",
        value: "10",
        unit: "F",
        recorded_at: started_at,
      },
    ],
  });
  click("Correct");
  fill("Value", "15");
  click("Save correction");
  expect(send).toHaveBeenCalledWith(
    "/events",
    expect.objectContaining({
      event_type: "correction",
      value: "15",
      unit: "F",
      supersedes_event_id: 4,
    }),
  );
  expect(screen.getByText("Temperature 10 F")).toBeTruthy();
});

it("requires a manual phase transition even after an elapsed target", () => {
  const { send } = setup({
    phases: [
      {
        id: 7,
        name: "Rest",
        position: 1,
        state: "active",
        target_at: started_at,
      },
    ],
  });
  expect(send).not.toHaveBeenCalled();
  click("Finish phase");
  expect(send).toHaveBeenCalledWith(
    "/phases/7",
    { state: "completed" },
    "PATCH",
  );
});

it("requires explicit actual amounts when logging a planned ingredient", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        title: "Test",
        version_no: 2,
        ingredients: [{ name: "Water", amount: "2", unit: "cup" }],
      }),
    ),
  );
  const { send } = setup({
    recipe_id: 4,
    version_id: 5,
    planned_ingredient_ids: [17],
  });
  fireEvent.click(await screen.findByText("Log Water"));
  expect(screen.getByDisplayValue("Water")).toBeTruthy();
  fill("Amount", "1");
  click("Save ingredient");
  expect(send).toHaveBeenCalledWith(
    "/ingredients",
    expect.objectContaining({
      name: "Water",
      amount: "1",
      unit: null,
      planned_ingredient_id: 17,
    }),
  );
});

it("submits a rating and review when finishing", () => {
  const { send } = setup();
  click("Finish");
  fill("Rating", "8");
  fill("Summary", "Test summary");
  click("Finish batch");
  expect(send).toHaveBeenCalledWith(
    "",
    expect.objectContaining({
      status: "completed",
      rating: 8,
      summary: "Test summary",
    }),
    "PATCH",
  );
});

it("reuses the last measurement unit but never assumes a value", () => {
  setup({
    events: [
      {
        id: 1,
        event_type: "measurement",
        text: "Weight",
        unit: "lb",
        value: "5",
        recorded_at: started_at,
      },
    ],
  });
  click("Record measurement");
  expect((screen.getByLabelText("Unit") as HTMLInputElement).value).toBe("lb");
  expect((screen.getByLabelText("Value") as HTMLInputElement).value).toBe("");
});
